import { createInitialState, stepGame } from "../engine/simulation.js";
import {
  DEFAULT_RENDER_CONFIG,
  VIEWPORT_PRESETS,
  normalizeTheme,
  type GameAction,
  type GameState,
  type RenderConfig,
  type RngFn,
  type ThemePalette,
  type WidthPreset,
} from "../engine/types.js";
import {
  CURRENT_SESSION_VERSION,
  type BotLanguage,
  type GameStore,
  type UiMode,
  type UserSession,
} from "../storage/store.js";
import { isChatMemberActive, type TelegramApi } from "./api.js";
import {
  formatCalibrateMessage,
  formatChannelJoinMessage,
  formatGameMessage,
  formatHelpMessage,
  formatLanguagePromptMessage,
  formatSettingsMessage,
  type FormattedTelegramMessage,
} from "./formatter.js";
import {
  getChannelCheckErrorToast,
  getChannelNotJoinedToast,
  getChannelWelcomeToast,
  getUiLabels,
} from "./i18n.js";
import type {
  TelegramCallbackQuery,
  TelegramMessage,
  TelegramUpdate,
} from "./types.js";

/** Required Telegram channel handle checked before allowing gameplay. */
export const REQUIRED_CHANNEL = "@Erfan_Builds";

/** Runtime dependencies injected into `handleTelegramUpdate`. */
export interface HandlerDeps {
  store: GameStore;
  api: TelegramApi;
  rng?: RngFn;
  now?: () => number;
}

type CommandName = "start" | "help" | "calibrate" | "reset";

type ParsedCallback =
  | { kind: "game_action"; action: GameAction }
  | { kind: "ui_mode"; uiMode: UiMode }
  | { kind: "restart" }
  | { kind: "set_width"; width: WidthPreset }
  | { kind: "set_theme"; theme: ThemePalette }
  | { kind: "set_lang"; lang: BotLanguage }
  | { kind: "select_lang"; lang: BotLanguage }
  | { kind: "help_lang"; lang: BotLanguage }
  | { kind: "check_join" }
  | { kind: "open_lang_prompt" };

const CALLBACK_ROUTES: Record<string, ParsedCallback> = {
  "act:f": { kind: "game_action", action: "forward" },
  "act:b": { kind: "game_action", action: "back" },
  "act:tl": { kind: "game_action", action: "turn_left" },
  "act:tr": { kind: "game_action", action: "turn_right" },
  "act:sl": { kind: "game_action", action: "strafe_left" },
  "act:sr": { kind: "game_action", action: "strafe_right" },
  "act:sh": { kind: "game_action", action: "shoot" },
  "act:map": { kind: "game_action", action: "toggle_map" },
  "act:menu": { kind: "ui_mode", uiMode: "settings" },
  "act:cal": { kind: "ui_mode", uiMode: "calibrate" },
  "act:back": { kind: "ui_mode", uiMode: "game" },
  "act:lang": { kind: "open_lang_prompt" },
  "sys:new": { kind: "restart" },
  "cfg:w:20": { kind: "set_width", width: 20 },
  "cfg:w:24": { kind: "set_width", width: 24 },
  "cfg:w:28": { kind: "set_width", width: 28 },
  "cfg:w:34": { kind: "set_width", width: 34 },
  "cfg:theme:braille": { kind: "set_theme", theme: "braille" },
  "cfg:theme:ascii": { kind: "set_theme", theme: "ascii" },
  // Graceful fallback for older messages produced before the shade -> braille rename.
  "cfg:theme:shade": { kind: "set_theme", theme: "braille" },
  "cfg:lang:en": { kind: "set_lang", lang: "en" },
  "cfg:lang:fa": { kind: "set_lang", lang: "fa" },
  "lang:en": { kind: "select_lang", lang: "en" },
  "lang:fa": { kind: "select_lang", lang: "fa" },
  "help:en": { kind: "help_lang", lang: "en" },
  "help:fa": { kind: "help_lang", lang: "fa" },
  "chk:join": { kind: "check_join" },
};

const COMMAND_NAMES: Record<string, CommandName> = {
  start: "start",
  help: "help",
  calibrate: "calibrate",
  reset: "reset",
};

