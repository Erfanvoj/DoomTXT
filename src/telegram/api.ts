import type {
  AnswerCallbackQueryPayload,
  EditMessageTextPayload,
  GetChatMemberPayload,
  SendMessagePayload,
  TelegramApiResponse,
  TelegramChatMember,
  TelegramMessage,
  TelegramResult,
} from "./types.js";

/** Telegram Bot API client contract used by webhook handlers and tests. */
export interface TelegramApi {
  sendMessage(payload: SendMessagePayload): Promise<TelegramResult<TelegramMessage>>;
  editMessageText(
    payload: EditMessageTextPayload,
  ): Promise<TelegramResult<TelegramMessage | boolean>>;
  answerCallbackQuery(
    payload: AnswerCallbackQueryPayload,
  ): Promise<TelegramResult<boolean>>;
  getChatMember(
    payload: GetChatMemberPayload,
  ): Promise<TelegramResult<TelegramChatMember>>;
}

/**
 * Returns true if the given TelegramChatMember currently holds active membership in the chat.
 */
export function isChatMemberActive(member: TelegramChatMember): boolean {
  if (
    member.status === "creator" ||
    member.status === "administrator" ||
    member.status === "member"
  ) {
    return true;
  }
  if (member.status === "restricted") {
    return member.is_member !== false;
  }
  return false;
}

type TelegramPayload =
  | SendMessagePayload
  | EditMessageTextPayload
  | AnswerCallbackQueryPayload
  | GetChatMemberPayload;

interface ParsedHttpBody<T> {
  body: TelegramApiResponse<T> | null;
  rawText: string;
  parseError?: string;
}

const MESSAGE_NOT_MODIFIED_RE = /message is not modified/i;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

async function readResponseBody<T>(response: Response): Promise<ParsedHttpBody<T>> {
  let rawText = "";
  try {
    if (typeof response.text === "function") {
      rawText = await response.text();
      if (rawText.trim().length === 0) {
        return { body: null, rawText };
      }
      const parsed: unknown = JSON.parse(rawText);
      if (!isRecord(parsed)) {
        return {
          body: null,
          rawText,
          parseError: "Telegram API returned non-object JSON",
        };
      }
      return { body: parsed as unknown as TelegramApiResponse<T>, rawText };
    }

    if (typeof response.json === "function") {
      const parsed: unknown = await response.json();
      if (!isRecord(parsed)) {
        return {
          body: null,
          rawText,
          parseError: "Telegram API returned non-object JSON",
        };
      }
      return { body: parsed as unknown as TelegramApiResponse<T>, rawText };
    }

    return { body: null, rawText };
  } catch (err) {
    return {
      body: null,
      rawText,
      parseError: err instanceof Error ? err.message : "Failed to parse JSON response",
    };
  }
}

function extractRetryAfter(
  body: TelegramApiResponse<unknown> | null,
  response: Response,
): number | undefined {
  const bodyRetryAfter = body?.parameters?.retry_after;
  if (typeof bodyRetryAfter === "number" && Number.isFinite(bodyRetryAfter)) {
    return bodyRetryAfter;
  }

  const headerValue =
    typeof response.headers?.get === "function"
      ? response.headers.get("retry-after")
      : null;
  if (headerValue !== null) {
    const trimmed = headerValue.trim();
    if (/^\d+(?:\.\d+)?$/.test(trimmed)) {
      const parsed = Number(trimmed);
      if (Number.isFinite(parsed)) {
        return parsed;
      }
    }
  }

  return undefined;
}

/**
 * Lightweight native Web `fetch` client for the Telegram Bot API.
 * Handles 400 "message is not modified", 429 rate limits, and network/parse
 * failures cleanly via `TelegramResult` without throwing unhandled exceptions.
 */
export class TelegramClient implements TelegramApi {
  private readonly botToken: string;
  private readonly fetchImpl: typeof fetch;
  private readonly apiBaseUrl: string;

  constructor(
    botToken: string,
    fetchImpl: typeof fetch = fetch,
    apiBaseUrl = "https://api.telegram.org",
  ) {
    this.botToken = botToken;
    this.fetchImpl = fetchImpl;
    this.apiBaseUrl = apiBaseUrl.replace(/\/+$/, "");
  }

  sendMessage(payload: SendMessagePayload): Promise<TelegramResult<TelegramMessage>> {
    return this.callApi<TelegramMessage>("sendMessage", payload);
  }

  editMessageText(
    payload: EditMessageTextPayload,
  ): Promise<TelegramResult<TelegramMessage | boolean>> {
    return this.callApi<TelegramMessage | boolean>("editMessageText", payload);
  }

  answerCallbackQuery(
    payload: AnswerCallbackQueryPayload,
  ): Promise<TelegramResult<boolean>> {
    return this.callApi<boolean>("answerCallbackQuery", payload);
  }

  getChatMember(
    payload: GetChatMemberPayload,
  ): Promise<TelegramResult<TelegramChatMember>> {
    return this.callApi<TelegramChatMember>("getChatMember", payload);
  }

  private async callApi<T>(
    method: string,
    payload: TelegramPayload,
  ): Promise<TelegramResult<T>> {
    const url = `${this.apiBaseUrl}/bot${this.botToken}/${method}`;
    let response: Response;

    try {
      const init: RequestInit = {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
        },
        body: JSON.stringify(payload),
      };
      const fetchFn = this.fetchImpl;
      // Call globalThis.fetch directly when unchanged to avoid Illegal invocation in Workers.
      response =
        fetchFn === globalThis.fetch
          ? await globalThis.fetch(url, init)
          : await fetchFn(url, init);
    } catch (err) {
      const description =
        err instanceof Error && err.message.length > 0
          ? err.message
          : "Network request to Telegram API failed";
      return {
        ok: false,
        status: 0,
        description,
      };
    }

    const { body, rawText, parseError } = await readResponseBody<T>(response);

    const status =
      typeof body?.error_code === "number" ? body.error_code : response.status;
    const fallbackStatusText =
      typeof response.statusText === "string" && response.statusText.trim().length > 0
        ? response.statusText.trim()
        : `HTTP ${status}`;

    const description =
      typeof body?.description === "string" && body.description.trim().length > 0
        ? body.description.trim()
        : body === null && rawText.trim().length > 0
          ? rawText.trim().slice(0, 300)
          : (parseError ?? fallbackStatusText);

    const is400 = response.status === 400 || body?.error_code === 400;
    if (is400 && MESSAGE_NOT_MODIFIED_RE.test(description)) {
      return { ok: true, notModified: true };
    }

    const is429 = response.status === 429 || body?.error_code === 429;
    if (is429) {
      const retryAfter = extractRetryAfter(body, response);
      return retryAfter !== undefined
        ? {
            ok: false,
            rateLimited: true,
            retryAfter,
            description,
          }
        : {
            ok: false,
            rateLimited: true,
            description,
          };
    }

    const isHttpOk =
      typeof response.ok === "boolean"
        ? response.ok
        : response.status >= 200 && response.status < 300;

    if (isHttpOk && body?.ok === true) {
      if (body.result !== undefined) {
        return {
          ok: true,
          data: body.result,
        };
      }
      return {
        ok: false,
        status: response.status,
        description: "Telegram API response missing result",
      };
    }

    if (parseError !== undefined && isHttpOk) {
      return {
        ok: false,
        status: response.status,
        description: `Invalid Telegram API response: ${parseError}`,
      };
    }

    return {
      ok: false,
      status,
      description,
    };
  }
}
