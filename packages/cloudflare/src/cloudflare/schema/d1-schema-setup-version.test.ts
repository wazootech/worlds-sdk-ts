import { createHash } from "node:crypto";
import { test } from "node:test";
import assert from "node:assert/strict";
import { D1SchemaBuilder } from "./d1-schema-builder.ts";
import { D1_SCHEMA_SETUP_VERSION } from "./d1-schema-setup.ts";
import { d1AddedColumns, d1SchemaStatements } from "./d1-schema-statements.ts";

/**
 * The fingerprint of what each setup version creates. Never edit a line that
 * was published: raise D1_SCHEMA_SETUP_VERSION and add a line.
 */
const FINGERPRINTS: Record<number, string> = {
  1: "50f0319dfb380a75a784626288e06fb92bec886db4fb79543b8a6088fa512797",
};

/** fingerprint hashes what setup runs, for every option that changes it. */
function fingerprint(): string {
  const runs = [undefined, "world"].flatMap((worldId) =>
    [false, true].map((provenance) => {
      const builder = new D1SchemaBuilder(32, { worldId, provenance });
      return [d1SchemaStatements(builder), d1AddedColumns(builder)];
    }),
  );
  return createHash("sha256").update(JSON.stringify(runs)).digest("hex");
}

test("the setup version is raised whenever what setup creates changes", () => {
  assert.strictEqual(
    FINGERPRINTS[D1_SCHEMA_SETUP_VERSION],
    fingerprint(),
    "The D1 schema changed. Databases already set up get the change only if you raise D1_SCHEMA_SETUP_VERSION; then add its fingerprint here.",
  );
  assert.strictEqual(
    Math.max(...Object.keys(FINGERPRINTS).map(Number)),
    D1_SCHEMA_SETUP_VERSION,
  );
});

test("the world's name does not change what setup creates", () => {
  const [a, b] = ["a", "b"].map((worldId) =>
    d1SchemaStatements(new D1SchemaBuilder(32, { worldId, provenance: true })),
  );
  assert.deepStrictEqual(a, b);
});
