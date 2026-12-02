import { renderFrame } from "../engine/renderer.js";
import {
  TOTAL_LEVELS,
  type GameState,
  type GameStatus,
  type RenderConfig,
  type WidthPreset,
} from "../engine/types.js";
import {
  escapeHtml,
  getChannelJoinText,
  getHelpText,
  getJoinChannelBtnLabel,
  getLanguagePromptText,
  getUiLabels,
  localizeLevelName,
  localizeLog,
  type BotLanguage,
} from "./i18n.js";

export { escapeHtml, type BotLanguage } from "./i18n.js";

const TELEGRAM_MAX_MESSAGE_LENGTH = 4096;
const WIDTH_OPTIONS: readonly WidthPreset[] = [20, 24, 28, 34];

/**
 * Telegram inline keyboard button structure (structurally compatible with Bot API types).
 */
export interface TgInlineButton {
  text: string;
  callback_data?: string;
  url?: string;
}

/**
 * Telegram inline keyboard markup structure (structurally compatible with Bot API types).
 */
export interface TgInlineKeyboard {
  inline_keyboard: TgInlineButton[][];
}

/**
 * Formatted HTML payload ready for Telegram `sendMessage` or `editMessageText`.
 */
export interface FormattedTelegramMessage {
  text: string;
  parse_mode: "HTML";
  reply_markup: TgInlineKeyboard;
}

function buildCalibrateRulerLines(): string[] {
  return WIDTH_OPTIONS.map((width, index) => {
    const prefix = `${index + 1}: ${width} [`;
    const suffix = "]";
    const fillCount = Math.max(0, width - prefix.length - suffix.length);
    return `${prefix}${"=".repeat(fillCount)}${suffix}`;
  });
}

function buildChannelUrl(channelHandle: string): string {
  const slug = channelHandle.trim().replace(/^@/, "");
  return `https://t.me/${slug || "Erfan_Builds"}`;
}

function formatBoundedHtmlText(rawText: string, maxEscapedLength: number): string {
  const singleLine = rawText.replace(/[\r\n]+/g, " ");
  const fullEscaped = escapeHtml(singleLine);
  if (fullEscaped.length <= maxEscapedLength) {
    return fullEscaped;
  }
  if (maxEscapedLength <= 0) {
    return "";
  }
  if (maxEscapedLength <= 3) {
    return ".".repeat(maxEscapedLength);
  }

  // Shrink unescaped text so truncation never splits an `&amp;` / `&lt;` / `&gt;` entity.
  let lo = 0;
  let hi = singleLine.length;
  while (lo < hi) {
    const mid = Math.ceil((lo + hi) / 2);
    const candidate = `${escapeHtml(singleLine.slice(0, mid))}...`;
    if (candidate.length <= maxEscapedLength) {
      lo = mid;
    } else {
      hi = mid - 1;
    }
  }
  return `${escapeHtml(singleLine.slice(0, lo))}...`;
}

/**
 * Builds the localized inline controller keyboard for active gameplay or end-of-run screens.
 */
export function buildGameKeyboard(
  status: GameStatus,
  lang: BotLanguage = "en",
): TgInlineKeyboard {
  const labels = getUiLabels(lang);

  if (status === "gameover" || status === "victory") {
    return {
      inline_keyboard: [
        [
          { text: labels.playAgainBtn, callback_data: "sys:new" },
          { text: labels.mapBtn, callback_data: "act:map" },
          { text: labels.menuBtn, callback_data: "act:menu" },
        ],
      ],
    };
  }

  return {
    inline_keyboard: [
      [
        { text: "↺", callback_data: "act:tl" },
        { text: "▲", callback_data: "act:f" },
        { text: "↻", callback_data: "act:tr" },
      ],
      [
        { text: "◀", callback_data: "act:sl" },
        { text: labels.shootBtn, callback_data: "act:sh" },
        { text: "▶", callback_data: "act:sr" },
      ],
      [
        { text: labels.mapBtn, callback_data: "act:map" },
        { text: "▼", callback_data: "act:b" },
        { text: labels.menuBtn, callback_data: "act:menu" },
      ],
    ],
  };
}

/**
 * Builds the localized settings keyboard highlighting active width, display mode, and language.
 */
