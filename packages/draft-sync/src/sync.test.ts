import { describe, expect, it } from "vitest";
import { DraftReceiver } from "./receiver";
import { DraftSender } from "./sender";

describe("DraftSender", () => {
  it("numbers each change and skips non-changes", () => {
    const sender = new DraftSender();
    expect(sender.next("h")).toEqual({ seq: 1, pos: 0, del: 0, ins: "h" });
    expect(sender.next("h")).toBeNull();
    expect(sender.next("hi")).toEqual({ seq: 2, pos: 1, del: 0, ins: "i" });
    expect(sender.currentSeq).toBe(2);
  });

  it("can start from the server's copy", () => {
    const sender = new DraftSender({ seq: 7, text: "hey" });
    expect(sender.next("hey!")).toEqual({ seq: 8, pos: 3, del: 0, ins: "!" });
  });

  it("makes snapshots that continue the numbering", () => {
    const sender = new DraftSender();
    sender.next("a");
    expect(sender.snapshot("abc")).toEqual({ seq: 2, text: "abc" });
    expect(sender.next("abcd")).toEqual({ seq: 3, pos: 3, del: 0, ins: "d" });
  });
});

describe("DraftReceiver", () => {
  it("rebuilds the writer's text step by step", () => {
    const steps = ["H", "Hi", "Hi t", "Hi th", "Hi there", "Hi ther", "Hello ther", "Hello there!", ""];
    const sender = new DraftSender();
    const receiver = new DraftReceiver();
    for (const text of steps) {
      const edit = sender.next(text);
      if (!edit) continue;
      expect(receiver.update(edit)).toBe("applied");
      expect(receiver.text).toBe(text);
    }
  });

  it("puts the caret right after the latest change", () => {
    const receiver = new DraftReceiver({ text: "Hi there" });
    receiver.update({ seq: 1, pos: 1, del: 1, ins: "ello" });
    expect(receiver.text).toBe("Hello there");
    expect(receiver.caret).toBe(5);
  });

  it("ignores edits it already has", () => {
    const receiver = new DraftReceiver();
    receiver.update({ seq: 1, pos: 0, del: 0, ins: "a" });
    expect(receiver.update({ seq: 1, pos: 0, del: 0, ins: "a" })).toBe("duplicate");
    expect(receiver.text).toBe("a");
  });

  it("reports a missed edit once, then waits for a snapshot", () => {
    const receiver = new DraftReceiver();
    receiver.update({ seq: 1, pos: 0, del: 0, ins: "a" });
    expect(receiver.update({ seq: 3, pos: 2, del: 0, ins: "c" })).toBe("gap");
    expect(receiver.update({ seq: 4, pos: 3, del: 0, ins: "d" })).toBe("waiting");
    expect(receiver.inSync).toBe(false);

    receiver.snapshot({ seq: 4, text: "abcd" });
    expect(receiver.inSync).toBe(true);
    expect(receiver.update({ seq: 4, pos: 3, del: 0, ins: "d" })).toBe("duplicate");
    expect(receiver.update({ seq: 5, pos: 4, del: 0, ins: "e" })).toBe("applied");
    expect(receiver.text).toBe("abcde");
  });

  it("treats an edit that doesn't fit the text as a gap", () => {
    const receiver = new DraftReceiver({ text: "ab" });
    expect(receiver.update({ seq: 1, pos: 5, del: 0, ins: "x" })).toBe("gap");
    expect(receiver.text).toBe("ab");
  });

  it("treats text over maxLength as a gap", () => {
    const receiver = new DraftReceiver({ maxLength: 3 });
    expect(receiver.update({ seq: 1, pos: 0, del: 0, ins: "abcd" })).toBe("gap");
    expect(receiver.text).toBe("");
  });
});
