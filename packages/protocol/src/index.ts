/**
 * The WebSocket protocol shared by the server and every client.
 *
 * Client → server events are validated with zod (the server never trusts input).
 * Server → client events are plain TypeScript types.
 */
import { z } from "zod";

/** Path of the WebSocket endpoint on the realtime server. */
export const WS_PATH = "/ws";

export const LIMITS = {
  nameMax: 32,
  textMax: 4000,
  idMax: 64,
} as const;

/** WebSocket close codes the server uses on purpose. */
export const CLOSE_CODES = {
  /** The same user connected again somewhere else; this connection should not reconnect. */
  replaced: 4000,
} as const;

const chatId = z.string().regex(/^[a-z0-9][a-z0-9-]{0,31}$/, "chat ids are 1-32 characters: a-z, 0-9 and -");
const id = z.string().min(1).max(LIMITS.idMax);
const seq = z.number().int().min(0);
const position = z.number().int().min(0).max(LIMITS.textMax);
const draftText = z.string().max(LIMITS.textMax);

export const ClientEventSchema = z.discriminatedUnion("type", [
  /** First event on every connection. `userId` lets a reconnecting tab keep its identity. */
  z.object({ type: z.literal("hello"), name: z.string().trim().min(1).max(LIMITS.nameMax), userId: id.optional() }),
  /** "I'm looking at this chat": subscribe to its messages and live drafts. */
  z.object({ type: z.literal("chat.open"), chatId }),
  z.object({ type: z.literal("chat.close"), chatId }),
  /**
   * One change to my draft: replace `del` characters at `pos` with `ins`.
   * `seq` goes up by exactly 1 per change. `ts` is when the change was typed, in server-clock ms.
   */
  z.object({
    type: z.literal("draft.update"),
    chatId,
    seq,
    pos: position,
    del: position,
    ins: draftText,
    ts: z.number().optional(),
  }),
  /** My whole draft, sent when the server asks for it with draft.reset. */
  z.object({ type: z.literal("draft.set"), chatId, seq, text: draftText }),
  /** "I missed an update from this user": ask for their full draft. */
  z.object({ type: z.literal("draft.resync"), chatId, userId: id }),
  z.object({
    type: z.literal("message.send"),
    chatId,
    clientMsgId: id,
    body: z.string().trim().min(1).max(LIMITS.textMax),
  }),
  /** Clock sync and round-trip measurement. */
  z.object({ type: z.literal("ping"), t: z.number() }),
]);

export type ClientEvent = z.infer<typeof ClientEventSchema>;
export type ClientEventOf<T extends ClientEvent["type"]> = Extract<ClientEvent, { type: T }>;

export type ParseResult = { ok: true; event: ClientEvent } | { ok: false; error: string };

export function parseClientEvent(raw: string): ParseResult {
  let data: unknown;
  try {
    data = JSON.parse(raw);
  } catch {
    return { ok: false, error: "invalid JSON" };
  }
  const result = ClientEventSchema.safeParse(data);
  if (result.success) return { ok: true, event: result.data };
  const error = result.error.issues
    .map((issue) => `${issue.path.map(String).join(".") || "event"}: ${issue.message}`)
    .join("; ");
  return { ok: false, error };
}

export interface User {
  id: string;
  name: string;
}

export interface Message {
  id: string;
  chatId: string;
  sender: User;
  body: string;
  /** Id the sender's app picked, so it can match the server's copy to its pending message. */
  clientMsgId: string;
  sentAt: number;
}

export interface DraftSnapshot {
  userId: string;
  seq: number;
  text: string;
}

export type ErrorCode = "bad_request" | "not_joined" | "not_in_chat";

export type ServerEvent =
  | { type: "welcome"; user: User }
  /** Everything needed to show a chat, sent in reply to chat.open. */
  | { type: "chat.state"; chatId: string; viewers: User[]; messages: Message[]; drafts: DraftSnapshot[] }
  | { type: "presence"; chatId: string; user: User; viewing: boolean }
  | {
      type: "draft.update";
      chatId: string;
      userId: string;
      seq: number;
      pos: number;
      del: number;
      ins: string;
      ts?: number;
    }
  | { type: "draft.snapshot"; chatId: string; userId: string; seq: number; text: string }
  /** The server lost track of your draft: reply with draft.set. */
  | { type: "draft.reset"; chatId: string }
  | { type: "message.new"; chatId: string; message: Message }
  | { type: "pong"; t: number; serverTime: number }
  | { type: "error"; code: ErrorCode; message: string };

export type ServerEventOf<T extends ServerEvent["type"]> = Extract<ServerEvent, { type: T }>;
