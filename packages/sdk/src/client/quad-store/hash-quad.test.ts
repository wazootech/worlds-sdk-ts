import { expect, test } from "bun:test";
import { DataFactory } from "n3";
import { encodeBase64Url } from "@std/encoding/base64url";
import { DataFactory as EngineDataFactory } from "@wazootech/sparql-engine/data-model";
import { hashQuad, hashQuads } from "./hash-quad.ts";
import { serializeQuadToCanonicalNQuads } from "./canonical-nquads.ts";

const { namedNode, quad, literal } = DataFactory;

test("hashQuad produces consistent hash for identical quads", () => {
  const fixtureQuad1 = quad(
    namedNode("http://example.org/s"),
    namedNode("http://example.org/p"),
    literal("hello"),
  );
  const fixtureQuad2 = quad(
    namedNode("http://example.org/s"),
    namedNode("http://example.org/p"),
    literal("hello"),
  );

  const hash1 = hashQuad(fixtureQuad1);
  const hash2 = hashQuad(fixtureQuad2);

  expect(hash1).toStrictEqual(hash2);
});

test("hashQuad produces different hashes for different quads", () => {
  const fixtureQuad1 = quad(
    namedNode("http://example.org/s"),
    namedNode("http://example.org/p"),
    literal("hello"),
  );
  const fixtureQuad2 = quad(
    namedNode("http://example.org/s"),
    namedNode("http://example.org/p"),
    literal("world"),
  );

  const hash1 = hashQuad(fixtureQuad1);
  const hash2 = hashQuad(fixtureQuad2);

  expect(hash1).not.toStrictEqual(hash2);
});

test("hashQuad matches the golden RDFC-1.0-derived id", () => {
  const fixture = quad(
    namedNode("http://example.org/s"),
    namedNode("http://example.org/p"),
    literal("hello"),
  );
  // q2. + base64url(sha256("<s> <p> \"hello\" .\n")) — the canonical
  // N-Quads form matches rdf-canonize RDFC-1.0 output byte-for-byte.
  expect(hashQuad(fixture)).toStrictEqual(
    "q2.Qadou5ZTTT9v7Qasbsrp2FBsAs9ydKVk3D4x_96G-W8",
  );
});

test("hashQuad equals q2. + base64url(sha256(canonical N-Quads)) per Web Crypto", async () => {
  const fixture = quad(
    namedNode("http://example.org/s"),
    namedNode("http://example.org/p"),
    literal("bonjour", "fr"),
  );
  const canonical = serializeQuadToCanonicalNQuads(fixture);
  const digest = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(canonical),
  );
  expect(hashQuad(fixture)).toStrictEqual(
    "q2." + encodeBase64Url(new Uint8Array(digest)),
  );
});

test("hashQuad emits the q2. scheme tag and fixed-length URL-safe ids", () => {
  const fixture = quad(
    namedNode("http://example.org/s"),
    namedNode("http://example.org/p"),
    literal("hello"),
  );
  const hash = hashQuad(fixture);

  // "q2." tag + 43 base64url chars of the 32-byte SHA-256 digest
  expect(hash.startsWith("q2.")).toStrictEqual(true);
  expect(hash.length).toStrictEqual(46);
  expect(hash.includes("/")).toStrictEqual(false);
  expect(hash.includes("+")).toStrictEqual(false);

  // distinct quads — including escaped values and named graphs — stay distinct
  expect(
    hashQuad(
      quad(
        namedNode("http://example.org/s"),
        namedNode("http://example.org/p"),
        literal("a|b"),
      ),
    ),
  ).not.toStrictEqual(hash);
  expect(
    hashQuad(
      quad(
        namedNode("http://example.org/s"),
        namedNode("http://example.org/p"),
        literal("hello"),
        namedNode("http://example.org/g"),
      ),
    ),
  ).not.toStrictEqual(hash);
});

test("hashQuad keeps the ids of quads without triple terms unchanged", () => {
  // Pinned on main before triple terms were hashable: stored rows key on
  // these ids, so supporting triple terms must not move any of them.
  const engine = EngineDataFactory;
  const s = engine.namedNode("http://example.org/s");
  const p = engine.namedNode("http://example.org/p");
  const pinned: Array<[ReturnType<typeof engine.quad>, string]> = [
    [
      engine.quad(s, p, engine.literal("bonjour", "fr")),
      "q2.vk-BEjRHVyTgBflBsL0VmCP5xElXge41jjSTF5-Gnj4",
    ],
    [
      engine.quad(
        s,
        p,
        engine.literal("x", { language: "ar", direction: "rtl" }),
      ),
      "q2.0l0KEUGzqtmWs5Kn5x2EBNwUFysYvTuNjoLe4fYjrYo",
    ],
    [
      engine.quad(
        s,
        p,
        engine.literal(
          "42",
          engine.namedNode("http://www.w3.org/2001/XMLSchema#integer"),
        ),
      ),
      "q2.RMmFCYFniIWQc8gEBoe5oI7tK5uECQWyyovU3qFl0LI",
    ],
    [
      engine.quad(
        s,
        p,
        engine.namedNode("http://example.org/o"),
        engine.namedNode("http://example.org/g"),
      ),
      "q2.tm73WSBvtgNimAfl4CRVcssxneBIWZ_r9MmII1omyp8",
    ],
    [
      engine.quad(engine.blankNode("b0"), p, engine.literal('a"b\n')),
      "q2.rJNwNmQA40aQOE3HyCkeHFsgai03s8SNC_30CEPOEK0",
    ],
  ];
  for (const [fixture, id] of pinned) {
    expect(hashQuad(fixture)).toStrictEqual(id);
  }
});

test("hashQuad hashes a triple term by its RDF 1.2 N-Quads form", async () => {
  const fixture = quad(
    namedNode("urn:s"),
    namedNode("urn:p"),
    quad(namedNode("urn:a"), namedNode("urn:b"), literal("x")),
  );
  const digest = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode('<urn:s> <urn:p> <<( <urn:a> <urn:b> "x" )>> .\n'),
  );
  expect(hashQuad(fixture)).toStrictEqual(
    "q2." + encodeBase64Url(new Uint8Array(digest)),
  );
  // the commit path hashes it instead of refusing the whole patch
  expect(hashQuads([fixture])).toStrictEqual([hashQuad(fixture)]);
});
