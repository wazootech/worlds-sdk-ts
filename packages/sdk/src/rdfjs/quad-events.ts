import type * as rdfjs from "@rdfjs/types";

/**
 * QuadListener is a listener of an event QuadEvents does not name. Its
 * never[] parameters accept a listener of any arguments, as Node's any[]
 * does; emit() passes the arguments it is given.
 */
export type QuadListener = (...args: never[]) => void;

/** StoredListener is a listener as QuadEmitter stores and calls it. */
export type StoredListener = (...args: unknown[]) => void;

/** QuadEvents lists the arguments of each RDF/JS stream event. */
export interface QuadEvents {
  /** data carries one quad. */
  data: [quad: rdfjs.Quad];

  /** error carries the failure; the stream emits nothing after it. */
  error: [error: Error];

  /** end follows the last quad. */
  end: [];

  /** readable says read() has a quad. */
  readable: [];
}

/** ListenerFor is the listener type of an event: typed for QuadEvents. */
export type ListenerFor<E extends string | symbol> = E extends keyof QuadEvents
  ? (...args: QuadEvents[E]) => void
  : QuadListener;
