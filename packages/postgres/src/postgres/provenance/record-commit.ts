import type * as rdfjs from "@rdfjs/types";
import type {
  Patch,
  TransactionContext,
} from "@wazootech/worlds-sdk/quad-store";
import {
  hashQuad,
  isReplaceImportCommit,
} from "@wazootech/worlds-sdk/quad-store";
import { planStoredProvenance } from "@wazootech/worlds-sdk/rdfjs";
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
  /** missing are the keys (see quadKey) of the planned quads no longer stored. */
  public constructor(public readonly missing: readonly string[]) {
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
 * reads what the commit touches after the lock, so overlapping commits from
 * other processes cannot make the records disagree with the quads. The SDK's
 * `planStoredProvenance` decides the records, as in every store, from those quads.
 * It returns the commit ID, absent when the commit changed nothing.
 */
export async function recordCommit(
  tx: Tx,
  input: RecordCommitInput,
  write: () => Promise<void>,
): Promise<string | undefined> {
  const { tables, patch, context } = input;
  const mark = await lockWorld(tx, tables);
  const stored = await readTouched(tx, input);
  const missing = [...input.held].filter((key) => !stored.has(key));
  if (missing.length > 0) throw new CommitConflictError(missing);
  const before = [...stored.values()];
  const [last] = await tx.unsafe<{ recorded_at: string }>(
    `SELECT recorded_at FROM ${tables.records} ORDER BY record_id DESC LIMIT 1`,
  );
  const plan = await planStoredProvenance(
    before,
    patch,
    context,
    last?.recorded_at,
  );
  await write();
  await new PostgresProvenanceStore({
    sql: tx,
    tableName: tables.records,
  }).append(plan.records);
  if (mark.started_at !== null) {
    await keepRemoved(tx, tables.removed, plan.removed);
  }
  return plan.commitId;
}

/**
 * readTouched reads the stored quads a commit can change, by key (see
 * quadKey): every quad for a replace import, else those of the patch.
 */
async function readTouched(
  tx: Tx,
  input: RecordCommitInput,
): Promise<Map<string, rdfjs.Quad>> {
  const { tables, patch, context } = input;
  if (isReplaceImportCommit(context)) {
    const all = await readAllQuads(tx, tables.quads);
    return new Map(all.map((quad) => [quadKey(quad), quad]));
  }
  const touched = new Map(
    [...patch.insertions, ...patch.deletions].map((q) => [quadKey(q), q]),
  );
  const keys = await lookupStoredKeys(tx, tables.quads, [...touched.keys()]);
  return new Map([...keys].map((key) => [key, touched.get(key)!]));
}
