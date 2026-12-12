import { readFileSync } from "node:fs";
import { WorldsSdk } from "@wazootech/worlds-sdk";
import { MemoryStore, WazooSparqlEngine } from "@wazootech/sparql-engine";
import { DataFactory } from "@wazootech/sparql-engine/data-model";
import { RdfjsQuadStore, RdfjsSearchIndex } from "@wazootech/worlds-sdk/rdfjs";
import {
  createRdfjsShaclSource,
  SHAPES_GRAPH,
  ShaclViolationError,
  validateWrite,
} from "@wazootech/worlds-sdk/shacl";
import { ADMITS, LOCAL_VIEW, PREFIXES, PROJECT, SHAPES } from "./queries.ts";

const { namedNode, quad } = DataFactory;

/** rows turns a SELECT response into plain `{ variable: value }` objects. */
function rows(response: unknown): Record<string, string>[] {
  const { data } = response as {
    data: { results: { bindings: Record<string, { value: string }>[] } };
  };
  return data.results.bindings.map((binding) =>
    Object.fromEntries(
      Object.entries(binding).map(([name, term]) => [name, term.value]),
    ),
  );
}

if (import.meta.main) {
  const store = new MemoryStore();
  const client = new WorldsSdk({
    quadStore: new RdfjsQuadStore({ store }),
    searchIndex: new RdfjsSearchIndex(store),
    sparqlEngine: new WazooSparqlEngine({ store }),
  });
  const data = readFileSync(new URL("data.trig", import.meta.url), "utf8");
  await client.import({
    source: { kind: "serialized", contentType: "text/turtle", data },
  });

  // Declared facts come from the root registry; local ones from the part.
  console.log("Ada, as the woodshop sees her:");
  console.table(rows(await client.sparql({ query: LOCAL_VIEW })));

  // Gather every graph the holarchy points at into one projection, then turn
  // role and credential admission into explicit holon:admits facts.
  await client.sparql({ query: PROJECT });
  await client.sparql({ query: ADMITS });

  // The gate: may this person enter this space?
  const canEnter = async (person: string, space: string) => {
    const response = await client.sparql({
      query: `${PREFIXES} ASK { GRAPH <urn:projection:MS> {
        space:${space} holon:admits person:${person} } }`,
    });
    return (response as { data: { boolean: boolean } }).data.boolean;
  };
  console.log("Can enter:", {
    "Ada → Woodshop": await canEnter("Ada", "Woodshop"),
    "Grace → Office": await canEnter("Grace", "Office"),
    "Linus → Lounge": await canEnter("Linus", "Lounge"),
  });

  // A preference is not a rule. With core SHACL, sh:disjoint compares where a
  // person is with where they prefer not to be.
  await client.sparql({
    query: `PREFIX sh: <http://www.w3.org/ns/shacl#> ${PREFIXES}
      INSERT DATA { GRAPH <${SHAPES_GRAPH}> { ${SHAPES} } }`,
  });
  const grace = namedNode("urn:ms:person:Grace");
  const currentPlace = namedNode("https://w3id.org/holon/currentPlace");
  const scene = namedNode("urn:scene:MS");
  const move = (space: string) =>
    quad(grace, currentPlace, namedNode(`urn:ms:space:${space}`), scene);
  try {
    await validateWrite({
      patch: { insertions: [move("Woodshop")], deletions: [move("Lounge")] },
      source: createRdfjsShaclSource(store),
    });
    console.log("Grace may move to the woodshop.");
  } catch (error) {
    if (!(error instanceof ShaclViolationError)) throw error;
    console.log("Grace's move is refused:", error.violations[0].message);
  }
}
