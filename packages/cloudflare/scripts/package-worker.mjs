// A Worker that uses the installed package the way an app does: a Durable Object
// opens a world in D1, writes it and reads it back. check-worker.ts bundles and
// runs it, and compares the answer with the one package-probe.mjs gives.
import { DurableObject } from "cloudflare:workers";
import * as index from "@wazootech/worlds-cloudflare";
import * as quadStore from "@wazootech/worlds-cloudflare/quad-store";
import * as rdfjsStore from "@wazootech/worlds-cloudflare/rdfjs-store";
import * as schema from "@wazootech/worlds-cloudflare/schema";
import * as searchIndex from "@wazootech/worlds-cloudflare/search-index";
import { createVectorize, readWorld, writeWorld } from "./scenario.mjs";

const modules = {
  ".": index,
  "./quad-store": quadStore,
  "./search-index": searchIndex,
  "./rdfjs-store": rdfjsStore,
  "./schema": schema,
};

export class World extends DurableObject {
  async fetch() {
    const exports = Object.fromEntries(
      Object.entries(modules).map(([subpath, module]) => [
        subpath,
        Object.keys(module).sort(),
      ]),
    );
    const vectorize = createVectorize();
    await writeWorld(index, this.env.DB, vectorize);
    const world = await readWorld(index, this.env.DB, vectorize);
    return Response.json({ exports, ...world });
  }
}

export default {
  fetch: (request, env) =>
    env.WORLD.get(env.WORLD.idFromName("world-1")).fetch(request),
};
