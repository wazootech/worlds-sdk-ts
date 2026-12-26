import type * as rdfjs from "@rdfjs/types";
import { QuadEmitter } from "./quad-emitter.ts";
import {
  type AsyncQuadStreamOptions,
  type QuadSource,
  SourceGate,
  toError,
} from "./quad-source.ts";

export type { AsyncQuadStreamOptions, QuadSource };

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
 * - pause() stops flow mode after the current quad. The source is not asked for
 *   another one until resume(), so a store reads no further page,
 * - destroy() stops the read: the source is never asked for another quad,
 *   and its signal aborts.
 */
export class AsyncQuadStream
  extends QuadEmitter
  implements rdfjs.Stream<rdfjs.Quad>
{
  private readonly buffer: rdfjs.Quad[] = [];
  private readonly abort = new AbortController();
  private readonly gate = new SourceGate();
  private flowing = false;
  private paused = false;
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
    if (this.buffer.length < this.highWaterMark()) this.gate.open();
    return quad;
  }

  /** pause stops flow mode until resume() is called. */
  public pause(): this {
    this.paused = true;
    return this;
  }

  /** resume continues flow mode after pause(). */
  public resume(): this {
    this.paused = false;
    // In pull mode, read() takes the buffered quads.
    if (this.flowing) queueMicrotask(() => this.flush());
    return this;
  }

  /** destroy stops the stream, emitting `error` first when one is given. */
  public destroy(error?: Error): void {
    if (!this.ended) {
      this.ended = true;
      this.buffer.length = 0;
      this.abort.abort();
      this.gate.open();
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
    try {
      if (this.mustWait()) await this.gate.wait();
      if (this.ended) return;
      for await (const quad of this.source(this.abort.signal)) {
        if (this.ended) return;
        this.push(quad);
        // A listener may have paused or destroyed the stream.
        if (this.mustWait()) await this.gate.wait();
        if (this.ended) return;
      }
      this.sourceDone = true;
      // In pull mode, pause() holds nothing back.
      const held = this.flowing && this.paused;
      if (this.buffer.length === 0 && !held) this.end();
    } catch (error) {
      if (this.ended) return;
      this.ended = true;
      this.emit("error", toError(error));
    }
  }

  /** mustWait tells whether the source must not be asked for more yet. */
  private mustWait(): boolean {
    const most = this.highWaterMark();
    if (this.flowing) return this.paused && most !== Infinity;
    return this.buffer.length >= most;
  }

  private push(quad: rdfjs.Quad): void {
    if (!this.flowing && !this.pulling) return;
    this.buffer.push(quad);
    // Quads buffered before go first, and a listener may pause among them.
    if (this.flowing) this.drain();
    else this.emit("readable");
  }

  /** flush emits the quads buffered before flow mode began. */
  private flush(): void {
    this.drain();
    if (this.sourceDone && !this.paused) this.end();
    if (!this.paused) this.gate.open();
  }

  private drain(): void {
    while (!this.ended && !this.paused && this.buffer.length > 0) {
      this.emit("data", this.buffer.shift());
    }
  }

  private end(): void {
    if (this.ended) return;
    this.ended = true;
    this.emit("end");
  }
}
