import type * as rdfjs from "@rdfjs/types";
import { QuadEmitter } from "./quad-emitter.ts";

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

/**
 * AsyncQuadStream is the RDF/JS Stream every Worlds store returns from
 * match() and removeMatches(). It reads its source once, after the listeners
 * attached in the same tick:
 *
 * - a `data` listener switches to flow mode and receives each quad,
 * - a `readable` listener, or a call to read(), switches to pull mode, which
 *   buffers up to highWaterMark quads and resumes as read() drains them,
 * - only `end` listeners read the source to its end and drop the quads, so a
 *   source that deletes as it goes still deletes everything,
 * - `end` follows the last quad, once every quad has been consumed,
 * - a source failure emits `error`, after which nothing else is emitted,
 * - destroy() stops the read: the source is never asked for another quad,
 *   and its signal aborts.
 */
export class AsyncQuadStream
  extends QuadEmitter
  implements rdfjs.Stream<rdfjs.Quad>
{
  private readonly buffer: rdfjs.Quad[] = [];
  private readonly abort = new AbortController();
  private resume?: () => void;
  private flowing = false;
  private pulling = false;
  private started = false;
  private sourceDone = false;
  private ended = false;

  /** constructor takes the function that opens the quads. */
  public constructor(
    private readonly source: QuadSource,
    private readonly options: AsyncQuadStreamOptions = {},
  ) {
    super();
  }

  /** read returns the next buffered quad, or null when none is ready yet. */
  public read(): rdfjs.Quad | null {
    this.pulling = true;
    this.start();
    const quad = this.buffer.shift() ?? null;
    if (this.buffer.length === 0 && this.sourceDone) {
      queueMicrotask(() => this.end());
    }
    if (this.buffer.length < this.highWaterMark()) this.wake();
    return quad;
  }

  /** destroy stops the stream, emitting `error` first when one is given. */
  public destroy(error?: Error): void {
    if (!this.ended) {
      this.ended = true;
      this.buffer.length = 0;
      this.abort.abort();
      this.wake();
      if (error) this.emit("error", error);
    }
    this.removeAllListeners();
  }

  /** listenerAdded starts the stream for `data`, `readable` and `end`. */
  protected override listenerAdded(eventName: string | symbol): void {
    if (this.ended) return;
    if (eventName === "data" && !this.flowing) {
      this.flowing = true;
      queueMicrotask(() => this.flush());
    }
    if (eventName === "readable") {
      this.pulling = true;
      // A late readable listener still hears about quads already buffered.
      queueMicrotask(() => {
        if (!this.ended && this.buffer.length > 0) this.emit("readable");
      });
    }
    if (["data", "readable", "end"].includes(eventName as string)) this.start();
  }

  private highWaterMark(): number {
    return Math.max(1, this.options.highWaterMark ?? 16);
  }

  private start(): void {
    if (this.started || this.ended) return;
    this.started = true;
    queueMicrotask(() => void this.pump());
  }

  private async pump(): Promise<void> {
    if (this.ended) return;
    try {
      for await (const quad of this.source(this.abort.signal)) {
        if (this.ended) return;
        this.push(quad);
        // A listener may have destroyed the stream: ask for nothing more.
        if (this.ended) return;
        if (!this.flowing && this.buffer.length >= this.highWaterMark()) {
          await new Promise<void>((resolve) => (this.resume = resolve));
          if (this.ended) return;
        }
      }
      this.sourceDone = true;
      if (this.buffer.length === 0) this.end();
    } catch (error) {
      if (this.ended) return;
      this.ended = true;
      this.emit(
        "error",
        error instanceof Error ? error : new Error(String(error)),
      );
    }
  }

  private push(quad: rdfjs.Quad): void {
    if (this.flowing) {
      // Quads buffered before flow mode began go first.
      this.drain();
      if (!this.ended) this.emit("data", quad);
    } else if (this.pulling) {
      this.buffer.push(quad);
      this.emit("readable");
    }
  }

  /** flush emits the quads buffered before flow mode began. */
  private flush(): void {
    this.drain();
    if (this.sourceDone) this.end();
    this.wake();
  }

  private drain(): void {
    while (!this.ended && this.buffer.length > 0) {
      this.emit("data", this.buffer.shift());
    }
  }

  private wake(): void {
    const resume = this.resume;
    this.resume = undefined;
    resume?.();
  }

  private end(): void {
    if (this.ended) return;
    this.ended = true;
    this.emit("end");
  }
}
