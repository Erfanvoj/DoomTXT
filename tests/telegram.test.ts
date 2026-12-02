import { afterEach, describe, expect, it, vi } from "vitest";
import { createSeededRng } from "../src/engine/generator.js";
import { createInitialState } from "../src/engine/simulation.js";
import {
  DEFAULT_RENDER_CONFIG,
  MOVE_STEP,
  TOTAL_LEVELS,
  type GameState,
  type PlayerState,
  type TileType,
} from "../src/engine/types.js";
import workerDefault, { handleWorkerRequest, type Env } from "../src/index.js";
import { KVStore } from "../src/storage/kvStore.js";
import { MemoryStore } from "../src/storage/memoryStore.js";
import {
  CURRENT_SESSION_VERSION,
  getSessionKey,
} from "../src/storage/store.js";
import { REQUIRED_CHANNEL } from "../src/telegram/handler.js";
import {
  getChannelCheckErrorToast,
  getChannelNotJoinedToast,
  getChannelWelcomeToast,
  getUiLabels,
} from "../src/telegram/i18n.js";
import type { TelegramUpdate } from "../src/telegram/types.js";

interface RecordedTelegramCall {
  method: string;
  url: string;
  payload: Record<string, unknown>;
}

interface MockTelegramFetch {
  calls: RecordedTelegramCall[];
  fetchMock: ReturnType<typeof vi.fn<typeof fetch>>;
}

