import { RecursiveCharacterTextSplitter } from "@langchain/textsplitters";
import { createClient } from "@libsql/client";
import { createLibsqlWorldsSdk } from "@wazootech/worlds-libsql";

// A toy embedding puts "bike" and "bicycle" close together without a model download.
function embed(text: string): Float32Array {
  if (text === "bike" || text.includes("bicycle"))
    return new Float32Array([1, 0]);
  if (text.includes("bike")) return new Float32Array([0.9, 0.1]);
  return new Float32Array([0, 1]);
}

if (import.meta.main) {
  const client = createClient({ url: ":memory:" });
  try {
    const sdk = await createLibsqlWorldsSdk({
      client,
      textSplitter: new RecursiveCharacterTextSplitter({ chunkSize: 1000 }),
      embeddingService: {
        embed: (texts) => Promise.resolve(texts.map(embed)),
      },
      vectorDimensions: 2,
      searchIndexOnImport: "incremental",
    });

    await sdk.import({
      source: {
        kind: "serialized",
        contentType: "text/turtle",
        data: `@prefix ex: <https://example.org/> .
          ex:alice ex:rides "mountain bike" .
          ex:bob ex:rides "road bicycle" .
          ex:carol ex:rides "city bus" .`,
      },
    });

    // Vectors favor "road bicycle", but the keyword match puts "mountain bike" first.
    const search = await sdk.search({ query: "bike", topK: 2 });
    console.log(search.results?.[0]?.text); // mountain bike
    console.log(search.results?.[1]?.text); // road bicycle

    const result = await sdk.sparql({
      query: `SELECT ?rider WHERE { ?rider <https://example.org/rides> "road bicycle" }`,
    });
    if (result.kind === "select") {
      console.log(result.data.results.bindings[0]?.rider.value); // https://example.org/bob
    }
  } finally {
    client.close();
  }
}
