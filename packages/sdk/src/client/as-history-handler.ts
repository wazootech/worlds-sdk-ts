import type { HistoryHandler, QuadStoreInterface } from "./quad-store/mod.ts";

/**
 * asHistoryHandler returns `handler`, or else the quad store when it can keep
 * history. It throws when neither can, so each WorldsSdk history call fails
 * the same way.
 */
export function asHistoryHandler(
  handler: HistoryHandler | undefined,
  quadStore: QuadStoreInterface | undefined,
): HistoryHandler {
  if (handler) return handler;
  const store = quadStore as Partial<HistoryHandler> | undefined;
  if (
    typeof store?.startHistory === "function" &&
    typeof store.stopHistory === "function" &&
    typeof store.historyStart === "function" &&
    typeof store.stateAt === "function" &&
    typeof store.erase === "function"
  ) {
    return store as HistoryHandler;
  }
  throw new Error("History is not configured.");
}
