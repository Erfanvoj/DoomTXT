import type { RngFn } from "./engine/types.js";
import { KVStore } from "./storage/kvStore.js";
import type { GameStore } from "./storage/store.js";
import { TelegramClient, type TelegramApi } from "./telegram/api.js";
import { handleTelegramUpdate, type HandlerDeps } from "./telegram/handler.js";
import type { TelegramUpdate } from "./telegram/types.js";

/** Cloudflare Worker environment bindings and secrets for DOOM-TG. */
export interface Env {
  GAME_KV: KVNamespace;
  BOT_TOKEN: string;
  WEBHOOK_SECRET?: string;
}

/** Optional dependency overrides used for testing `handleWorkerRequest`. */
export interface WorkerOverrideDeps {
  store?: GameStore;
  api?: TelegramApi;
  rng?: RngFn;
  now?: () => number;
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      "Content-Type": "application/json",
    },
  });
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * Routes incoming HTTP requests for `/health` and `/webhook`.
 */
export async function handleWorkerRequest(
  request: Request,
  env: Env,
  overrideDeps?: WorkerOverrideDeps,
): Promise<Response> {
  const url = new URL(request.url);
  const method = request.method.toUpperCase();

  if (method === "GET" && url.pathname === "/health") {
    return jsonResponse({ ok: true, service: "doom-tg" }, 200);
  }

  if (method === "POST" && url.pathname === "/webhook") {
    const secret = env.WEBHOOK_SECRET;
    if (typeof secret === "string" && secret.length > 0) {
      const tokenHeader = request.headers.get("X-Telegram-Bot-Api-Secret-Token");
      if (tokenHeader !== secret) {
        return jsonResponse({ ok: false, error: "Unauthorized" }, 401);
      }
    }

    let parsed: unknown;
    try {
      parsed = await request.json();
    } catch {
      return jsonResponse({ ok: false, error: "Invalid JSON" }, 400);
    }

    if (!isPlainObject(parsed)) {
      return jsonResponse({ ok: false, error: "Invalid Telegram update" }, 400);
    }

    const deps: HandlerDeps = {
      store: overrideDeps?.store ?? new KVStore(env.GAME_KV),
      api: overrideDeps?.api ?? new TelegramClient(env.BOT_TOKEN),
      ...(overrideDeps?.rng !== undefined ? { rng: overrideDeps.rng } : {}),
      ...(overrideDeps?.now !== undefined ? { now: overrideDeps.now } : {}),
    };

    await handleTelegramUpdate(parsed as unknown as TelegramUpdate, deps);
    return jsonResponse({ ok: true }, 200);
  }

  return jsonResponse({ ok: false, error: "Not found" }, 404);
}

export default {
  fetch: (request: Request, env: Env): Promise<Response> =>
    handleWorkerRequest(request, env),
};
