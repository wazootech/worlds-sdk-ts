// A new user's journey against a local worlds-api: write, read, search, correct, delete.
import assert from "node:assert/strict";

const base = new URL(process.argv[2] ?? "http://127.0.0.1:8787");
assert.ok(
  ["127.0.0.1", "localhost", "[::1]"].includes(base.hostname),
  "local servers only",
);

async function call(step, path, body, method = "POST") {
  const started = performance.now();
  const response = await fetch(new URL(path, base), {
    method,
    headers: body ? { "Content-Type": "application/json" } : {},
    body: body && JSON.stringify(body),
  });
  const text = await response.text();
  const took = Math.round(performance.now() - started);
  console.log(`${response.status} ${took} ms  ${step}`);
  assert.ok(response.ok, `${step}: ${text}`);
  return text ? JSON.parse(text) : undefined;
}

const { id } = await call("create a world", "/worlds", {
  displayName: "journey",
});
const world = `/worlds/${id}`;
const sparql = (step, query) => call(step, `${world}/sparql`, { query });
const city = async (step) => {
  const answer = await sparql(
    step,
    "SELECT ?c WHERE { <urn:ada> <urn:city> ?c }",
  );
  return answer.results.bindings.map((binding) => binding.c.value);
};
const found = async (query) => {
  const answer = await call(`search "${query}"`, `${world}/search`, { query });
  return answer.results.map((result) => result.content);
};

try {
  await sparql("write", 'INSERT DATA { <urn:ada> <urn:city> "Lisbon" }');
  assert.deepEqual(await city("read"), ["Lisbon"]);
  assert.deepEqual(await found("Lisbon"), ["Lisbon"]);
  await sparql(
    "correct",
    'DELETE { <urn:ada> <urn:city> ?c } INSERT { <urn:ada> <urn:city> "Porto" } ' +
      "WHERE { <urn:ada> <urn:city> ?c }",
  );
  assert.deepEqual(await city("read after correction"), ["Porto"]);
  assert.deepEqual(await found("Lisbon"), [], "the old value is still found");
  const { records } = await call("provenance", `${world}/provenance`, {
    subject: "urn:ada",
  });
  assert.ok(records[0]?.time, "no time was recorded");
  assert.ok(records[0]?.replacesFactId, "the correction isn't linked");
  console.log("journey passed");
} finally {
  await call("delete the world", world, undefined, "DELETE");
}
