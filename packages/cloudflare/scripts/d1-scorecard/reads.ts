import { WazooSparqlEngine } from "@wazootech/sparql-engine";
import { DataFactory } from "@wazootech/sparql-engine/data-model";
import { createPatternCompiler } from "@/cloudflare/patterns/mod.ts";
import type { D1RdfjsStore } from "@/cloudflare/rdfjs-store/mod.ts";
import { collectQuads } from "@/cloudflare/rdfjs-store/d1-rdfjs-store-read.ts";
import { groups } from "./fixture.ts";

const { namedNode } = DataFactory;
const user = namedNode("urn:u0");
const team = namedNode("urn:team");
const group = namedNode("urn:t0");

/** existsWithTypes asks which of three users has any of the first `count` common types. */
function existsWithTypes(count: number): string {
  const types = Array.from(
    { length: count },
    (_, i) => `{ ?u <urn:type> <urn:type${i}> }`,
  ).join(" UNION ");
  return `VALUES ?u { <urn:u0> <urn:u7> <urn:absent> } FILTER EXISTS { ${types} }`;
}

type Query = [name: string, body: string, expected: number, limit?: number];

const queries: Query[] = [
  ["join", "<urn:u0> <urn:team> ?team . ?u <urn:team> ?team", 20],
  ["team names", "?u <urn:team> <urn:t0> ; <urn:name> ?name", 20],
  ["one type", "?u <urn:type> <urn:type0>", 1000],
  // u0 has type0 and u7 has type7, so only eight types match both.
  ["exists, one type", existsWithTypes(1), 1],
  ["exists, two types", existsWithTypes(2), 1],
  ["exists", existsWithTypes(8), 2],
  ["empty graph pattern", "GRAPH <urn:g> {}", 1],
  ["named graph", "GRAPH <urn:g> { ?s <urn:page1001> ?o }", 1001],
  ["path", "<urn:u990> <urn:next>+ ?u", 10],
  // 8,000 facts match, so whether a LIMIT stops early shows in the counts.
  ["limit", "?u <urn:type> ?type", 10, 10],
];

/** Measure runs one read and checks how many answers it gives. */
export type Measure = (
  name: string,
  expected: number,
  run: () => Promise<number>,
) => Promise<void>;

/** reads exercises store lookups and the installed engine against the same fixture. */
export async function reads(store: D1RdfjsStore, measure: Measure) {
  const match = (
    name: string,
    expected: number,
    ...terms: Parameters<typeof store.match>
  ) =>
    measure(
      name,
      expected,
      async () => (await collectQuads(store.match(...terms))).length,
    );
  await match("subject", 7, user);
  await match("predicate", 1000, null, team);
  await match("object", 20, null, null, group);
  await match("predicate + object", 20, null, team, group);
  await match("missing", 0, user, team, namedNode("urn:t1"));
  await match("graph", 3000, null, null, null, namedNode("urn:g"));
  for (const n of [999, 1000, 1001])
    await match("page " + n, n, null, namedNode("urn:page" + n));
  for (const [name, sizes] of Object.entries(groups)) {
    const terms = sizes.map((_, i) => namedNode("urn:s" + i));
    const p = namedNode("urn:" + name);
    const total = sizes.reduce((sum, n) => sum + n, 0);
    await match(name + " whole", total, null, p);
    await measure(
      name + " matchAny",
      total,
      async () =>
        (await collectQuads(store.matchAny(terms, p, null, null)!)).length,
    );
  }
  for (const [name, body, expected, limit] of queries) {
    const engine = new WazooSparqlEngine({
      store,
      compilePattern: createPatternCompiler(),
    });
    await measure(name, expected, async () => {
      const query = `SELECT * WHERE { ${body} }${limit === undefined ? "" : " LIMIT " + limit}`;
      const response = await engine.execute({ query });
      if (response.kind !== "select") throw new Error("Expected SELECT");
      return response.data.results.bindings.length;
    });
  }
}
