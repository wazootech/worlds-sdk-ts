/** SEARCH_REPAIR marks, in the setup table, a search index that needs a repair. */
export const SEARCH_REPAIR = "search-index-rebuild";

/** SEARCH_OBJECTS are the index and the triggers that keep it up to date. */
export const SEARCH_OBJECTS = ["chunks_fts", "chunks_ai", "chunks_ad"];

/**
 * SEARCH_UNFILLED is true when the oldest or the newest chunk is not indexed.
 * It reads four rows, so every cold open can ask. It notices an index that
 * other code created again without filling it, as 0.16.9 does, but not a gap
 * in the middle.
 */
export const SEARCH_UNFILLED = `(${["MIN", "MAX"]
  .map(
    (end) =>
      `EXISTS (SELECT 1 FROM chunks WHERE chunk_id = (SELECT ${end}(chunk_id) FROM chunks) AND chunk_id NOT IN (SELECT id FROM chunks_fts_docsize))`,
  )
  .join(" OR ")})`;

/** D1SearchRepairingError says that search, and only search, is unavailable. */
export class D1SearchRepairingError extends Error {
  public override readonly name = "D1SearchRepairingError";

  public constructor(options?: ErrorOptions) {
    super(
      "The D1 search index is being rebuilt, so search and writes fail for now. " +
        "Facts can be read. Try again in a minute.",
      options,
    );
  }
}
