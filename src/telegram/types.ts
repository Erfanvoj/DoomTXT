/**
 * Strict TypeScript interfaces for the Telegram Bot API subset used by DOOM-TG.
 * Zero runtime dependencies and zero `any` types.
 */

export interface TelegramUser {
  id: number;
  is_bot?: boolean;
  first_name?: string;
  username?: string;
}

export interface TelegramChat {
  id: number;
  type: string;
}

export interface TelegramMessage {
  message_id: number;
  chat: TelegramChat;
  from?: TelegramUser;
  text?: string;
  date?: number;
}

export interface TelegramCallbackQuery {
  id: string;
  from: TelegramUser;
  message?: TelegramMessage;
  data?: string;
}

export interface TelegramUpdate {
  update_id: number;
  message?: TelegramMessage;
  callback_query?: TelegramCallbackQuery;
}

export interface InlineKeyboardButton {
  text: string;
  callback_data?: string;
  url?: string;
}

export interface InlineKeyboardMarkup {
  inline_keyboard: InlineKeyboardButton[][];
}

export type TelegramChatMemberStatus =
  | "creator"
  | "administrator"
  | "member"
  | "restricted"
  | "left"
  | "kicked";

export interface TelegramChatMember {
  status: TelegramChatMemberStatus | string;
  is_member?: boolean;
  user: TelegramUser;
}

export interface GetChatMemberPayload {
  chat_id: number | string;
  user_id: number;
}

export interface SendMessagePayload {
  chat_id: number | string;
  text: string;
  parse_mode?: "HTML";
  reply_markup?: InlineKeyboardMarkup;
  disable_web_page_preview?: boolean;
}

export interface EditMessageTextPayload {
  chat_id: number | string;
  message_id: number;
  text: string;
  parse_mode?: "HTML";
  reply_markup?: InlineKeyboardMarkup;
  disable_web_page_preview?: boolean;
}

export interface AnswerCallbackQueryPayload {
  callback_query_id: string;
  text?: string;
  show_alert?: boolean;
}

export interface TelegramApiResponse<T> {
  ok: boolean;
  result?: T;
  error_code?: number;
  description?: string;
  parameters?: {
    retry_after?: number;
  };
}

export type TelegramResult<T> =
  | { ok: true; data: T; notModified?: false }
  | { ok: true; notModified: true }
  | { ok: false; rateLimited: true; retryAfter?: number; description: string }
  | { ok: false; rateLimited?: false; status: number; description: string };
