import type * as rdfjs from "@rdfjs/types";
import type {
  Patch,
  TransactionContext,
} from "@wazootech/worlds-sdk/quad-store";
import { MemoryStore } from "@wazootech/sparql-engine";
import {
  hashQuad,
  isReplaceImportCommit,
} from "@wazootech/worlds-sdk/quad-store";
import { planPatchProvenance } from "@wazootech/worlds-sdk/rdfjs";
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
 * reads what the commit touches after the lock, so overlapping commits from
 * other processes cannot make the records disagree with the quads. The SDK's
 * `planPatchProvenance` decides the records, as in every store, against an
 * in-memory copy of those quads read in one query.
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
  for (const key of input.held) {
    if (!stored.has(key)) throw new CommitConflictError();
  }
  const before = new MemoryStore();
  for (const quad of stored.values()) before.addQuad(quad);
  const plan = await planPatchProvenance(before, patch, context);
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
