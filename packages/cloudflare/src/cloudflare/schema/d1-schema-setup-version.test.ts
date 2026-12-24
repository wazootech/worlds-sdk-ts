import { createHash } from "node:crypto";
import { test } from "node:test";
import assert from "node:assert/strict";
import { createTestD1 } from "@/cloudflare/d1-test-substrate.ts";
import type { D1Statement } from "@/cloudflare/d1/d1-connection-driver.ts";
import { applyD1Schema } from "@/cloudflare/rdfjs-store/d1-rdfjs-store-lifecycle.ts";
import { D1SchemaBuilder } from "./d1-schema-builder.ts";
import { addColumnSql } from "./d1-add-column.ts";
import { D1_WORLD_INDEXES } from "./d1-world-indexes.ts";
import { D1_SCHEMA_SETUP_VERSION, SETUP_TABLE_SQL } from "./d1-schema-setup.ts";
import {
  d1AddedColumns,
  d1SchemaStatements,
  DATA_PLANE_SCHEMA_TABLE_SQL,
} from "./d1-schema-statements.ts";

/**
 * The fingerprint of what each setup version creates. Never edit a line that
 * was published: raise D1_SCHEMA_SETUP_VERSION and add a line.
 */
const FINGERPRINTS: Record<number, string> = {
  1: "873f24119bfafc8cfef5022da313902dd0cef87d35cde7358d38b670cf068ecc",
};

/** statements lists all the SQL that setup may create something with, for every option that changes it. */
function statements(): string[] {
  const perOption = [undefined, "world"].flatMap((worldId) =>
    [false, true].map((provenance) => {
      const builder = new D1SchemaBuilder(32, { worldId, provenance });
      return [
        ...d1SchemaStatements(builder),
        ...d1AddedColumns(builder).map(({ table, column }) =>
          addColumnSql(table, column),
        ),
      ];
    }),
  );
  return [...perOption.flat(), DATA_PLANE_SCHEMA_TABLE_SQL, SETUP_TABLE_SQL];
}

function fingerprint(): string {
  return createHash("sha256")
    .update(JSON.stringify(statements()))
    .digest("hex");
}

test("the setup version is raised whenever what setup creates changes", () => {
  assert.strictEqual(
    FINGERPRINTS[D1_SCHEMA_SETUP_VERSION],
    fingerprint(),
    "The D1 schema changed. Raise D1_SCHEMA_SETUP_VERSION and add its fingerprint here. Setup only creates what is missing, by name: a changed index or trigger needs a new name, or databases already set up keep the old one.",
  );
  assert.strictEqual(
    Math.max(...Object.keys(FINGERPRINTS).map(Number)),
    D1_SCHEMA_SETUP_VERSION,
  );
});

test("the fingerprint covers every statement that creates or adds something", async () => {
  const d1 = await createTestD1();
  try {
    // The world indexes are left out of the fingerprint: every open looks for
    // them, so they reach a database that was set up before without a new version.
    const known = new Set([...statements(), ...D1_WORLD_INDEXES]);
    const run: string[] = [];
    const execute = d1.connection.execute.bind(d1.connection);
    d1.connection.execute = ((statement: D1Statement) => {
      run.push(statement.sql);
      return execute(statement);
    }) as typeof d1.connection.execute;
    const batch = d1.connection.batch.bind(d1.connection);
    d1.connection.batch = (all) => {
      run.push(...all.map(({ sql }) => sql));
      return batch(all);
    };
    // Tables from before the added columns, so that setup adds them.
    const builder = new D1SchemaBuilder(32, { worldId: "w", provenance: true });
    for (const table of builder.buildTables()) {
      await execute({
        sql: table.replace(/, (o_direction|commit_id) TEXT/, ""),
      });
    }
    await applyD1Schema(d1.connection, builder, {
      worldId: "w",
      requireDerivedColumn: false,
    });
    const changes = run.filter((sql) => /^\s*(CREATE|ALTER)/.test(sql));
    assert.strictEqual(
      changes.filter((sql) => sql.startsWith("ALTER")).length,
      2,
    );
    assert.ok(changes.some((sql) => sql.includes("chunks_fts")));
    assert.deepStrictEqual(
      changes.filter((sql) => !known.has(sql)),
      [],
    );
  } finally {
    await d1.dispose();
  }
});

test("the world's name does not change what setup creates", () => {
  const [a, b] = ["a", "b"].map((worldId) =>
    d1SchemaStatements(new D1SchemaBuilder(32, { worldId, provenance: true })),
  );
  assert.deepStrictEqual(a, b);
});
