import { randomUUID } from "node:crypto";
import { createServer, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { WebSocket, WebSocketServer } from "ws";
import { DraftReceiver } from "@unsent/draft-sync";
import {
  CLOSE_CODES,
  LIMITS,
  WS_PATH,
  parseClientEvent,
  type ClientEvent,
  type ClientEventOf,
  type ErrorCode,
  type Message,
  type ServerEvent,
  type User,
} from "@unsent/protocol";
import { createStaticHandler } from "./static-files";

/** Messages kept in memory per chat (Phase 2 moves them to PostgreSQL). */
const HISTORY_KEPT = 200;
/** Messages sent to someone who opens a chat. */
const HISTORY_SENT = 100;

interface Client {
  ws: WebSocket;
  user: User | null;
  chats: Set<string>;
  alive: boolean;
}

interface Chat {
  id: string;
  messages: Message[];
  /** Connections that have this chat open right now. Only they get drafts. */
  viewers: Set<Client>;
  /** Server copy of each viewer's draft, so late joiners can catch up. Never stored on disk. */
  drafts: Map<string, DraftReceiver>;
}

export interface ServerOptions {
  /** 0 picks a free port (used by tests). */
  port?: number;
  host?: string;
  heartbeatMs?: number;
  /** Folder with the built web app to serve over HTTP (used by `npm run share`). */
  staticDir?: string;
}

export interface RunningServer {
  port: number;
  url: string;
  close(): Promise<void>;
}

export async function startServer({
  port = 8787,
  host = "127.0.0.1",
  heartbeatMs = 30_000,
  staticDir,
}: ServerOptions = {}): Promise<RunningServer> {
  const chats = new Map<string, Chat>();
  const clients = new Set<Client>();
  const clientsByUser = new Map<string, Client>();
  const serveStatic = staticDir ? createStaticHandler(staticDir) : null;

  const http = createServer((req, res) => {
    if (req.url === "/health") return json(res, { ok: true, clients: clients.size, chats: chats.size });
    if (serveStatic && (req.method === "GET" || req.method === "HEAD")) {
      serveStatic(req, res).catch(() => {
        if (!res.headersSent) res.writeHead(500);
        res.end();
      });
      return;
    }
    res.writeHead(200, { "content-type": "text/plain; charset=utf-8" });
    res.end(`Unsent realtime server. WebSocket endpoint: ${WS_PATH}\n`);
  });

  const wss = new WebSocketServer({ server: http, path: WS_PATH, maxPayload: 64 * 1024 });

  wss.on("connection", (ws) => {
    const client: Client = { ws, user: null, chats: new Set(), alive: true };
    clients.add(client);
    ws.on("pong", () => {
      client.alive = true;
    });
    ws.on("message", (data, isBinary) => {
      if (isBinary) return sendError(client, "bad_request", "binary frames are not supported");
      const parsed = parseClientEvent(data.toString());
      if (!parsed.ok) return sendError(client, "bad_request", parsed.error);
      handle(client, parsed.event);
    });
    ws.on("close", () => {
      clients.delete(client);
      disconnect(client);
    });
  });

  // Drop connections that stopped answering (phone lost signal, laptop went to sleep...).
  const heartbeat = setInterval(() => {
    for (const client of clients) {
      if (!client.alive) {
        client.ws.terminate();
        continue;
      }
      client.alive = false;
      client.ws.ping();
    }
  }, heartbeatMs);

  function handle(client: Client, event: ClientEvent): void {
    switch (event.type) {
      case "ping":
        return send(client, { type: "pong", t: event.t, serverTime: Date.now() });
      case "hello":
        return hello(client, event);
    }

    const user = client.user;
    if (!user) return sendError(client, "not_joined", "send hello first");
    if (event.type === "chat.open") return openChat(client, user, event.chatId);

    const chat = client.chats.has(event.chatId) ? chats.get(event.chatId) : undefined;
    if (!chat) return sendError(client, "not_in_chat", `open chat "${event.chatId}" first`);

    switch (event.type) {
      case "chat.close":
        return leaveChat(client, chat);
      case "draft.update":
        return updateDraft(client, user, chat, event);
      case "draft.set": {
        const draft = chat.drafts.get(user.id);
        if (!draft) return;
        draft.snapshot({ seq: event.seq, text: event.text });
        return broadcast(
          chat,
          { type: "draft.snapshot", chatId: chat.id, userId: user.id, seq: event.seq, text: event.text },
          client,
        );
      }
      case "draft.resync": {
        const draft = chat.drafts.get(event.userId);
        return send(client, {
          type: "draft.snapshot",
          chatId: chat.id,
          userId: event.userId,
          seq: draft?.seq ?? 0,
          text: draft?.text ?? "",
        });
      }
      case "message.send":
        return sendMessage(client, user, chat, event);
    }
  }

  function hello(client: Client, event: ClientEventOf<"hello">): void {
    if (client.user) return sendError(client, "bad_request", "already said hello");
    const user: User = { id: event.userId ?? randomUUID(), name: event.name };
    // One connection per user: a reconnect or a second tab takes over from the old one.
    const previous = clientsByUser.get(user.id);
    if (previous) {
      disconnect(previous);
      previous.ws.close(CLOSE_CODES.replaced, "connected somewhere else");
    }
    client.user = user;
    clientsByUser.set(user.id, client);
    send(client, { type: "welcome", user });
  }

  function openChat(client: Client, user: User, chatId: string): void {
    let chat = chats.get(chatId);
    if (!chat) {
      chat = { id: chatId, messages: [], viewers: new Set(), drafts: new Map() };
      chats.set(chatId, chat);
    }
    const isNewViewer = !chat.viewers.has(client);
    chat.viewers.add(client);
    client.chats.add(chatId);
    if (!chat.drafts.has(user.id)) chat.drafts.set(user.id, new DraftReceiver({ maxLength: LIMITS.textMax }));

    send(client, {
      type: "chat.state",
      chatId,
      viewers: viewersOf(chat),
      messages: chat.messages.slice(-HISTORY_SENT),
      drafts: [...chat.drafts].map(([userId, draft]) => ({ userId, seq: draft.seq, text: draft.text })),
    });
    if (isNewViewer) broadcast(chat, { type: "presence", chatId, user, viewing: true }, client);
  }

  function leaveChat(client: Client, chat: Chat): void {
    chat.viewers.delete(client);
    client.chats.delete(chat.id);
    const user = client.user;
    if (user) {
      chat.drafts.delete(user.id);
      broadcast(chat, { type: "presence", chatId: chat.id, user, viewing: false });
    }
    if (chat.viewers.size === 0 && chat.messages.length === 0) chats.delete(chat.id);
  }

  function disconnect(client: Client): void {
    const user = client.user;
    if (!user) return;
    for (const chatId of [...client.chats]) {
      const chat = chats.get(chatId);
      if (chat) leaveChat(client, chat);
    }
    if (clientsByUser.get(user.id) === client) clientsByUser.delete(user.id);
    client.user = null;
  }

  function updateDraft(client: Client, user: User, chat: Chat, event: ClientEventOf<"draft.update">): void {
    const draft = chat.drafts.get(user.id);
    if (!draft) return;
    const { seq, pos, del, ins, ts } = event;
    switch (draft.update({ seq, pos, del, ins })) {
      case "applied":
        return broadcast(
          chat,
          { type: "draft.update", chatId: chat.id, userId: user.id, seq, pos, del, ins, ...(ts === undefined ? {} : { ts }) },
          client,
        );
      case "gap":
        return send(client, { type: "draft.reset", chatId: chat.id });
      case "duplicate":
      case "waiting":
        return;
    }
  }

  function sendMessage(client: Client, user: User, chat: Chat, event: ClientEventOf<"message.send">): void {
    // A resend after a reconnect: confirm it again instead of posting it twice.
    const existing = chat.messages.find((m) => m.clientMsgId === event.clientMsgId);
    if (existing) return send(client, { type: "message.new", chatId: chat.id, message: existing });

    const message: Message = {
      id: randomUUID(),
      chatId: chat.id,
      sender: user,
      body: event.body,
      clientMsgId: event.clientMsgId,
      sentAt: Date.now(),
    };
    chat.messages.push(message);
    if (chat.messages.length > HISTORY_KEPT) chat.messages.splice(0, chat.messages.length - HISTORY_KEPT);
    broadcast(chat, { type: "message.new", chatId: chat.id, message });
  }

  function viewersOf(chat: Chat): User[] {
    return [...chat.viewers].flatMap((viewer) => (viewer.user ? [viewer.user] : []));
  }

  function send(client: Client, event: ServerEvent): void {
    if (client.ws.readyState === WebSocket.OPEN) client.ws.send(JSON.stringify(event));
  }

  function broadcast(chat: Chat, event: ServerEvent, except?: Client): void {
    const data = JSON.stringify(event);
    for (const viewer of chat.viewers) {
      if (viewer !== except && viewer.ws.readyState === WebSocket.OPEN) viewer.ws.send(data);
    }
  }

  function sendError(client: Client, code: ErrorCode, message: string): void {
    send(client, { type: "error", code, message });
  }

  await new Promise<void>((resolve, reject) => {
    http.once("error", reject);
    http.listen(port, host, () => {
      http.off("error", reject);
      resolve();
    });
  });
  const actualPort = (http.address() as AddressInfo).port;

  return {
    port: actualPort,
    url: `ws://${host.includes(":") ? `[${host}]` : host}:${actualPort}${WS_PATH}`,
    close: () =>
      new Promise<void>((resolve) => {
        clearInterval(heartbeat);
        for (const client of clients) client.ws.terminate();
        wss.close();
        http.closeAllConnections();
        http.close(() => resolve());
      }),
  };
}

function json(res: ServerResponse, body: unknown): void {
  res.writeHead(200, { "content-type": "application/json" });
  res.end(JSON.stringify(body));
}
