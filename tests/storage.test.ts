import { describe, expect, it, vi } from "vitest";
import { createInitialState } from "../src/engine/simulation.js";
import {
  DEFAULT_RENDER_CONFIG,
  type BarrelState,
  type GameState,
} from "../src/engine/types.js";
import { KVStore } from "../src/storage/kvStore.js";
import { MemoryStore } from "../src/storage/memoryStore.js";
import {
  CURRENT_SESSION_VERSION,
  SESSION_TTL_SECONDS,
  getSessionKey,
  parseSession,
  type BotLanguage,
  type UserSession,
} from "../src/storage/store.js";

function createTestSession(overrides: Partial<UserSession> = {}): UserSession {
  const rawState = createInitialState();
  const state: GameState = {
    ...rawState,
    player: {
      ...rawState.player,
      armor: rawState.player.armor ?? 0,
      maxArmor: rawState.player.maxArmor ?? 50,
      shells: rawState.player.shells ?? 0,
    },
    barrels: rawState.barrels ?? [],
  };
  return {
    state,
    prefs: { ...DEFAULT_RENDER_CONFIG },
    uiMode: "game",
    sessionVersion: CURRENT_SESSION_VERSION,
    activeChatId: 1001,
    activeMessageId: 2002,
    updatedAt: 1732636800000,
    ...overrides,
  };
}

function stripV3Fields(state: GameState): Record<string, unknown> {
  const { armor: _armor, maxArmor: _maxArmor, shells: _shells, ...legacyPlayer } =
    state.player;
  const { barrels: _barrels, ...legacyState } = state;
  return {
    ...legacyState,
    player: legacyPlayer,
  };
}

interface MockKvHarness {
  backing: Map<string, string>;
  get: ReturnType<typeof vi.fn<(key: string) => Promise<string | null>>>;
  put: ReturnType<
    typeof vi.fn<
      (
        key: string,
        value: string,
        options?: KVNamespacePutOptions,
      ) => Promise<void>
    >
  >;
  delete: ReturnType<typeof vi.fn<(key: string) => Promise<void>>>;
  kv: KVNamespace;
}

function createMockKV(): MockKvHarness {
  const backing = new Map<string, string>();
  const get = vi.fn(async (key: string): Promise<string | null> => {
    return backing.get(key) ?? null;
  });
  const put = vi.fn(
    async (
      key: string,
      value: string,
      _options?: KVNamespacePutOptions,
    ): Promise<void> => {
      backing.set(key, value);
    },
  );
  const del = vi.fn(async (key: string): Promise<void> => {
    backing.delete(key);
  });

  const kv = {
    get,
    put,
    delete: del,
  } as unknown as KVNamespace;

  return { backing, get, put, delete: del, kv };
}

describe("store helpers", () => {
  it("defines 7-day TTL in seconds and canonical user key prefix", () => {
    expect(SESSION_TTL_SECONDS).toBe(604800);
    expect(getSessionKey("123456")).toBe("doom:user:123456");
  });
});

describe("MemoryStore", () => {
  it("returns null for missing sessions and round-trips save/get/delete", async () => {
    const store = new MemoryStore();
    expect(await store.getSession("user-1")).toBeNull();

    const session = createTestSession();
    await store.saveSession("user-1", session);

    const loaded = await store.getSession("user-1");
    expect(loaded).toEqual(session);

    await store.deleteSession("user-1");
    expect(await store.getSession("user-1")).toBeNull();

    // Deleting an absent session is a safe no-op.
    await expect(store.deleteSession("user-1")).resolves.toBeUndefined();
  });

  it("isolates stored sessions from caller mutations before and after retrieval", async () => {
    const store = new MemoryStore();
    const session = createTestSession();
    const expectedHp = session.state.player.hp;
    const expectedAmmo = session.state.player.ammo;
    const expectedWidth = session.prefs.width;
    const expectedTile = session.state.grid[4][2];
    const mutatedTile = expectedTile === 2 ? 1 : 2;

    await store.saveSession("user-2", session);

    // Mutate original object after saving.
    session.uiMode = "settings";
    session.state.player.hp = 1;
    session.state.grid[4][2] = mutatedTile;
    session.prefs.width = 34;

    const firstRead = await store.getSession("user-2");
    expect(firstRead).not.toBeNull();
    expect(firstRead?.uiMode).toBe("game");
    expect(firstRead?.state.player.hp).toBe(expectedHp);
    expect(firstRead?.prefs.width).toBe(expectedWidth);
    expect(firstRead?.state.grid[4][2]).toBe(expectedTile);

    // Mutate retrieved object after reading.
    if (firstRead) {
      firstRead.state.player.ammo = 0;
      firstRead.activeMessageId = 9999;
    }

    const secondRead = await store.getSession("user-2");
    expect(secondRead?.state.player.ammo).toBe(expectedAmmo);
    expect(secondRead?.activeMessageId).toBe(2002);
  });

  it("keeps sessions isolated per userId", async () => {
    const store = new MemoryStore();
    const s1 = createTestSession({ activeChatId: 111, uiMode: "game" });
    const s2 = createTestSession({ activeChatId: 222, uiMode: "calibrate" });

    await store.saveSession("alpha", s1);
    await store.saveSession("beta", s2);

    expect((await store.getSession("alpha"))?.activeChatId).toBe(111);
    expect((await store.getSession("beta"))?.uiMode).toBe("calibrate");
  });
});

