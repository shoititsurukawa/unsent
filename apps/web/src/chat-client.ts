/**
 * Everything a chat screen needs, independent of React: the connection, live drafts in
 * both directions, messages and the outbox. Phase 4 reuses it in the Expo app.
 */
import { DraftReceiver, DraftStreamer } from "@unsent/draft-sync";
import {
  CLOSE_CODES,
  ClientEventSchema,
  type ClientEvent,
  type Message,
  type ServerEvent,
  type ServerEventOf,
  type User,
} from "@unsent/protocol";
import { makeId } from "./ids";
import { ServerClock } from "./server-clock";

export type ConnectionStatus = "connecting" | "online" | "offline" | "replaced";

export interface ChatMessage extends Message {
  /** Sent by me and not confirmed by the server yet. */
  pending: boolean;
}

export interface LiveDraft {
  user: User;
  text: string;
  caret: number;
  /** How far behind their typing we are, smoothed. Null until measured. */
  lagMs: number | null;
}

export interface ChatState {
  status: ConnectionStatus;
  me: User;
  viewers: User[];
  messages: ChatMessage[];
  drafts: LiveDraft[];
  rttMs: number | null;
}

export interface ChatClientOptions {
  url: string;
  chatId: string;
  name: string;
  userId: string;
}

const PING_EVERY_MS = 2000;

export class ChatClient {
  private state: ChatState;
  private readonly listeners = new Set<() => void>();
  private ws: WebSocket | null = null;
  private inChat = false;
  private stopped = false;
  private retries = 0;
  private pingTimer: ReturnType<typeof setInterval> | undefined;
  private reconnectTimer: ReturnType<typeof setTimeout> | undefined;
  private streamer: DraftStreamer | null = null;
  private receivers = new Map<string, DraftReceiver>();
  private readonly lag = new Map<string, number>();
  /** My messages the server hasn't confirmed, by clientMsgId. Resent after a reconnect. */
  private readonly outbox = new Map<string, Message>();
  private readonly clock = new ServerClock();
  private input = "";

  constructor(private readonly options: ChatClientOptions) {
    this.state = {
      status: "connecting",
      me: { id: options.userId, name: options.name },
      viewers: [],
      messages: [],
      drafts: [],
      rttMs: null,
    };
    this.connect();
  }

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  getState = (): ChatState => this.state;

  /** Call on every change of the message box. */
  updateDraft(text: string): void {
    this.input = text;
    this.streamer?.update(text);
  }

  /** Returns false if the text can't be sent (empty or too long). */
  sendMessage(text: string): boolean {
    const { chatId } = this.options;
    const body = text.trim();
    const clientMsgId = makeId();
    if (!ClientEventSchema.safeParse({ type: "message.send", chatId, clientMsgId, body }).success) return false;

    this.input = "";
    this.streamer?.clear(); // the live bubble disappears just before the message arrives
    const message: Message = { id: clientMsgId, chatId, sender: this.state.me, body, clientMsgId, sentAt: Date.now() };
    this.outbox.set(clientMsgId, message);
    if (this.inChat) this.send({ type: "message.send", chatId, clientMsgId, body });
    this.setState({ messages: [...this.state.messages, { ...message, pending: true }] });
    return true;
  }

  close(): void {
    this.stopped = true;
    clearTimeout(this.reconnectTimer);
    const ws = this.ws;
    this.ws = null;
    this.teardown();
    // Closing mid-handshake makes browsers log a warning, so wait for the handshake to finish.
    if (ws?.readyState === WebSocket.CONNECTING) ws.onopen = () => ws.close(1000);
    else ws?.close(1000);
  }

  private connect(): void {
    if (this.stopped) return;
    this.setState({ status: "connecting" });
    const ws = new WebSocket(this.options.url);
    this.ws = ws;

    ws.onopen = () => {
      this.retries = 0;
      this.send({ type: "hello", name: this.options.name, userId: this.options.userId });
      this.ping();
      this.pingTimer = setInterval(() => this.ping(), PING_EVERY_MS);
    };
    ws.onmessage = (e: MessageEvent<string>) => {
      let event: ServerEvent;
      try {
        event = JSON.parse(e.data) as ServerEvent;
      } catch {
        return;
      }
      this.handle(event);
    };
    ws.onclose = (e) => {
      if (this.ws !== ws) return; // closed on purpose
      this.ws = null;
      this.teardown();
      if (e.code === CLOSE_CODES.replaced) {
        this.setState({ status: "replaced" });
        return;
      }
      this.setState({ status: "offline" });
      const delay = Math.min(500 * 2 ** this.retries, 5000);
      this.retries += 1;
      this.reconnectTimer = setTimeout(() => this.connect(), delay);
    };
  }

  private teardown(): void {
    clearInterval(this.pingTimer);
    this.inChat = false;
    this.streamer?.dispose();
    this.streamer = null;
    this.receivers.clear();
    this.lag.clear();
    this.setState({ viewers: [], drafts: [] });
  }