function resolveRenderConfig(config?: Partial<RenderConfig>): RenderConfig {
  const candidateWidth = config?.width;
  const width: WidthPreset =
    candidateWidth !== undefined &&
    Object.prototype.hasOwnProperty.call(VIEWPORT_PRESETS, candidateWidth)
      ? candidateWidth
      : DEFAULT_RENDER_CONFIG.width;
  const preset = VIEWPORT_PRESETS[width];

  return {
    width: preset.width,
    height: preset.height,
    theme: normalizeTheme(config?.theme),
  };
}

function parseCommand(text: string | undefined): CommandName | null {
  if (typeof text !== "string") {
    return null;
  }
  const match = text
    .trim()
    .match(/^\/([a-zA-Z0-9_]+)(?:@[a-zA-Z0-9_]+)?(?:\s|$)/);
  if (!match) {
    return null;
  }
  const cmd = match[1]!.toLowerCase();
  if (!Object.prototype.hasOwnProperty.call(COMMAND_NAMES, cmd)) {
    return null;
  }
  return COMMAND_NAMES[cmd] ?? null;
}

function parseCallbackData(data: string | undefined): ParsedCallback | null {
  if (typeof data !== "string") {
    return null;
  }
  if (!Object.prototype.hasOwnProperty.call(CALLBACK_ROUTES, data)) {
    return null;
  }
  return CALLBACK_ROUTES[data] ?? null;
}

function formatForUiMode(
  state: GameState,
  uiMode: UiMode,
  lang: BotLanguage,
): FormattedTelegramMessage {
  switch (uiMode) {
    case "settings":
      return formatSettingsMessage(state, lang);
    case "calibrate":
      return formatCalibrateMessage(lang);
    case "game":
      return formatGameMessage(state, lang);
  }
}

function applyConfigChoice(
  base: RenderConfig,
  parsed: ParsedCallback,
): RenderConfig {
  if (parsed.kind === "set_width") {
    const preset = VIEWPORT_PRESETS[parsed.width];
    return {
      width: preset.width,
      height: preset.height,
      theme: base.theme,
    };
  }
  if (parsed.kind === "set_theme") {
    return {
      width: base.width,
      height: base.height,
      theme: parsed.theme,
    };
  }
  return { ...base };
}

function saveVersionedSession(
  store: GameStore,
  userId: string,
  session: Omit<UserSession, "sessionVersion">,
): Promise<void> {
  return store.saveSession(userId, {
    ...session,
    sessionVersion: CURRENT_SESSION_VERSION,
  });
}

async function sendAndSaveSession(
  deps: HandlerDeps,
  userId: string,
  chatId: number,
  formatted: FormattedTelegramMessage,
  sessionFields: Omit<
    UserSession,
    "activeChatId" | "activeMessageId" | "sessionVersion"
  >,
): Promise<void> {
  const sendRes = await deps.api.sendMessage({
    chat_id: chatId,
    text: formatted.text,
    parse_mode: formatted.parse_mode,
    reply_markup: formatted.reply_markup,
  });

  if (sendRes.ok && !sendRes.notModified) {
    await saveVersionedSession(deps.store, userId, {
      ...sessionFields,
      activeChatId: sendRes.data.chat.id,
      activeMessageId: sendRes.data.message_id,
    });
  }
}

type ChannelCheckResult =
  | { status: "active" }
  | { status: "not_joined" }
  | { status: "rate_limited" }
  | { status: "error" };

async function checkRequiredChannelMembership(
  api: TelegramApi,
  numericUserId: number,
): Promise<ChannelCheckResult> {
  const res = await api.getChatMember({
    chat_id: REQUIRED_CHANNEL,
    user_id: numericUserId,
  });

  if (res.ok && !res.notModified) {
    return isChatMemberActive(res.data)
      ? { status: "active" }
      : { status: "not_joined" };
  }

  if (!res.ok && res.rateLimited) {
    return { status: "rate_limited" };
  }

  return { status: "error" };
}

