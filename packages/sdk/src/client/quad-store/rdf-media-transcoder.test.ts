import { expect, test } from "bun:test";
import { Readable } from "node:stream";
import { DataFactory, Store } from "n3";
import {
  exportFromRdfjsStore,
  importViaTransaction,
} from "./import-export-via-transaction.ts";
import { RdfMediaTranscoder } from "./rdf-media-transcoder.ts";

test("a TriG import keeps its graph and language through the default store export", async () => {
  const quads = RdfMediaTranscoder.parse({
    kind: "serialized",
    contentType: "Application/TriG; charset=utf-8",
    data: '<urn:g> { <urn:s> <urn:p> "chien"@fr . }',
  });
  const response = await exportFromRdfjsStore(new Store(quads), {
    format: { kind: "serialized" },
  });
  expect(response).toEqual({
    kind: "serialized",
    contentType: "application/n-quads",
    data: '<urn:s> <urn:p> "chien"@fr <urn:g> .\n',
  });
});

test("unsupported input fails before opening a transaction", async () => {
  await expect(
    importViaTransaction(
      { source: { kind: "serialized", data: "", contentType: "text/csv" } },
      {
        createTransaction() {
          throw new Error("unexpected transaction");
        },
      },
    ),
  ).rejects.toThrow("Unsupported RDF content type: text/csv");
});

test("an export propagates a store stream failure", async () => {
  const stream = new Readable({
    objectMode: true,
    read() {
      this.destroy(new Error("store read failed"));
    },
  });
  await expect(
    exportFromRdfjsStore(
      { match: () => stream },
      { format: { kind: "quads" } },
    ),
  ).rejects.toThrow("store read failed");
});

test("quad input and output preserve caller-supplied blank node labels", () => {
  const { quad, blankNode, namedNode, literal } = DataFactory;
  const fact = quad(blankNode("existing"), namedNode("urn:p"), literal("dog"));
  const quads = RdfMediaTranscoder.parse({
    kind: "quads",
    quads: new Set([fact]),
  });
  expect(
    RdfMediaTranscoder.serialize(quads, { format: { kind: "quads" } }),
  ).toEqual({ kind: "quads", quads: [fact] });
});
