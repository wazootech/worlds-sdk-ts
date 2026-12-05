import { DataFactory } from "n3";
import { expect, test } from "bun:test";
import type * as rdfjs from "@rdfjs/types";

import { createMockClient } from "./test-mock-client.ts";
import { RemoteQuadStore } from "./remote-quad-store.ts";

const { namedNode, literal, quad } = DataFactory;

// --- RemoteQuadStore tests ---

test("RemoteQuadStore.import serializes quads and calls importWorld", async () => {
  const { client, calls } = createMockClient({
    "/worlds/{worldId}/import": { imported: { quads: 2, chunks: 1 } },
  });

  const store = new RemoteQuadStore(
    client as import("@wazootech/worlds-client").Client,
    "w_test",
  );

  const quads: rdfjs.Quad[] = [
    quad(
      namedNode("http://example.com/s1"),
      namedNode("http://example.com/p1"),
      literal("hello"),
    ),
    quad(
      namedNode("http://example.com/s2"),
      namedNode("http://example.com/p2"),
      literal("world"),
    ),
  ];

  await store.import({
    mode: "merge",
    source: { kind: "quads", quads },
  });

  expect(calls.length).toStrictEqual(1);
  expect(calls[0].url).toStrictEqual("/worlds/{worldId}/import");
  expect(calls[0].method).toStrictEqual("POST");
  const body = calls[0].body as { data: string; contentType: string };
  expect(body.contentType).toStrictEqual("application/n-quads");
  expect(body.data.includes("http://example.com/s1")).toStrictEqual(true);
  expect(body.data.includes("hello")).toStrictEqual(true);
});

test("RemoteQuadStore.import passes serialized source directly", async () => {
  const { client, calls } = createMockClient({
    "/worlds/{worldId}/import": { imported: { quads: 1, chunks: 1 } },
  });

  const store = new RemoteQuadStore(
    client as import("@wazootech/worlds-client").Client,
    "w_test",
  );

  const nquads = `<http://example.com/s> <http://example.com/p> "test" .`;

  await store.import({
    mode: "merge",
    source: { kind: "serialized", data: nquads, contentType: "text/turtle" },
  });

  expect(calls.length).toStrictEqual(1);
  const body = calls[0].body as { data: string; contentType: string };
  expect(body.data).toStrictEqual(nquads);
  expect(body.contentType).toStrictEqual("text/turtle");
});

test("RemoteQuadStore.import throws on API error", async () => {
  const { client } = createMockClient({
    "/worlds/{worldId}/import": undefined,
  });

  const store = new RemoteQuadStore(
    client as import("@wazootech/worlds-client").Client,
    "w_test",
  );

  await expect(
    store.import({
      mode: "merge",
      source: {
        kind: "serialized",
        data: "bad data",
        contentType: "text/turtle",
      },
    }),
  ).rejects.toThrow("Import failed");
});