async function handleCommandMessage(
  message: TelegramMessage,
  deps: HandlerDeps,
  rng: RngFn,
  now: () => number,
): Promise<void> {
  const command = parseCommand(message.text);
  if (command === null) {
    return;
  }

  const numericUserId = message.from?.id ?? message.chat.id;
  const userId = String(numericUserId);
  const existing = await deps.store.getSession(userId);
  const basePrefs = resolveRenderConfig(existing?.prefs);
  const prefs: RenderConfig =
    command === "start"
      ? {
          width: basePrefs.width,
          height: basePrefs.height,
          theme: DEFAULT_RENDER_CONFIG.theme,
        }
      : basePrefs;

  if (command === "help") {
    const lang: BotLanguage = existing?.lang ?? "en";
    const formatted = formatHelpMessage(lang);
    await deps.api.sendMessage({
      chat_id: message.chat.id,
      text: formatted.text,
      parse_mode: formatted.parse_mode,
      reply_markup: formatted.reply_markup,
    });
    return;
  }

  if (!existing || !existing.lang) {
    await sendAndSaveSession(
      deps,
      userId,
      message.chat.id,
      formatLanguagePromptMessage(),
      {
        state: createInitialState(prefs, 0, rng),
        prefs,
        uiMode: "game",
        channelVerified: false,
        updatedAt: now(),
      },
    );
    return;
  }

  const lang = existing.lang;
  const needsCheck =
    command === "start" || existing.channelVerified !== true;

  if (needsCheck) {
    const membership = await checkRequiredChannelMembership(
      deps.api,
      numericUserId,
    );
    if (membership.status !== "active") {
      await sendAndSaveSession(
        deps,
        userId,
        message.chat.id,
        formatChannelJoinMessage(lang, REQUIRED_CHANNEL),
        {
          state:
            command === "start"
              ? createInitialState(prefs, 0, rng)
              : { ...existing.state, config: { ...prefs } },
          prefs,
          uiMode: command === "start" ? "game" : existing.uiMode,
          lang,
          channelVerified: false,
          updatedAt: now(),
        },
      );
      return;
    }
  }

  let nextState: GameState;
  let nextUiMode: UiMode;
  let formatted: FormattedTelegramMessage;

  if (command === "calibrate") {
    nextState = { ...existing.state, config: { ...prefs } };
    nextUiMode = "calibrate";
    formatted = formatCalibrateMessage(lang);
  } else {
    nextState = createInitialState(prefs, 0, rng);
    nextUiMode = "game";
    formatted = formatGameMessage(nextState, lang);
  }

  await sendAndSaveSession(deps, userId, message.chat.id, formatted, {
    state: nextState,
    prefs: { ...nextState.config },
    uiMode: nextUiMode,
    lang,
    channelVerified: true,
    updatedAt: now(),
  });
}

async function handleHelpLangCallback(
  cq: TelegramCallbackQuery,
  deps: HandlerDeps,
  targetLang: BotLanguage,
  now: () => number,
): Promise<void> {
  const message = cq.message!;
  const labels = getUiLabels(targetLang);
  const formatted = formatHelpMessage(targetLang);
  const editRes = await deps.api.editMessageText({
    chat_id: message.chat.id,
    message_id: message.message_id,
    text: formatted.text,
    parse_mode: formatted.parse_mode,
    reply_markup: formatted.reply_markup,
  });

  if (!editRes.ok && editRes.rateLimited) {
    await deps.api.answerCallbackQuery({
      callback_query_id: cq.id,
      text: labels.slowDownToast,
    });
    return;
  }

  if (editRes.ok) {
    const userId = String(cq.from.id);
    const existing = await deps.store.getSession(userId);
    if (existing !== null && existing.lang !== undefined) {
      await saveVersionedSession(deps.store, userId, {
        ...existing,
        lang: targetLang,
        updatedAt: now(),
      });
    }
    await deps.api.answerCallbackQuery({
      callback_query_id: cq.id,
      text: labels.languageSavedToast,
    });
    return;
  }

  await deps.api.answerCallbackQuery({
    callback_query_id: cq.id,
    text: labels.updateFailedToast,
  });
}

