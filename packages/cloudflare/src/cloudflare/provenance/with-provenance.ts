import type {
  SqlCommitDriver,
  SqlDialect,
} from "@wazootech/worlds-sqlite/sql-core";
import type { D1Statement } from "@/cloudflare/d1/d1-connection-driver.ts";
import type { D1ProvenancePlan } from "./plan-d1-provenance.ts";

/**
 * withProvenance adds a plan's statements to a commit's driver and dialect, so
 * they join the commit's own batch, before its first delete or wipe. Create one
 * per commit, like the dialect itself.
 */
export function withProvenance(
  driver: SqlCommitDriver<D1Statement>,
  dialect: SqlDialect<D1Statement>,
  plan: D1ProvenancePlan,
): {
  driver: SqlCommitDriver<D1Statement>;
  dialect: SqlDialect<D1Statement>;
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