describe("KVStore", () => {
  it("saves compact JSON with doom:user:<id> key and 604800s TTL, then round-trips", async () => {
    const mock = createMockKV();
    const store = new KVStore(mock.kv);
    const session = createTestSession({
      activeChatId: undefined,
      activeMessageId: undefined,
    });

    await store.saveSession("4242", session);

    expect(mock.put).toHaveBeenCalledTimes(1);
    const [putKey, putValue, putOptions] = mock.put.mock.calls[0];
    expect(putKey).toBe("doom:user:4242");
    expect(putValue).toBe(JSON.stringify(session));
    expect(putValue).not.toContain("\n");
    expect(putOptions).toEqual({ expirationTtl: 604800 });

    const loaded = await store.getSession("4242");
    expect(mock.get).toHaveBeenCalledWith("doom:user:4242");
    expect(loaded).toEqual(session);
  });

  it("returns null on missing key or corrupted/invalid JSON payloads", async () => {
    const mock = createMockKV();
    const store = new KVStore(mock.kv);

    expect(await store.getSession("missing")).toBeNull();

    mock.backing.set(getSessionKey("broken"), "{corrupted-json");
    expect(await store.getSession("broken")).toBeNull();

    mock.backing.set(getSessionKey("primitive"), "null");
    expect(await store.getSession("primitive")).toBeNull();

    mock.backing.set(getSessionKey("empty-obj"), "{}");
    expect(await store.getSession("empty-obj")).toBeNull();

    mock.backing.set(
      getSessionKey("bad-mode"),
      JSON.stringify({
        state: {},
        prefs: {},
        uiMode: "unknown",
        updatedAt: 123,
      }),
    );
    expect(await store.getSession("bad-mode")).toBeNull();
  });

  it("deletes session using canonical key", async () => {
    const mock = createMockKV();
    const store = new KVStore(mock.kv);
    const session = createTestSession();

    await store.saveSession("777", session);
    expect(await store.getSession("777")).not.toBeNull();

    await store.deleteSession("777");
    expect(mock.delete).toHaveBeenCalledWith("doom:user:777");
    expect(await store.getSession("777")).toBeNull();
  });

  it("persists lang and channelVerified across MemoryStore and KVStore", async () => {
    const memory = new MemoryStore();
    const mock = createMockKV();
    const kvStore = new KVStore(mock.kv);

    const langs: BotLanguage[] = ["en", "fa"];
    for (const lang of langs) {
      const session = createTestSession({
        lang,
        channelVerified: lang === "fa",
      });

      await memory.saveSession(`mem-${lang}`, session);
      await kvStore.saveSession(`kv-${lang}`, session);

      const memLoaded = await memory.getSession(`mem-${lang}`);
      const kvLoaded = await kvStore.getSession(`kv-${lang}`);

      expect(memLoaded?.lang).toBe(lang);
      expect(memLoaded?.channelVerified).toBe(lang === "fa");
      expect(kvLoaded?.lang).toBe(lang);
      expect(kvLoaded?.channelVerified).toBe(lang === "fa");
    }

    const minimal = createTestSession();
    await memory.saveSession("no-onboarding", minimal);
    const loadedMinimal = await memory.getSession("no-onboarding");
    expect(loadedMinimal?.lang).toBeUndefined();
    expect(loadedMinimal?.channelVerified).toBeUndefined();
  });

  it("rejects invalid lang, channelVerified, and metadata field types", async () => {
    const mock = createMockKV();
    const store = new KVStore(mock.kv);
    const base = createTestSession();

    const invalidPayloads: Record<string, unknown>[] = [
      { ...base, lang: "de" },
      { ...base, lang: 123 },
      { ...base, channelVerified: "true" },
      { ...base, channelVerified: 1 },
      { ...base, sessionVersion: "2" },
      { ...base, sessionVersion: null },
      { ...base, activeChatId: "1001" },
      { ...base, activeMessageId: null },
      { ...base, updatedAt: "1732636800000" },
    ];

    for (const [index, payload] of invalidPayloads.entries()) {
      const raw = JSON.stringify(payload);
      expect(parseSession(raw)).toBeNull();

      mock.backing.set(getSessionKey(`invalid-${index}`), raw);
      expect(await store.getSession(`invalid-${index}`)).toBeNull();
    }
  });

  it('migrates pre-v2 (sessionVersion undefined or < 2) sessions to "braille", backfills v3 fields, and stamps sessionVersion 3', async () => {
    const memory = new MemoryStore();
    const mock = createMockKV();
    const kvStore = new KVStore(mock.kv);

    const { sessionVersion: _omitted, ...withoutVersion } = createTestSession({
      lang: "en",
      channelVerified: true,
    });
    const legacyStateBase = stripV3Fields(withoutVersion.state);

    for (const legacyTheme of ["shade", "ascii"] as const) {
      const legacyRaw = JSON.stringify({
        ...withoutVersion,
        prefs: { ...withoutVersion.prefs, theme: legacyTheme },
        state: {
          ...legacyStateBase,
          config: { ...withoutVersion.state.config, theme: legacyTheme },
        },
      });

      const parsedLegacy = parseSession(legacyRaw);
      expect(parsedLegacy?.sessionVersion).toBe(3);
      expect(parsedLegacy?.prefs.theme).toBe("braille");
      expect(parsedLegacy?.state.config.theme).toBe("braille");
      expect(parsedLegacy?.state.player.armor).toBe(0);
      expect(parsedLegacy?.state.player.maxArmor).toBe(50);
      expect(parsedLegacy?.state.player.shells).toBe(0);
      expect(parsedLegacy?.state.barrels).toEqual([]);
      expect(parsedLegacy?.lang).toBe("en");
      expect(parsedLegacy?.channelVerified).toBe(true);

      const kvKey = `legacy-kv-${legacyTheme}`;
      mock.backing.set(getSessionKey(kvKey), legacyRaw);
      const kvMigrated = await kvStore.getSession(kvKey);
      expect(kvMigrated?.sessionVersion).toBe(3);
      expect(kvMigrated?.prefs.theme).toBe("braille");
      expect(kvMigrated?.state.config.theme).toBe("braille");
      expect(kvMigrated?.state.player.armor).toBe(0);
      expect(kvMigrated?.state.player.maxArmor).toBe(50);
      expect(kvMigrated?.state.player.shells).toBe(0);
      expect(kvMigrated?.state.barrels).toEqual([]);

      await memory.saveSession(
        `legacy-mem-${legacyTheme}`,
        JSON.parse(legacyRaw) as UserSession,
      );
      const memMigrated = await memory.getSession(`legacy-mem-${legacyTheme}`);
      expect(memMigrated?.sessionVersion).toBe(3);
      expect(memMigrated?.prefs.theme).toBe("braille");
      expect(memMigrated?.state.config.theme).toBe("braille");
      expect(memMigrated?.state.player.armor).toBe(0);
      expect(memMigrated?.state.player.maxArmor).toBe(50);
      expect(memMigrated?.state.player.shells).toBe(0);
      expect(memMigrated?.state.barrels).toEqual([]);
    }

    const v1AsciiRaw = JSON.stringify({
      ...withoutVersion,
      sessionVersion: 1,
      prefs: { ...withoutVersion.prefs, theme: "ascii" },
      state: {
        ...legacyStateBase,
        config: { ...withoutVersion.state.config, theme: "ascii" },
      },
    });
    const parsedV1 = parseSession(v1AsciiRaw);
    expect(parsedV1?.sessionVersion).toBe(3);
    expect(parsedV1?.prefs.theme).toBe("braille");
    expect(parsedV1?.state.config.theme).toBe("braille");
    expect(parsedV1?.state.player.armor).toBe(0);
    expect(parsedV1?.state.player.maxArmor).toBe(50);
    expect(parsedV1?.state.player.shells).toBe(0);
    expect(parsedV1?.state.barrels).toEqual([]);
  });

  it('migrates v2 sessions to sessionVersion 3 while preserving "ascii" and backfilling armor/shells/barrels', async () => {
    const memory = new MemoryStore();
    const mock = createMockKV();
    const kvStore = new KVStore(mock.kv);

    const baseV2 = createTestSession({
      sessionVersion: 2,
      lang: "fa",
      channelVerified: true,
      prefs: { ...DEFAULT_RENDER_CONFIG, theme: "ascii" },
    });
    const v2Raw = JSON.stringify({
      ...baseV2,
      sessionVersion: 2,
      state: {
        ...stripV3Fields(baseV2.state),
        config: { ...DEFAULT_RENDER_CONFIG, theme: "ascii" },
      },
    });

    const parsed = parseSession(v2Raw);
    expect(parsed?.sessionVersion).toBe(3);
    expect(parsed?.prefs.theme).toBe("ascii");
    expect(parsed?.state.config.theme).toBe("ascii");
    expect(parsed?.state.player.armor).toBe(0);
    expect(parsed?.state.player.maxArmor).toBe(50);
    expect(parsed?.state.player.shells).toBe(0);
    expect(parsed?.state.barrels).toEqual([]);

    await memory.saveSession("v2-mem", JSON.parse(v2Raw) as UserSession);
    const memLoaded = await memory.getSession("v2-mem");
    expect(memLoaded?.sessionVersion).toBe(3);
    expect(memLoaded?.prefs.theme).toBe("ascii");
    expect(memLoaded?.state.config.theme).toBe("ascii");
    expect(memLoaded?.state.player.armor).toBe(0);
    expect(memLoaded?.state.player.maxArmor).toBe(50);
    expect(memLoaded?.state.player.shells).toBe(0);
    expect(memLoaded?.state.barrels).toEqual([]);

    mock.backing.set(getSessionKey("v2-kv"), v2Raw);
    const kvLoaded = await kvStore.getSession("v2-kv");
    expect(kvLoaded?.sessionVersion).toBe(3);
    expect(kvLoaded?.prefs.theme).toBe("ascii");
    expect(kvLoaded?.state.config.theme).toBe("ascii");
    expect(kvLoaded?.state.player.armor).toBe(0);
    expect(kvLoaded?.state.player.maxArmor).toBe(50);
    expect(kvLoaded?.state.player.shells).toBe(0);
    expect(kvLoaded?.state.barrels).toEqual([]);
  });

  it("preserves explicit v3 theme, armor, shells, and barrels across parseSession, MemoryStore, and KVStore, and normalizes malformed defaults", async () => {
    const memory = new MemoryStore();
    const mock = createMockKV();
    const kvStore = new KVStore(mock.kv);

    const barrels: BarrelState[] = [
      { id: "barrel-1", x: 3.5, y: 2.5, alive: true },
      { id: "barrel-2", x: 6.5, y: 4.5, alive: false },
    ];
    const base = createTestSession({
      sessionVersion: CURRENT_SESSION_VERSION,
      lang: "fa",
      channelVerified: true,
      prefs: { ...DEFAULT_RENDER_CONFIG, theme: "ascii" },
    });
    const v3Session: UserSession = {
      ...base,
      state: {
        ...base.state,
        config: { ...DEFAULT_RENDER_CONFIG, theme: "ascii" },
        player: {
          ...base.state.player,
          armor: 25,
          maxArmor: 100,
          shells: 4,
        },
        barrels,
      },
    };

    const parsed = parseSession(JSON.stringify(v3Session));
    expect(parsed?.sessionVersion).toBe(3);
    expect(parsed?.prefs.theme).toBe("ascii");
    expect(parsed?.state.config.theme).toBe("ascii");
    expect(parsed?.state.player.armor).toBe(25);
    expect(parsed?.state.player.maxArmor).toBe(100);
    expect(parsed?.state.player.shells).toBe(4);
    expect(parsed?.state.barrels).toEqual(barrels);

    await memory.saveSession("v3-mem", v3Session);
    const memLoaded = await memory.getSession("v3-mem");
    expect(memLoaded).toEqual(v3Session);

    await kvStore.saveSession("v3-kv", v3Session);
    const kvLoaded = await kvStore.getSession("v3-kv");
    expect(kvLoaded).toEqual(v3Session);

    // Even when a v3 payload omits or corrupts optional runtime fields, normalize safely.
    const partialV3Raw = JSON.stringify({
      ...v3Session,
      sessionVersion: 3,
      state: {
        ...stripV3Fields(v3Session.state),
        player: {
          ...stripV3Fields(v3Session.state).player as Record<string, unknown>,
          armor: null,
          shells: "bad",
        },
        barrels: "not-an-array",
      },
    });
    const normalizedV3 = parseSession(partialV3Raw);
    expect(normalizedV3?.sessionVersion).toBe(3);
    expect(normalizedV3?.state.player.armor).toBe(0);
    expect(normalizedV3?.state.player.maxArmor).toBe(50);
    expect(normalizedV3?.state.player.shells).toBe(0);
    expect(normalizedV3?.state.barrels).toEqual([]);
  });
});
