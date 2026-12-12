/** One change to a draft: replace `del` characters at `pos` with `ins`. */
export interface DraftEdit {
  pos: number;
  del: number;
  ins: string;
}

const isHighSurrogate = (code: number) => code >= 0xd800 && code <= 0xdbff;
const isLowSurrogate = (code: number) => code >= 0xdc00 && code <= 0xdfff;

/**
 * The single edit that turns `prev` into `next`, or null if they are equal.
 *
 * Finds the common prefix and suffix and replaces what is between them. Typing, backspace,
 * pasting and replacing a selection all produce one small edit. Never splits an emoji
 * (a surrogate pair), so `ins` is always valid text.
 */
export function diffText(prev: string, next: string): DraftEdit | null {
  if (prev === next) return null;

  const shorter = Math.min(prev.length, next.length);
  let start = 0;
  while (start < shorter && prev.charCodeAt(start) === next.charCodeAt(start)) start++;
  if (start > 0 && isHighSurrogate(prev.charCodeAt(start - 1))) start--;

  let endPrev = prev.length;
  let endNext = next.length;
  while (endPrev > start && endNext > start && prev.charCodeAt(endPrev - 1) === next.charCodeAt(endNext - 1)) {
    endPrev--;
    endNext--;
  }
  if (endPrev < prev.length && isLowSurrogate(prev.charCodeAt(endPrev))) {
    endPrev++;
    endNext++;
  }

  return { pos: start, del: endPrev - start, ins: next.slice(start, endNext) };
}

/** Applies an edit. Throws a RangeError if the edit doesn't fit the text. */
export function applyEdit(text: string, edit: DraftEdit): string {
  if (edit.pos < 0 || edit.del < 0 || edit.pos + edit.del > text.length) {
    throw new RangeError(`edit (pos ${edit.pos}, del ${edit.del}) doesn't fit text of length ${text.length}`);
  }
  return text.slice(0, edit.pos) + edit.ins + text.slice(edit.pos + edit.del);
}