function createMockTelegramFetch(
  customHandler?: (
    method: string,
    payload: Record<string, unknown>,
    callIndex: number,
  ) => Response | undefined,
): MockTelegramFetch {
  const calls: RecordedTelegramCall[] = [];
  let nextMessageId = 100;

  const fetchMock = vi.fn<typeof fetch>(async (input, init) => {
    const url = typeof input === "string" ? input : input.toString();
    const method = url.slice(url.lastIndexOf("/") + 1);
    const bodyText = typeof init?.body === "string" ? init.body : "{}";
    const payload = JSON.parse(bodyText) as Record<string, unknown>;
    const callIndex = calls.length;
    calls.push({ method, url, payload });

    const custom = customHandler?.(method, payload, callIndex);
    if (custom) {
      return custom;
    }

    if (method === "getChatMember") {
      return new Response(
        JSON.stringify({
          ok: true,
          result: {
            status: "member",
            user: { id: Number(payload.user_id ?? 0) },
          },
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      );
    }

    if (method === "sendMessage") {
      nextMessageId += 1;
      const chatId = payload.chat_id ?? 555;
      return new Response(
        JSON.stringify({
          ok: true,
          result: {
            message_id: nextMessageId,
            chat: { id: chatId, type: "private" },
            text: payload.text,
          },
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      );
    }

    if (method === "editMessageText") {
      const chatId = payload.chat_id ?? 555;
      const messageId = payload.message_id ?? 101;
      return new Response(
        JSON.stringify({
          ok: true,
          result: {
            message_id: messageId,
            chat: { id: chatId, type: "private" },
            text: payload.text,
          },
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      );
    }

    return new Response(JSON.stringify({ ok: true, result: true }), {
      status: 200,
      headers: { "Content-Type": "application/json" },
    });
  });

  return { calls, fetchMock };
}

function makeEnv(overrides: Partial<Env> = {}): Env {
  return {
    GAME_KV: {} as KVNamespace,
    BOT_TOKEN: "test-bot-token",
    WEBHOOK_SECRET: "super-secret-token",
    ...overrides,
  };
}

function makeWebhookRequest(
  body: unknown,
  options: { secret?: string; rawBody?: string } = {},
): Request {
  const headers: Record<string, string> = {
    "Content-Type": "application/json",
  };
  if (options.secret !== undefined) {
    headers["X-Telegram-Bot-Api-Secret-Token"] = options.secret;
  }
  return new Request("https://doom-tg.example.com/webhook", {
    method: "POST",
    headers,
    body: options.rawBody ?? JSON.stringify(body),
  });
}

function makeCommandUpdate(
  text: string,
  userId = 777,
  chatId = 555,
  updateId = 1,
): TelegramUpdate {
  return {
    update_id: updateId,
    message: {
      message_id: 10 + updateId,
      chat: { id: chatId, type: "private" },
      from: { id: userId, first_name: "DoomGuy" },
      text,
    },
  };
}

function makeCallbackUpdate(
  data: string | undefined,
  options: {
    userId?: number;
    chatId?: number;
    messageId?: number;
    callbackId?: string;
    omitMessage?: boolean;
    updateId?: number;
  } = {},
): TelegramUpdate {
  const userId = options.userId ?? 777;
  const chatId = options.chatId ?? 555;
  const messageId = options.messageId ?? 101;
  return {
    update_id: options.updateId ?? 2,
    callback_query: {
      id: options.callbackId ?? "cq-1",
      from: { id: userId, first_name: "DoomGuy" },
      ...(options.omitMessage
        ? {}
        : {
            message: {
              message_id: messageId,
              chat: { id: chatId, type: "private" },
            },
          }),
      ...(data !== undefined ? { data } : {}),
    },
  };
}

async function startVerifiedUser(
  env: Env,
  store: MemoryStore,
  userId: number,
  chatId: number,
  lang: "en" | "fa" = "en",
  rng: () => number = () => 0,
): Promise<void> {
  await handleWorkerRequest(
    makeWebhookRequest(makeCommandUpdate("/start", userId, chatId), {
      secret: env.WEBHOOK_SECRET,
    }),
    env,
    { store, rng },
  );
  await handleWorkerRequest(
    makeWebhookRequest(
      makeCallbackUpdate(`lang:${lang}`, {
        userId,
        chatId,
        messageId: 101,
        callbackId: `cb-init-${lang}`,
      }),
      { secret: env.WEBHOOK_SECRET },
    ),
    env,
    { store, rng },
  );
}

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

function makePlayerFixture(overrides: Partial<PlayerState> = {}): PlayerState {
  return {
    x: 1.5,
    y: 2.5,
    angle: 0,
    hp: 100,
    maxHp: 100,
    ammo: 16,
    armor: 0,
    maxArmor: 50,
    shells: 0,
    ...overrides,
  };
}

function makeGameStateFixture(overrides: Partial<GameState> = {}): GameState {
  const grid: TileType[][] = [
    [1, 1, 1, 1, 1, 1, 1],
    [1, 0, 0, 0, 0, 0, 1],
    [1, 0, 0, 0, 0, 2, 1],
    [1, 0, 0, 0, 0, 0, 1],
    [1, 1, 1, 1, 1, 1, 1],
  ];

  return {
    levelIndex: 0,
    levelName: "Entry Airlock",
    grid,
    player: makePlayerFixture(),
    enemies: [],
    pickups: [],
    barrels: [],
    status: "playing",
    turn: 0,
    lastAction: null,
    muzzleFlash: false,
    showMap: false,
    log: "Entered Level 1: Entry Airlock.",
    totalKills: 0,
    config: { ...DEFAULT_RENDER_CONFIG },
    ...overrides,
  };
}

describe("Worker HTTP routing and security", () => {
  it("serves GET /health with 200 JSON and delegates default fetch export", async () => {
    const env = makeEnv();
    const res = await workerDefault.fetch(
      new Request("https://doom-tg.example.com/health", { method: "GET" }),
      env,
    );
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true, service: "doom-tg" });
  });

  it("returns 404 for unknown routes and methods", async () => {
    const env = makeEnv();
    const unknownPath = await handleWorkerRequest(
      new Request("https://doom-tg.example.com/nope", { method: "GET" }),
      env,
    );
    expect(unknownPath.status).toBe(404);

    const wrongMethod = await handleWorkerRequest(
      new Request("https://doom-tg.example.com/webhook", { method: "GET" }),
      env,
    );
    expect(wrongMethod.status).toBe(404);
  });

  it("enforces X-Telegram-Bot-Api-Secret-Token when WEBHOOK_SECRET is configured", async () => {
    const mock = createMockTelegramFetch();
    vi.stubGlobal("fetch", mock.fetchMock);
    const store = new MemoryStore();
    const env = makeEnv({ WEBHOOK_SECRET: "expected-secret" });

    const missingHeader = await handleWorkerRequest(
      makeWebhookRequest(makeCommandUpdate("/start")),
      env,
      { store },
    );
    expect(missingHeader.status).toBe(401);
    expect(await missingHeader.json()).toEqual({
      ok: false,
      error: "Unauthorized",
    });
    expect(mock.calls).toHaveLength(0);

    const wrongHeader = await handleWorkerRequest(
      makeWebhookRequest(makeCommandUpdate("/start"), { secret: "wrong" }),
      env,
      { store },
    );
    expect(wrongHeader.status).toBe(401);
    expect(mock.calls).toHaveLength(0);

    const validHeader = await handleWorkerRequest(
      makeWebhookRequest(makeCommandUpdate("/start"), {
        secret: "expected-secret",
      }),
      env,
      { store },
    );
    expect(validHeader.status).toBe(200);
    expect(await validHeader.json()).toEqual({ ok: true });
    expect(mock.calls).toHaveLength(1);
    expect(mock.calls[0]?.method).toBe("sendMessage");
  });

  it("returns 400 on malformed JSON or non-object webhook body", async () => {
    const env = makeEnv({ WEBHOOK_SECRET: undefined });
    const store = new MemoryStore();

    const invalidJson = await handleWorkerRequest(
      makeWebhookRequest(null, { rawBody: "{not-valid-json" }),
      env,
      { store },
    );
    expect(invalidJson.status).toBe(400);

    const arrayBody = await handleWorkerRequest(
      makeWebhookRequest([1, 2, 3]),
      env,
      { store },
    );
    expect(arrayBody.status).toBe(400);
  });

  it("allows webhook without secret when WEBHOOK_SECRET is omitted and uses KVStore by default", async () => {
    const mock = createMockTelegramFetch();
    vi.stubGlobal("fetch", mock.fetchMock);
    const kvBacking = new Map<string, string>();
    const kv = {
      get: vi.fn(async (k: string) => kvBacking.get(k) ?? null),
      put: vi.fn(async (k: string, v: string) => {
        kvBacking.set(k, v);
      }),
      delete: vi.fn(async (k: string) => {
        kvBacking.delete(k);
      }),
    } as unknown as KVNamespace;
    const env = makeEnv({ GAME_KV: kv, WEBHOOK_SECRET: "" });

    const res = await handleWorkerRequest(
      makeWebhookRequest(makeCommandUpdate("/start", 313, 919)),
      env,
    );
    expect(res.status).toBe(200);
    expect(mock.calls).toHaveLength(1);
    expect(mock.calls[0]?.method).toBe("sendMessage");
    expect(kvBacking.has("doom:user:313")).toBe(true);
  });
});

describe("Onboarding, EN/FA language picker, @Erfan_Builds channel gate, and /help", () => {
  it("shows bilingual language picker on /start and skips join gate when already joined", async () => {
    const mock = createMockTelegramFetch();
    vi.stubGlobal("fetch", mock.fetchMock);
    const store = new MemoryStore();
    const env = makeEnv({ WEBHOOK_SECRET: "secret" });

    // 1. /start@doom_tg_bot -> bilingual language onboarding
    const startRes = await handleWorkerRequest(
      makeWebhookRequest(makeCommandUpdate("/start@doom_tg_bot", 42, 9001), {
        secret: "secret",
      }),
      env,
      { store, now: () => 1700000000000 },
    );
    expect(startRes.status).toBe(200);
    expect(mock.calls).toHaveLength(1);
    expect(mock.calls[0]?.method).toBe("sendMessage");
    expect(String(mock.calls[0]?.payload.text)).toContain("Welcome to DOOM-TG");
    expect(String(mock.calls[0]?.payload.text)).toContain("به DOOM-TG خوش آمدید");
    const startMarkup = mock.calls[0]?.payload.reply_markup as {
      inline_keyboard: Array<Array<{ callback_data?: string }>>;
    };
    expect(startMarkup.inline_keyboard[0]?.map((b) => b.callback_data)).toEqual([
      "lang:en",
      "lang:fa",
    ]);

    let session = await store.getSession("42");
    expect(session?.lang).toBeUndefined();
    expect(session?.channelVerified).toBe(false);

    // 2. Tap lang:en when already a member -> checks getChatMember and launches English game immediately
    mock.calls.length = 0;
    const pickEnRes = await handleWorkerRequest(
      makeWebhookRequest(
        makeCallbackUpdate("lang:en", {
          userId: 42,
          chatId: 9001,
          messageId: 101,
          callbackId: "cb-en",
        }),
        { secret: "secret" },
      ),
      env,
      { store, now: () => 1700000001000 },
    );
    expect(pickEnRes.status).toBe(200);
    expect(mock.calls.map((c) => c.method)).toEqual([
      "getChatMember",
      "editMessageText",
      "answerCallbackQuery",
    ]);
    expect(mock.calls[0]?.payload).toEqual({
      chat_id: REQUIRED_CHANNEL,
      user_id: 42,
    });
    expect(String(mock.calls[1]?.payload.text)).toContain("<pre>");
    expect(String(mock.calls[1]?.payload.text)).toContain("HP 100/100");
    expect(String(mock.calls[1]?.payload.text)).toContain(`Lvl 1/${TOTAL_LEVELS}`);
    expect(String(mock.calls[1]?.payload.text)).toMatch(/[\u2800-\u28FF]/);
    expect(mock.calls[2]?.payload).toEqual({
      callback_query_id: "cb-en",
      text: getChannelWelcomeToast("en"),
    });

    session = await store.getSession("42");
    expect(TOTAL_LEVELS).toBe(10);
    expect(session?.sessionVersion).toBe(CURRENT_SESSION_VERSION);
    expect(session?.lang).toBe("en");
    expect(session?.channelVerified).toBe(true);
    expect(session?.uiMode).toBe("game");
    expect(session?.prefs.theme).toBe("braille");
    expect(session?.state.config.theme).toBe("braille");
    expect(session?.state.player.armor).toBe(0);
    expect(session?.state.player.maxArmor).toBe(50);
    expect(session?.state.player.shells).toBe(0);
    expect(Array.isArray(session?.state.barrels)).toBe(true);
  });

  it("enforces @Erfan_Builds join gate for Persian onboarding and blocks gameplay until verified", async () => {
    let isMember = false;
    const mock = createMockTelegramFetch((method) => {
      if (method === "getChatMember") {
        return new Response(
          JSON.stringify({
            ok: true,
            result: {
              status: isMember ? "member" : "left",
              user: { id: 50 },
            },
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      return undefined;
    });
    vi.stubGlobal("fetch", mock.fetchMock);
    const store = new MemoryStore();
    const env = makeEnv({ WEBHOOK_SECRET: "secret" });

    // 1. /start
    await handleWorkerRequest(
      makeWebhookRequest(makeCommandUpdate("/start", 50, 950), {
        secret: "secret",
      }),
      env,
      { store },
    );

    // 2. Pick Persian (lang:fa) while NOT joined -> shows Persian join gate with @Erfan_Builds URL & chk:join
    mock.calls.length = 0;
    await handleWorkerRequest(
      makeWebhookRequest(
        makeCallbackUpdate("lang:fa", {
          userId: 50,
          chatId: 950,
          messageId: 101,
          callbackId: "cb-fa",
        }),
        { secret: "secret" },
      ),
      env,
      { store },
    );
    expect(mock.calls.map((c) => c.method)).toEqual([
      "getChatMember",
      "editMessageText",
      "answerCallbackQuery",
    ]);
    expect(String(mock.calls[1]?.payload.text)).toContain("@Erfan_Builds");
    expect(String(mock.calls[1]?.payload.text)).toContain("عضویت در کانال الزامی است");
    const joinMarkup = mock.calls[1]?.payload.reply_markup as {
      inline_keyboard: Array<Array<{ url?: string; callback_data?: string }>>;
    };
    expect(joinMarkup.inline_keyboard[0]?.[0]?.url).toBe(
      "https://t.me/Erfan_Builds",
    );
    expect(joinMarkup.inline_keyboard[1]?.[0]?.callback_data).toBe("chk:join");
    expect(joinMarkup.inline_keyboard[2]?.[0]?.callback_data).toBe("act:lang");
    expect(mock.calls[2]?.payload).toEqual({
      callback_query_id: "cb-fa",
      text: getUiLabels("fa").languageSavedToast,
    });

    // 3. Trying gameplay button act:f while unverified -> blocked and re-prompts join gate
    mock.calls.length = 0;
    await handleWorkerRequest(
      makeWebhookRequest(
        makeCallbackUpdate("act:f", {
          userId: 50,
          chatId: 950,
          messageId: 101,
          callbackId: "cb-block",
        }),
        { secret: "secret" },
      ),
      env,
      { store },
    );
    expect(mock.calls.map((c) => c.method)).toEqual([
      "editMessageText",
      "answerCallbackQuery",
    ]);
    expect(mock.calls[1]?.payload.text).toBe(getChannelNotJoinedToast("fa"));
    expect((await store.getSession("50"))?.state.turn).toBe(0);

    // 4. Tap chk:join while still not joined -> alert toast, stays unverified
    mock.calls.length = 0;
    await handleWorkerRequest(
      makeWebhookRequest(
        makeCallbackUpdate("chk:join", {
          userId: 50,
          chatId: 950,
          messageId: 101,
          callbackId: "cb-chk-fail",
        }),
        { secret: "secret" },
      ),
      env,
      { store },
    );
    expect(mock.calls.map((c) => c.method)).toEqual([
      "getChatMember",
      "answerCallbackQuery",
    ]);
    expect(mock.calls[1]?.payload).toEqual({
      callback_query_id: "cb-chk-fail",
      text: getChannelNotJoinedToast("fa"),
      show_alert: true,
    });
    expect((await store.getSession("50"))?.channelVerified).toBe(false);

    // 5. User joins @Erfan_Builds, taps chk:join -> launches Persian game!
    isMember = true;
    mock.calls.length = 0;
    await handleWorkerRequest(
      makeWebhookRequest(
        makeCallbackUpdate("chk:join", {
          userId: 50,
          chatId: 950,
          messageId: 101,
          callbackId: "cb-chk-ok",
        }),
        { secret: "secret" },
      ),
      env,
      { store },
    );
    expect(mock.calls.map((c) => c.method)).toEqual([
      "getChatMember",
      "editMessageText",
      "answerCallbackQuery",
    ]);
    expect(String(mock.calls[1]?.payload.text)).toContain("❤️ جان 100/100");
    expect(String(mock.calls[1]?.payload.text)).toContain("وارد مرحله 1 شدید");
    expect(mock.calls[2]?.payload).toEqual({
      callback_query_id: "cb-chk-ok",
      text: getChannelWelcomeToast("fa"),
    });
    expect((await store.getSession("50"))?.channelVerified).toBe(true);
    expect((await store.getSession("50"))?.lang).toBe("fa");

    // 6. Tapping act:lang re-opens language prompt cleanly
    mock.calls.length = 0;
    await handleWorkerRequest(
      makeWebhookRequest(
        makeCallbackUpdate("act:lang", {
          userId: 50,
          chatId: 950,
          messageId: 101,
          callbackId: "cb-act-lang",
        }),
        { secret: "secret" },
      ),
      env,
      { store },
    );
    expect(mock.calls.map((c) => c.method)).toEqual([
      "editMessageText",
      "answerCallbackQuery",
    ]);
    expect(String(mock.calls[0]?.payload.text)).toContain("Welcome to DOOM-TG");
  });

  it("handles getChatMember API errors gracefully with alert toast", async () => {
    const mock = createMockTelegramFetch((method) => {
      if (method === "getChatMember") {
        return new Response(
          JSON.stringify({
            ok: false,
            error_code: 400,
            description: "Bad Request: chat not found",
          }),
          { status: 400, headers: { "Content-Type": "application/json" } },
        );
      }
      return undefined;
    });
    vi.stubGlobal("fetch", mock.fetchMock);
    const store = new MemoryStore();
    const env = makeEnv({ WEBHOOK_SECRET: "secret" });

    await handleWorkerRequest(
      makeWebhookRequest(makeCommandUpdate("/start", 51, 951), {
        secret: "secret",
      }),
      env,
      { store },
    );

    mock.calls.length = 0;
    await handleWorkerRequest(
      makeWebhookRequest(
        makeCallbackUpdate("lang:en", {
          userId: 51,
          chatId: 951,
          messageId: 101,
          callbackId: "cb-err",
        }),
        { secret: "secret" },
      ),
      env,
      { store },
    );
    expect(mock.calls.map((c) => c.method)).toEqual([
      "getChatMember",
      "editMessageText",
      "answerCallbackQuery",
    ]);
    expect(mock.calls[2]?.payload).toEqual({
      callback_query_id: "cb-err",
      text: getChannelCheckErrorToast("en"),
      show_alert: true,
    });
    expect((await store.getSession("51"))?.channelVerified).toBe(false);
    expect((await store.getSession("51"))?.lang).toBe("en");
  });

  it("serves /help anytime and toggles help:fa / help:en in place", async () => {
    const mock = createMockTelegramFetch();
    vi.stubGlobal("fetch", mock.fetchMock);
    const store = new MemoryStore();
    const env = makeEnv({ WEBHOOK_SECRET: "secret" });

    // /help before onboarding works in English
    const helpRes = await handleWorkerRequest(
      makeWebhookRequest(makeCommandUpdate("/help@doom_tg_bot", 60, 960), {
        secret: "secret",
      }),
      env,
      { store },
    );
    expect(helpRes.status).toBe(200);
    expect(mock.calls).toHaveLength(1);
    expect(mock.calls[0]?.method).toBe("sendMessage");
    expect(String(mock.calls[0]?.payload.text)).toContain("DOOM-TG Field Manual");

    // Toggle help:fa in place
    mock.calls.length = 0;
    await handleWorkerRequest(
      makeWebhookRequest(
        makeCallbackUpdate("help:fa", {
          userId: 60,
          chatId: 960,
          messageId: 101,
          callbackId: "cb-help-fa",
        }),
        { secret: "secret" },
      ),
      env,
      { store },
    );
    expect(mock.calls.map((c) => c.method)).toEqual([
      "editMessageText",
      "answerCallbackQuery",
    ]);
    expect(String(mock.calls[0]?.payload.text)).toContain("راهنمای کامل DOOM-TG");
    expect(mock.calls[1]?.payload).toEqual({
      callback_query_id: "cb-help-fa",
      text: getUiLabels("fa").languageSavedToast,
    });

    // If user already has an active verified session, help:fa also persists session.lang
    await startVerifiedUser(env, store, 61, 961, "en");
    mock.calls.length = 0;
    await handleWorkerRequest(
      makeWebhookRequest(
        makeCallbackUpdate("help:fa", {
          userId: 61,
          chatId: 961,
          messageId: 200,
          callbackId: "cb-help-persist",
        }),
        { secret: "secret" },
      ),
      env,
      { store },
    );
    expect((await store.getSession("61"))?.lang).toBe("fa");

    // Toggle back help:en
    await handleWorkerRequest(
      makeWebhookRequest(
        makeCallbackUpdate("help:en", {
          userId: 61,
          chatId: 961,
          messageId: 200,
          callbackId: "cb-help-en",
        }),
        { secret: "secret" },
      ),
      env,
      { store },
    );
    expect((await store.getSession("61"))?.lang).toBe("en");
  });
});

describe("Commands (/calibrate, /reset), gameplay callbacks, settings, and turn-based AI", () => {
  it("handles /calibrate, transitions to game on width pick, and preserves prefs & lang on /reset", async () => {
    const mock = createMockTelegramFetch();
    vi.stubGlobal("fetch", mock.fetchMock);
    const store = new MemoryStore();
    const env = makeEnv({ WEBHOOK_SECRET: "secret" });

    // Start verified user in English
    await startVerifiedUser(env, store, 88, 300, "en");
    mock.calls.length = 0;

    // 1. User runs /calibrate@doom_tg_bot
    const calRes = await handleWorkerRequest(
      makeWebhookRequest(makeCommandUpdate("/calibrate@doom_tg_bot", 88, 300), {
        secret: "secret",
      }),
      env,
      { store },
    );
    expect(calRes.status).toBe(200);
    expect(mock.calls[0]?.method).toBe("sendMessage");
    expect(String(mock.calls[0]?.payload.text)).toContain("Viewport Calibration");
    expect((await store.getSession("88"))?.uiMode).toBe("calibrate");

    // 2. Tap width 28 -> switches to game with 28x15 and braille default
    mock.calls.length = 0;
    await handleWorkerRequest(
      makeWebhookRequest(
        makeCallbackUpdate("cfg:w:28", {
          userId: 88,
          chatId: 300,
          messageId: 102,
          callbackId: "cq-cal",
        }),
        { secret: "secret" },
      ),
      env,
      { store },
    );
    expect(mock.calls[0]?.method).toBe("editMessageText");
    expect(mock.calls[1]?.method).toBe("answerCallbackQuery");
    expect(mock.calls[1]?.payload).toEqual({ callback_query_id: "cq-cal" });

    let session = await store.getSession("88");
    expect(session?.uiMode).toBe("game");
    expect(session?.prefs).toEqual({
      width: 28,
      height: 15,
      theme: "braille",
    });

    // 3. Advance once, then /reset -> fresh Level 1 preserving 28x15 and lang
    await handleWorkerRequest(
      makeWebhookRequest(
        makeCallbackUpdate("act:f", {
          userId: 88,
          chatId: 300,
          messageId: 102,
          callbackId: "cq-move",
        }),
        { secret: "secret" },
      ),
      env,
      { store },
    );
    expect((await store.getSession("88"))?.state.turn).toBe(1);

    mock.calls.length = 0;
    await handleWorkerRequest(
      makeWebhookRequest(makeCommandUpdate("/reset", 88, 300, 99), {
        secret: "secret",
      }),
      env,
      { store },
    );
    expect(mock.calls[0]?.method).toBe("sendMessage");
    session = await store.getSession("88");
    expect(session?.state.turn).toBe(0);
    expect(session?.state.player.hp).toBe(100);
    expect(session?.lang).toBe("en");
    expect(session?.prefs).toEqual({
      width: 28,
      height: 15,
      theme: "braille",
    });
    expect(session?.activeMessageId).toBe(103);
  });

  it("routes act:f, act:sh, act:map, act:menu, cfg:w:28, cfg:theme:ascii/braille, cfg:lang:fa, and sys:new", async () => {
    const mock = createMockTelegramFetch();
    vi.stubGlobal("fetch", mock.fetchMock);
    const store = new MemoryStore();
    const env = makeEnv({ WEBHOOK_SECRET: "secret" });
    const deterministicRng = () => 0;

    await startVerifiedUser(env, store, 10, 500, "en", deterministicRng);
    const initialSession = await store.getSession("10");
    const startX = initialSession!.state.player.x;
    const startY = initialSession!.state.player.y;
    const startAngle = initialSession!.state.player.angle;
    mock.calls.length = 0;

    // 1. Move forward (act:f): turn 0 -> 1, advances by MOVE_STEP along facing angle
    await handleWorkerRequest(
      makeWebhookRequest(
        makeCallbackUpdate("act:f", {
          userId: 10,
          chatId: 500,
          messageId: 101,
          callbackId: "cb-f",
        }),
        { secret: "secret" },
      ),
      env,
      { store, rng: deterministicRng },
    );
    expect(mock.calls.map((c) => c.method)).toEqual([
      "editMessageText",
      "answerCallbackQuery",
    ]);
    let session = await store.getSession("10");
    expect(session?.state.turn).toBe(1);
    expect(session?.state.player.x).toBeCloseTo(
      startX + Math.cos(startAngle) * MOVE_STEP,
      6,
    );
    expect(session?.state.player.y).toBeCloseTo(
      startY + Math.sin(startAngle) * MOVE_STEP,
      6,
    );
    const enemyBeforeMap = session?.state.enemies.map((e) => ({ ...e }));

    // 2. Toggle map (act:map): MUST NOT advance turn or trigger enemy AI
    mock.calls.length = 0;
    await handleWorkerRequest(
      makeWebhookRequest(
        makeCallbackUpdate("act:map", {
          userId: 10,
          chatId: 500,
          messageId: 101,
          callbackId: "cb-map",
        }),
        { secret: "secret" },
      ),
      env,
      { store, rng: deterministicRng },
    );
    session = await store.getSession("10");
    expect(session?.state.showMap).toBe(true);
    expect(session?.state.turn).toBe(1);
    expect(session?.state.enemies).toEqual(enemyBeforeMap);

    // 3. Shoot (act:sh): consumes 1 ammo and triggers 1-tick muzzle flash
    mock.calls.length = 0;
    await handleWorkerRequest(
      makeWebhookRequest(
        makeCallbackUpdate("act:sh", {
          userId: 10,
          chatId: 500,
          messageId: 101,
          callbackId: "cb-sh",
        }),
        { secret: "secret" },
      ),
      env,
      { store, rng: deterministicRng },
    );
    session = await store.getSession("10");
    expect(session?.state.turn).toBe(2);
    expect(session?.state.player.ammo).toBe(15);
    expect(session?.state.muzzleFlash).toBe(true);

    // 4. Open menu (act:menu): MUST NOT advance turn or AI
    const snapshotBeforeMenu = JSON.stringify(session?.state);
    mock.calls.length = 0;
    await handleWorkerRequest(
      makeWebhookRequest(
        makeCallbackUpdate("act:menu", {
          userId: 10,
          chatId: 500,
          messageId: 101,
          callbackId: "cb-menu",
        }),
        { secret: "secret" },
      ),
      env,
      { store, rng: deterministicRng },
    );
    expect(String(mock.calls[0]?.payload.text)).toContain("DOOM-TG Settings");
    session = await store.getSession("10");
    expect(session?.uiMode).toBe("settings");
    expect(JSON.stringify(session?.state)).toBe(snapshotBeforeMenu);

    // 5. Change width to 28 (cfg:w:28) -> stays in settings, no enemy turn
    await handleWorkerRequest(
      makeWebhookRequest(
        makeCallbackUpdate("cfg:w:28", {
          userId: 10,
          chatId: 500,
          messageId: 101,
          callbackId: "cb-w28",
        }),
        { secret: "secret" },
      ),
      env,
      { store, rng: deterministicRng },
    );
    session = await store.getSession("10");
    expect(session?.uiMode).toBe("settings");
    expect(session?.prefs).toEqual({
      width: 28,
      height: 15,
      theme: "braille",
    });
    expect(session?.state.turn).toBe(2);

    // 6. Change theme to ascii (cfg:theme:ascii), then braille (cfg:theme:braille), then back to ascii
    await handleWorkerRequest(
      makeWebhookRequest(
        makeCallbackUpdate("cfg:theme:ascii", {
          userId: 10,
          chatId: 500,
          messageId: 101,
          callbackId: "cb-ascii",
        }),
        { secret: "secret" },
      ),
      env,
      { store, rng: deterministicRng },
    );
    expect((await store.getSession("10"))?.prefs.theme).toBe("ascii");

    await handleWorkerRequest(
      makeWebhookRequest(
        makeCallbackUpdate("cfg:theme:braille", {
          userId: 10,
          chatId: 500,
          messageId: 101,
          callbackId: "cb-braille",
        }),
        { secret: "secret" },
      ),
      env,
      { store, rng: deterministicRng },
    );
    expect((await store.getSession("10"))?.prefs.theme).toBe("braille");

    // 7. Switch language inside settings (cfg:lang:fa -> cfg:lang:en)
    mock.calls.length = 0;
    await handleWorkerRequest(
      makeWebhookRequest(
        makeCallbackUpdate("cfg:lang:fa", {
          userId: 10,
          chatId: 500,
          messageId: 101,
          callbackId: "cb-lang-fa",
        }),
        { secret: "secret" },
      ),
      env,
      { store, rng: deterministicRng },
    );
    expect(String(mock.calls[0]?.payload.text)).toContain("تنظیمات DOOM-TG");
    expect(mock.calls[1]?.payload.text).toBe(getUiLabels("fa").languageSavedToast);
    expect((await store.getSession("10"))?.lang).toBe("fa");

    await handleWorkerRequest(
      makeWebhookRequest(
        makeCallbackUpdate("cfg:lang:en", {
          userId: 10,
          chatId: 500,
          messageId: 101,
          callbackId: "cb-lang-en",
        }),
        { secret: "secret" },
      ),
      env,
      { store, rng: deterministicRng },
    );
    expect((await store.getSession("10"))?.lang).toBe("en");

    // 8. Switch to ascii, back to game (act:back), and verify remaining movements + sys:new
    await handleWorkerRequest(
      makeWebhookRequest(
        makeCallbackUpdate("cfg:theme:ascii", {
          userId: 10,
          chatId: 500,
          messageId: 101,
          callbackId: "cb-ascii-2",
        }),
        { secret: "secret" },
      ),
      env,
      { store, rng: deterministicRng },
    );
    await handleWorkerRequest(
      makeWebhookRequest(
        makeCallbackUpdate("act:back", {
          userId: 10,
          chatId: 500,
          messageId: 101,
          callbackId: "cb-back",
        }),
        { secret: "secret" },
      ),
      env,
      { store, rng: deterministicRng },
    );
    expect((await store.getSession("10"))?.uiMode).toBe("game");

    for (const act of ["act:tl", "act:tr", "act:sl", "act:sr", "act:b"] as const) {
      await handleWorkerRequest(
        makeWebhookRequest(
          makeCallbackUpdate(act, {
            userId: 10,
            chatId: 500,
            messageId: 101,
            callbackId: `cb-${act}`,
          }),
          { secret: "secret" },
        ),
        env,
        { store, rng: deterministicRng },
      );
    }
    expect((await store.getSession("10"))?.state.turn).toBe(7);

    // sys:new resets run while preserving 28x15 + ascii
    await handleWorkerRequest(
      makeWebhookRequest(
        makeCallbackUpdate("sys:new", {
          userId: 10,
          chatId: 500,
          messageId: 101,
          callbackId: "cb-new",
        }),
        { secret: "secret" },
      ),
      env,
      { store, rng: deterministicRng },
    );
    session = await store.getSession("10");
    expect(session?.uiMode).toBe("game");
    expect(session?.state.turn).toBe(0);
    expect(session?.state.totalKills).toBe(0);
    expect(session?.state.player.ammo).toBe(16);
    expect(session?.state.config).toEqual({
      width: 28,
      height: 15,
      theme: "ascii",
    });
  });
});

describe("Telegram guardrails: expired sessions, missing message, 400 not modified, 429 rate limit", () => {
  it("prompts language onboarding on expired/missing session and always calls answerCallbackQuery", async () => {
    const mock = createMockTelegramFetch();
    vi.stubGlobal("fetch", mock.fetchMock);
    const store = new MemoryStore();
    const env = makeEnv({ WEBHOOK_SECRET: "secret" });

    const res = await handleWorkerRequest(
      makeWebhookRequest(
        makeCallbackUpdate("act:f", {
          userId: 999,
          chatId: 800,
          messageId: 404,
          callbackId: "cb-expired",
        }),
        { secret: "secret" },
      ),
      env,
      { store },
    );

    expect(res.status).toBe(200);
    expect(mock.calls.map((c) => c.method)).toEqual([
      "editMessageText",
      "answerCallbackQuery",
    ]);
    expect(String(mock.calls[0]?.payload.text)).toContain("Welcome to DOOM-TG");
    expect(mock.calls[1]?.payload).toEqual({
      callback_query_id: "cb-expired",
      text: getUiLabels("en").sessionExpiredToast,
    });

    const pending = await store.getSession("999");
    expect(pending).not.toBeNull();
    expect(pending?.channelVerified).toBe(false);
    expect(pending?.lang).toBeUndefined();
  });

  it("answers callback query when cq.message is missing or callback_data is unknown", async () => {
    const mock = createMockTelegramFetch();
    vi.stubGlobal("fetch", mock.fetchMock);
    const store = new MemoryStore();
    const env = makeEnv({ WEBHOOK_SECRET: "secret" });

    const missingMsgRes = await handleWorkerRequest(
      makeWebhookRequest(
        makeCallbackUpdate("act:f", {
          omitMessage: true,
          callbackId: "cb-no-msg",
        }),
        { secret: "secret" },
      ),
      env,
      { store },
    );
    expect(missingMsgRes.status).toBe(200);
    expect(mock.calls).toHaveLength(1);
    expect(mock.calls[0]?.method).toBe("answerCallbackQuery");
    expect(mock.calls[0]?.payload).toEqual({
      callback_query_id: "cb-no-msg",
      text: "Message unavailable. Send /start.",
    });

    mock.calls.length = 0;
    const unknownDataRes = await handleWorkerRequest(
      makeWebhookRequest(
        makeCallbackUpdate("unknown:cmd", { callbackId: "cb-unknown" }),
        { secret: "secret" },
      ),
      env,
      { store },
    );
    expect(unknownDataRes.status).toBe(200);
    expect(mock.calls).toHaveLength(1);
    expect(mock.calls[0]?.method).toBe("answerCallbackQuery");
    expect(mock.calls[0]?.payload).toEqual({
      callback_query_id: "cb-unknown",
      text: "Unknown action",
    });
  });

  it("swallows 400 Bad Request: message is not modified, answers callback query, and returns 200", async () => {
    const mock = createMockTelegramFetch((method) => {
      if (method === "editMessageText") {
        return new Response(
          JSON.stringify({
            ok: false,
            error_code: 400,
            description:
              "Bad Request: message is not modified: specified new message content and reply markup are exactly the same",
          }),
          { status: 400, headers: { "Content-Type": "application/json" } },
        );
      }
      return undefined;
    });
    vi.stubGlobal("fetch", mock.fetchMock);
    const store = new MemoryStore();
    const env = makeEnv({ WEBHOOK_SECRET: "secret" });

    // Seed verified user directly via start -> lang:en? Use custom handler after startVerifiedUser:
    // Here editMessageText is mocked to 400 for all calls, so store session via /start won't hit editMessageText
    // if we simulate an active verified user first or allow first editMessageText:
    await store.saveSession("55", {
      state: createInitialState(),
      prefs: { width: 24, height: 13, theme: "braille" },
      uiMode: "game",
      sessionVersion: CURRENT_SESSION_VERSION,
      lang: "en",
      channelVerified: true,
      activeChatId: 600,
      activeMessageId: 101,
      updatedAt: 1,
    });

    const res = await handleWorkerRequest(
      makeWebhookRequest(
        makeCallbackUpdate("act:b", {
          userId: 55,
          chatId: 600,
          messageId: 101,
          callbackId: "cb-not-mod",
        }),
        { secret: "secret" },
      ),
      env,
      { store },
    );

    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true });
    expect(mock.calls.map((c) => c.method)).toEqual([
      "editMessageText",
      "answerCallbackQuery",
    ]);
    expect(mock.calls[1]?.payload).toEqual({
      callback_query_id: "cb-not-mod",
    });
  });

  it("handles 429 Too Many Requests without saving mutated turn, answering with Slow down!, and returning 200", async () => {
    let rateLimitEdit = false;
    const mock = createMockTelegramFetch((method) => {
      if (method === "editMessageText" && rateLimitEdit) {
        return new Response(
          JSON.stringify({
            ok: false,
            error_code: 429,
            description: "Too Many Requests: retry after 3",
            parameters: { retry_after: 3 },
          }),
          {
            status: 429,
            headers: {
              "Content-Type": "application/json",
              "Retry-After": "3",
            },
          },
        );
      }
      return undefined;
    });
    vi.stubGlobal("fetch", mock.fetchMock);
    const store = new MemoryStore();
    const env = makeEnv({ WEBHOOK_SECRET: "secret" });

    await startVerifiedUser(env, store, 66, 700, "en");
    const before = await store.getSession("66");
    expect(before?.state.turn).toBe(0);
    const initialX = before!.state.player.x;
    const initialY = before!.state.player.y;

    rateLimitEdit = true;
    mock.calls.length = 0;

    const res = await handleWorkerRequest(
      makeWebhookRequest(
        makeCallbackUpdate("act:f", {
          userId: 66,
          chatId: 700,
          messageId: 101,
          callbackId: "cb-429",
        }),
        { secret: "secret" },
      ),
      env,
      { store },
    );

    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true });
    expect(mock.calls.map((c) => c.method)).toEqual([
      "editMessageText",
      "answerCallbackQuery",
    ]);
    expect(mock.calls[1]?.payload).toEqual({
      callback_query_id: "cb-429",
      text: "Slow down!",
    });

    // Mutated turn MUST NOT be saved when 429 rate-limited
    const after = await store.getSession("66");
    expect(after?.state.turn).toBe(0);
    expect(after?.state.player.x).toBe(initialX);
    expect(after?.state.player.y).toBe(initialY);
  });

  it("still calls answerCallbackQuery and avoids saving mutated turn on non-429 Telegram errors", async () => {
    let failEdit = false;
    const mock = createMockTelegramFetch((method) => {
      if (method === "editMessageText" && failEdit) {
        return new Response(
          JSON.stringify({
            ok: false,
            error_code: 500,
            description: "Internal Server Error",
          }),
          { status: 500, headers: { "Content-Type": "application/json" } },
        );
      }
      return undefined;
    });
    vi.stubGlobal("fetch", mock.fetchMock);
    const store = new MemoryStore();
    const env = makeEnv({ WEBHOOK_SECRET: "secret" });

    await startVerifiedUser(env, store, 67, 701, "en");
    failEdit = true;
    mock.calls.length = 0;

    const res = await handleWorkerRequest(
      makeWebhookRequest(
        makeCallbackUpdate("act:f", {
          userId: 67,
          chatId: 701,
          messageId: 101,
          callbackId: "cb-500",
        }),
        { secret: "secret" },
      ),
      env,
      { store },
    );

    expect(res.status).toBe(200);
    expect(mock.calls.map((c) => c.method)).toEqual([
      "editMessageText",
      "answerCallbackQuery",
    ]);
    expect(mock.calls[1]?.payload.callback_query_id).toBe("cb-500");
    expect((await store.getSession("67"))?.state.turn).toBe(0);
  });
});

describe("Session version v1/v2 -> v3 migration, TOTAL_LEVELS=10, and randomized /start vs /reset runs", () => {
  it("handles hitscan kills and Level 10 victory (TOTAL_LEVELS = 10) via Telegram callbacks", async () => {
    const mock = createMockTelegramFetch();
    vi.stubGlobal("fetch", mock.fetchMock);
    const store = new MemoryStore();
    const env = makeEnv({ WEBHOOK_SECRET: "secret" });

    // Hitscan kill against an Imp in front of player using explicit v3 fixture fields.
    const combatState = makeGameStateFixture({
      enemies: [
        {
          id: "imp-1",
          kind: "imp",
          x: 3.5,
          y: 2.5,
          hp: 35,
          maxHp: 35,
          alive: true,
          alerted: false,
          telegraphing: false,
          cooldown: 0,
        },
      ],
    });
    await store.saveSession("91", {
      state: combatState,
      prefs: { ...DEFAULT_RENDER_CONFIG },
      uiMode: "game",
      sessionVersion: CURRENT_SESSION_VERSION,
      lang: "en",
      channelVerified: true,
      activeChatId: 910,
      activeMessageId: 101,
      updatedAt: 1,
    });

    await handleWorkerRequest(
      makeWebhookRequest(
        makeCallbackUpdate("act:sh", {
          userId: 91,
          chatId: 910,
          messageId: 101,
          callbackId: "cb-91-sh",
        }),
        { secret: "secret" },
      ),
      env,
      { store, rng: () => 0 },
    );
    const afterShot = await store.getSession("91");
    expect(afterShot?.sessionVersion).toBe(3);
    expect(afterShot?.state.totalKills).toBe(1);
    expect(afterShot?.state.player.ammo).toBe(15);
    expect(afterShot?.state.muzzleFlash).toBe(true);
    expect(String(mock.calls[0]?.payload.text)).toContain("Lvl 1/10");

    // Stepping into exit on Level 10 (levelIndex = 9) clears all 10 levels cleanly.
    mock.calls.length = 0;
    const finalFloorState = makeGameStateFixture({
      levelIndex: TOTAL_LEVELS - 1,
      levelName: "The Overlord Vault",
      player: makePlayerFixture({ x: 4.5, y: 2.5, angle: 0 }),
      log: "Entered Level 10: The Overlord Vault.",
    });
    await store.saveSession("92", {
      state: finalFloorState,
      prefs: { ...DEFAULT_RENDER_CONFIG },
      uiMode: "game",
      sessionVersion: CURRENT_SESSION_VERSION,
      lang: "en",
      channelVerified: true,
      activeChatId: 920,
      activeMessageId: 101,
      updatedAt: 1,
    });

    await handleWorkerRequest(
      makeWebhookRequest(
        makeCallbackUpdate("act:f", {
          userId: 92,
          chatId: 920,
          messageId: 101,
          callbackId: "cb-92-win",
        }),
        { secret: "secret" },
      ),
      env,
      { store },
    );
    const afterWin = await store.getSession("92");
    expect(afterWin?.state.status).toBe("victory");
    expect(afterWin?.state.levelIndex).toBe(9);
    expect(String(mock.calls[0]?.payload.text)).toContain("Lvl 10/10");
    expect(String(mock.calls[0]?.payload.text)).toContain(
      "VICTORY! All 10 levels cleared!",
    );
  });

  it("migrates v1 (pre-v2) sessions with ascii theme to braille, backfills v3 fields, and stamps sessionVersion 3", async () => {
    const mock = createMockTelegramFetch();
    vi.stubGlobal("fetch", mock.fetchMock);
    const kvBacking = new Map<string, string>();
    const kv = {
      get: vi.fn(async (k: string) => kvBacking.get(k) ?? null),
      put: vi.fn(async (k: string, v: string) => {
        kvBacking.set(k, v);
      }),
      delete: vi.fn(async (k: string) => {
        kvBacking.delete(k);
      }),
    } as unknown as KVNamespace;
    const store = new KVStore(kv);
    const env = makeEnv({ GAME_KV: kv, WEBHOOK_SECRET: "secret" });

    // Seed a raw v1 KV payload (no sessionVersion, ascii theme, no armor/maxArmor/shells/barrels).
    const baseState = makeGameStateFixture({
      config: { width: 28, height: 15, theme: "ascii" },
    });
    const {
      armor: _a,
      maxArmor: _ma,
      shells: _s,
      ...legacyPlayer
    } = baseState.player;
    const { barrels: _b, ...legacyStateWithoutBarrels } = baseState;
    const rawV1Payload = JSON.stringify({
      state: {
        ...legacyStateWithoutBarrels,
        player: legacyPlayer,
      },
      prefs: { width: 28, height: 15, theme: "ascii" },
      uiMode: "game",
      lang: "en",
      channelVerified: true,
      activeChatId: 710,
      activeMessageId: 101,
      updatedAt: 1,
    });
    kvBacking.set(getSessionKey("70"), rawV1Payload);

    const migrated = await store.getSession("70");
    expect(migrated?.sessionVersion).toBe(CURRENT_SESSION_VERSION);
    expect(CURRENT_SESSION_VERSION).toBe(3);
    expect(migrated?.prefs).toEqual({
      width: 28,
      height: 15,
      theme: "braille",
    });
    expect(migrated?.state.config.theme).toBe("braille");
    expect(migrated?.state.player.armor).toBe(0);
    expect(migrated?.state.player.maxArmor).toBe(50);
    expect(migrated?.state.player.shells).toBe(0);
    expect(migrated?.state.barrels).toEqual([]);

    // Gameplay tap preserves v3 sessionVersion and renders Braille inside <pre> with Lvl 1/10.
    await handleWorkerRequest(
      makeWebhookRequest(
        makeCallbackUpdate("act:f", {
          userId: 70,
          chatId: 710,
          messageId: 101,
          callbackId: "cb-v1-to-v3-move",
        }),
        { secret: "secret" },
      ),
      env,
      { store, rng: () => 0 },
    );

    const afterMove = await store.getSession("70");
    expect(afterMove?.sessionVersion).toBe(3);
    expect(afterMove?.prefs.theme).toBe("braille");
    expect(afterMove?.state.turn).toBe(1);
    expect(String(mock.calls[0]?.payload.text)).toMatch(/[\u2800-\u28FF]/);
    expect(String(mock.calls[0]?.payload.text)).toContain("Lvl 1/10");
  });

  it("migrates v2 sessions to v3 while preserving ascii theme and backfilling armor, shells, and barrels", async () => {
    const mock = createMockTelegramFetch();
    vi.stubGlobal("fetch", mock.fetchMock);
    const kvBacking = new Map<string, string>();
    const kv = {
      get: vi.fn(async (k: string) => kvBacking.get(k) ?? null),
      put: vi.fn(async (k: string, v: string) => {
        kvBacking.set(k, v);
      }),
      delete: vi.fn(async (k: string) => {
        kvBacking.delete(k);
      }),
    } as unknown as KVNamespace;
    const store = new KVStore(kv);
    const env = makeEnv({ GAME_KV: kv, WEBHOOK_SECRET: "secret" });

    const baseState = makeGameStateFixture({
      config: { width: 24, height: 13, theme: "ascii" },
    });
    const {
      armor: _a,
      maxArmor: _ma,
      shells: _s,
      ...legacyPlayer
    } = baseState.player;
    const { barrels: _b, ...legacyStateWithoutBarrels } = baseState;

    const rawV2Payload = JSON.stringify({
      state: {
        ...legacyStateWithoutBarrels,
        player: legacyPlayer,
      },
      prefs: { width: 24, height: 13, theme: "ascii" },
      uiMode: "game",
      sessionVersion: 2,
      lang: "en",
      channelVerified: true,
      activeChatId: 720,
      activeMessageId: 101,
      updatedAt: 1,
    });
    kvBacking.set(getSessionKey("73"), rawV2Payload);

    const migrated = await store.getSession("73");
    expect(migrated?.sessionVersion).toBe(3);
    expect(migrated?.prefs.theme).toBe("ascii");
    expect(migrated?.state.config.theme).toBe("ascii");
    expect(migrated?.state.player.armor).toBe(0);
    expect(migrated?.state.player.maxArmor).toBe(50);
    expect(migrated?.state.player.shells).toBe(0);
    expect(migrated?.state.barrels).toEqual([]);

    await handleWorkerRequest(
      makeWebhookRequest(
        makeCallbackUpdate("act:f", {
          userId: 73,
          chatId: 720,
          messageId: 101,
          callbackId: "cb-v2-to-v3-move",
        }),
        { secret: "secret" },
      ),
      env,
      { store, rng: () => 0 },
    );

    const afterMove = await store.getSession("73");
    expect(afterMove?.sessionVersion).toBe(3);
    expect(afterMove?.prefs.theme).toBe("ascii");
    expect(afterMove?.state.turn).toBe(1);
    // Preserves pure ASCII in <pre> rather than switching to Braille.
    expect(String(mock.calls[0]?.payload.text)).not.toMatch(/[\u2800-\u28FF]/);
    expect(String(mock.calls[0]?.payload.text)).toContain("Lvl 1/10");
  });

  it("resets theme to braille on /start while preserving width & lang, whereas /reset and sys:new preserve ascii in v3", async () => {
    const mock = createMockTelegramFetch();
    vi.stubGlobal("fetch", mock.fetchMock);
    const store = new MemoryStore();
    const env = makeEnv({ WEBHOOK_SECRET: "secret" });

    // 1. Start verified Persian user, switch to 28x15 and ascii in v3.
    await startVerifiedUser(env, store, 71, 711, "fa");
    await handleWorkerRequest(
      makeWebhookRequest(
        makeCallbackUpdate("cfg:w:28", {
          userId: 71,
          chatId: 711,
          messageId: 101,
          callbackId: "cb-71-w",
        }),
        { secret: "secret" },
      ),
      env,
      { store },
    );
    await handleWorkerRequest(
      makeWebhookRequest(
        makeCallbackUpdate("cfg:theme:ascii", {
          userId: 71,
          chatId: 711,
          messageId: 101,
          callbackId: "cb-71-ascii",
        }),
        { secret: "secret" },
      ),
      env,
      { store },
    );
    await handleWorkerRequest(
      makeWebhookRequest(
        makeCallbackUpdate("act:back", {
          userId: 71,
          chatId: 711,
          messageId: 101,
          callbackId: "cb-71-back",
        }),
        { secret: "secret" },
      ),
      env,
      { store },
    );

    // 2. /reset and sys:new preserve ascii + 28x15 + fa in active v3 session.
    await handleWorkerRequest(
      makeWebhookRequest(makeCommandUpdate("/reset", 71, 711, 20), {
        secret: "secret",
      }),
      env,
      { store },
    );
    let session = await store.getSession("71");
    expect(session?.sessionVersion).toBe(3);
    expect(session?.prefs).toEqual({ width: 28, height: 15, theme: "ascii" });
    expect(session?.state.config).toEqual({
      width: 28,
      height: 15,
      theme: "ascii",
    });
    expect(session?.state.player.armor).toBe(0);
    expect(session?.state.player.maxArmor).toBe(50);
    expect(session?.state.player.shells).toBe(0);
    expect(session?.lang).toBe("fa");

    await handleWorkerRequest(
      makeWebhookRequest(
        makeCallbackUpdate("sys:new", {
          userId: 71,
          chatId: 711,
          messageId: 102,
          callbackId: "cb-71-sysnew",
        }),
        { secret: "secret" },
      ),
      env,
      { store },
    );
    session = await store.getSession("71");
    expect(session?.sessionVersion).toBe(3);
    expect(session?.prefs.theme).toBe("ascii");
    expect(session?.state.config.theme).toBe("ascii");

    // 3. /start defaults theme back to braille while preserving 28x15 width and lang "fa".
    mock.calls.length = 0;
    await handleWorkerRequest(
      makeWebhookRequest(makeCommandUpdate("/start", 71, 711, 21), {
        secret: "secret",
      }),
      env,
      { store },
    );
    session = await store.getSession("71");
    expect(session?.sessionVersion).toBe(3);
    expect(session?.prefs).toEqual({
      width: 28,
      height: 15,
      theme: "braille",
    });
    expect(session?.state.config).toEqual({
      width: 28,
      height: 15,
      theme: "braille",
    });
    expect(session?.lang).toBe("fa");
    expect(String(mock.calls[1]?.payload.text)).toMatch(/[\u2800-\u28FF]/);
    expect(String(mock.calls[1]?.payload.text)).toContain("مرحله 1/10");

    // 4. Stale pre-onboarding state is ignored when completing lang:en onboarding.
    const staleState = createInitialState({
      width: 20,
      height: 11,
      theme: "braille",
    });
    staleState.turn = 9;
    staleState.player.hp = 15;
    await store.saveSession("72", {
      state: staleState,
      prefs: { width: 20, height: 11, theme: "braille" },
      uiMode: "game",
      sessionVersion: CURRENT_SESSION_VERSION,
      channelVerified: false,
      activeChatId: 712,
      activeMessageId: 101,
      updatedAt: 1,
    });
    await handleWorkerRequest(
      makeWebhookRequest(
        makeCallbackUpdate("lang:en", {
          userId: 72,
          chatId: 712,
          messageId: 101,
          callbackId: "cb-72-fresh",
        }),
        { secret: "secret" },
      ),
      env,
      { store },
    );
    const freshAfterOnboard = await store.getSession("72");
    expect(freshAfterOnboard?.sessionVersion).toBe(3);
    expect(freshAfterOnboard?.state.turn).toBe(0);
    expect(freshAfterOnboard?.state.player.hp).toBe(100);
    expect(freshAfterOnboard?.prefs).toEqual({
      width: 20,
      height: 11,
      theme: "braille",
    });
  });

  it("generates deterministic Level 1 runs with seeded rng and varied randomized Level 1 runs across /start and /reset", async () => {
    const mock = createMockTelegramFetch();
    vi.stubGlobal("fetch", mock.fetchMock);
    const store = new MemoryStore();
    const env = makeEnv({ WEBHOOK_SECRET: "secret" });

    // 1. Deterministic rng reproduces the exact same Level 1 across /start and /reset.
    await startVerifiedUser(env, store, 80, 800, "en", createSeededRng(777));
    await handleWorkerRequest(
      makeWebhookRequest(makeCommandUpdate("/start", 80, 800, 9), {
        secret: "secret",
      }),
      env,
      { store, rng: createSeededRng(777) },
    );
    const deterministicStart = await store.getSession("80");
    expect(deterministicStart?.sessionVersion).toBe(3);
    expect(deterministicStart?.prefs.theme).toBe("braille");
    expect(deterministicStart?.state.levelIndex).toBe(0);

    await handleWorkerRequest(
      makeWebhookRequest(makeCommandUpdate("/reset", 80, 800, 10), {
        secret: "secret",
      }),
      env,
      { store, rng: createSeededRng(777) },
    );
    const deterministicReset = await store.getSession("80");
    expect(deterministicReset?.state.grid).toEqual(deterministicStart?.state.grid);
    expect(deterministicReset?.state.player).toEqual(deterministicStart?.state.player);
    expect(deterministicReset?.state.enemies).toEqual(
      deterministicStart?.state.enemies,
    );

    // 2. Varied rng produces distinct Level 1 layouts across /start and /reset.
    await handleWorkerRequest(
      makeWebhookRequest(makeCommandUpdate("/reset", 80, 800, 11), {
        secret: "secret",
      }),
      env,
      { store, rng: createSeededRng(202409) },
    );
    const variedReset = await store.getSession("80");
    expect(variedReset?.state.levelIndex).toBe(0);
    expect(variedReset?.state.grid).not.toEqual(deterministicStart?.state.grid);

    // 3. Default rng (omitted in handleWorkerRequest) invokes Math.random on /start and /reset.
    const randomA = createSeededRng(11111);
    const randomB = createSeededRng(99999);
    const mathRandomSpy = vi
      .spyOn(Math, "random")
      .mockImplementation(() => randomA());

    await handleWorkerRequest(
      makeWebhookRequest(makeCommandUpdate("/start", 81, 801, 1), {
        secret: "secret",
      }),
      env,
      { store },
    );
    const pending81 = await store.getSession("81");
    await handleWorkerRequest(
      makeWebhookRequest(
        makeCallbackUpdate("lang:en", {
          userId: 81,
          chatId: 801,
          messageId: pending81!.activeMessageId!,
          callbackId: "cb-81-en",
        }),
        { secret: "secret" },
      ),
      env,
      { store },
    );
    expect(mathRandomSpy).toHaveBeenCalled();
    const defaultStart = await store.getSession("81");
    expect(defaultStart?.prefs.theme).toBe("braille");
    expect(defaultStart?.sessionVersion).toBe(3);

    const callsAfterStart = mathRandomSpy.mock.calls.length;
    mathRandomSpy.mockImplementation(() => randomB());

    await handleWorkerRequest(
      makeWebhookRequest(makeCommandUpdate("/reset", 81, 801, 2), {
        secret: "secret",
      }),
      env,
      { store },
    );
    expect(mathRandomSpy.mock.calls.length).toBeGreaterThan(callsAfterStart);
    const defaultReset = await store.getSession("81");
    expect(defaultReset?.state.levelIndex).toBe(0);
    expect(defaultReset?.state.grid).not.toEqual(defaultStart?.state.grid);
    expect(String(mock.calls.at(-1)?.payload.text)).toContain("Lvl 1/10");
  });
});
