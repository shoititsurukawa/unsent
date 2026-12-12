/** A small WebSocket client for tests and the latency benchmark. */
import WebSocket from "ws";
import type { ClientEvent, ServerEvent, ServerEventOf, User } from "@unsent/protocol";

type Waiter = { match: (event: ServerEvent) => boolean; resolve: (event: ServerEvent) => void };

export class TestClient {
  /** Events nobody waited for yet, oldest first. */
  readonly inbox: ServerEvent[] = [];
  private waiters: Waiter[] = [];
  private readonly closedPromise: Promise<{ code: number }>;

  private constructor(private readonly ws: WebSocket) {
    ws.on("message", (data) => {
      const event = JSON.parse(data.toString()) as ServerEvent;
      const index = this.waiters.findIndex((w) => w.match(event));
      if (index === -1) {
        this.inbox.push(event);
        return;
      }
      const [waiter] = this.waiters.splice(index, 1);
      waiter?.resolve(event);
    });
    this.closedPromise = new Promise((resolve) => ws.on("close", (code) => resolve({ code })));
  }

  static connect(url: string): Promise<TestClient> {
    return new Promise((resolve, reject) => {
      const ws = new WebSocket(url);
      ws.once("open", () => resolve(new TestClient(ws)));
      ws.once("error", reject);
    });
  }

  send(event: ClientEvent): void {
    this.ws.send(JSON.stringify(event));
  }

  sendRaw(data: string): void {
    this.ws.send(data);
  }

  /** The next event of this type (and matching `filter`), from the inbox or the network. */
  next<T extends ServerEvent["type"]>(
    type: T,
    filter: (event: ServerEventOf<T>) => boolean = () => true,
    timeoutMs = 2000,
  ): Promise<ServerEventOf<T>> {
    const match = (event: ServerEvent): boolean => event.type === type && filter(event as ServerEventOf<T>);
    const index = this.inbox.findIndex(match);
    if (index !== -1) return Promise.resolve(this.inbox.splice(index, 1)[0] as ServerEventOf<T>);

    return new Promise((resolve, reject) => {
      const waiter: Waiter = {
        match,
        resolve: (event) => {
          clearTimeout(timer);
          resolve(event as ServerEventOf<T>);
        },
      };
      const timer = setTimeout(() => {
        this.waiters = this.waiters.filter((w) => w !== waiter);
        reject(new Error(`timed out waiting for "${type}"`));
      }, timeoutMs);
      this.waiters.push(waiter);
    });
  }

  /** Waits until the server has handled everything sent so far (it answers in order). */
  async sync(): Promise<void> {
    const t = Math.random();
    this.send({ type: "ping", t });
    await this.next("pong", (e) => e.t === t);
  }

  async join(name: string, chatId: string, userId?: string): Promise<{ user: User; state: ServerEventOf<"chat.state"> }> {
    this.send(userId ? { type: "hello", name, userId } : { type: "hello", name });
    const { user } = await this.next("welcome");
    this.send({ type: "chat.open", chatId });
    const state = await this.next("chat.state");
    return { user, state };
  }

  closed(): Promise<{ code: number }> {
    return this.closedPromise;
  }

  async close(): Promise<void> {
    if (this.ws.readyState === WebSocket.CLOSED) return;
    this.ws.close();
    await this.closedPromise;
  }
}
