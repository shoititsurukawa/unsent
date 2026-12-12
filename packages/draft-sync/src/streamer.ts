import { DraftSender, type SeqEdit, type SeqSnapshot } from "./sender";

export interface DraftStreamerOptions {
  /** At most one edit per interval. The first keystroke after a pause goes out at once. */
  intervalMs?: number;
  /** `firstChangeAt` is when the oldest keystroke in this edit happened (for latency stats). */
  onEdit: (edit: SeqEdit, firstChangeAt: number) => void;
  onSet: (snapshot: SeqSnapshot) => void;
  /** Where the server's copy of this draft starts. */
  initial?: SeqSnapshot;
  now?: () => number;
}

/**
 * Wraps DraftSender with throttling: fast typing becomes one edit every `intervalMs`
 * instead of one per keystroke, without delaying the first keystroke.
 */
export class DraftStreamer {
  private readonly sender: DraftSender;
  private readonly intervalMs: number;
  private readonly onEdit: DraftStreamerOptions["onEdit"];
  private readonly onSet: DraftStreamerOptions["onSet"];
  private readonly now: () => number;
  private pending: string | null = null;
  private firstChangeAt = 0;
  private lastSentAt = Number.NEGATIVE_INFINITY;
  private timer: ReturnType<typeof setTimeout> | undefined;

  constructor(options: DraftStreamerOptions) {
    this.sender = new DraftSender(options.initial);
    this.intervalMs = options.intervalMs ?? 40;
    this.onEdit = options.onEdit;
    this.onSet = options.onSet;
    this.now = options.now ?? Date.now;
  }

  /** The latest text, sent or not. */
  get text(): string {
    return this.pending ?? this.sender.text;
  }

  /** Call on every change of the input. */
  update(text: string): void {
    const now = this.now();
    if (this.pending === null) this.firstChangeAt = now;
    this.pending = text;
    const wait = this.lastSentAt + this.intervalMs - now;
    if (wait <= 0) this.flush();
    else this.timer ??= setTimeout(() => this.flush(), wait);
  }

  /** Sends whatever is pending now. */
  flush(): void {
    this.cancelTimer();
    if (this.pending === null) return;
    const text = this.pending;
    this.pending = null;
    const edit = this.sender.next(text);
    if (!edit) return;
    this.lastSentAt = this.now();
    this.onEdit(edit, this.firstChangeAt);
  }

  /** Empties the draft at once. Call right before sending the message. */
  clear(): void {
    if (this.pending === null) this.firstChangeAt = this.now();
    this.pending = "";
    this.flush();
  }

  /** The other side lost track: send the whole current text. */
  resync(): void {
    this.cancelTimer();
    const text = this.text;
    this.pending = null;
    this.lastSentAt = this.now();
    this.onSet(this.sender.snapshot(text));
  }

  dispose(): void {
    this.cancelTimer();
    this.pending = null;
  }

  private cancelTimer(): void {
    if (this.timer !== undefined) clearTimeout(this.timer);
    this.timer = undefined;
  }
}
