import {
  getSessionKey,
  parseSession,
  serializeSession,
  type GameStore,
  type UserSession,
} from "./store.js";

/**
 * In-memory GameStore backed by serialized JSON strings in a Map.
 * Storing JSON matches KV semantics and isolates callers from mutating stored sessions by reference.
 */
export class MemoryStore implements GameStore {
  private readonly sessions = new Map<string, string>();

  async getSession(userId: string): Promise<UserSession | null> {
    const raw = this.sessions.get(getSessionKey(userId)) ?? null;
    return parseSession(raw);
  }

  async saveSession(userId: string, session: UserSession): Promise<void> {
    this.sessions.set(getSessionKey(userId), serializeSession(session));
  }

  async deleteSession(userId: string): Promise<void> {
    this.sessions.delete(getSessionKey(userId));
  }
}
