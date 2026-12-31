import { strict as assert } from "node:assert";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { DataFactory } from "n3";
import { createNodeSqliteHandle } from "@/sqlite/node-sqlite-handle.ts";
import {
  buildCountQuadsQuery,
  buildMatchQuadsQuery,
  buildSqliteQuadPatternWhereClause,
} from "@/sqlite/quad-store/sqlite-quad-query-builder.ts";
import { SQLITE_QUADS_TABLE_DDL } from "./sqlite-quads-ddl.ts";
import { ensureSqliteQuadsTable } from "./sqlite-quads-table.ts";

const { namedNode, defaultGraph } = DataFactory;
const predicate = namedNode("urn:p");
const object = namedNode("urn:o");
const patterns = [
  { predicate, object: null, index: "pgso", keys: "pkey=? AND gkey=?" },
  { predicate: null, object, index: "ogsp", keys: "okey=? AND gkey=?" },
  { predicate, object, index: "pogs", keys: "pkey=? AND okey=? AND gkey=?" },
];

for (const existing of [false, true]) {
  test(`SQLite seeks by bound terms without sorting in a ${existing ? "reopened" : "new"} file`, () => {
    const dir = mkdtempSync(join(tmpdir(), "quads-indexes-"));
    const file = join(dir, "world.sqlite");
    if (existing) {
      const old = createNodeSqliteHandle(file);
      old.exec(SQLITE_QUADS_TABLE_DDL);
      for (const key of ["pkey", "okey", "gkey"])
        old.exec(`CREATE INDEX idx_quads_${key} ON quads (${key})`);
      old.exec("INSERT INTO quads VALUES ('s','p','o','','{}','id')");
      old.close();
    }
    const db = createNodeSqliteHandle(file);
    try {
      ensureSqliteQuadsTable(db);
      assert.equal(
        db.prepare("SELECT * FROM quads").all().length,
        existing ? 1 : 0,
      );
      for (const graph of [defaultGraph(), namedNode("urn:g")]) {
        for (const { predicate, object, index, keys } of patterns) {
          const query = buildMatchQuadsQuery(
            { subject: null, predicate, object, graph },
            { limit: 1000 },
          );
          const plan = db
            .prepare("EXPLAIN QUERY PLAN " + query.sql)
            .all(...query.args) as { detail: string }[];
          assert.deepEqual(
            plan.map((row) => row.detail),
            [`SEARCH quads USING INDEX idx_quads_${index} (${keys})`],
          );
        }
      }
      assert.deepEqual(
        db
          .prepare(
            "SELECT name FROM sqlite_master WHERE name IN ('idx_quads_pkey','idx_quads_okey')",
          )
          .all(),
        [],
      );
    } finally {
      db.close();
      rmSync(dir, { recursive: true, force: true });
    }
  });
}

test("SQLite reads the subject's facts, not the object's, for a subject and an object in any graph", () => {
  const db = createNodeSqliteHandle(":memory:");
  try {
    ensureSqliteQuadsTable(db);
    const subject = namedNode("urn:s");
    const pattern = { subject, predicate: null, object, graph: null };
    const { conditions, args } = buildSqliteQuadPatternWhereClause(pattern);
    const remove = `DELETE FROM quads WHERE ${conditions.join(" AND ")} RETURNING payload`;
    for (const query of [
      buildMatchQuadsQuery(pattern, { limit: 1000 }),
      buildCountQuadsQuery(pattern),
      { sql: remove, args },
    ]) {
      const plan = db
        .prepare("EXPLAIN QUERY PLAN " + query.sql)
        .all(...query.args) as { detail: string }[];
      assert.equal(plan.length, 1, query.sql);
      assert.match(plan[0]!.detail, /sqlite_autoindex_quads_1 \(skey=\?\)/);
    }
  } finally {
    db.close();
  }
});
