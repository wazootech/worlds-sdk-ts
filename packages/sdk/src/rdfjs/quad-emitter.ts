import type { ListenerFor, StoredListener } from "./quad-events.ts";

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
  public on<E extends string | symbol>(
    eventName: E,
    listener: ListenerFor<E>,
  ): this {
    return this.add(eventName, listener as StoredListener, false);
  }

  /** addListener is on. */
  public addListener<E extends string | symbol>(
    eventName: E,
    listener: ListenerFor<E>,
  ): this {
    return this.on(eventName, listener);
  }

  /** once adds a listener that removes itself after one call. */
  public once<E extends string | symbol>(
    eventName: E,
    listener: ListenerFor<E>,
  ): this {
    return this.add(
      eventName,
      this.onceWrapper(eventName, listener as StoredListener),
      false,
    );
  }

  /** prependListener adds a listener to the start of an event's list. */
  public prependListener<E extends string | symbol>(
    eventName: E,
    listener: ListenerFor<E>,
  ): this {
    return this.add(eventName, listener as StoredListener, true);
  }

  /** prependOnceListener prepends a listener that removes itself after one call. */
  public prependOnceListener<E extends string | symbol>(
    eventName: E,
    listener: ListenerFor<E>,
  ): this {
    return this.add(
      eventName,
      this.onceWrapper(eventName, listener as StoredListener),
      true,
    );
  }

  /** removeListener removes one listener from an event's list. */
  public removeListener<E extends string | symbol>(
    eventName: E,
    listener: ListenerFor<E>,
  ): this {
    return this.remove(eventName, listener as StoredListener);
  }

  /** off is removeListener. */
  public off<E extends string | symbol>(
    eventName: E,
    listener: ListenerFor<E>,
  ): this {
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

  /** eventNames returns the events that have listeners. */
  public eventNames(): Array<string | symbol> {
    return [...this.listenerMap.keys()];
  }

  private add(
    eventName: string | symbol,
    listener: StoredListener,
    prepend: boolean,
  ): this {
    const list = this.listeners(eventName);
    if (prepend) list.unshift(listener);
    else list.push(listener);
    this.listenerMap.set(eventName, list);
    this.listenerAdded(eventName);
    return this;
  }

  /** listenerAdded runs after any method adds a listener. */
  protected listenerAdded(_eventName: string | symbol): void {}

  private remove(eventName: string | symbol, listener: StoredListener): this {
    const list = this.listenerMap.get(eventName);
    const index = list?.indexOf(listener) ?? -1;
    if (list && index >= 0) list.splice(index, 1);
    if (list?.length === 0) this.listenerMap.delete(eventName);
    return this;
  }

  private onceWrapper(
    eventName: string | symbol,
    listener: StoredListener,
  ): StoredListener {
    const wrapper: StoredListener = (...args) => {
      this.remove(eventName, wrapper);
      listener.apply(this, args);
    };
    return wrapper;
  }
}
