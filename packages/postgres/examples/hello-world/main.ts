import { WazooSparqlEngine } from "@wazootech/sparql-engine";
import { DataFactory } from "@wazootech/sparql-engine/data-model";
import {
  createPGliteSql,
  PostgresRdfjsStore,
} from "@wazootech/worlds-postgres";

if (import.meta.main) {
  const sql = await createPGliteSql();
  try {
    const store = new PostgresRdfjsStore({ sql });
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
    await sql.end();
  }
}
