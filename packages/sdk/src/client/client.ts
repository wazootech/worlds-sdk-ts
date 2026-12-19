import type {
  CommitResult,
  EraseRequest,
  ExportRequest,
  ExportResponse,
  HistoryHandler,
  HistoryRequest,
  HistoryResponse,
  HistoryStart,
  ImportRequest,
  ProvenanceQueryHandler,
  ProvenanceQueryRequest,
  ProvenanceQueryResponse,
  QuadStoreInterface,
} from "./quad-store/mod.ts";
import type {
  SparqlEngineInterface,
  SparqlRequest,
  WorldsSparqlResponse,
} from "./sparql-engine/mod.ts";
import type {
  ReindexRequest,
  ReindexResponse,
  SearchIndexInterface,
  SearchRequest,
  SearchResponse,
} from "./search-index/mod.ts";
import { PROVENANCE_OFF_MESSAGE } from "./quad-store/mod.ts";
import { asHistoryHandler } from "./as-history-handler.ts";

/**
 * WorldsSdkInterface is the public contract for the Worlds SDK.
 */
export interface WorldsSdkInterface {
  /**
   * import imports data into the Worlds API.
   * @param request The import request body.
   * @returns The commit's ID, when the import changed something and the
   * store reports commit IDs.
   */
  import(request: ImportRequest): Promise<CommitResult>;

  /**
   * export exports data from the Worlds API.
   * @param request The export request body.
   * @returns A promise that resolves to the export response.
   */
  export(request: ExportRequest): Promise<ExportResponse>;

  /**
   * sparql executes a SPARQL query or update against the RDF store.
   * @param request The SPARQL request body.
   * @returns A promise that resolves to the SPARQL response.
   */
  sparql(request: SparqlRequest): Promise<WorldsSparqlResponse>;

  /**
   * search searches the RDF store for the given query.
   * @param request The search request body.
   * @returns A promise that resolves to the search response.
   */
  search(request: SearchRequest): Promise<SearchResponse>;

  /**
   * reindex rebuilds the derived search index from durable quads.
   * On scan topologies, reindex is a documented, safe no-op.
   * @param request optional include/exclude scope and read page size.
   * @returns A promise that resolves to processed quad and chunk row counts.
   */
  reindex(request?: ReindexRequest): Promise<ReindexResponse>;

  /**
   * provenance returns sidecar provenance records and supersedes history for
   * quads matching the RDF pattern. Quads written before provenance recording
   * appear with empty records; queries never fail on missing provenance.
   * @param request The subject/predicate/object pattern to match, and an optional limit.
   * @returns A promise that resolves to per-quad provenance records and history.
   */
  provenance(request: ProvenanceQueryRequest): Promise<ProvenanceQueryResponse>;

  /**
   * startHistory turns history on from now: from then on, the text of removed
   * facts is kept, so past states can be read. Called again, it keeps the
   * first start mark.
   */
  startHistory(): Promise<HistoryStart>;

  /**
   * stopHistory turns history off and deletes the kept text of removed facts,
   * so no past state can be read until history starts again.
   */
  stopHistory(): Promise<void>;

  /** historyStart returns the start mark, or null while history is off. */
  historyStart(): Promise<HistoryStart | null>;

  /**
   * stateAt reads the facts stored right after a commit or at a time since
   * history started. It rejects with HistoryUnavailableError for a state it
   * cannot read.
   */
  stateAt(request: HistoryRequest): Promise<HistoryResponse>;

  /**
   * erase takes facts out for good: out of the world, with their provenance
   * records and their kept text, so no past state holds them.
   */
  erase(request: EraseRequest): Promise<void>;
}

/**
 * WorldsSdkOptions wires quad, SPARQL, and search facades for custom assembly and tests.
 */
export interface WorldsSdkOptions {
  /** quadStore manages the ingestion and extraction of triple/quad data. */
  quadStore?: QuadStoreInterface;

  /** sparqlEngine evaluates declarative queries and updates against the graph. */
  sparqlEngine?: SparqlEngineInterface;

  /** searchIndex enables high-performance keyword search across the graph literals. */
  searchIndex?: SearchIndexInterface;

