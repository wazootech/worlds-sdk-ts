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
import type { D1CommitDriver } from "@/cloudflare/commit/d1-commit-driver.ts";
import type { D1Statement } from "@/cloudflare/d1/d1-connection-driver.ts";
import {
  type AddedQuad,
  buildRemoveRecords,
  buildWriteRecords,
} from "./commit-records-sql.ts";
import type { CommitScope } from "./commit-sql-parts.ts";
import { buildUndoRecords } from "./undo-records-sql.ts";

/** D1ProvenancePlan is the provenance one commit writes alongside its quads. */
export interface D1ProvenancePlan {
  /** records write the commit's records. They come before its first delete, because they look at what is stored. */
  records: D1Statement[];

  /** lookupExisting answers the commit with the plan's own lookup, so both agree on the quads it inserts. */
  lookupExisting: (ids: string[]) => Promise<Set<string>>;

  /**
   * commitId names the commit on each of its records. It is absent when the
   * patch has nothing to add or take out. A patch that only deletes quads the
   * world doesn't hold still gets one, though the batch records nothing.
   */
  commitId?: string;

  /** undo makes the records true again after a partial write; `recorded` says if all of `records` ran. */
  undo: (recorded: boolean) => D1Statement[];
}

/** PlanD1ProvenanceOptions scopes a plan to one world. */
export interface PlanD1ProvenanceOptions extends QuadFilter {
  worldId?: string;
  inferenceEnabled?: boolean;
}

/** positionOf names the statement a quad makes; a correction changes only the object. */
function positionOf({ subject, predicate, graph }: rdfjs.Quad) {
  return [subject.value, predicate.value, graph.value] as const;
}

/**
 * planD1Provenance builds the statements that record a commit. They decide what
 * the commit really adds and removes when its batch runs, not now, because
 * another commit may get in between. A quad the world already holds gets no new
 * record, so importing the same data again neither grows the table nor makes an
 * old quad look newly written. The SDK's in-memory store records every insertion
 * instead.
 */
export async function planD1Provenance(
  patch: Patch,
  context: TransactionContext | undefined,
  driver: Pick<D1CommitDriver, "lookupExisting">,
  options: PlanD1ProvenanceOptions,
): Promise<D1ProvenancePlan> {
  const replacing = isReplaceImportCommit(context);
  const prepared = preparePatch(patch, options);
  let existing: Promise<Set<string>> | undefined;
  const lookupExisting = (ids: string[]) =>
    (existing ??= driver.lookupExisting(ids));
  const novel = await selectNovelQuads(prepared, {
    replacing,
    lookupExisting,
  });
  const inserted = new Map(
    novel.novelQuadIds.map((id, i) => [id, novel.novelInsertions[i]!]),
  );
  const deleted = new Map(
    prepared.deletionIds
      .map((id, i) => [id, prepared.deletions[i]!] as const)
      .filter(([id]) => !inserted.has(id)),
  );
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
  };
  const ids = [...inserted.keys()];
  const leaving = replacing ? "world" : [...deleted.keys()];
  return {
    records: [
      ...buildRemoveRecords(leaving, ids, scope),
      ...buildWriteRecords(added, replacing ? "world" : replaceable, scope),
    ],
    lookupExisting,
    ...((leaving === "world" || leaving.length > 0 || ids.length > 0) && {
      commitId: scope.commitId,
    }),
    undo: (recorded) => buildUndoRecords(leaving, ids, recorded, scope),
  };
}
