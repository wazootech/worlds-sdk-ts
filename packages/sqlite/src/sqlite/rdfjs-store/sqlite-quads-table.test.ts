import type * as rdfjs from "@rdfjs/types";
import { test } from "node:test";
import { assertEquals } from "@std/assert";
import { DataFactory } from "@wazootech/sparql-engine";
import { termKey } from "@wazootech/sparql-engine/term";
import { hashQuad } from "@wazootech/worlds-sdk/quad-store";
import type { AnySyncSqliteHandle } from "@/sqlite/any-sync-sqlite-handle.ts";
import { createNodeSqliteHandle } from "@/sqlite/node-sqlite-handle.ts";
import { quadKeyFor } from "@/sqlite/quad-store/sqlite-quad-query-builder.ts";
import { quadToPayloadJson } from "@/sqlite/rdfjs-store/quad-payload.ts";
import { SqliteStore } from "@/sqlite/rdfjs-store/sqlite-store.ts";
import { QUADS_SCHEMA_VERSION } from "@/sqlite/rdfjs-store/sqlite-quads-table.ts";

const { namedNode, literal, quad, defaultGraph } = DataFactory;
const s = namedNode("urn:s");
const p = namedNode("urn:p");
const XSD_STRING = "http://www.w3.org/2001/XMLSchema#string";

/** legacyTermKey is the key the stores wrote before they used the engine's: no escaping. */
function legacyTermKey(term: rdfjs.Term): string {
  if (term.termType === "NamedNode") return `uri:${term.value}`;
  if (term.termType === "DefaultGraph") return "default";
  const lit = term as rdfjs.Literal;
  return `literal:${lit.value}|${lit.language}||${lit.datatype.value}`;
}

/** legacyPayload is the payload the store wrote before the shared codec. */
function legacyPayload(q: rdfjs.Quad): string {
  const o = q.object as rdfjs.Literal;
  return JSON.stringify({
    s: { t: "N", v: q.subject.value },
    p: { t: "N", v: q.predicate.value },
    o: { t: "L", v: o.value, lang: "", dt: XSD_STRING },
    g: { t: "D" },
  });
}

// `c\!` moves to the key `c\\!` had, so a migration must not overwrite it.
const values = ["plain", "a|b", "a\\b", "c\\!", "c\\\\!", "a\u0000b", "x|||y"];
const quads = values.map((value) => quad(s, p, literal(value)));

/** legacyDb builds a database the way an older SqliteStore left it. */
function legacyDb() {
  const db = createNodeSqliteHandle(":memory:");
  db.exec(
    "CREATE TABLE quads (skey TEXT NOT NULL, pkey TEXT NOT NULL," +
      " okey TEXT NOT NULL, gkey TEXT NOT NULL, payload TEXT NOT NULL," +
      " PRIMARY KEY (skey, pkey, okey, gkey)) STRICT",
  );
  const insert = db.prepare("INSERT INTO quads VALUES (?, ?, ?, ?, ?)");
  for (const q of quads) {
    const keys = [q.subject, q.predicate, q.object, q.graph].map(legacyTermKey);
    insert.run(...keys, legacyPayload(q));
  }
  return db;
}

function version(store: SqliteStore): number {
  const row = store.db
    .prepare("SELECT version FROM worlds_schema_version WHERE name = 'quads'")
    .get() as { version: number };
  return Number(row.version);
}

test("SqliteStore re-keys an older table on open", () => {
  const store = new SqliteStore({ path: ":memory:", db: legacyDb() });
  try {
    assertEquals(version(store), QUADS_SCHEMA_VERSION);
    const okeys = store.db.prepare("SELECT okey FROM quads").all() as {
      okey: string;
    }[];
    assertEquals(
      okeys.map((row) => row.okey).sort(),
      quads.map((q) => termKey(q.object)).sort(),
    );
    for (const q of quads) {
      assertEquals(
        store.getQuads(null, null, q.object, defaultGraph()).length,
        1,
      );
    }
    // Every row gains its quad_id, the quad's content hash.
    const ids = store.db.prepare("SELECT quad_id FROM quads").all() as {
      quad_id: string;
    }[];
    assertEquals(
      ids.map((row) => row.quad_id).sort(),
      quads.map((q) => hashQuad(q)).sort(),
    );
    // Re-adding a stored quad does not duplicate it, and deletes find it.
    for (const q of quads) store.addQuad(q);
    assertEquals(store.size, quads.length);
    for (const q of quads) store.removeQuad(q);
    assertEquals(store.size, 0);
  } finally {
    store.close();
  }
});

test("SqliteStore leaves rows without reserved characters untouched", () => {
  const db = legacyDb();
  const before = db
    .prepare(
      "SELECT okey, payload FROM quads WHERE okey LIKE 'literal:plain|%'",
    )
    .get();
  const store = new SqliteStore({ path: ":memory:", db });
  try {
    const after = db
      .prepare(
        "SELECT okey, payload FROM quads WHERE okey LIKE 'literal:plain|%'",
      )
      .get();
    assertEquals(after, before);
    // Opening again is a no-op.
    new SqliteStore({ path: ":memory:", db });
    assertEquals(version(store), QUADS_SCHEMA_VERSION);
    assertEquals(store.size, quads.length);
  } finally {
    store.close();
  }
});

test("SqliteStore fills quad_id in pages, never reading every payload at once", () => {
  const db = createNodeSqliteHandle(":memory:");
  db.exec(
    "CREATE TABLE quads (skey TEXT NOT NULL, pkey TEXT NOT NULL," +
      " okey TEXT NOT NULL, gkey TEXT NOT NULL, payload TEXT NOT NULL," +
      " PRIMARY KEY (skey, pkey, okey, gkey)) STRICT;" +
      "CREATE TABLE worlds_schema_version (name TEXT PRIMARY KEY, version INTEGER NOT NULL) STRICT;" +
      "INSERT INTO worlds_schema_version VALUES ('quads', 1);",
  );
  const many = Array.from({ length: 1201 }, (_, i) =>
    quad(s, p, literal(`value ${i}`)),
  );
  const insert = db.prepare("INSERT INTO quads VALUES (?, ?, ?, ?, ?)");
  for (const q of many) insert.run(...quadKeyFor(q), quadToPayloadJson(q));
  const reads: string[] = [];
  const watched: AnySyncSqliteHandle = {
    exec: (sql) => db.exec(sql),
    prepare: (sql) => {
      if (/^\s*SELECT\b.*\bpayload\b/is.test(sql)) reads.push(sql);
      return db.prepare(sql);
    },
    close: () => db.close(),
  };
  const store = new SqliteStore({ path: ":memory:", db: watched });
  try {
    const missing = db
      .prepare("SELECT COUNT(*) AS n FROM quads WHERE quad_id IS NULL")
      .get() as { n: number };
    assertEquals(Number(missing.n), 0);
    assertEquals(reads.length > 0, true);
    for (const sql of reads) assertEquals(/\bLIMIT\b/i.test(sql), true, sql);
  } finally {
    store.close();
  }
});
