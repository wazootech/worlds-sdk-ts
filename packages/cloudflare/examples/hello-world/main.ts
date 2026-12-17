import { WazooSparqlEngine } from "@wazootech/sparql-engine";
import { DataFactory } from "@wazootech/sparql-engine/data-model";
import { D1ConnectionDriver, D1RdfjsStore } from "@wazootech/worlds-cloudflare";
import { Miniflare } from "miniflare";

if (import.meta.main) {
  const mf = new Miniflare({
    modules: true,
    script: "export default {}",
    d1Databases: ["DB"],
  });
  try {
    const store = new D1RdfjsStore({
      connection: new D1ConnectionDriver(await mf.getD1Database("DB")),
    });
    await store.ensureSchema();
    const { namedNode, literal } = DataFactory;
    const name = namedNode("https://example.org/name");
    store.addQuad(namedNode("https://example.org/bob"), name, literal("Bob"));
    store.addQuad(
      namedNode("https://example.org/alice"),
      name,
      literal("Alice"),
    );
    await store.flush();
    console.log(store.size); // 2

    const engine = new WazooSparqlEngine({ store });
    const result = await engine.execute({
      query:
        "SELECT ?name WHERE { ?person <https://example.org/name> ?name } ORDER BY ?name",
    });
    if (result.kind === "select") {
      const names = result.data.results.bindings.map((row) => row.name.value);
      console.log(names.join(", ")); // Alice, Bob
    }
  } finally {
    await mf.dispose();
  }
}
