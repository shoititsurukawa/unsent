import { applyEdit } from "./diff";
import type { SeqEdit, SeqSnapshot } from "./sender";

/**
 * - applied: the edit was the next one and is now part of the text
 * - duplicate: already had it, ignored
 * - gap: an edit was missed (or didn't fit); ask for a snapshot. Reported once.
 * - waiting: still waiting for that snapshot, ignored
 */
export type ReceiveResult = "applied" | "duplicate" | "gap" | "waiting";

export interface DraftReceiverOptions {
  seq?: number;
  text?: string;
  /** Edits that would make the text longer than this count as a gap. */
  maxLength?: number;
}

/** The watching side (and the server). Rebuilds someone's draft from their numbered edits. */
export class DraftReceiver {
  private _text: string;
  private _seq: number;
  private _caret: number;
  private synced = true;
  private readonly maxLength: number;

  constructor({ seq = 0, text = "", maxLength = Number.POSITIVE_INFINITY }: DraftReceiverOptions = {}) {
    this._seq = seq;
    this._text = text;
    this._caret = text.length;
    this.maxLength = maxLength;
  }

  get text(): string {
    return this._text;
  }

  get seq(): number {
    return this._seq;
  }

  /** Where the writer's cursor probably is: right after their last change. */
  get caret(): number {
    return this._caret;
  }

  get inSync(): boolean {
    return this.synced;
  }

  update(edit: SeqEdit): ReceiveResult {
    if (!this.synced) return "waiting";
    if (edit.seq <= this._seq) return "duplicate";
    if (edit.seq !== this._seq + 1) return this.loseSync();

    let text: string;
    try {
      text = applyEdit(this._text, edit);
    } catch {
      return this.loseSync();
    }
    if (text.length > this.maxLength) return this.loseSync();

    this._text = text;
    this._seq = edit.seq;
    this._caret = edit.pos + edit.ins.length;
    return "applied";
  }

  snapshot({ seq, text }: SeqSnapshot): void {
    this._seq = seq;
    this._text = text;
    this._caret = text.length;
    this.synced = true;
  }

  private loseSync(): "gap" {
    this.synced = false;
    return "gap";
  }
}
