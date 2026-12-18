import type * as rdfjs from "@rdfjs/types";
import { QuadEmitter, type QuadListener } from "./quad-emitter.ts";

/**
 * QuadSource opens the quads of an AsyncQuadStream. It is called once, when
 * the stream starts.
 */
export type QuadSource = () => AsyncIterable<rdfjs.Quad> | Iterable<rdfjs.Quad>;

/**
 * AsyncQuadStream is the RDF/JS Stream every Worlds store returns from
 * match() and removeMatches(). It reads its source once, after the listeners
 * attached in the same tick:
 *
 * - a `data` listener switches to flow mode and receives each quad,
 * - a `readable` listener, or a call to read(), switches to pull mode,
 * - only `end` listeners read the source to its end and drop the quads, so a
 *   source that deletes as it goes still deletes everything,
 * - `end` follows the last quad, once every quad has been consumed,
 * - a source failure emits `error`, after which nothing else is emitted,
 * - destroy() stops the read: the source is never asked for another quad.
 */
export class AsyncQuadStream
  extends QuadEmitter
  implements rdfjs.Stream<rdfjs.Quad>
{
  private readonly buffer: rdfjs.Quad[] = [];
  private flowing = false;
  private pulling = false;
  private started = false;
  private sourceDone = false;
  private ended = false;

  /** constructor takes the function that opens the quads. */
  public constructor(private readonly source: QuadSource) {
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
    return quad;
  }

  /** destroy stops the stream, emitting `error` first when one is given. */
  public destroy(error?: Error): void {
    if (!this.ended) {
      this.ended = true;
      this.buffer.length = 0;
      if (error) this.emit("error", error);
    }
    this.removeAllListeners();
  }

  /** on adds a listener; `data`, `readable` and `end` start the stream. */
  public override on(
    eventName: "data",
    listener: (quad: rdfjs.Quad) => void,
  ): this;
  public override on(
    eventName: "error",
    listener: (error: Error) => void,
  ): this;
  public override on(eventName: string | symbol, listener: QuadListener): this;
  public override on(eventName: string | symbol, listener: QuadListener): this {
    super.on(eventName, listener);
    if (this.ended) return this;
    if (eventName === "data" && !this.flowing) {
      this.flowing = true;
      queueMicrotask(() => this.flush());
    }
    if (eventName === "readable") this.pulling = true;
    if (
      eventName === "data" ||
      eventName === "readable" ||
      eventName === "end"
    ) {
      this.start();
    }
    return this;
  }

  private start(): void {
    if (this.started || this.ended) return;
    this.started = true;
    queueMicrotask(() => void this.pump());
  }

  private async pump(): Promise<void> {
    if (this.ended) return;
    try {
      for await (const quad of this.source()) {
        if (this.ended) return;
        this.push(quad);
        // A listener may have destroyed the stream: ask for nothing more.
        if (this.ended) return;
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
      this.emit("data", quad);
    } else if (this.pulling) {
      this.buffer.push(quad);
      this.emit("readable");
    }
  }

  /** flush emits the quads buffered before flow mode began. */
  private flush(): void {
    while (!this.ended && this.buffer.length > 0) {
      this.emit("data", this.buffer.shift());
    }
    if (this.sourceDone) this.end();
  }

  private end(): void {
    if (this.ended) return;
    this.ended = true;
    this.emit("end");
  }
}
