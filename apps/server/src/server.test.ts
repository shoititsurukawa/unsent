import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { DraftReceiver, DraftSender } from "@unsent/draft-sync";
import { CLOSE_CODES } from "@unsent/protocol";
import { startServer, type RunningServer } from "./server";
import { TestClient } from "./test-client";

let server: RunningServer;
const open: TestClient[] = [];

beforeEach(async () => {
  server = await startServer({ port: 0 });
});

afterEach(async () => {
  await Promise.all(open.splice(0).map((client) => client.close()));
  await server.close();
});

async function connect(): Promise<TestClient> {
  const client = await TestClient.connect(server.url);
  open.push(client);
  return client;
}

/** Sends a typing sequence as numbered edits, like the app does. */
function typeInto(client: TestClient, chatId: string, steps: string[], sender = new DraftSender()): DraftSender {
  for (const text of steps) {
    const edit = sender.next(text);
    if (edit) client.send({ type: "draft.update", chatId, ...edit });
  }
  return sender;
}

describe("realtime server", () => {
  it("welcomes a client and keeps the user id it asked for", async () => {
    const a = await connect();
    a.send({ type: "hello", name: "  Ana  ", userId: "user-ana" });
    expect(await a.next("welcome")).toEqual({ type: "welcome", user: { id: "user-ana", name: "Ana" } });
  });

  it("tells viewers when someone opens the chat", async () => {
    const a = await connect();
    const b = await connect();
    const { user: ana } = await a.join("Ana", "room");
    const { user: bo, state } = await b.join("Bo", "room");

    expect(state.viewers.map((u) => u.name).sort()).toEqual(["Ana", "Bo"]);
    expect(await a.next("presence")).toMatchObject({ chatId: "room", user: bo, viewing: true });
    expect(ana.id).not.toBe(bo.id);
  });

  it("streams draft edits to other viewers but not back to the writer", async () => {
    const a = await connect();
    const b = await connect();
    const { user: ana } = await a.join("Ana", "room");
    await b.join("Bo", "room");

    const steps = ["h", "he", "hel", "help", "hel", "hello", "hello!"];
    typeInto(a, "room", steps);

    const receiver = new DraftReceiver();
    for (const expected of steps) {
      const update = await b.next("draft.update");
      expect(update.userId).toBe(ana.id);
      expect(receiver.update(update)).toBe("applied");
      expect(receiver.text).toBe(expected);
    }

    await a.sync();
    expect(a.inbox.filter((e) => e.type === "draft.update")).toHaveLength(0);
  });

  it("forwards the typing timestamp so watchers can measure lag", async () => {
    const a = await connect();
    const b = await connect();
    await a.join("Ana", "room");
    await b.join("Bo", "room");

    a.send({ type: "draft.update", chatId: "room", seq: 1, pos: 0, del: 0, ins: "x", ts: 12345 });
    expect(await b.next("draft.update")).toMatchObject({ seq: 1, ins: "x", ts: 12345 });
  });

  it("gives someone who opens the chat late everyone's current draft", async () => {
    const a = await connect();
    const { user: ana } = await a.join("Ana", "room");
    typeInto(a, "room", ["I was", "I was typing"]);
    await a.sync();

    const b = await connect();
    const { state } = await b.join("Bo", "room");
    expect(state.drafts).toContainEqual({ userId: ana.id, seq: 2, text: "I was typing" });
  });

  it("broadcasts messages to everyone and doesn't post a repeated one twice", async () => {
    const a = await connect();
    const b = await connect();
    await a.join("Ana", "room");
    await b.join("Bo", "room");

    a.send({ type: "message.send", chatId: "room", clientMsgId: "m1", body: "  hi there  " });
    const forAna = await a.next("message.new");
    const forBo = await b.next("message.new");
    expect(forAna.message).toEqual(forBo.message);
    expect(forBo.message).toMatchObject({ body: "hi there", clientMsgId: "m1", sender: { name: "Ana" } });

    a.send({ type: "message.send", chatId: "room", clientMsgId: "m1", body: "hi there" });
    expect((await a.next("message.new")).message.id).toBe(forAna.message.id);
    await b.sync();
    expect(b.inbox.filter((e) => e.type === "message.new")).toHaveLength(0);

    const c = await connect();
    const { state } = await c.join("Cy", "room");
    expect(state.messages).toHaveLength(1);
  });

  it("asks the writer for the full text after a missed edit, then carries on", async () => {
    const a = await connect();
    const b = await connect();
    const { user: ana } = await a.join("Ana", "room");
    await b.join("Bo", "room");

    a.send({ type: "draft.update", chatId: "room", seq: 1, pos: 0, del: 0, ins: "a" });
    a.send({ type: "draft.update", chatId: "room", seq: 3, pos: 2, del: 0, ins: "c" }); // seq 2 never sent
    expect(await a.next("draft.reset")).toEqual({ type: "draft.reset", chatId: "room" });

    a.send({ type: "draft.update", chatId: "room", seq: 4, pos: 3, del: 0, ins: "d" }); // ignored until draft.set
    a.send({ type: "draft.set", chatId: "room", seq: 5, text: "fresh" });
    a.send({ type: "draft.update", chatId: "room", seq: 6, pos: 5, del: 0, ins: "!" });

    expect(await b.next("draft.snapshot")).toMatchObject({ userId: ana.id, seq: 5, text: "fresh" });
    const updates = [await b.next("draft.update"), await b.next("draft.update")];
    expect(updates.map((u) => u.seq)).toEqual([1, 6]);
  });

  it("answers draft.resync with a snapshot", async () => {
    const a = await connect();
    const b = await connect();
    const { user: ana } = await a.join("Ana", "room");
    await b.join("Bo", "room");
    typeInto(a, "room", ["abc"]);
    await a.sync();

    b.send({ type: "draft.resync", chatId: "room", userId: ana.id });
    expect(await b.next("draft.snapshot")).toMatchObject({ userId: ana.id, seq: 1, text: "abc" });
  });

  it("rejects bad input without dropping the connection", async () => {
    const a = await connect();
    a.sendRaw("not json");
    expect(await a.next("error")).toMatchObject({ code: "bad_request" });

    a.sendRaw(JSON.stringify({ type: "draft.update", chatId: "Not A Valid Id", seq: 1, pos: 0, del: 0, ins: "x" }));
    expect(await a.next("error")).toMatchObject({ code: "bad_request" });

    a.send({ type: "chat.open", chatId: "room" });
    expect(await a.next("error")).toMatchObject({ code: "not_joined" });

    await a.join("Ana", "room");
    a.send({ type: "message.send", chatId: "other", clientMsgId: "m1", body: "hi" });
    expect(await a.next("error")).toMatchObject({ code: "not_in_chat" });

    await a.sync(); // still connected
  });

  it("removes a user's presence and draft when they disconnect", async () => {
    const a = await connect();
    const b = await connect();
    const { user: ana } = await a.join("Ana", "room");
    await b.join("Bo", "room");
    typeInto(a, "room", ["bye"]);
    await b.next("draft.update");

    await a.close();
    expect(await b.next("presence", (e) => !e.viewing)).toMatchObject({ user: ana, viewing: false });

    const c = await connect();
    const { state } = await c.join("Cy", "room");
    expect(state.drafts.map((d) => d.userId)).not.toContain(ana.id);
  });

  it("closes the older connection when the same user connects again", async () => {
    const first = await connect();
    const b = await connect();
    await first.join("Ana", "room", "user-ana");
    await b.join("Bo", "room");

    const second = await connect();
    await second.join("Ana", "room", "user-ana");

    expect((await first.closed()).code).toBe(CLOSE_CODES.replaced);
    expect(await b.next("presence", (e) => !e.viewing)).toMatchObject({ user: { id: "user-ana" } });
    expect(await b.next("presence", (e) => e.viewing)).toMatchObject({ user: { id: "user-ana" } });
  });
});
