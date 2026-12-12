import { describe, expect, it } from "vitest";
import { applyEdit, diffText } from "./diff";

/** Small seeded random generator, so the randomized test is repeatable. */
function mulberry32(seed: number) {
  return () => {
    seed |= 0;
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const hasLoneSurrogate = (s: string) => /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/.test(s);

describe("diffText", () => {
  it("returns null when nothing changed", () => {
    expect(diffText("hi", "hi")).toBeNull();
  });

  it.each([
    ["typing at the end", "hel", "hell", { pos: 3, del: 0, ins: "l" }],
    ["typing at the start", "ello", "hello", { pos: 0, del: 0, ins: "h" }],
    ["typing in the middle", "helo", "hello", { pos: 3, del: 0, ins: "l" }],
    ["backspace", "hello", "hell", { pos: 4, del: 1, ins: "" }],
    ["deleting everything", "hello", "", { pos: 0, del: 5, ins: "" }],
    ["replacing a selection", "I love cats", "I love dogs", { pos: 7, del: 3, ins: "dog" }],
    ["pasting", "ab", "a123b", { pos: 1, del: 0, ins: "123" }],
  ])("handles %s", (_name, prev, next, expected) => {
    expect(diffText(prev, next)).toEqual(expected);
  });

  it("doesn't split an emoji that shares its first half with another", () => {
    // 😀 and 😃 start with the same UTF-16 code unit.
    const edit = diffText("a😀b", "a😃b");
    expect(edit).toEqual({ pos: 1, del: 2, ins: "😃" });
  });

  it("doesn't split an emoji that shares its second half with another", () => {
    const edit = diffText("😀", "𐘀");
    expect(edit).toEqual({ pos: 0, del: 2, ins: "𐘀" });
  });

  it("always rebuilds the new text, without broken emoji (randomized)", () => {
    const random = mulberry32(42);
    const alphabet = ["a", "b", " ", "é", "😀", "😃", "\n"];
    const randomText = () =>
      Array.from({ length: Math.floor(random() * 12) }, () => alphabet[Math.floor(random() * alphabet.length)]).join("");

    for (let i = 0; i < 5000; i++) {
      const prev = randomText();
      const next = randomText();
      const edit = diffText(prev, next);
      if (!edit) {
        expect(prev).toBe(next);
        continue;
      }
      expect(applyEdit(prev, edit)).toBe(next);
      expect(hasLoneSurrogate(edit.ins)).toBe(false);
    }
  });
});

describe("applyEdit", () => {
  it("applies an edit", () => {
    expect(applyEdit("hello world", { pos: 6, del: 5, ins: "there" })).toBe("hello there");
  });

  it("refuses an edit that doesn't fit", () => {
    expect(() => applyEdit("abc", { pos: 2, del: 5, ins: "" })).toThrow(RangeError);
    expect(() => applyEdit("abc", { pos: 9, del: 0, ins: "x" })).toThrow(RangeError);
  });
});
