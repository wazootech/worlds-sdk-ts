import type * as rdfjs from "@rdfjs/types";
import { hashQuads } from "../hash-quad.ts";
import type { Patch } from "../patch.ts";
import { isReplaceImportCommit } from "../transaction-context.ts";
import type { TransactionContext } from "../transaction-context.ts";
import type { ChangeLogEntryInput } from "./change-log-store.ts";

/** PlanChangeLogEntriesOptions describes a commit that hasn't happened yet. */
export interface PlanChangeLogEntriesOptions {
  /** patch is what the commit asks for. */
  patch: Patch;

  /** context says who writes, and whether the commit replaces everything stored. */
  context?: TransactionContext;

  /**
   * storedQuads are quads the store holds before the commit: all of them when it
   * replaces everything, otherwise at least the ones the patch names.
   */
  storedQuads: readonly rdfjs.Quad[];

  /** transactionId groups the entries of this commit. */
  transactionId: string;

  /** recordedAt is the time of the commit. It defaults to now. */
  recordedAt?: string;
}

/**
 * planChangeLogEntries works out what a commit really changes: one "remove" for
 * each quad the store loses, then one "add" for each quad it gains. A quad that
 * is there before and after has no entry, whatever the patch says about it.
 *
 * Call it before writing. It throws when a quad has no content-addressed ID (an
 * RDF 1.2 triple term), because a log without that quad can't be replayed.
 */
export function planChangeLogEntries(
  options: PlanChangeLogEntriesOptions,
): ChangeLogEntryInput[] {
  const { patch, context, storedQuads, transactionId } = options;
  const recordedAt = options.recordedAt ?? new Date().toISOString();
  const stored = quadsById(storedQuads);
  const inserted = quadsById(patch.insertions);
  const deleted = isReplaceImportCommit(context)
    ? stored
    : quadsById(patch.deletions);

  const entriesOf = (
    operation: ChangeLogEntryInput["operation"],
    quads: [quadId: string, quad: rdfjs.Quad][],
  ): ChangeLogEntryInput[] =>
    quads.map(([quadId, quad]) => ({
      transactionId,
      recordedAt,
      operation,
      quadId,
      quad,
      actor: context?.provenance?.writer,
      source: context?.provenance?.source,
    }));
  return [
    ...entriesOf(
      "remove",
      [...deleted].filter(([id]) => stored.has(id) && !inserted.has(id)),
    ),
    ...entriesOf(
      "add",
      [...inserted].filter(([id]) => !stored.has(id)),
    ),
  ];
}

/** quadsById keys quads by content-addressed ID, so a repeated quad counts once. */
function quadsById(quads: readonly rdfjs.Quad[]): Map<string, rdfjs.Quad> {
  const ids = hashQuads([...quads]);
  return new Map(quads.map((quad, index) => [ids[index]!, quad]));
}
