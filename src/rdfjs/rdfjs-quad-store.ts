import type * as rdfjs from "@rdfjs/types";
import type {
  ExportRequest,
  ExportResponse,
  ImportRequest,
  QuadStoreInterface,
} from "@/client/quad-store/mod.ts";
import type { Patch, TransactionContext } from "@/client/quad-store/mod.ts";
import {
  collectQuadsFromStream,
  createRdfjsStoreCommitHandler,
  exportFromRdfjsStore,
  hashQuad,
  importViaTransaction,
  InMemoryChangeLogStore,
  InMemoryProvenanceStore,
  planChangeLogEntries,
  Transaction,
} from "@/client/quad-store/mod.ts";
import { MemoryStore } from "@wazootech/sparql-engine";
import type { RdfjsStoreLike } from "@/client/quad-store/rdfjs-store-like.ts";
import type {
  ChangeLogStore,
  ProvenanceQueryRequest,
  ProvenanceQueryResponse,
  ProvenanceStore,
} from "@/client/quad-store/mod.ts";
import { recordPatchProvenance } from "./rdfjs-quad-store-provenance.ts";

export { recordPatchProvenance } from "./rdfjs-quad-store-provenance.ts";
export type { RecordPatchProvenanceOptions } from "./rdfjs-quad-store-provenance.ts";

/**
 * RdfjsQuadStoreOptions configures RdfjsQuadStore dependencies.
 */
export interface RdfjsQuadStoreOptions {
  /** store is the active in-memory quad backend. */
  store?: RdfjsStoreLike;

  /** commit optionally overrides how transactions are persisted. */
  commit?: (patch: Patch, context?: TransactionContext) => Promise<void>;

  /**
   * provenanceStore optionally overrides the sidecar provenance store.
   * Defaults to an InMemoryProvenanceStore scoped to this store instance.
   */
  provenanceStore?: ProvenanceStore;

  /**
   * changeLogEnabled records what every commit adds and removes, removed facts
   * included. Defaults to false. Only writes made through this quad store are
   * recorded: give a SPARQL engine `createTransaction`, or it writes past it.
   */
  changeLogEnabled?: boolean;

  /**
   * changeLogStore optionally overrides where entries go. Without
   * changeLogEnabled it stays empty. Defaults to an InMemoryChangeLogStore.
   */
  changeLogStore?: ChangeLogStore;
}

/**
 * RdfjsQuadStore is the standard implementation of the QuadStoreInterface that uses
 * an underlying in-memory or compatible RDFJS Store. Every commit records
 * sidecar provenance: write records for insertions, removal tombstones for
 * deletions and replace-mode wipes, and supersedesQuadId links when a commit
 * replaces a quad sharing subject, predicate, and graph. With changeLogEnabled,
 * commits run one at a time and each one's net changes go to the change log once
 * the commit handler has succeeded.
 */
export class RdfjsQuadStore implements QuadStoreInterface {
  public readonly provenanceStore: ProvenanceStore;
  public readonly changeLogStore: ChangeLogStore;
  public readonly changeLogEnabled: boolean;

  private readonly store: RdfjsStoreLike;

  /** lastCommit settles when the newest logged commit has; it never rejects. */
  private lastCommit: Promise<void> = Promise.resolve();

  public constructor(private readonly options?: RdfjsQuadStoreOptions) {
    this.store = options?.store ?? new MemoryStore();
    this.provenanceStore =
      options?.provenanceStore ?? new InMemoryProvenanceStore();
    this.changeLogStore =
      options?.changeLogStore ?? new InMemoryChangeLogStore();
    this.changeLogEnabled = options?.changeLogEnabled ?? false;
  }

  public async import(request: ImportRequest): Promise<void> {
    await importViaTransaction(request, {
      createTransaction: () => this.createTransaction(),
    });
  }

  /**
   * createTransaction returns a Transaction that commits like an import does.
   * Give it to a SPARQL engine so that updates are recorded too. Its commit uses
   * `defaults` when it is given no context of its own.
   */
  public createTransaction(defaults?: TransactionContext): Transaction {
    return new Transaction({
      commit: (patch, context) => this.commit(patch, context ?? defaults),
    });
  }

  public async export(request: ExportRequest): Promise<ExportResponse> {
    return await exportFromRdfjsStore(this.store, request);
  }

  /**
   * provenanceQuery resolves quads matching the RDF pattern and pairs each
   * with its sidecar records and supersedes chain. Quads written before
   * provenance recording return with empty records rather than failing.
   */
  public async provenanceQuery(
    request: ProvenanceQueryRequest,
  ): Promise<ProvenanceQueryResponse> {
    const stream = this.store.match(
      request.subject ?? null,
      request.predicate ?? null,
      request.object ?? null,
    );
    const matches = await collectQuadsFromStream(stream);
    const quads = matches.slice(0, request.limit);
    const results = await Promise.all(
      quads.map(async (quad) => {
        const quadId = hashQuad(quad);
        return {
          quadId,
          quad,
          records: await this.provenanceStore.list({ quadId }),
          history: await this.provenanceStore.history(quadId),
        };
      }),
    );
    return { results };
  }

  private commit(patch: Patch, context?: TransactionContext): Promise<void> {
    if (!this.changeLogEnabled) return this.write(patch, context);
    // What a commit changes depends on the one before it, and so does the order
    // of the log.
    const commit = this.lastCommit.then(() => this.write(patch, context));
    this.lastCommit = commit.catch(() => {});
    return commit;
  }

  private async write(
    patch: Patch,
    context?: TransactionContext,
  ): Promise<void> {
    const commitHandler =
      this.options?.commit ?? createRdfjsStoreCommitHandler(this.store);
    const replacing = context?.importMode === "replace";
    const priorQuads = replacing ? await collectAllQuads(this.store) : [];
    const entries = this.changeLogEnabled
      ? planChangeLogEntries({
          patch,
          context,
          storedQuads: replacing
            ? priorQuads
            : await collectStoredQuads(this.store, patch),
          transactionId: crypto.randomUUID(),
        })
      : [];
    await commitHandler(patch, context);
    for (const entry of entries) await this.changeLogStore.record(entry);
    await recordPatchProvenance({
      provenanceStore: this.provenanceStore,
      patch,
      context,
      priorQuads,
    });
  }
}

/**
 * collectAllQuads drains every quad currently in the store.
 */
async function collectAllQuads(store: RdfjsStoreLike): Promise<rdfjs.Quad[]> {
  return await collectQuadsFromStream(store.match(null, null, null, null));
}

/**
 * collectStoredQuads finds which quads of a patch are in the store.
 */
async function collectStoredQuads(
  store: RdfjsStoreLike,
  patch: Patch,
): Promise<rdfjs.Quad[]> {
  const found: rdfjs.Quad[] = [];
  for (const quad of [...patch.deletions, ...patch.insertions]) {
    const { subject, predicate, object, graph } = quad;
    const stream = store.match(subject, predicate, object, graph);
    found.push(...(await collectQuadsFromStream(stream)));
  }
  return found;
}
