import type * as rdfjs from "@rdfjs/types";
import { test } from "node:test";
import { assertEquals } from "@std/assert";
import { DataFactory } from "@wazootech/sparql-engine";
import { createSqliteWorldsSdk } from "@/sqlite/create-sqlite-sdk.ts";
import { quadFromPayloadJson } from "@/sqlite/rdfjs-store/quad-payload.ts";
import { SqliteStore } from "@/sqlite/rdfjs-store/sqlite-store.ts";

const s = DataFactory.namedNode("urn:s");
const p = DataFactory.namedNode("urn:p");

function directional(value: string, direction: "ltr" | "rtl"): rdfjs.Literal {
  return DataFactory.literal(value, { language: "en", direction });
}

/** describe renders a literal as value@lang--dir for order-free comparison. */
function describe(term: rdfjs.Term): string {
  if (term.termType !== "Literal") return term.value;
  const dir = term.direction ? `--${term.direction}` : "";
  return `${term.value}@${term.language}${dir}`;
}

for (const direction of ["ltr", "rtl"] as const) {
  test(`SqliteStore - keeps the ${direction} direction of a literal`, () => {
    const store = new SqliteStore({ path: ":memory:" });
    try {
      store.addQuad(DataFactory.quad(s, p, directional("x", direction)));
      const [stored] = store.getQuads();
      assertEquals(describe(stored.object), `x@en--${direction}`);
      assertEquals(stored.object.equals(directional("x", direction)), true);
    } finally {
      store.close();
    }
  });
}

test("SqliteStore - stores x@en and x@en--rtl as two distinct terms", () => {
  const store = new SqliteStore({ path: ":memory:" });
  try {
    store.addQuad(DataFactory.quad(s, p, DataFactory.literal("x", "en")));
    store.addQuad(DataFactory.quad(s, p, directional("x", "rtl")));
    const objects = store.getQuads().map((q) => describe(q.object));
    assertEquals(objects.sort(), ["x@en", "x@en--rtl"]);
  } finally {
    store.close();
  }
});

test("quadFromPayloadJson - reads a payload written before direction was stored", () => {
  const legacy = JSON.stringify({
    s: { t: "N", v: "urn:s" },
    p: { t: "N", v: "urn:p" },
    o: { t: "L", v: "x", lang: "en", dt: "" },
    g: { t: "D" },
  });
  const quad = quadFromPayloadJson(legacy);
  assertEquals(quad.object.equals(DataFactory.literal("x", "en")), true);
});

test("createSqliteWorldsSdk - round-trips directional literals", async () => {
  const sdk = await createSqliteWorldsSdk({ path: ":memory:" });
  try {
    await sdk.import({
      source: {
        kind: "serialized",
        contentType: "application/n-quads",
        data:
          '<urn:s> <urn:p> "x"@en--ltr .\n' +
          '<urn:s> <urn:p> "x"@en--rtl .\n' +
          '<urn:s> <urn:p> "x"@en .\n',
      },
    });

    const exported = await sdk.export({ format: { kind: "quads" } });
    if (exported.kind !== "quads") throw new Error("expected quads");
    assertEquals(exported.quads.map((q) => describe(q.object)).sort(), [
      "x@en",
      "x@en--ltr",
      "x@en--rtl",
    ]);

    const select = await sdk.sparql({
      query: "SELECT ?o WHERE { <urn:s> <urn:p> ?o }",
    });
    if (select.kind !== "select") throw new Error("expected select");
    const dirs = select.data.results.bindings.map((b) => {
      const o = b.o;
      return o?.type === "literal" ? (o["its:dir"] ?? "") : "";
    });
    assertEquals(dirs.sort(), ["", "ltr", "rtl"]);
  } finally {
    sdk.close();
  }
});
