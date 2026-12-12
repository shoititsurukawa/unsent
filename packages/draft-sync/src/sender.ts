import { diffText, type DraftEdit } from "./diff";

export interface SeqEdit extends DraftEdit {
  seq: number;
}

export interface SeqSnapshot {
  seq: number;
  text: string;
}

/**
 * The typing side. Remembers the last text the other side has, and turns each new
 * text into a numbered edit. Only one person ever writes a draft, so no merge logic is needed.
 */
export class DraftSender {
  private lastSent: string;
  private seq: number;

  constructor(initial: SeqSnapshot = { seq: 0, text: "" }) {
    this.seq = initial.seq;
    this.lastSent = initial.text;
  }

  get text(): string {
    return this.lastSent;
  }

  get currentSeq(): number {
    return this.seq;
  }

  /** The edit that brings the other side to `text`, or null if nothing changed. */
  next(text: string): SeqEdit | null {
    const edit = diffText(this.lastSent, text);
    if (!edit) return null;
    this.lastSent = text;
    this.seq += 1;
    return { seq: this.seq, ...edit };
  }

  /** The whole text as a snapshot, for when the other side lost track. */
  snapshot(text: string): SeqSnapshot {
    this.lastSent = text;
    this.seq += 1;
    return { seq: this.seq, text };
  }
}