async function handleSelectLangCallback(
  cq: TelegramCallbackQuery,
  deps: HandlerDeps,
  targetLang: BotLanguage,
  rng: RngFn,
  now: () => number,
): Promise<void> {
  const message = cq.message!;
  const userId = String(cq.from.id);
  const existing = await deps.store.getSession(userId);
  const prefs = resolveRenderConfig(existing?.prefs);
  const nextState = createInitialState(prefs, 0, rng);
  const labels = getUiLabels(targetLang);

  const membership = await checkRequiredChannelMembership(deps.api, cq.from.id);
  if (membership.status === "rate_limited") {
    await deps.api.answerCallbackQuery({
      callback_query_id: cq.id,
      text: labels.slowDownToast,
    });
    return;
  }

  if (membership.status === "active") {
    const formatted = formatGameMessage(nextState, targetLang);
    const editRes = await deps.api.editMessageText({
      chat_id: message.chat.id,
      message_id: message.message_id,
      text: formatted.text,
      parse_mode: formatted.parse_mode,
      reply_markup: formatted.reply_markup,
    });

    if (!editRes.ok && editRes.rateLimited) {
      await deps.api.answerCallbackQuery({
        callback_query_id: cq.id,
        text: labels.slowDownToast,
      });
      return;
    }

    if (editRes.ok) {
      await saveVersionedSession(deps.store, userId, {
        state: nextState,
        prefs,
        uiMode: "game",
        lang: targetLang,
        channelVerified: true,
        activeChatId: message.chat.id,
        activeMessageId: message.message_id,
        updatedAt: now(),
      });
      await deps.api.answerCallbackQuery({
        callback_query_id: cq.id,
        text: getChannelWelcomeToast(targetLang),
      });
      return;
    }

    await deps.api.answerCallbackQuery({
      callback_query_id: cq.id,
      text: labels.updateFailedToast,
    });
    return;
  }

  const formatted = formatChannelJoinMessage(targetLang, REQUIRED_CHANNEL);
  const editRes = await deps.api.editMessageText({
    chat_id: message.chat.id,
    message_id: message.message_id,
    text: formatted.text,
    parse_mode: formatted.parse_mode,
    reply_markup: formatted.reply_markup,
  });

  if (!editRes.ok && editRes.rateLimited) {
    await deps.api.answerCallbackQuery({
      callback_query_id: cq.id,
      text: labels.slowDownToast,
    });
    return;
  }

  if (editRes.ok || membership.status === "error") {
    await saveVersionedSession(deps.store, userId, {
      state: nextState,
      prefs,
      uiMode: "game",
      lang: targetLang,
      channelVerified: false,
      activeChatId: message.chat.id,
      activeMessageId: message.message_id,
      updatedAt: now(),
    });
  }

  if (membership.status === "error") {
    await deps.api.answerCallbackQuery({
      callback_query_id: cq.id,
      text: getChannelCheckErrorToast(targetLang),
      show_alert: true,
    });
    return;
  }

  await deps.api.answerCallbackQuery({
    callback_query_id: cq.id,
    text: editRes.ok ? labels.languageSavedToast : labels.updateFailedToast,
  });
}

async function handleCheckJoinCallback(
  cq: TelegramCallbackQuery,
  deps: HandlerDeps,
  rng: RngFn,
  now: () => number,
): Promise<void> {
  const message = cq.message!;
  const userId = String(cq.from.id);
  const existing = await deps.store.getSession(userId);
  const lang: BotLanguage = existing?.lang ?? "en";
  const labels = getUiLabels(lang);
  const prefs = resolveRenderConfig(existing?.prefs);
  const baseState = existing?.state
    ? { ...existing.state, config: { ...prefs } }
    : createInitialState(prefs, 0, rng);

  const membership = await checkRequiredChannelMembership(deps.api, cq.from.id);
  if (membership.status === "rate_limited") {
    await deps.api.answerCallbackQuery({
      callback_query_id: cq.id,
      text: labels.slowDownToast,
    });
    return;
  }

  if (membership.status === "error") {
    await deps.api.answerCallbackQuery({
      callback_query_id: cq.id,
      text: getChannelCheckErrorToast(lang),
      show_alert: true,
    });
    return;
  }

  if (membership.status === "not_joined") {
    if (existing !== null) {
      await saveVersionedSession(deps.store, userId, {
        ...existing,
        lang,
        channelVerified: false,
        updatedAt: now(),
      });
    }
    await deps.api.answerCallbackQuery({
      callback_query_id: cq.id,
      text: getChannelNotJoinedToast(lang),
      show_alert: true,
    });
    return;
  }

  const formatted = formatGameMessage(baseState, lang);
  const editRes = await deps.api.editMessageText({
    chat_id: message.chat.id,
    message_id: message.message_id,
    text: formatted.text,
    parse_mode: formatted.parse_mode,
    reply_markup: formatted.reply_markup,
  });

  if (!editRes.ok && editRes.rateLimited) {
    await deps.api.answerCallbackQuery({
      callback_query_id: cq.id,
      text: labels.slowDownToast,
    });
    return;
  }

  if (editRes.ok) {
    await saveVersionedSession(deps.store, userId, {
      state: baseState,
      prefs,
      uiMode: "game",
      lang,
      channelVerified: true,
      activeChatId: message.chat.id,
      activeMessageId: message.message_id,
      updatedAt: now(),
    });
    await deps.api.answerCallbackQuery({
      callback_query_id: cq.id,
      text: getChannelWelcomeToast(lang),
    });
    return;
  }

  await deps.api.answerCallbackQuery({
    callback_query_id: cq.id,
    text: labels.updateFailedToast,
  });
}

