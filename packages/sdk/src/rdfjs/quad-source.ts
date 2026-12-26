import type * as rdfjs from "@rdfjs/types";

/**
 * QuadSource opens the quads of an AsyncQuadStream. It is called once, when
 * the stream starts. signal aborts when the stream is destroyed, so a source
 * with side effects (such as deleting each record) can stop before the next.
 */
export type QuadSource = (
  signal: AbortSignal,
) => AsyncIterable<rdfjs.Quad> | Iterable<rdfjs.Quad>;

/** AsyncQuadStreamOptions configures an AsyncQuadStream. */
export interface AsyncQuadStreamOptions {
  /**
   * highWaterMark is how many unread quads pull mode buffers before it
   * stops asking the source for more (default 16). Infinity never pauses,
   * for a source that cannot wait, such as an IndexedDB cursor.
   */
  highWaterMark?: number;
}

/** SourceGate holds back the reading of a source until it is opened. */
export class SourceGate {
  private pass?: () => void;

  /** wait resolves when open() is called next. */
  public wait(): Promise<void> {
    return new Promise((resolve) => (this.pass = resolve));
  }

  /** open lets a reader that waits continue. */
  public open(): void {
    const { pass } = this;
    this.pass = undefined;
    pass?.();
  }
}

/** toError makes an Error of anything that a source threw. */
export function toError(error: unknown): Error {
  return error instanceof Error ? error : new Error(String(error));
}
