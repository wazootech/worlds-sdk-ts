/**
 * QuadListener is a listener of a QuadEmitter event. Its never[] parameters
 * accept a listener of any arguments, as Node's any[] does; emit() passes
 * the arguments it is given.
 */
export type QuadListener = (...args: never[]) => void;

/** StoredListener is a QuadListener as QuadEmitter stores and calls it. */
export type StoredListener = (...args: unknown[]) => void;

/**
 * QuadEmitter implements the EventEmitter surface the `rdfjs.Stream`
 * interface requires without Node's `events` module, so it runs in browsers
 * and Workers. emit() calls a copy of the listener list, so a listener that
 * removes itself cannot skip its neighbour.
 */
export class QuadEmitter {
  private readonly listenerMap = new Map<string | symbol, StoredListener[]>();
  private maxListeners = 10;

  /** on adds a listener to the end of an event's list. */
  public on(eventName: string | symbol, listener: QuadListener): this {
    this.listenerMap.set(eventName, [
      ...this.listeners(eventName),
      listener as StoredListener,
    ]);
    return this;
  }

  /** addListener is on. */
  public addListener(eventName: string | symbol, listener: QuadListener): this {
    return this.on(eventName, listener);
  }

  /** once adds a listener that removes itself after one call. */
  public once(eventName: string | symbol, listener: QuadListener): this {
    return this.on(eventName, this.onceWrapper(eventName, listener));
  }

  /** prependListener adds a listener to the start of an event's list. */
  public prependListener(
    eventName: string | symbol,
    listener: QuadListener,
  ): this {
    this.listenerMap.set(eventName, [
      listener as StoredListener,
      ...this.listeners(eventName),
    ]);
    return this;
  }

  /** prependOnceListener prepends a listener that removes itself after one call. */
  public prependOnceListener(
    eventName: string | symbol,
    listener: QuadListener,
  ): this {
    return this.prependListener(
      eventName,
      this.onceWrapper(eventName, listener),
    );
  }

  /** removeListener removes one listener from an event's list. */
  public removeListener(
    eventName: string | symbol,
    listener: QuadListener,
  ): this {
    const list = this.listenerMap.get(eventName);
    const index = list?.indexOf(listener as StoredListener) ?? -1;
    if (list && index >= 0) list.splice(index, 1);
    if (list?.length === 0) this.listenerMap.delete(eventName);
    return this;
  }

  /** off is removeListener. */
  public off(eventName: string | symbol, listener: QuadListener): this {
    return this.removeListener(eventName, listener);
  }

  /** removeAllListeners removes the listeners of one event, or of all. */
  public removeAllListeners(eventName?: string | symbol): this {
    if (eventName === undefined) this.listenerMap.clear();
    else this.listenerMap.delete(eventName);
    return this;
  }

  /** setMaxListeners stores the listener limit; it is not enforced. */
  public setMaxListeners(n: number): this {
    this.maxListeners = n;
    return this;
  }

  /** getMaxListeners returns the stored listener limit. */
  public getMaxListeners(): number {
    return this.maxListeners;
  }

  /** listeners returns a copy of an event's listeners. */
  public listeners(eventName: string | symbol): StoredListener[] {
    return [...(this.listenerMap.get(eventName) ?? [])];
  }

  /** rawListeners returns a copy of an event's listeners. */
  public rawListeners(eventName: string | symbol): StoredListener[] {
    return this.listeners(eventName);
  }

  /** emit calls an event's listeners and says whether there were any. */
  public emit(eventName: string | symbol, ...args: unknown[]): boolean {
    const list = this.listeners(eventName);
    for (const listener of list) listener.apply(this, args);
    return list.length > 0;
  }

  /** listenerCount returns the number of an event's listeners. */
  public listenerCount(eventName: string | symbol): number {
    return this.listenerMap.get(eventName)?.length ?? 0;
  }

  /** eventNames returns the events that have had listeners. */
  public eventNames(): Array<string | symbol> {
    return [...this.listenerMap.keys()];
  }

  private onceWrapper(
    eventName: string | symbol,
    listener: QuadListener,
  ): QuadListener {
    const wrapper: QuadListener = (...args: never[]) => {
      this.removeListener(eventName, wrapper);
      (listener as StoredListener).apply(this, args);
    };
    return wrapper;
  }
}