export function buildSettingsKeyboard(
  config: RenderConfig,
  lang: BotLanguage = "en",
): TgInlineKeyboard {
  const labels = getUiLabels(lang);

  const widthRow: TgInlineButton[] = WIDTH_OPTIONS.map((width) => ({
    text: config.width === width ? `✓ ${width}` : `${width}`,
    callback_data: `cfg:w:${width}`,
  }));

  const themeRow: TgInlineButton[] = [
    {
      text:
        config.theme === "braille"
          ? `✓ ${labels.brailleTheme}`
          : labels.brailleTheme,
      callback_data: "cfg:theme:braille",
    },
    {
      text:
        config.theme === "ascii" ? `✓ ${labels.asciiTheme}` : labels.asciiTheme,
      callback_data: "cfg:theme:ascii",
    },
  ];

  const langRow: TgInlineButton[] = [
    {
      text: lang === "en" ? `✓ ${labels.langEnBtn}` : labels.langEnBtn,
      callback_data: "cfg:lang:en",
    },
    {
      text: lang === "fa" ? `✓ ${labels.langFaBtn}` : labels.langFaBtn,
      callback_data: "cfg:lang:fa",
    },
  ];

  return {
    inline_keyboard: [
      widthRow,
      themeRow,
      langRow,
      [
        { text: labels.calibrateBtn, callback_data: "act:cal" },
        { text: labels.restartBtn, callback_data: "sys:new" },
      ],
      [{ text: labels.backBtn, callback_data: "act:back" }],
    ],
  };
}

/**
 * Builds the localized calibration keyboard for choosing the widest non-wrapping preset.
 */
export function buildCalibrateKeyboard(
  lang: BotLanguage = "en",
): TgInlineKeyboard {
  const labels = getUiLabels(lang);
  const presetRow: TgInlineButton[] = WIDTH_OPTIONS.map((width, index) => ({
    text: `${index + 1}: ${width}`,
    callback_data: `cfg:w:${width}`,
  }));

  return {
    inline_keyboard: [
      presetRow,
      [{ text: labels.calibrateBackBtn, callback_data: "act:back" }],
    ],
  };
}

/**
 * Formats the main Telegram game message (localized HUD, `<pre>` viewport, localized log, controls).
 */
export function formatGameMessage(
  state: GameState,
  lang: BotLanguage = "en",
): FormattedTelegramMessage {
  const labels = getUiLabels(lang);
  const armor = state.player.armor ?? 0;
  const shells = state.player.shells ?? 0;
  const hudParts = [
    `❤️ ${labels.hpLabel} ${state.player.hp}/${state.player.maxHp}`,
    ...(armor > 0 ? [`🛡 ${armor}`] : []),
    `🔫 ${labels.ammoLabel} ${state.player.ammo}`,
    ...(shells > 0 ? [`💥 ${shells}`] : []),
    `💀 ${labels.killsLabel} ${state.totalKills}`,
    `🚪 ${labels.lvlLabel} ${state.levelIndex + 1}/${TOTAL_LEVELS}`,
  ];
  const hud = hudParts.join("  ");
  const preBlock = `<pre>${escapeHtml(renderFrame(state))}</pre>`;
  const prefix = `${hud}\n${preBlock}\n&gt; `;
  const maxLogLen = Math.max(0, TELEGRAM_MAX_MESSAGE_LENGTH - prefix.length);
  const localizedLog = localizeLog(state.log, lang);
  const escapedLog = formatBoundedHtmlText(localizedLog, maxLogLen);

  return {
    text: `${prefix}${escapedLog}`,
    parse_mode: "HTML",
    reply_markup: buildGameKeyboard(state.status, lang),
  };
}

/**
 * Formats the localized settings menu summarizing viewport dimensions, display mode, and run progress.
 */
