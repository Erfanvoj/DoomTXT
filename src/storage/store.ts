import {
  DEFAULT_RENDER_CONFIG,
  normalizeTheme,
  type BarrelState,
  type GameState,
  type RenderConfig,
} from "../engine/types.js";

/** 7 days in seconds (604,800s) for Cloudflare KV session expiration. */
export const SESSION_TTL_SECONDS = 7 * 24 * 60 * 60;

/** Current persisted session schema version. */
export const CURRENT_SESSION_VERSION = 3;

const DEFAULT_MAX_ARMOR = 50;

export type UiMode = "game" | "settings" | "calibrate";

export type BotLanguage = "en" | "fa";

export interface UserSession {
  state: GameState;
  prefs: RenderConfig;
  uiMode: UiMode;
  sessionVersion?: number;
  lang?: BotLanguage;
  channelVerified?: boolean;
  activeChatId?: number;
  activeMessageId?: number;
  updatedAt: number;
}

export interface GameStore {
  getSession(userId: string): Promise<UserSession | null>;
  saveSession(userId: string, session: UserSession): Promise<void>;
  deleteSession(userId: string): Promise<void>;
}

/**
 * Returns the canonical storage key for a Telegram user's session.
 */
export function getSessionKey(userId: string): string {
  return `doom:user:${userId}`;
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isUiMode(value: unknown): value is UiMode {
  return value === "game" || value === "settings" || value === "calibrate";
}

function isOptionalBotLanguage(value: unknown): boolean {
  return value === undefined || value === "en" || value === "fa";
}

function isOptionalBoolean(value: unknown): boolean {
  return value === undefined || typeof value === "boolean";
}

function isOptionalFiniteNumber(value: unknown): value is number | undefined {
  return (
    value === undefined ||
    (typeof value === "number" && Number.isFinite(value))
  );
}

function finiteNumberOr(value: unknown, fallback: number): number {
  return typeof value === "number" && Number.isFinite(value) ? value : fallback;
}

function normalizePlayer(
  player: Record<string, unknown>,
): Record<string, unknown> {
  return {
    ...player,
    armor: finiteNumberOr(player.armor, 0),
    maxArmor: finiteNumberOr(player.maxArmor, DEFAULT_MAX_ARMOR),
    shells: finiteNumberOr(player.shells, 0),
  };
}

function normalizeBarrels(value: unknown): BarrelState[] {
  if (!Array.isArray(value)) {
    return [];
  }

  const barrels: BarrelState[] = [];
  for (const item of value) {
    if (
      isPlainObject(item) &&
      typeof item.id === "string" &&
      typeof item.x === "number" &&
      Number.isFinite(item.x) &&
      typeof item.y === "number" &&
      Number.isFinite(item.y) &&
      typeof item.alive === "boolean"
    ) {
      barrels.push({
        id: item.id,
        x: item.x,
        y: item.y,
        alive: item.alive,
      });
    }
  }
  return barrels;
}

/**
 * Serializes a UserSession to compact JSON for storage.
 */
export function serializeSession(session: UserSession): string {
  return JSON.stringify(session);
}

/**
 * Safely parses a raw JSON string into a UserSession, returning null if missing,
 * malformed, or structurally invalid. Migrates pre-v2 sessions to the default
 * "braille" theme, preserves v2+ themes, backfills v3 player/barrel fields, and
 * stamps `CURRENT_SESSION_VERSION`.
 */
export function parseSession(raw: string | null): UserSession | null {
  if (raw === null) {
    return null;
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return null;
  }

  if (!isPlainObject(parsed)) {
    return null;
  }

  if (
    !isPlainObject(parsed.state) ||
    !isPlainObject(parsed.prefs) ||
    !isUiMode(parsed.uiMode) ||
    !isOptionalFiniteNumber(parsed.sessionVersion) ||
    !isOptionalBotLanguage(parsed.lang) ||
    !isOptionalBoolean(parsed.channelVerified) ||
    typeof parsed.updatedAt !== "number" ||
    !Number.isFinite(parsed.updatedAt) ||
    !isOptionalFiniteNumber(parsed.activeChatId) ||
    !isOptionalFiniteNumber(parsed.activeMessageId)
  ) {
    return null;
  }

  const isPreV2 =
    typeof parsed.sessionVersion !== "number" || parsed.sessionVersion < 2;
  const prefsTheme = isPreV2
    ? DEFAULT_RENDER_CONFIG.theme
    : normalizeTheme(parsed.prefs.theme);

  const normalizedPrefs: Record<string, unknown> = {
    ...parsed.prefs,
    theme: prefsTheme,
  };

  const normalizedState: Record<string, unknown> = {
    ...parsed.state,
    barrels: normalizeBarrels(parsed.state.barrels),
  };

  if (isPlainObject(parsed.state.player)) {
    normalizedState.player = normalizePlayer(parsed.state.player);
  }

  if (isPlainObject(parsed.state.config)) {
    normalizedState.config = {
      ...parsed.state.config,
      theme: isPreV2
        ? DEFAULT_RENDER_CONFIG.theme
        : normalizeTheme(parsed.state.config.theme),
    };
  }

  return {
    ...parsed,
    sessionVersion: CURRENT_SESSION_VERSION,
    prefs: normalizedPrefs,
    state: normalizedState,
  } as unknown as UserSession;
}
