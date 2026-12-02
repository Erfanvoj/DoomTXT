import {
  SESSION_TTL_SECONDS,
  getSessionKey,
  parseSession,
  serializeSession,
  type GameStore,
  type UserSession,
} from "./store.js";

/**
 * Cloudflare Workers KV-backed GameStore persisting compact JSON sessions with a 7-day TTL.
 */
export class KVStore implements GameStore {
  constructor(private readonly kv: KVNamespace) {}

  async getSession(userId: string): Promise<UserSession | null> {
    const raw = await this.kv.get(getSessionKey(userId));
    return parseSession(raw);
  }

  async saveSession(userId: string, session: UserSession): Promise<void> {
    await this.kv.put(getSessionKey(userId), serializeSession(session), {
      expirationTtl: SESSION_TTL_SECONDS,
    });
  }

  async deleteSession(userId: string): Promise<void> {
    await this.kv.delete(getSessionKey(userId));
  }
}
