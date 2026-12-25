import type * as rdfjs from "@rdfjs/types";
import type { Patch } from "@/client/quad-store/mod.ts";
import { ShaclLimitError } from "./shacl-errors.ts";
import type { ShaclSource } from "./shacl-source.ts";
import { termKey, tripleKey } from "./triple-index.ts";
import { SHAPES_GRAPHS } from "./vocabulary.ts";
import { WorldState } from "./world-state.ts";

/** LoadedFactsOptions describes the write that a check is for. */
export interface LoadedFactsOptions {
  source: ShaclSource;
  patch: Patch;

  /** replacing means the write removes everything that was stored. */
  replacing: boolean;

  /** predicates are the properties to load for a node; undefined loads them all. */
  predicates?: string[];

  /** limit is how many stored quads the check may load. */
  limit: number;
}

/**
 * LoadedFacts holds the world before and after a write, as far as a check has
 * looked. Run a computation over the two states with `settle`: it loads what the
 * computation missed and runs it again until nothing is missing.
 */
export class LoadedFacts {
  public readonly before = new WorldState(this);
  public readonly after = new WorldState(this);

  private readonly known = new Set<string>();
  private readonly deleted: Set<string>;
  private readonly subjects = new Map<string, rdfjs.Term>();
  private readonly objects = new Map<string, Map<string, rdfjs.Term>>();
  private loadedCount = 0;

  public constructor(private readonly options: LoadedFactsOptions) {
    this.deleted = new Set(options.patch.deletions.map(quadKey));
    for (const quad of options.patch.insertions) {
      if (isData(quad)) this.after.add(quad);
    }
  }

  /** settle runs a computation until every fact it asks for is loaded. */
  public async settle<T>(compute: () => T): Promise<T> {
    for (;;) {
      const result = compute();
      if (this.subjects.size === 0 && this.objects.size === 0) return result;
      await this.load();
    }
  }

  /** needOutgoing notes that a node's own facts are needed. */
  public needOutgoing(node: rdfjs.Term): void {
    if (node.termType === "Literal") return;
    const key = termKey(node);
    if (!this.known.has(key)) this.subjects.set(key, node);
  }

  /** needIncoming notes that the facts pointing at a node are needed. */
  public needIncoming(node: rdfjs.Term, predicate: string): void {
    const key = termKey(node);
    if (this.known.has(`${predicate} ${key}`)) return;
    const wanted = this.objects.get(predicate);
    if (wanted) wanted.set(key, node);
    else this.objects.set(predicate, new Map([[key, node]]));
  }

  private async load(): Promise<void> {
    const { source, predicates, limit } = this.options;
    const subjects = [...this.subjects.values()];
    const objects = [...this.objects];
    for (const key of this.subjects.keys()) this.known.add(key);
    for (const [predicate, nodes] of objects) {
      for (const key of nodes.keys()) this.known.add(`${predicate} ${key}`);
    }
    this.subjects.clear();
    this.objects.clear();
    if (subjects.length > 0) {
      this.store(await source.outgoing({ subjects, predicates, limit }));
    }
    for (const [predicate, nodes] of objects) {
      const request = { objects: [...nodes.values()], predicate, limit };
      this.store(await source.incoming(request));
    }
  }

  private store(quads: rdfjs.Quad[]): void {
    this.loadedCount += quads.length;
    if (this.loadedCount > this.options.limit) {
      throw new ShaclLimitError(this.options.limit);
    }
    for (const quad of quads) {
      if (!isData(quad)) continue;
      this.before.add(quad);
      const kept = !this.options.replacing && !this.deleted.has(quadKey(quad));
      if (kept) this.after.add(quad);
    }
  }
}

/** isData says whether shapes apply to a quad: the shapes themselves are not checked. */
export function isData(quad: rdfjs.Quad): boolean {
  return !SHAPES_GRAPHS.includes(quad.graph.value);
}

/** quadKey identifies a quad, graph included: deleting one copy keeps the others. */
export function quadKey(quad: rdfjs.Quad): string {
  return `${termKey(quad.graph)} ${tripleKey(quad)}`;
}
