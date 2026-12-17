// Loads every export of the installed package and uses the main ones, then
// prints what it saw as one line of JSON. check-package.ts runs this same file
// on Node.js, Bun and Deno and compares the lines, so it uses only syntax and
// globals that all three have.
//
// Usage: <runtime> package-probe.mjs <package specifier> <subpath,subpath,…>
import { deepStrictEqual } from "node:assert/strict";
import process from "node:process";
import { createMemoryWorldsSdk } from "@wazootech/worlds-sdk/memory";
import { generateText, isStepCount } from "ai";

const [base, subpaths] = process.argv.slice(2);
const exports = {};
for (const subpath of subpaths.split(",")) {
  const module = await import(base + subpath.slice(1));
  exports[subpath] = Object.keys(module).sort();
}
const { createRecallTools, createTools, EntityResolver, WorldsEntityStore } =
  await import(base);

// These stand in for the hosted models, so the check needs no key and no network.
/** rerankingModel puts the recalled results in reverse order. */
const rerankingModel = {
  specificationVersion: "v4",
  provider: "local",
  modelId: "reverse",
  doRerank: ({ documents }) => {
    const ranking = documents.values.map((_, index) => ({
      index,
      relevanceScore: index,
    }));
    return Promise.resolve({ ranking: ranking.reverse() });
  },
};

/** languageModel calls the given tools, one a step, and then says "Done.". */
function languageModel(calls) {
  let step = 0;
  const tokens = { total: 1 };
  return {
    specificationVersion: "v4",
    provider: "local",
    modelId: "script",
    supportedUrls: {},
    doGenerate: () => {
      const call = calls[step++];
      const [toolName, input] = call ?? [];
      const part = {
        type: "tool-call",
        toolCallId: `call-${step}`,
        toolName,
        input: JSON.stringify(input),
      };
      const reason = call ? "tool-calls" : "stop";
      return Promise.resolve({
        content: [call ? part : { type: "text", text: "Done." }],
        finishReason: { unified: reason, raw: reason },
        usage: { inputTokens: tokens, outputTokens: tokens },
        warnings: [],
      });
    },
  };
}

/** runAgent lets the AI SDK call the tools, and returns what each one gave it. */
async function runAgent(tools, calls) {
  const { steps, text } = await generateText({
    model: languageModel(calls),
    tools,
    prompt: "Look after the knowledge base.",
    stopWhen: isStepCount(calls.length + 1),
  });
  const results = steps.flatMap((step) => step.toolResults);
  deepStrictEqual([results.length, text], [calls.length, "Done."]);
  return results.map(({ toolName, output }) => [toolName, output]);
}

const client = createMemoryWorldsSdk();
const turtle =
  '@prefix : <https://example.org/> . :alice :bio "Explores caves" . :bob :bio "Explores reefs" .';
const source = { kind: "serialized", contentType: "text/turtle", data: turtle };
const format = { kind: "serialized", contentType: "application/n-triples" };
const select = "SELECT ?s ?o WHERE { ?s ?p ?o } ORDER BY ?s";
const insert = 'INSERT DATA { <urn:carol> <urn:bio> "Explores peaks" }';

const entityStore = new WorldsEntityStore(client);
const canonicalIdGenerator = () => "urn:entity:1";
const entityResolver = new EntityResolver(entityStore, {
  canonicalIdGenerator,
});
const all = await runAgent(
  createTools({
    client,
    entityResolver,
    sparqlOptions: { allowUpdates: true },
    searchOptions: { rerank: { model: rerankingModel } },
  }),
  [
    ["importRdf", { source }],
    ["executeSparql", { query: insert }],
    ["executeSparql", { query: select }],
    ["searchWorld", { query: "explores" }],
    ["reindexWorld", {}],
    ["exportRdf", { format }],
    ["resolveEntity", { operation: "resolve", name: "Melanie" }],
    ["resolveEntity", { operation: "resolve", name: "Mel" }],
    ["resolveEntity", { operation: "stats" }],
  ],
);
// The read-only tools must refuse the same update.
const recall = await runAgent(createRecallTools({ client }), [
  ["executeSparql", { query: insert }],
  ["executeSparql", { query: "ASK { ?s ?p 'Explores caves' }" }],
  ["searchWorld", { query: "reefs", topK: 1 }],
]);
console.log(JSON.stringify({ exports, all, recall }));
