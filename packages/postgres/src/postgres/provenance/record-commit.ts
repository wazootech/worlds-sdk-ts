import type * as rdfjs from "@rdfjs/types";
import type {
  Patch,
  TransactionContext,
} from "@wazootech/worlds-sdk/quad-store";
import {
  hashQuad,
  InMemoryProvenanceStore,
  isReplaceImportCommit,
} from "@wazootech/worlds-sdk/quad-store";
import { recordPatchProvenance } from "@wazootech/worlds-sdk/rdfjs";
import { lookupStoredKeys } from "@/postgres/commit/postgres-commit-driver.ts";
import { quadKey } from "@/postgres/rdfjs-store/quad-key.ts";
import { PostgresProvenanceStore } from "./postgres-provenance-store.ts";
import { keepRemoved, readAllQuads } from "./kept-quads.ts";
import {
  lockWorld,
  type ProvenanceTables,
  type Tx,
} from "./provenance-tables.ts";

/**
 * CommitConflictError says another process changed a quad between a commit's
 * planning and its transaction. Nothing was written; the commit runs again.
 */
export class CommitConflictError extends Error {
  public constructor() {
    super("A stored quad changed while the commit was planned.");
    this.name = "CommitConflictError";
  }
}

/** RecordCommitInput is one commit, as recordCommit records it. */
export interface RecordCommitInput {
  tables: ProvenanceTables;
  patch: Patch;
  context?: TransactionContext;

  /**
   * held are the keys (see quadKey) the commit's plan found stored. It leaves
   * those quads alone, so they must still be stored when it writes.
   */
  held: ReadonlySet<string>;
}

/** idOf is a quad's ID, or null for one the ID scheme cannot address. */
export function idOf(quad: rdfjs.Quad): string | null {
  try {
    return hashQuad(quad);
  } catch {
    return null;
  }
}

/**
 * recordCommit runs one commit's `write` inside transaction `tx` and records
 * it there, so a failed commit leaves no records. It locks the world first and
 * reads what the commit replaces after the lock, so overlapping commits from
 * other processes cannot make the records disagree with the quads. Which
 * records to make is the SDK's `recordPatchProvenance`, as in every store.
 * It returns the commit ID, absent when the commit changed nothing.
 */
export async function recordCommit(
  tx: Tx,
  input: RecordCommitInput,
  write: () => Promise<void>,
): Promise<string | undefined> {
  const { tables, patch, context } = input;
  const mark = await lockWorld(tx, tables);
  const replacing = isReplaceImportCommit(context);
  const priorQuads = replacing ? await readAllQuads(tx, tables.quads) : [];
  const touched = replacing
    ? priorQuads
    : [...patch.insertions, ...patch.deletions];
  const stored = replacing
    ? new Set(priorQuads.map(quadKey))
    : await lookupStoredKeys(tx, tables.quads, touched.map(quadKey));
  for (const key of input.held) {
    if (!stored.has(key)) throw new CommitConflictError();
  }
  await write();
  const existingQuadIds = new Set(
    touched.flatMap((quad) => (stored.has(quadKey(quad)) && idOf(quad)) || []),
  );
  const buffer = new InMemoryProvenanceStore();
  const { commitId, removed } = await recordPatchProvenance({
    provenanceStore: buffer,
    patch,
    context,
    priorQuads,
    existingQuadIds,
  });
  const records = new PostgresProvenanceStore({
    sql: tx,
    tableName: tables.records,
  });
  await records.append(await buffer.list());
  if (mark.started_at !== null) await keepRemoved(tx, tables.removed, removed);
  return commitId;
}
