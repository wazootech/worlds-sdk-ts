import assert from "node:assert/strict";
import { test } from "node:test";
import { createClient } from "@libsql/client";
import { createLibsqlWorldsSdk } from "./create-libsql-sdk.ts";
import { blobTextColumn, textColumnValue } from "./libsql-text-column.ts";

const NUL = String.fromCharCode(0);

type LibsqlWorldsSdk = Awaited<ReturnType<typeof createLibsqlWorldsSdk>>;

/** exportedValues lists the object value of every exported quad. */
async function exportedValues(sdk: LibsqlWorldsSdk): Promise<string[]> {
  const response = await sdk.export({ format: { kind: "quads" } });
  assert.equal(response.kind, "quads");
  return response.quads.map((quad) => quad.object.value).sort();
}

test("a literal containing U+0000 reads back whole", async () => {
  const client = createClient({ url: ":memory:" });
  const sdk = await createLibsqlWorldsSdk({ client });
  await sdk.sparql({
    query: `INSERT DATA { <urn:s> <urn:p> "a${NUL}b" . <urn:s> <urn:p> "${NUL}"@en . }`,
  });

  assert.deepEqual(await exportedValues(sdk), [NUL, `a${NUL}b`]);

  const response = await sdk.sparql({
    query: "SELECT ?o WHERE { <urn:s> <urn:p> ?o }",
  });
  if (response.kind !== "select") throw new Error(response.kind);
  const values = response.data.results.bindings.map((row) => row.o?.value);
  assert.deepEqual(values.sort(), [NUL, `a${NUL}b`]);
  client.close();
});

test("DELETE WHERE removes a literal containing U+0000", async () => {
  const client = createClient({ url: ":memory:" });
  const sdk = await createLibsqlWorldsSdk({ client });
  await sdk.sparql({ query: `INSERT DATA { <urn:s> <urn:p> "${NUL}" . }` });
  await sdk.sparql({ query: 'INSERT DATA { <urn:s> <urn:p> "" . }' });
  assert.deepEqual(await exportedValues(sdk), ["", NUL]);

  await sdk.sparql({ query: "DELETE WHERE { <urn:s> <urn:p> ?o }" });
  assert.deepEqual(await exportedValues(sdk), []);
  client.close();
});

test("a bound literal containing U+0000 matches its row", async () => {
  const client = createClient({ url: ":memory:" });
  const sdk = await createLibsqlWorldsSdk({ client });
  await sdk.sparql({
    query: `INSERT DATA { <urn:a> <urn:p> "a${NUL}b" . <urn:b> <urn:p> "a" . }`,
  });

  const response = await sdk.sparql({
    query: `SELECT ?s WHERE { ?s <urn:p> "a${NUL}b" }`,
  });
  if (response.kind !== "select") throw new Error(response.kind);
  const subjects = response.data.results.bindings.map((row) => row.s?.value);
  assert.deepEqual(subjects, ["urn:a"]);
  client.close();
});

test("keyword search finds and returns text containing U+0000", async () => {
  const client = createClient({ url: ":memory:" });
  const sdk = await createLibsqlWorldsSdk({ client });
  await sdk.sparql({
    query: `INSERT DATA { <urn:s> <urn:p> "hello${NUL}world" . }`,
  });

  const response = await sdk.search({ query: "world" });
  assert.deepEqual(
    response.results?.map((result) => result.text),
    [`hello${NUL}world`],
  );
  client.close();
});

test("textColumnValue decodes BLOB values and passes others through", () => {
  const bytes = new TextEncoder().encode(`a${NUL}b`);
  assert.equal(textColumnValue(bytes), `a${NUL}b`);
  assert.equal(textColumnValue(bytes.buffer), `a${NUL}b`);
  assert.equal(textColumnValue("plain"), "plain");
  assert.equal(blobTextColumn("o"), "CAST(o AS BLOB) AS o");
  assert.equal(blobTextColumn("c.v", "v"), "CAST(c.v AS BLOB) AS v");
});
