import type * as rdfjs from "@rdfjs/types";
import type {
  Patch,
  TransactionContext,
} from "@wazootech/worlds-sdk/quad-store";
import {
  commitSqlPatch,
  type SqlCommitDriver,
  type SqlCommitOptions,
  type SqlCommitSummary,
  type SqlDialect,
} from "@wazootech/worlds-sqlite/sql-core";
import {
  type PostgresStatement,
  runStatements,
} from "@/postgres/commit/postgres-commit-driver.ts";
import { writeQuadRow } from "@/postgres/rdfjs-store/write-quad-row.ts";
import type { PostgresSql } from "@/postgres/sql/postgres-sql.ts";
import { PostgresProvenanceStore } from "./postgres-provenance-store.ts";
import {
  lockWorld,
  type ProvenanceTables,
  type Tx,
} from "./provenance-tables.ts";
import { CommitConflictError, idOf, recordCommit } from "./record-commit.ts";

/** ProvenanceCommitParts is what a world's commit is built from. */
export interface ProvenanceCommitParts {
  sql: PostgresSql;
  tables: ProvenanceTables;
  driver: SqlCommitDriver<PostgresStatement>;
  dialect: SqlDialect<PostgresStatement>;
  commitOptions?: SqlCommitOptions;
}

/** PostgresCommitSummary is what one commit did, with its commit ID when it changed something. */
export interface PostgresCommitSummary extends SqlCommitSummary {
  commitId?: string;
}

/**
 * inTransaction returns `driver` with its first write batch, the commit's
 * whole write, run by `run` inside a transaction of its own. Later batches
 * (a deferred import's search rebuild) run as usual. It collects into `held`
 * the keys the commit's lookup found stored, leaving out those in `rewrite`.
 */
function inTransaction(
  parts: ProvenanceCommitParts,
  held: Set<string>,
  rewrite: ReadonlySet<string>,
  run: (tx: Tx, write: () => Promise<void>) => Promise<void>,
): SqlCommitDriver<PostgresStatement> {
  const { sql, driver } = parts;
  let pending = true;
  return {
    ...driver,
    lookupExisting: async (keys) => {
      const found = await driver.lookupExisting(keys);
      for (const key of found) if (!rewrite.has(key)) held.add(key);
      return new Set(held);
    },
    executeBatch: async (statements) => {
      if (!pending) return await driver.executeBatch(statements);
      pending = false;
      await sql.begin((tx) => run(tx, () => runStatements(tx, statements)));
    },
  };
}

/**
 * createProvenanceCommit returns a commit that records provenance in the same
 * transaction as its quads (see recordCommit). A commit that meets a conflict
 * runs again, writing the quads that had disappeared whether they are stored by
 * then or not. Each conflict adds to those, so the runs end.
 */
export function createProvenanceCommit(
  parts: ProvenanceCommitParts,
): (
  patch: Patch,
  context?: TransactionContext,
) => Promise<PostgresCommitSummary> {
  const run = async (
    patch: Patch,
    context: TransactionContext | undefined,
    rewrite: ReadonlySet<string>,
  ) => {
    const held = new Set<string>();
    let commitId: string | undefined;
    const driver = inTransaction(parts, held, rewrite, async (tx, write) => {
      const input = { tables: parts.tables, patch, context, held };
      commitId = await recordCommit(tx, input, write);
    });
    const summary = await commitSqlPatch(
      patch,
      context,
      driver,
      parts.dialect,
      parts.commitOptions,
    );
    return commitId === undefined ? summary : { ...summary, commitId };
  };
  return async (patch, context) => {
    const rewrite = new Set<string>();
    for (;;) {
      try {
        return await run(patch, context, rewrite);
      } catch (error) {
        if (!(error instanceof CommitConflictError)) throw error;
        error.missing.forEach((key) => rewrite.add(key));
      }
    }
  };
}

/**
 * createProvenanceErase returns an erase: it deletes the facts with their
 * chunk rows, their records, the links to them and their kept text, in one
 * transaction, and records nothing. The commit path hashes every quad, so a
 * fact without an ID (see idOf) is deleted by its term keys instead.
 */
export function createProvenanceErase(
  parts: ProvenanceCommitParts,
): (quads: readonly rdfjs.Quad[]) => Promise<void> {
  const { tables } = parts;
  return async (quads) => {
    const quadIds = quads.flatMap((quad) => idOf(quad) ?? []);
    const deletions = quads.filter((quad) => idOf(quad) !== null);
    const withoutId = quads.filter((quad) => idOf(quad) === null);
    const run = async (tx: Tx, write: () => Promise<void>) => {
      await lockWorld(tx, tables);
      await write();
      for (const quad of withoutId) {
        await writeQuadRow(tx, tables.quads, quad, true);
      }
      await new PostgresProvenanceStore({
        sql: tx,
        tableName: tables.records,
      }).erase(quadIds);
      await tx.unsafe(
        `DELETE FROM ${tables.removed} WHERE quad_id = ANY($1::text[])`,
        [quadIds],
      );
    };
    if (deletions.length === 0) {
      // An empty patch writes nothing, so it would never open the transaction.
      await parts.sql.begin((tx) => run(tx, () => Promise.resolve()));
      return;
    }
    const driver = inTransaction(parts, new Set(), new Set(), run);
    const patch = { insertions: [], deletions };
    await commitSqlPatch(patch, undefined, driver, parts.dialect);
  };
}