async function handleOpenLangPromptCallback(
  cq: TelegramCallbackQuery,
  deps: HandlerDeps,
): Promise<void> {
  const message = cq.message!;
  const userId = String(cq.from.id);
  const existing = await deps.store.getSession(userId);
  const labels = getUiLabels(existing?.lang ?? "en");
  const formatted = formatLanguagePromptMessage();

  const editRes = await deps.api.editMessageText({
    chat_id: message.chat.id,
    message_id: message.message_id,
    text: formatted.text,
    parse_mode: formatted.parse_mode,
    reply_markup: formatted.reply_markup,
  });

  if (!editRes.ok && editRes.rateLimited) {
    await deps.api.answerCallbackQuery({
      callback_query_id: cq.id,
      text: labels.slowDownToast,
    });
    return;
  }

  await deps.api.answerCallbackQuery(
    editRes.ok
      ? { callback_query_id: cq.id }
      : { callback_query_id: cq.id, text: labels.updateFailedToast },
  );
}

async function handleCallbackQuery(
  cq: TelegramCallbackQuery,
  deps: HandlerDeps,
  rng: RngFn,
  now: () => number,
): Promise<void> {
  if (!cq.message) {
    await deps.api.answerCallbackQuery({
      callback_query_id: cq.id,
      text: getUiLabels("en").unavailableToast,
    });
    return;
  }

  const parsed = parseCallbackData(cq.data);
  if (parsed === null) {
    await deps.api.answerCallbackQuery({
      callback_query_id: cq.id,
      text: getUiLabels("en").unknownActionToast,
    });
    return;
  }

  if (parsed.kind === "help_lang") {
    await handleHelpLangCallback(cq, deps, parsed.lang, now);
    return;
  }

  if (parsed.kind === "select_lang") {
    await handleSelectLangCallback(cq, deps, parsed.lang, rng, now);
    return;
  }

  if (parsed.kind === "check_join") {
    await handleCheckJoinCallback(cq, deps, rng, now);
    return;
  }

  if (parsed.kind === "open_lang_prompt") {
    await handleOpenLangPromptCallback(cq, deps);
    return;
  }

  const userId = String(cq.from.id);
  const existing = await deps.store.getSession(userId);

  // Strict onboarding & channel gate on expired or unverified sessions.
  if (existing === null || existing.lang === undefined) {
    const basePrefs = applyConfigChoice(DEFAULT_RENDER_CONFIG, parsed);
    const enLabels = getUiLabels("en");
    const formatted = formatLanguagePromptMessage();
    const editRes = await deps.api.editMessageText({
      chat_id: cq.message.chat.id,
      message_id: cq.message.message_id,
      text: formatted.text,
      parse_mode: formatted.parse_mode,
      reply_markup: formatted.reply_markup,
    });

    if (!editRes.ok && editRes.rateLimited) {
      await deps.api.answerCallbackQuery({
        callback_query_id: cq.id,
        text: enLabels.slowDownToast,
      });
      return;
    }

    if (editRes.ok) {
      await saveVersionedSession(deps.store, userId, {
        state: createInitialState(basePrefs, 0, rng),
        prefs: basePrefs,
        uiMode: "game",
        channelVerified: false,
        activeChatId: cq.message.chat.id,
        activeMessageId: cq.message.message_id,
        updatedAt: now(),
      });
      await deps.api.answerCallbackQuery({
        callback_query_id: cq.id,
        text: enLabels.sessionExpiredToast,
      });
      return;
    }

    await deps.api.answerCallbackQuery({
      callback_query_id: cq.id,
      text: enLabels.updateFailedToast,
    });
    return;
  }

  const currentLang = existing.lang;
  const currentLabels = getUiLabels(currentLang);

  if (existing.channelVerified !== true) {
    const formatted = formatChannelJoinMessage(currentLang, REQUIRED_CHANNEL);
    const editRes = await deps.api.editMessageText({
      chat_id: cq.message.chat.id,
      message_id: cq.message.message_id,
      text: formatted.text,
      parse_mode: formatted.parse_mode,
      reply_markup: formatted.reply_markup,
    });

    if (!editRes.ok && editRes.rateLimited) {
      await deps.api.answerCallbackQuery({
        callback_query_id: cq.id,
        text: currentLabels.slowDownToast,
      });
      return;
    }

    await deps.api.answerCallbackQuery({
      callback_query_id: cq.id,
      text: editRes.ok
        ? getChannelNotJoinedToast(currentLang)
        : currentLabels.updateFailedToast,
    });
    return;
  }

  const currentPrefs = resolveRenderConfig(existing.prefs);
  let nextState: GameState;
  let nextPrefs: RenderConfig = currentPrefs;
  let nextUiMode: UiMode;
  let nextLang: BotLanguage = currentLang;
  let toast: string | undefined;

  switch (parsed.kind) {
    case "game_action": {
      nextState = stepGame(existing.state, parsed.action, rng);
      nextUiMode = "game";
      break;
    }
    case "ui_mode": {
      nextState = existing.state;
      nextUiMode = parsed.uiMode;
      break;
    }
    case "restart": {
      nextState = createInitialState(currentPrefs, 0, rng);
      nextUiMode = "game";
      break;
    }
    case "set_width": {
      nextPrefs = applyConfigChoice(currentPrefs, parsed);
      nextState = {
        ...existing.state,
        config: { ...nextPrefs },
      };
      nextUiMode = existing.uiMode === "calibrate" ? "game" : "settings";
      break;
    }
    case "set_theme": {
      nextPrefs = applyConfigChoice(currentPrefs, parsed);
      nextState = {
        ...existing.state,
        config: { ...nextPrefs },
      };
      nextUiMode = existing.uiMode === "game" ? "game" : "settings";
      break;
    }
    case "set_lang": {
      nextLang = parsed.lang;
      nextState = existing.state;
      nextUiMode = existing.uiMode === "game" ? "game" : "settings";
      toast = getUiLabels(nextLang).languageSavedToast;
      break;
    }
  }

  const formatted = formatForUiMode(nextState, nextUiMode, nextLang);
  const editRes = await deps.api.editMessageText({
    chat_id: cq.message.chat.id,
    message_id: cq.message.message_id,
    text: formatted.text,
    parse_mode: formatted.parse_mode,
    reply_markup: formatted.reply_markup,
  });

  if (!editRes.ok && editRes.rateLimited) {
    await deps.api.answerCallbackQuery({
      callback_query_id: cq.id,
      text: currentLabels.slowDownToast,
    });
    return;
  }

  if (editRes.ok) {
    await saveVersionedSession(deps.store, userId, {
      state: nextState,
      prefs: nextPrefs,
      uiMode: nextUiMode,
      lang: nextLang,
      channelVerified: true,
      activeChatId: cq.message.chat.id,
      activeMessageId: cq.message.message_id,
      updatedAt: now(),
    });
    await deps.api.answerCallbackQuery(
      toast !== undefined
        ? { callback_query_id: cq.id, text: toast }
        : { callback_query_id: cq.id },
    );
    return;
  }

  // Always answer callback query on non-429 failures so the Telegram spinner clears.
  await deps.api.answerCallbackQuery({
    callback_query_id: cq.id,
    text: currentLabels.updateFailedToast,
  });
}

/**
 * Processes an incoming Telegram webhook update (slash commands and inline keyboard callbacks).
 */
export async function handleTelegramUpdate(
  update: TelegramUpdate,
  deps: HandlerDeps,
): Promise<void> {
  const rng: RngFn = deps.rng ?? Math.random;
  const now: () => number = deps.now ?? Date.now;

  if (update.callback_query) {
    await handleCallbackQuery(update.callback_query, deps, rng, now);
    return;
  }

  if (update.message) {
    await handleCommandMessage(update.message, deps, rng, now);
  }
}
