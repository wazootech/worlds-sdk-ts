import test from "node:test";
import assert from "node:assert/strict";
import type * as rdfjs from "@rdfjs/types";
import { DataFactory } from "@wazootech/sparql-engine";
import { createPGliteSql } from "@/postgres/sql/pglite-adapter.ts";
import type { PostgresSql } from "@/postgres/sql/postgres-sql.ts";
import { PostgresRdfjsStore } from "@/postgres/rdfjs-store/postgres-rdfjs-store.ts";
import { QUADS_SCHEMA_VERSION } from "@/postgres/rdfjs-store/postgres-quads-table.ts";
import { storageKey } from "@/postgres/term/nul-escape.ts";

const { namedNode, literal, quad, defaultGraph } = DataFactory;
const s = namedNode("urn:s");
const p = namedNode("urn:p");
const XSD_STRING = "http://www.w3.org/2001/XMLSchema#string";

/** legacyKey is the key the store wrote before it used the engine's termKey. */
function legacyKey(term: rdfjs.Term): string {
  if (term.termType === "NamedNode") return `uri:${term.value}`;
  if (term.termType === "DefaultGraph") return "default";
  const key = `literal:${term.value}|||${XSD_STRING}`;
  if (!key.includes("\u0000")) return key;
  return "nul:" + key.replaceAll("%", "%25").replaceAll("\u0000", "%00");
}

/** legacyValue is how the store wrote a literal value in its payload. */
function legacyValue(value: string): { v: string } | { x: string } {
  if (!value.includes("\u0000")) return { v: value };
  return { x: value.replaceAll("%", "%25").replaceAll("\u0000", "%00") };
}

// `c\!` moves to the key `c\\!` had, so a migration must not overwrite it.
const values = [
  "plain",
  "a|b",
  "a\\b",
  "c\\!",
  "c\\\\!",
  "a\u0000b",
  "a\u0000|b",
];
const quads = values.map((value) => quad(s, p, literal(value)));

/** legacyTable writes worlds_quads the way an older store left it. */
async function legacyTable(sql: PostgresSql): Promise<void> {
  await sql.unsafe(
    "CREATE TABLE worlds_quads (skey TEXT NOT NULL, pkey TEXT NOT NULL," +
      " okey TEXT NOT NULL, gkey TEXT NOT NULL, payload JSONB NOT NULL," +
      " PRIMARY KEY (skey, pkey, okey, gkey))",
  );
  for (const q of quads) {
    const payload = {
      s: { t: "N", v: q.subject.value },
      p: { t: "N", v: q.predicate.value },
      o: {
        t: "L",
        ...legacyValue(q.object.value),
        lang: "",
        dir: "",
        dt: XSD_STRING,
      },
      g: { t: "D" },
    };
    const keys = [q.subject, q.predicate, q.object, q.graph].map(legacyKey);
    await sql.unsafe(
      "INSERT INTO worlds_quads VALUES ($1, $2, $3, $4, $5::jsonb)",
      [...keys, JSON.stringify(payload)],
    );
  }
}

async function version(sql: PostgresSql): Promise<number> {
  const rows = await sql.unsafe<{ version: number }>(
    "SELECT version FROM worlds_schema_version WHERE name = 'worlds_quads'",
  );
  return Number(rows[0]?.version);
}

test("PostgresRdfjsStore re-keys an older table in ensureSchema", async () => {
  const sql = await createPGliteSql();
  try {
    await legacyTable(sql);
    const plainBefore = await sql.unsafe(
      "SELECT * FROM worlds_quads WHERE okey = $1",
      [legacyKey(quads[0]!.object)],
    );
    const store = new PostgresRdfjsStore({ sql });
    await store.ensureSchema();
    assert.equal(await version(sql), QUADS_SCHEMA_VERSION);
    const okeys = await sql.unsafe<{ okey: string }>(
      "SELECT okey FROM worlds_quads",
    );
    assert.deepEqual(
      okeys.map((row) => row.okey).sort(),
      quads.map((q) => storageKey(q.object)).sort(),
    );
    // A row without reserved characters is left exactly as it was.
    assert.deepEqual(
      await sql.unsafe("SELECT * FROM worlds_quads WHERE okey = $1", [
        legacyKey(quads[0]!.object),
      ]),
      plainBefore,
    );
    for (const q of quads) {
      assert.equal(
        (await store.getQuads(null, null, q.object, defaultGraph())).length,
        1,
      );
    }
    await store.applyPatch({ insertions: quads, deletions: [] });
    assert.equal(await store.countQuads(), quads.length);
    // Running it again changes nothing.
    await store.ensureSchema();
    assert.equal(await store.countQuads(), quads.length);
    await store.applyPatch({ insertions: [], deletions: quads });
    assert.equal(await store.countQuads(), 0);
  } finally {
    await sql.end();
  }
});
