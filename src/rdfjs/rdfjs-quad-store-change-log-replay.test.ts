import { expect, test } from "bun:test";
import type * as rdfjs from "@rdfjs/types";
import {
  MemoryStore,
  parseTurtleQuads,
  WazooSparqlEngine,
} from "@wazootech/sparql-engine";
import {
  createRdfjsStoreCommitHandler,
  hashQuad,
} from "@/client/quad-store/mod.ts";
import { RdfjsQuadStore } from "./rdfjs-quad-store.ts";

// Random imports and SPARQL updates run against a world with the change log on.
// After each step, replaying the log has to give exactly what the store holds, and
// at the end it has to give every earlier state too.

const ROUNDS = Number(process.env.CHANGE_LOG_ROUNDS ?? 60);

/** STEPS is how many steps each random world takes. */
const STEPS = 25;

const SUBJECTS = ["<urn:a>", "<urn:b>", "<urn:c>", "_:x", "_:y"];
const PREDICATES = ["<urn:p>", "<urn:q>"];
const OBJECTS = [
  ...SUBJECTS,
  "1",
  '"1"',
  '"one"',
  '"one"@en',
  '"one"@EN',
  '"a \\"quoted\\" line\\n"',
];
const GRAPHS = ["", "", "<urn:g>", "<urn:h>"];

/** createRandom is a small seeded generator (mulberry32), so a failure repeats. */
function createRandom(seed: number) {
  let state = seed;
  const next = () => {
    state = (state + 0x6d2b79f5) | 0;
    let mixed = Math.imul(state ^ (state >>> 15), 1 | state);
    mixed = (mixed + Math.imul(mixed ^ (mixed >>> 7), 61 | mixed)) ^ mixed;
    return ((mixed ^ (mixed >>> 14)) >>> 0) / 2 ** 32;
  };
  return <T>(items: readonly T[]): T =>
    items[Math.floor(next() * items.length)]!;
}

type Pick = ReturnType<typeof createRandom>;

/** factIn writes one fact in TriG, or as SPARQL data, which `named` nodes suit best. */
function factIn(pick: Pick, keyword = "", named = false): string {
  const terms = (items: string[]) =>
    pick(named ? items.filter((term) => !term.startsWith("_:")) : items);
  const fact = `${terms(SUBJECTS)} ${pick(PREDICATES)} ${terms(OBJECTS)}`;
  const graph = pick(GRAPHS);
  return graph ? `${keyword}${graph} { ${fact} }` : `${fact} .`;
}

const sparqlData = (pick: Pick, count: number) =>
  Array.from({ length: count }, () => factIn(pick, "GRAPH ", true)).join(" ");

/** operation writes one SPARQL update operation. */
function operation(pick: Pick): string {
  const p = pick(PREDICATES);
  const q = pick(PREDICATES);
  return pick([
    () => `INSERT DATA { ${sparqlData(pick, 2)} }`,
    () => `DELETE DATA { ${sparqlData(pick, 4)} }`,
    () => `DELETE { ?s ${p} ?o } INSERT { ?s ${q} ?o } WHERE { ?s ${p} ?o }`,
    () =>
      `INSERT { [] ${p} ?o } WHERE { SELECT ?o { ?s ${q} ?o } ORDER BY ?o LIMIT 2 }`,
    () => `INSERT { GRAPH <urn:h> { ?s ${p} ?o } } WHERE { ?s ${q} ?o }`,
    () => `DELETE WHERE { GRAPH <urn:g> { ?s ${p} ?o } }`,
    () => `DROP SILENT GRAPH ${pick(["<urn:g>", "<urn:h>"])}`,
    () => pick(["CLEAR DEFAULT", "CLEAR ALL", "COPY <urn:g> TO <urn:h>"]),
  ])();
}

/** update writes a request of several operations, at times on one fact only. */
function update(pick: Pick): string {
  const fact = sparqlData(pick, 1);
  const onOneFact = () => `${pick(["INSERT", "DELETE"])} DATA { ${fact} }`;
  const next = pick([onOneFact, () => operation(pick)]);
  return Array.from({ length: pick([1, 1, 2, 3]) }, next).join(" ; ");
}

const ids = (quads: rdfjs.Quad[]) => quads.map(hashQuad).sort();

function openWorld() {
  const store = new MemoryStore();
  const write = createRdfjsStoreCommitHandler(store);
  const world = { store, refuse: false };
  const quadStore = new RdfjsQuadStore({
    store,
    changeLogEnabled: true,
    commit: async (patch, context) => {
      if (world.refuse) throw new Error("refused");
      await write(patch, context);
    },
  });
  const engine = new WazooSparqlEngine({
    store,
    createTransaction: () => quadStore.createTransaction(),
  });
  return { world, quadStore, engine };
}

test(
  "replaying the change log gives every state the store was in",
  async () => {
    const seen = { add: 0, remove: 0, refused: 0 };
    for (let seed = 0; seed < ROUNDS; seed++) {
      const pick = createRandom(seed);
      const { world, quadStore, engine } = openWorld();
      const log = quadStore.changeLogStore;
      const states: { sequence: number; held: string[] }[] = [];

      const runStep = (): Promise<unknown> => {
        const data = Array.from({ length: pick([1, 3, 6]) }, () =>
          factIn(pick),
        ).join("\n");
        const mode = pick(["merge", "merge", "replace"] as const);
        return pick([
          () => engine.execute({ query: update(pick) }),
          () => engine.execute({ query: update(pick) }),
          () =>
            quadStore.import({
              mode,
              source: {
                kind: "serialized",
                data,
                contentType: "application/trig",
              },
            }),
          () =>
            quadStore.import({
              mode,
              source: {
                kind: "quads",
                quads: parseTurtleQuads(data) as rdfjs.Quad[],
              },
            }),
        ])();
      };

      for (let step = 0; step < STEPS; step++) {
        world.refuse = pick([true, false, false, false, false]);
        const before = (await log.list()).length;
        const atOnce = Array.from({ length: pick([1, 1, 1, 3]) }, runStep);
        const outcomes = await Promise.allSettled(atOnce);
        const entries = await log.list();
        const held = ids(world.store.getQuads() as rdfjs.Quad[]);

        if (world.refuse) {
          expect(entries.length).toBe(before);
          if (outcomes.some(({ status }) => status === "rejected")) {
            seen.refused++;
          }
        } else {
          for (const outcome of outcomes) {
            expect(outcome).toMatchObject({ status: "fulfilled" });
          }
        }
        const sequence = entries.length;
        const replayed = ids(await log.asOfSequence(sequence));
        expect({ seed, step, replayed }).toEqual({
          seed,
          step,
          replayed: held,
        });
        states.push({ sequence, held });
      }

      for (const { sequence, held } of states) {
        expect(ids(await log.asOfSequence(sequence))).toEqual(held);
      }
      // Every entry changes something: no fact is added twice or removed twice.
      const present = new Set<string>();
      for (const entry of await log.list()) {
        const { operation: kind, quadId, sequence } = entry;
        const changed =
          kind === "add"
            ? !present.has(quadId) && present.add(quadId)
            : present.delete(quadId);
        expect({ seed, sequence, changed: Boolean(changed) }).toEqual({
          seed,
          sequence,
          changed: true,
        });
        seen[kind]++;
      }
    }
    // All of these must be common, or the comparison proves little.
    expect(seen.add).toBeGreaterThan(ROUNDS * 10);
    expect(seen.remove).toBeGreaterThan(ROUNDS * 10);
    expect(seen.refused).toBeGreaterThan(ROUNDS);
  },
  60_000 + ROUNDS * 500,
);