  private handle(event: ServerEvent): void {
    if ("chatId" in event && event.chatId !== this.options.chatId) return;
    switch (event.type) {
      case "welcome":
        this.setState({ me: event.user });
        this.send({ type: "chat.open", chatId: this.options.chatId });
        return;
      case "chat.state":
        return this.onChatState(event);
      case "presence":
        return this.onPresence(event);
      case "draft.update":
        return this.onDraftUpdate(event);
      case "draft.snapshot":
        this.receiverFor(event.userId).snapshot(event);
        return this.refreshDrafts();
      case "draft.reset":
        this.streamer?.resync();
        return;
      case "message.new":
        return this.onMessage(event.message);
      case "pong":
        this.clock.addSample(event.t, event.serverTime, Date.now());
        this.setState({ rttMs: this.clock.rtt });
        return;
      case "error":
        console.warn(`[server] ${event.code}: ${event.message}`);
        return;
    }
  }

  private onChatState(event: ServerEventOf<"chat.state">): void {
    const { chatId } = this.options;
    const myId = this.state.me.id;
    this.inChat = true;

    this.receivers = new Map(
      event.drafts.filter((d) => d.userId !== myId).map((d) => [d.userId, new DraftReceiver({ seq: d.seq, text: d.text })]),
    );
    this.lag.clear();

    const mine = event.drafts.find((d) => d.userId === myId);
    this.streamer?.dispose();
    this.streamer = new DraftStreamer({
      initial: mine ? { seq: mine.seq, text: mine.text } : undefined,
      onEdit: (edit, firstChangeAt) =>
        this.send({ type: "draft.update", chatId, ...edit, ts: Math.round(this.clock.toServerTime(firstChangeAt)) }),
      onSet: (snapshot) => this.send({ type: "draft.set", chatId, ...snapshot }),
    });
    this.streamer.update(this.input); // pick up whatever was typed while offline

    // Resend what the server didn't get before the connection dropped.
    for (const message of event.messages) this.outbox.delete(message.clientMsgId);
    for (const message of this.outbox.values()) {
      this.send({ type: "message.send", chatId, clientMsgId: message.clientMsgId, body: message.body });
    }

    this.setState({
      status: "online",
      viewers: event.viewers,
      messages: [
        ...event.messages.map((m) => ({ ...m, pending: false })),
        ...[...this.outbox.values()].map((m) => ({ ...m, pending: true })),
      ],
    });
    this.refreshDrafts();
  }

  private onPresence(event: ServerEventOf<"presence">): void {
    const { user } = event;
    // Either way their draft starts over: the server gives every new viewer an empty one.
    this.receivers.delete(user.id);
    this.lag.delete(user.id);
    const others = this.state.viewers.filter((u) => u.id !== user.id);
    this.setState({ viewers: event.viewing ? [...others, user] : others });
    this.refreshDrafts();
  }

  private onDraftUpdate(event: ServerEventOf<"draft.update">): void {
    if (event.userId === this.state.me.id) return;
    const result = this.receiverFor(event.userId).update(event);
    if (result === "gap") this.send({ type: "draft.resync", chatId: this.options.chatId, userId: event.userId });
    if (result === "applied" && event.ts !== undefined) {
      const sample = Math.max(0, this.clock.now() - event.ts);
      const previous = this.lag.get(event.userId);
      this.lag.set(event.userId, previous === undefined ? sample : previous * 0.7 + sample * 0.3);
    }
    this.refreshDrafts();
  }

  private onMessage(message: Message): void {
    this.outbox.delete(message.clientMsgId);
    const confirmed: ChatMessage = { ...message, pending: false };
    const { messages } = this.state;
    const index = messages.findIndex((m) => m.clientMsgId === message.clientMsgId);
    this.setState({
      messages: index === -1 ? [...messages, confirmed] : messages.map((m, i) => (i === index ? confirmed : m)),
    });
  }

  private receiverFor(userId: string): DraftReceiver {
    let receiver = this.receivers.get(userId);
    if (!receiver) {
      receiver = new DraftReceiver();
      this.receivers.set(userId, receiver);
    }
    return receiver;
  }

  private refreshDrafts(): void {
    const drafts: LiveDraft[] = [];
    for (const [userId, receiver] of this.receivers) {
      if (!receiver.text || userId === this.state.me.id) continue;
      const user = this.state.viewers.find((u) => u.id === userId) ?? { id: userId, name: "Someone" };
      drafts.push({ user, text: receiver.text, caret: receiver.caret, lagMs: this.lag.get(userId) ?? null });
    }
    this.setState({ drafts });
  }

  private ping(): void {
    this.send({ type: "ping", t: Date.now() });
  }

  private send(event: ClientEvent): void {
    if (this.ws?.readyState === WebSocket.OPEN) this.ws.send(JSON.stringify(event));
  }

  private setState(patch: Partial<ChatState>): void {
    this.state = { ...this.state, ...patch };
    for (const listener of this.listeners) listener();
  }
}
