import type {
  SqlCommitDriver,
  SqlDialect,
} from "@wazootech/worlds-sqlite/sql-core";
import type { D1Statement } from "@/cloudflare/d1/d1-connection-driver.ts";
import { d1StatementWeight } from "@/cloudflare/d1/d1-statement-weight.ts";
import type { ShapesScope } from "@/cloudflare/shacl/shapes-graph.ts";
import { buildRaiseVersion, type WorldCondition } from "./world-version.ts";

/**
 * withWorldVersion makes a commit's first statement the one that counts it and
 * checks `condition`, so a commit that can't go ahead writes nothing. Apply it last,
 * and create one per commit.
 *
 * A commit too large for one batch checks the condition in its first batch only. Its
 * other batches count as writes too, so a commit that read a half-written world
 * plans again. Call `finish` when the last one is written.
 */
export function withWorldVersion(
  driver: SqlCommitDriver<D1Statement>,
  dialect: SqlDialect<D1Statement>,
  scope: ShapesScope,
  condition: WorldCondition | undefined,
): {
  driver: SqlCommitDriver<D1Statement>;
  dialect: SqlDialect<D1Statement>;
  finish: () => void;
} {
  const first = buildRaiseVersion(scope, condition);
  const counting = buildRaiseVersion(scope);
  const pending = [first];
  let writing = true;
  return {
    driver: {
      ...driver,
      // Leaves room for the statement that joins each later batch.
      maxBatchWeight:
        driver.maxBatchWeight &&
        Math.max(0, driver.maxBatchWeight - d1StatementWeight(counting)),
      executeBatch: (statements) =>
        driver.executeBatch(
          !writing || statements.includes(first)
            ? statements
            : [...statements, counting],
        ),
    },
    dialect: {
      ...dialect,
      buildWipe: () => [...pending.splice(0), ...dialect.buildWipe()],
      buildDeletions: (keys, hashes) => [
        ...pending.splice(0),
        ...dialect.buildDeletions(keys, hashes),
      ],
    },
    finish: () => {
      writing = false;
    },
  };
}
