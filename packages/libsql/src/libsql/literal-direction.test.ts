import assert from "node:assert/strict";
import { test } from "node:test";
import { createClient } from "@libsql/client";
import type * as rdfjs from "@rdfjs/types";
import { DataFactory } from "@wazootech/sparql-engine/data-model";
import { hashQuad } from "@wazootech/worlds-sdk/quad-store";
import { createLibsqlWorldsSdk } from "./create-libsql-sdk.ts";

const { literal, namedNode, quad } = DataFactory;

type LibsqlWorldsSdk = Awaited<ReturnType<typeof createLibsqlWorldsSdk>>;

/** exportedObjects lists every exported object as value@language--direction. */
async function exportedObjects(sdk: LibsqlWorldsSdk): Promise<string[]> {
  const response = await sdk.export({ format: { kind: "quads" } });
  assert.equal(response.kind, "quads");
  return response.quads
    .map((quad) => {
      const object = quad.object as rdfjs.Literal & { direction?: string };
      return `${object.value}@${object.language}--${object.direction ?? ""}`;
    })
    .sort();
}

test("directional literals keep their base direction", async () => {
  const client = createClient({ url: ":memory:" });
  const sdk = await createLibsqlWorldsSdk({ client });
  await sdk.sparql({
    query:
      'INSERT DATA { <urn:s> <urn:p> "x"@en--rtl . <urn:s> <urn:p> "x"@en . <urn:s> <urn:p> "y"@ar--ltr . }',
  });

  assert.deepEqual(await exportedObjects(sdk), [
    "x@en--",
    "x@en--rtl",
    "y@ar--ltr",
  ]);

  const serialized = await sdk.export({
    format: { kind: "serialized", contentType: "application/n-quads" },
  });
  assert.equal(serialized.kind, "serialized");
  assert.match(serialized.data, /"x"@en--rtl/);
  assert.match(serialized.data, /"y"@ar--ltr/);
  client.close();
});

test("a bound literal pattern matches its direction only", async () => {
  const client = createClient({ url: ":memory:" });
  const sdk = await createLibsqlWorldsSdk({ client });
  await sdk.sparql({
    query:
      'INSERT DATA { <urn:a> <urn:p> "x"@en--rtl . <urn:b> <urn:p> "x"@en . <urn:c> <urn:p> "x"@en--ltr . }',
  });

  const subjectsOf = async (literal: string): Promise<string[]> => {
    const response = await sdk.sparql({
      query: `SELECT ?s WHERE { ?s <urn:p> ${literal} }`,
    });
    if (response.kind !== "select") throw new Error(response.kind);
    return response.data.results.bindings
      .map((row) => String(row.s?.value))
      .sort();
  };

  assert.deepEqual(await subjectsOf('"x"@en'), ["urn:b"]);
  assert.deepEqual(await subjectsOf('"x"@en--rtl'), ["urn:a"]);
  assert.deepEqual(await subjectsOf('"x"@en--ltr'), ["urn:c"]);

  await sdk.sparql({ query: 'DELETE DATA { <urn:a> <urn:p> "x"@en--rtl }' });
  assert.deepEqual(await exportedObjects(sdk), ["x@en--", "x@en--ltr"]);
  client.close();
});

test("opening a database from before o_dir restores stored directions", async () => {
  const client = createClient({ url: ":memory:" });
  await client.execute(
    "CREATE TABLE quads (id TEXT PRIMARY KEY, s TEXT NOT NULL, s_type TEXT NOT NULL, p TEXT NOT NULL, o TEXT NOT NULL, o_type TEXT NOT NULL, o_datatype TEXT, o_lang TEXT, g TEXT NOT NULL, g_type TEXT NOT NULL)",
  );
  const legacyRow = (object: rdfjs.Literal) => ({
    sql: "INSERT INTO quads VALUES (?, 'urn:s', 'NamedNode', 'urn:p', ?, 'Literal', ?, ?, '', 'DefaultGraph')",
    args: [
      hashQuad(quad(namedNode("urn:s"), namedNode("urn:p"), object)),
      object.value,
      object.datatype.value,
      object.language,
    ],
  });
  await client.batch([
    legacyRow(literal("x", { language: "en", direction: "rtl" })),
    legacyRow(literal("y", { language: "ar", direction: "ltr" })),
    legacyRow(literal("x", "en")),
  ]);

  const sdk = await createLibsqlWorldsSdk({ client });
  assert.deepEqual(await exportedObjects(sdk), [
    "x@en--",
    "x@en--rtl",
    "y@ar--ltr",
  ]);
  client.close();
});