export function formatSettingsMessage(
  state: GameState,
  lang: BotLanguage = "en",
): FormattedTelegramMessage {
  const labels = getUiLabels(lang);
  const themeLabel =
    state.config.theme === "braille" ? labels.brailleTheme : labels.asciiTheme;
  const armor = state.player.armor ?? 0;
  const shells = state.player.shells ?? 0;
  const statusParts = [
    `❤️ ${state.player.hp}/${state.player.maxHp}`,
    ...(armor > 0 ? [`🛡 ${armor}`] : []),
    `🔫 ${state.player.ammo}`,
    ...(shells > 0 ? [`💥 ${shells}`] : []),
    `💀 ${state.totalKills}`,
  ];

  const prefix = [
    `<b>${escapeHtml(labels.settingsTitle)}</b>`,
    "",
    `${escapeHtml(labels.widthLabel)}: <b>${state.config.width}x${state.config.height}</b>`,
    `${escapeHtml(labels.themeLabel)}: <b>${escapeHtml(themeLabel)}</b>`,
    `${escapeHtml(labels.langLabel)}: <b>${escapeHtml(labels.langDisplayName)}</b>`,
    `${escapeHtml(labels.lvlLabel)}: <b>${state.levelIndex + 1}/${TOTAL_LEVELS}</b> (`,
  ].join("\n");

  const suffix = [
    ")",
    `${escapeHtml(labels.statusLabel)}: ${statusParts.join("  ")}`,
    "",
    escapeHtml(labels.settingsPrompt),
  ].join("\n");

  const maxLevelLen = Math.max(
    0,
    TELEGRAM_MAX_MESSAGE_LENGTH - prefix.length - suffix.length,
  );
  const localizedName = localizeLevelName(state.levelName, lang);
  const levelName = formatBoundedHtmlText(localizedName, maxLevelLen);

  return {
    text: `${prefix}${levelName}${suffix}`,
    parse_mode: "HTML",
    reply_markup: buildSettingsKeyboard(state.config, lang),
  };
}

/**
 * Formats the localized `/calibrate` message with exact-width pure-ASCII ruler bars inside `<pre>`.
 */
export function formatCalibrateMessage(
  lang: BotLanguage = "en",
): FormattedTelegramMessage {
  const labels = getUiLabels(lang);
  const rulerText = buildCalibrateRulerLines().join("\n");
  const text = [
    `<b>${escapeHtml(labels.calibrateTitle)}</b>`,
    escapeHtml(labels.calibratePrompt),
    `<pre>${escapeHtml(rulerText)}</pre>`,
  ].join("\n");

  return {
    text,
    parse_mode: "HTML",
    reply_markup: buildCalibrateKeyboard(lang),
  };
}

/**
 * Formats the bilingual `/start` language onboarding prompt with English and Persian buttons.
 */
export function formatLanguagePromptMessage(): FormattedTelegramMessage {
  const enLabels = getUiLabels("en");
  const faLabels = getUiLabels("fa");

  return {
    text: getLanguagePromptText(),
    parse_mode: "HTML",
    reply_markup: {
      inline_keyboard: [
        [
          { text: enLabels.langEnBtn, callback_data: "lang:en" },
          { text: faLabels.langFaBtn, callback_data: "lang:fa" },
        ],
      ],
    },
  };
}

/**
 * Formats the channel membership gate prompt requiring subscription before gameplay.
 */
export function formatChannelJoinMessage(
  lang: BotLanguage = "en",
  channelHandle = "@Erfan_Builds",
): FormattedTelegramMessage {
  const labels = getUiLabels(lang);

  return {
    text: getChannelJoinText(lang, channelHandle),
    parse_mode: "HTML",
    reply_markup: {
      inline_keyboard: [
        [
          {
            text: getJoinChannelBtnLabel(lang, channelHandle),
            url: buildChannelUrl(channelHandle),
          },
        ],
        [{ text: labels.iveJoinedBtn, callback_data: "chk:join" }],
        [{ text: labels.changeLangBtn, callback_data: "act:lang" }],
      ],
    },
  };
}

/**
 * Formats the localized `/help` guide with bottom inline language-switch buttons.
 */
export function formatHelpMessage(
  lang: BotLanguage = "en",
): FormattedTelegramMessage {
  const labels = getUiLabels(lang);
  const text = getHelpText(lang);

  return {
    text:
      text.length <= TELEGRAM_MAX_MESSAGE_LENGTH
        ? text
        : text.slice(0, TELEGRAM_MAX_MESSAGE_LENGTH),
    parse_mode: "HTML",
    reply_markup: {
      inline_keyboard: [
        [
          {
            text: lang === "en" ? `✓ ${labels.langEnBtn}` : labels.langEnBtn,
            callback_data: "help:en",
          },
          {
            text: lang === "fa" ? `✓ ${labels.langFaBtn}` : labels.langFaBtn,
            callback_data: "help:fa",
          },
        ],
      ],
    },
  };
}
