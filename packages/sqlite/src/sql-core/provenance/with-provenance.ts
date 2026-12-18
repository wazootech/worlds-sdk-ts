import type {
  SqlCommitDriver,
  SqlDialect,
} from "@/sql-core/commit/commit-types.ts";
import type { SqlProvenancePlan } from "./plan-sql-provenance.ts";

/**
 * withProvenance adds a plan's statements to a commit's driver and dialect, so
 * they join the commit's own batch, before its first delete or wipe. Create one
 * per commit, like the dialect itself.
 */
export function withProvenance<S>(
  driver: SqlCommitDriver<S>,
  dialect: SqlDialect<S>,
  plan: SqlProvenancePlan<S>,
): {
  driver: SqlCommitDriver<S>;
  dialect: SqlDialect<S>;
} {
  const pending = [...plan.records];
  const takeRecords = () => pending.splice(0);
  const last = plan.records.at(-1);
  let recorded = false;
  return {
    driver: {
      ...driver,
      lookupExisting: plan.lookupExisting,
      executeBatch: async (statements) => {
        await driver.executeBatch(statements);
        recorded ||= last !== undefined && statements.includes(last);
      },
    },
    dialect: {
      ...dialect,
      buildWipe: () => [...takeRecords(), ...dialect.buildWipe()],
      buildDeletions: (keys, hashes) => [
        ...takeRecords(),
        ...dialect.buildDeletions(keys, hashes),
      ],
      buildCleanup: (keys, hashes) => [
        ...plan.undo(recorded),
        ...dialect.buildCleanup(keys, hashes),
      ],
    },
  };
}