  /** provenance overrides the provenance query handler; defaults to the quad store when it exposes one. */
  provenance?: ProvenanceQueryHandler;

  /** history overrides the history handler; defaults to the quad store when it can keep history. */
  history?: HistoryHandler;
}

/**
 * WorldsSdk synthesizes a Worlds SDK facade from wired quad, SPARQL, and search subsystems.
 */
export class WorldsSdk implements WorldsSdkInterface {
  public constructor(private readonly options: WorldsSdkOptions) {}

  public import(request: ImportRequest): Promise<CommitResult> {
    if (!this.options.quadStore) {
      throw new Error("Quad store is not configured.");
    }
    return this.options.quadStore.import(request).then(reportedResult);
  }

  public export(request: ExportRequest): Promise<ExportResponse> {
    if (!this.options.quadStore) {
      throw new Error("Quad store is not configured.");
    }
    return this.options.quadStore.export(request);
  }

  public async sparql(request: SparqlRequest): Promise<WorldsSparqlResponse> {
    if (!this.options.sparqlEngine) {
      throw new Error("SPARQL engine is not configured.");
    }
    const response = await this.options.sparqlEngine.execute(request);
    if (response.kind !== "void") return response;
    const { warnings } = reportedResult(asCommitResult(response.commit));
    return warnings ? { kind: "void", warnings } : { kind: "void" };
  }

  public search(request: SearchRequest): Promise<SearchResponse> {
    if (!this.options.searchIndex) {
      throw new Error("Search index is not configured.");
    }
    return this.options.searchIndex.search(request);
  }

  public reindex(request?: ReindexRequest): Promise<ReindexResponse> {
    if (!this.options.searchIndex) {
      throw new Error("Search index is not configured.");
    }
    return this.options.searchIndex.reindex(request);
  }

  public async provenance(
    request: ProvenanceQueryRequest,
  ): Promise<ProvenanceQueryResponse> {
    const handler =
      this.options.provenance ?? asProvenanceHandler(this.options.quadStore);
    if (!handler) {
      throw new Error(PROVENANCE_OFF_MESSAGE);
    }
    const { limit } = request;
    if (limit !== undefined && !(Number.isSafeInteger(limit) && limit > 0)) {
      throw new RangeError("Provenance limit must be a positive integer.");
    }
    return await handler.provenanceQuery(request);
  }

  public async startHistory(): Promise<HistoryStart> {
    return await this.history().startHistory();
  }

  public async stopHistory(): Promise<void> {
    await this.history().stopHistory();
  }

  public async historyStart(): Promise<HistoryStart | null> {
    return await this.history().historyStart();
  }

  public async stateAt(request: HistoryRequest): Promise<HistoryResponse> {
    return await this.history().stateAt(request);
  }

  public async erase(request: EraseRequest): Promise<void> {
    await this.history().erase(request);
  }

  /** history returns the configured history handler, or throws. */
  private history(): HistoryHandler {
    return asHistoryHandler(this.options.history, this.options.quadStore);
  }
}

/**
 * asProvenanceHandler adapts a quad store that exposes provenanceQuery into a
 * ProvenanceQueryHandler.
 */
function asProvenanceHandler(
  quadStore?: QuadStoreInterface,
): ProvenanceQueryHandler | undefined {
  if (
    quadStore &&
    "provenanceQuery" in quadStore &&
    typeof quadStore.provenanceQuery === "function"
  ) {
    return quadStore as unknown as ProvenanceQueryHandler;
  }
  return undefined;
}

/** reportedResult is a commit's result, without a list of warnings that is empty. */
function reportedResult(result: void | CommitResult): CommitResult {
  if (!result) return {};
  const { warnings, ...rest } = result;
  return warnings?.length ? { ...rest, warnings } : rest;
}

/** asCommitResult reads an update's commit value as a CommitResult, if it is one. */
function asCommitResult(commit: unknown): CommitResult | undefined {
  if (typeof commit !== "object" || commit === null) return undefined;
  const { warnings } = commit as CommitResult;
  return Array.isArray(warnings) ? { warnings } : undefined;
}
