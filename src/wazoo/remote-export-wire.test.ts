import { afterAll, beforeAll, beforeEach, expect, test } from "bun:test";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import type * as rdfjs from "@rdfjs/types";
import { DataFactory } from "n3";
import { parseTurtleQuads, serializeTurtle } from "@wazootech/sparql-engine";
import type { WorldsSdkInterface } from "@/client/client.ts";
import { createWazooSdk } from "./create-wazoo-sdk.ts";

// A local server that pages export the way worlds-api does: JSON in pages of
// 1,000 with nextOffset, serialized RDF whole unless a limit is given. Every
// page beyond the first is signalled with an X-Next-Offset header.

const { namedNode, literal, quad, defaultGraph } = DataFactory;
const ex = (name: string) => namedNode(`http://example.com/${name}`);

const world: rdfjs.Quad[] = [
  quad(ex("s"), ex("age"), literal("42", ex("int")), defaultGraph()),
  quad(ex("s"), ex("label"), literal("hallo", "de"), defaultGraph()),
  quad(ex("s"), ex("in"), ex("o"), ex("g")),
  ...Array.from({ length: 2497 }, (_, i) =>
    quad(ex(`s${i}`), ex("p"), literal(`v${i}`), defaultGraph()),
  ),
];

/** pageSize, when set, pages serialized formats even without a limit. */
let pageSize: number | undefined;
/** failing makes the server answer as for a world that does not exist. */
let failing = false;
const requests: string[] = [];

const server = createServer((req, res) => {
  requests.push(req.url ?? "");
  const url = new URL(req.url ?? "", "http://localhost");
  const format = url.searchParams.get("format") ?? "application/json";
  const refuse = (status: number, code: string, message: string) => {
    res.statusCode = status;
    res.setHeader("Content-Type", "application/json");
    res.end(JSON.stringify({ error: { code, message } }));
  };
  if (failing || url.pathname !== "/worlds/w_test/export") {
    return refuse(404, "NOT_FOUND", "World database not found");
  }
  if (!["application/json", "application/n-quads"].includes(format)) {
    return refuse(400, "UNSUPPORTED_FORMAT", `'${format}' is not supported`);
  }
  const json = format === "application/json";
  const offset = Number(url.searchParams.get("offset") ?? "0");
  const limit = Number(
    url.searchParams.get("limit") ?? (json ? 1000 : (pageSize ?? Infinity)),
  );
  const page = world.slice(offset, offset + limit);
  const next = offset + limit < world.length ? offset + limit : undefined;
  if (next !== undefined) res.setHeader("X-Next-Offset", String(next));
  res.setHeader("Content-Type", format);
  if (json) {
    const quads = page.map((q) => ({
      subject: q.subject.value,
      predicate: q.predicate.value,
      object: q.object.value,
    }));
    res.end(JSON.stringify({ quads, nextOffset: next }));
  } else {
    res.end(serializeTurtle(page, { format: "n-quads" }));
  }
});

let sdk: WorldsSdkInterface;

beforeAll(async () => {
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address() as AddressInfo;
  sdk = createWazooSdk({
    baseUrl: `http://127.0.0.1:${port}`,
    token: "test-token",
    worldId: "w_test",
  });
});

beforeEach(() => {
  pageSize = undefined;
  failing = false;
  requests.length = 0;
});

afterAll(() => {
  server.close();
});

/** nQuadsLines writes quads one per line, term types included, in order. */
function nQuadsLines(quads: rdfjs.Quad[]): string[] {
  return quads.map((q) => serializeTurtle([q], { format: "n-quads" })).sort();
}

/** expectSameQuads checks that quads hold the world, in any order. */
function expectSameQuads(actual: rdfjs.Quad[]) {
  expect(nQuadsLines(actual)).toEqual(nQuadsLines(world));
}

test("export returns every quad, with its term types", async () => {
  const result = await sdk.export({ format: { kind: "quads" } });
  if (result.kind !== "quads") throw new Error("expected quads");
  expectSameQuads(result.quads);
});

test("serialized export returns every quad", async () => {
  const result = await sdk.export({ format: { kind: "serialized" } });
  if (result.kind !== "serialized") throw new Error("expected text");
  expect(result.contentType).toBe("application/n-quads");
  expectSameQuads(parseTurtleQuads(result.data));
});

test("serialized export writes the content type asked for", async () => {
  const result = await sdk.export({
    format: { kind: "serialized", contentType: "text/turtle" },
  });
  if (result.kind !== "serialized") throw new Error("expected text");
  expect(result.contentType).toBe("text/turtle");
  // The named graph is written as a TriG block, which N-Quads has no form for.
  expect(result.data).toContain("<http://example.com/g> {");
  expectSameQuads(parseTurtleQuads(result.data));
});

test("export reports an error the API returns", async () => {
  failing = true;
  await expect(sdk.export({ format: { kind: "quads" } })).rejects.toThrow(
    "Export failed: NOT_FOUND — World database not found",
  );
});

test("export follows X-Next-Offset until the world ends", async () => {
  pageSize = 1000;
  const result = await sdk.export({ format: { kind: "quads" } });
  if (result.kind !== "quads") throw new Error("expected quads");
  expectSameQuads(result.quads);
  expect(
    requests.map((r) => new URL(r, "http://x").searchParams.get("offset")),
  ).toEqual([null, "1000", "2000"]);
});
