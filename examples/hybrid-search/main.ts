import { RecursiveCharacterTextSplitter } from "@langchain/textsplitters";
import { createCloudflareWorldsSdk } from "@wazootech/worlds-cloudflare";
import { Miniflare } from "miniflare";
import { LimitedVectorize } from "../../src/cloudflare/search-index/limited-vectorize.ts";

// Cloudflare keeps raw cosine for vector-only hits, so score "bicycle" below "bike".
function embed(text: string): Float32Array {
  if (text.includes("bike")) return new Float32Array([1, 0]);
  if (text.includes("bicycle")) return new Float32Array([0.9, 0.1]);
  return new Float32Array([0, 1]);
}

if (import.meta.main) {
  const mf = new Miniflare({
    modules: true,
    script: "export default {}",
    d1Databases: ["DB"],
  });
  try {
    const sdk = await createCloudflareWorldsSdk({
      // LimitedVectorize is an in-memory stand-in. In a Worker, use env.DB and env.VECTORIZE.
      database: await mf.getD1Database("DB"),
      worldId: "cycling",
      vectorize: new LimitedVectorize(),
      vectorDimensions: 2,
      embeddingService: { embed: (texts) => Promise.resolve(texts.map(embed)) },
      textSplitter: new RecursiveCharacterTextSplitter({ chunkSize: 1000 }),
      searchIndexOnImport: "incremental",
    });
    await sdk.import({
      source: {
        kind: "serialized",
        contentType: "text/turtle",
        data: `@prefix ex: <https://example.org/> .
          ex:alice ex:rides "mountain bike" .
          ex:carol ex:rides "city bus" .
          ex:bob ex:rides "road bicycle" .`,
      },
    });

    const search = await sdk.search({ query: "bike", topK: 2 });
    console.log(search.mode); // hybrid
    console.log(search.results?.[0]?.text); // mountain bike
    console.log(search.results?.[1]?.text); // road bicycle

    const result = await sdk.sparql({
      query:
        'SELECT ?rider WHERE { ?rider <https://example.org/rides> "road bicycle" }',
    });
    if (result.kind === "select") {
      console.log(result.data.results.bindings[0]?.rider.value); // https://example.org/bob
    }
  } finally {
    await mf.dispose();
  }
}
