import assert from "node:assert/strict";
import test from "node:test";
import type { WorldsSdkInterface } from "@wazootech/worlds-sdk";
import { createMemoryWorldsSdk } from "@wazootech/worlds-sdk/memory";
import { createSqliteWorldsSdk } from "@wazootech/worlds-sqlite";
import { EntityResolver, WorldsEntityStore } from "../src/mod.ts";
import {
  ALT_LABEL,
  forms,
  ID,
  melanie,
  newRows,
  OLD,
  oldRows,
  RDF_TYPE,
  type Row,
  sorted,
  turtle,
} from "./entity-fixtures.ts";

const NAME = "http://schema.org/name";
const TYPE: Row = [RDF_TYPE, `${OLD}CanonicalEntity`];
const backends: Record<string, () => Promise<WorldsSdkInterface>> = {
  memory: () => Promise.resolve(createMemoryWorldsSdk()),
  SQLite: () => createSqliteWorldsSdk({ path: ":memory:" }),
};

for (const [backend, create] of Object.entries(backends)) {
  /** A world with these facts, which counts the requests that change it. */
  async function world(data: string) {
    const sdk = await create();
    await sdk.import({
      source: { kind: "serialized", data, contentType: "text/turtle" },
    });
    const { sparql, import: importRdf } = sdk;
    const counts = { writes: 0, failDelete: false };
    sdk.sparql = (request) => {
      if (!request.query.startsWith("DELETE")) return sparql.call(sdk, request);
      assert.ok(request.query.length <= 20_000, "query too long");
      if (counts.failDelete) return Promise.reject(new Error("offline"));
      counts.writes++;
      return sparql.call(sdk, request);
    };
    sdk.import = (request) => {
      counts.writes++;
      return importRdf.call(sdk, request);
    };
    const rows = async (id = ID) => {
      const query = `SELECT ?p ?o WHERE { <${id}> ?p ?o }`;
      const response = await sparql.call(sdk, { query });
      assert.ok(response.kind === "select");
      return response.data.results.bindings.map(({ p, o }): Row => {
        assert.ok(p.type === "uri" && o.type !== "triple");
        const language = o.type === "literal" ? o["xml:lang"] : undefined;
        return [p.value, language ? `${o.value}@${language}` : o.value];
      });
    };
    return { store: new WorldsEntityStore(sdk), rows, counts };
  }

  test(`${backend}: converting changes the terms and nothing that the store returns`, async () => {
    const all = Object.values(forms);
    const data = all.map((form, index) => turtle(form, `urn:entity:${index}`));
    const others = `<urn:note> <${NAME}> "Melanie" ; a <http://schema.org/Note> .
      <urn:entity:0> <http://schema.org/email> "mel@example.com" ;
        <http://schema.org/identifier> <https://orcid.org/0000-0001> .`;
    const { store, rows, counts } = await world(data.join("") + others);
    const before = await store.list();
    assert.equal(before.length, 4);

    assert.equal(await store.convertTerms(), 3);
    assert.deepEqual(await store.list(), before);
    const kept: Row[] = [
      ["http://schema.org/email", "mel@example.com"],
      ["http://schema.org/identifier", "https://orcid.org/0000-0001"],
    ];
    for (const index of all.keys()) {
      const expected = index === 0 ? [...newRows, ...kept] : newRows;
      const stored = await rows(`urn:entity:${index}`);
      assert.deepEqual(sorted(stored), sorted(expected));
    }
    assert.equal((await rows("urn:note")).length, 2);

    counts.writes = 0;
    assert.equal(await store.convertTerms(), 0);
    assert.equal(counts.writes, 0);
  });

  test(`${backend}: converting again finishes what a failure left`, async () => {
    const { store, rows, counts } = await world(turtle(oldRows));
    counts.failDelete = true;
    await assert.rejects(store.convertTerms(), { message: "offline" });
    assert.deepEqual(await store.get(ID), melanie);
    counts.failDelete = false;
    assert.equal(await store.convertTerms(), 1);
    assert.deepEqual(sorted(await rows()), sorted(newRows));
  });

  test(`${backend}: converting keeps translations and every class`, async () => {
    const more = `<${ID}> <${NAME}> "Mélanie"@fr ;
      <https://schema.org/name> "Melanie"@en ; a <http://xmlns.com/foaf/0.1/Person> .`;
    const { store, rows } = await world(turtle(oldRows) + more);
    assert.deepEqual(await store.get(ID), melanie);
    await store.convertTerms();
    assert.deepEqual(await store.get(ID), melanie);
    const added: Row[] = [
      ["https://schema.org/name", "Mélanie@fr"],
      ["https://schema.org/name", "Melanie@en"],
      [RDF_TYPE, "http://xmlns.com/foaf/0.1/Person"],
    ];
    assert.deepEqual(sorted(await rows()), sorted([...newRows, ...added]));
  });

  // Versions up to 0.2.2 didn't store which URN belongs to which alias.
  for (const aliases of [[], ["mel"], ["mel", "melanie"]]) {
    test(`${backend}: converting keeps the URNs of version 0.2.2 with ${aliases.length} aliases`, async () => {
      const { store, rows, counts } = await world(
        turtle([
          TYPE,
          [NAME, "Melanie"],
          ...aliases.map((alias): Row => [ALT_LABEL, alias]),
          [`${OLD}aliasUrn`, "urn:1"],
          [`${OLD}aliasUrn`, "urn:2"],
        ]),
      );
      const before = await store.get(ID);
      const urns = async () =>
        (await rows())
          .filter(([predicate]) => predicate.endsWith("/identifier"))
          .map(([, urn]) => urn)
          .sort();
      counts.failDelete = true;
      await assert.rejects(store.convertTerms());
      counts.failDelete = false;
      await store.convertTerms();
      assert.deepEqual(await store.get(ID), before);
      assert.deepEqual(await urns(), ["urn:1", "urn:2"]);
      assert.ok(!sorted(await rows()).some((row) => row.includes(OLD)));
      const pairs = (await rows()).find(([name]) => name.endsWith("UrnsJson"));
      const first = aliases.length === 1 ? "mel" : null;
      const expected = [
        [first, "urn:1"],
        [null, "urn:2"],
      ];
      assert.deepEqual(JSON.parse(pairs![1]), expected);
      assert.equal(await store.convertTerms(), 0);

      // An update keeps them too, and gives one its alias when it learns it.
      before!.aliases.set("m", "urn:2");
      await store.put(before!);
      assert.deepEqual(await store.get(ID), before);
      assert.deepEqual(await urns(), ["urn:1", "urn:2"]);
      await store.delete(ID);
      assert.deepEqual(await rows(), []);
    });
  }

  test(`${backend}: converts a large entity within the limits of the hosted API`, async () => {
    const sessions = Array.from({ length: 1100 }, (_, index) => `s${index}`);
    const data = sessions.map((id): Row => [`${OLD}observedIn`, id]);
    const { store, rows } = await world(turtle([...oldRows, ...data]));
    const before = await store.get(ID);
    await store.convertTerms();
    assert.deepEqual(await store.get(ID), before);
    assert.equal((await rows()).length, newRows.length + 1098);
  });

  for (const [source, target] of [
    [oldRows, newRows],
    [newRows, oldRows],
  ]) {
    const order =
      source === oldRows ? "an old into a new" : "a new into an old";
    test(`${backend}: merges ${order} entity`, async () => {
      const urns = source.map(([predicate, value]): Row => {
        return [predicate, value.replaceAll("mel", "zoe").replace("s1", "s9")];
      });
      const other = "urn:entity:2";
      const { store, rows } = await world(turtle(urns) + turtle(target, other));
      await new EntityResolver(store).merge(ID, other);
      const [merged, ...rest] = await store.list();
      assert.deepEqual(rest, []);
      assert.equal(merged.id, other);
      assert.deepEqual([...merged.aliases.keys()].sort(), [
        "mel",
        "melanie",
        "zoe",
        "zoeanie",
      ]);
      assert.deepEqual([...merged.sessions].sort(), ["s1", "s2", "s9"]);
      assert.deepEqual(merged.embedding, melanie.embedding);
      assert.ok(!sorted(await rows(other)).some((row) => row.includes(OLD)));
      assert.equal(await store.convertTerms(), 0);
    });
  }

  test(`${backend}: an entity without a name is converted too`, async () => {
    const { store, rows } = await world(turtle([TYPE]));
    assert.equal(await store.convertTerms(), 1);
    assert.deepEqual(await rows(), [newRows[0]]);
    assert.deepEqual(await store.list(), []);
  });
}
