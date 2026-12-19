import type * as rdfjs from "@rdfjs/types";
import type {
  Patch,
  QuadFilter,
  TransactionContext,
} from "@wazootech/worlds-sdk/quad-store";
import {
  isReplaceImportCommit,
  preparePatch,
  selectNovelQuads,
} from "@wazootech/worlds-sdk/quad-store";
import type { SqlBindValue, SqlStatement } from "@/sql-core/sql-statement.ts";
import {
  type AddedQuad,
  buildRemoveRecords,
  buildWriteRecords,
} from "./commit-records-sql.ts";
import type { CommitScope, QuadsTableShape } from "./commit-sql-parts.ts";
import {
  buildKeepLostQuads,
  buildKeepRemovedQuads,
  type KeptRow,
} from "./history-sql.ts";
import { buildUndoRecords } from "./undo-records-sql.ts";

/** SqlProvenancePlan is the provenance one commit writes alongside its quads. */
export interface SqlProvenancePlan<S = SqlStatement> {
  /** records write the commit's records. They come before its first delete, because they look at what is stored. */
  records: S[];

  /** lookupExisting answers the commit with the plan's own lookup, so both agree on the quads it inserts. */
  lookupExisting: (keys: string[]) => Promise<Set<string>>;

  /**
   * commitId names the commit on each of its records. It is absent when the
   * patch has nothing to add or take out. A patch that only deletes quads the
   * world doesn't hold still gets one, though the batch records nothing.
   */
  commitId?: string;

  /** undo makes the records true again after a partial write; `recorded` says if all of `records` ran. */
  undo: (recorded: boolean) => S[];
}

/** QuadPosition is a quad's subject, predicate and graph, as the `quads` table's position columns hold them. */
export type QuadPosition = readonly [string, string, string];

/** PlanSqlProvenanceOptions scopes a plan to one world and one table layout. */
export interface PlanSqlProvenanceOptions extends QuadFilter {
  worldId?: string;
  inferenceEnabled?: boolean;

  /** table is the shape of the `quads` table (default D1's). */
  table?: QuadsTableShape;

  /** positionOf returns what the position columns hold for a quad (default the term values). */
  positionOf?: (quad: rdfjs.Quad) => QuadPosition;

  /** keyOf is the identity `lookupExisting` takes (default the content hash). */
  keyOf?: (quad: rdfjs.Quad, hash: string) => string;

  /** keepColumns, given, keeps the removed rows' text for history (see buildKeepRemovedQuads). */
  keepColumns?: readonly string[];

  /** keepRow is a quad's text in keepColumns, kept for a quad a failed write loses (see buildKeepLostQuads). */
  keepRow?: (quad: rdfjs.Quad) => SqlBindValue[];
}

/**
 * ProvenanceOptions turns on durable provenance for one world. Off by default:
 * without it no record is written and the `provenance` table is not created.
 */
export interface ProvenanceOptions {
  /** enabled opts the world in. `{ enabled: false }` is the same as omitting it. */
  enabled: boolean;

  /**
   * history set to false leaves the correction chains out of provenance queries:
   * `history` comes back empty, and `records` is unchanged. A chain grows with
   * every correction of a value, so set it when you only need the records.
   */
  history?: boolean;
}

/** valuesOf names the statement a quad makes; a correction changes only the object. */
function valuesOf({ subject, predicate, graph }: rdfjs.Quad): QuadPosition {
  return [subject.value, predicate.value, graph.value];
}

/** lostRows is the text of every added quad, which a failed write may lose. */
function lostRows(
  inserted: ReadonlyMap<string, rdfjs.Quad>,
  rowOf: NonNullable<PlanSqlProvenanceOptions["keepRow"]>,
): KeptRow[] {
  return [...inserted].map(([id, quad]): KeptRow => [id, ...rowOf(quad)]);
}

/**
 * planSqlProvenance builds the statements that record a commit. They decide
 * what the commit really adds and removes when its batch runs, not now,
 * because another commit may get in between. A quad the world already holds
 * gets no new record, so importing the same data again neither grows the table
 * nor makes an old quad look newly written.
 */
export async function planSqlProvenance(
  patch: Patch,
  context: TransactionContext | undefined,
  driver: { lookupExisting: (keys: string[]) => Promise<Set<string>> },
  options: PlanSqlProvenanceOptions,
): Promise<SqlProvenancePlan> {
  const replacing = isReplaceImportCommit(context);
  const prepared = preparePatch(patch, options);
  let existing: Promise<Set<string>> | undefined;
  const lookupExisting = (keys: string[]) =>
    (existing ??= driver.lookupExisting(keys));
  const novel = await selectNovelQuads(prepared, {
    replacing,
    lookupExisting,
    keyOf: options.keyOf,
  });
  const inserted = new Map(
    novel.novelQuadIds.map((id, i) => [id, novel.novelInsertions[i]!]),
  );
  const deleted = new Map(
    prepared.deletionIds
      .map((id, i) => [id, prepared.deletions[i]!] as const)
      .filter(([id]) => !inserted.has(id)),
  );
  const positionOf = options.positionOf ?? valuesOf;
  const key = (quad: rdfjs.Quad) => JSON.stringify(positionOf(quad));
  const freed = new Set([...deleted.values()].map(key));
  const filled = new Set([...inserted.values()].map(key));
  const added = [...inserted].map(([id, quad]): AddedQuad =>
    replacing || freed.has(key(quad)) ? [id, ...positionOf(quad)] : [id],
  );
  const replaceable = [...deleted]
    .filter(([, quad]) => filled.has(key(quad)))
    .map(([id]) => id);

  const scope: CommitScope = {
    ...context?.provenance,
    recordedAt: new Date().toISOString(),
    commitId: crypto.randomUUID(),
    worldId: options.worldId,
    inferenceEnabled: options.inferenceEnabled,
    table: options.table,
  };
  const ids = [...inserted.keys()];
  const leaving = replacing ? "world" : [...deleted.keys()];
  const keep = options.keepColumns;
  return {
    records: [
      ...buildRemoveRecords(leaving, ids, scope),
      ...buildWriteRecords(added, replacing ? "world" : replaceable, scope),
      ...(keep ? [buildKeepRemovedQuads(keep, scope)] : []),
    ],
    lookupExisting,
    ...((leaving === "world" || leaving.length > 0 || ids.length > 0) && {
      commitId: scope.commitId,
    }),
    undo: (recorded) => [
      ...buildUndoRecords(leaving, ids, recorded, scope),
      ...(keep && options.keepRow
        ? buildKeepLostQuads(keep, lostRows(inserted, options.keepRow), scope)
        : []),
    ],
  };
}
