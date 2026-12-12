import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { SeqEdit, SeqSnapshot } from "./sender";
import { DraftStreamer } from "./streamer";

function setup(intervalMs = 40) {
  const edits: Array<{ edit: SeqEdit; firstChangeAt: number }> = [];
  const sets: SeqSnapshot[] = [];
  const streamer = new DraftStreamer({
    intervalMs,
    onEdit: (edit, firstChangeAt) => edits.push({ edit, firstChangeAt }),
    onSet: (snapshot) => sets.push(snapshot),
  });
  return { streamer, edits, sets };
}

describe("DraftStreamer", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("sends the first keystroke right away", () => {
    const { streamer, edits } = setup();
    streamer.update("h");
    expect(edits).toHaveLength(1);
    expect(edits[0]?.edit).toEqual({ seq: 1, pos: 0, del: 0, ins: "h" });
  });

  it("batches fast typing into one edit per interval", () => {
    const { streamer, edits } = setup(40);
    const start = Date.now();
    streamer.update("h");
    vi.advanceTimersByTime(10);
    streamer.update("he");
    vi.advanceTimersByTime(10);
    streamer.update("hel");
    expect(edits).toHaveLength(1);

    vi.advanceTimersByTime(20);
    expect(edits).toHaveLength(2);
    expect(edits[1]?.edit).toEqual({ seq: 2, pos: 1, del: 0, ins: "el" });
    // Measured from the oldest keystroke in the batch ("he"), not from when it was sent.
    expect(edits[1]?.firstChangeAt).toBe(start + 10);
  });

  it("empties the draft at once on clear() and drops pending text", () => {
    const { streamer, edits } = setup();
    streamer.update("hi");
    vi.advanceTimersByTime(5);
    streamer.update("hi there");
    streamer.clear();
    expect(edits.map((e) => e.edit)).toEqual([
      { seq: 1, pos: 0, del: 0, ins: "hi" },
      { seq: 2, pos: 0, del: 2, ins: "" },
    ]);
    vi.advanceTimersByTime(100);
    expect(edits).toHaveLength(2);
  });

  it("sends the whole current text on resync()", () => {
    const { streamer, edits, sets } = setup();
    streamer.update("abc");
    vi.advanceTimersByTime(5);
    streamer.update("abcd");
    streamer.resync();
    expect(sets).toEqual([{ seq: 2, text: "abcd" }]);

    vi.advanceTimersByTime(50);
    streamer.update("abcde");
    expect(edits.at(-1)?.edit).toEqual({ seq: 3, pos: 4, del: 0, ins: "e" });
  });
});
