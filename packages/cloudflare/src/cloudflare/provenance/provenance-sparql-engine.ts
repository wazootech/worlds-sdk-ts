import type {
  SparqlEngineInterface,
  SparqlRequest,
  SparqlResponse,
} from "@wazootech/worlds-sdk/sparql-engine";
import { WazooSparqlEngine } from "@wazootech/sparql-engine";
import { sparqlTransaction } from "@wazootech/worlds-sdk/quad-store";
import { createPatternCompiler } from "@/cloudflare/patterns/mod.ts";
import type { D1QuadStore } from "@/cloudflare/quad-store/mod.ts";
import type { D1RdfjsStore } from "@/cloudflare/rdfjs-store/mod.ts";

/** ProvenanceSparqlEngineOptions names the stores an update reads and commits to. */
export interface ProvenanceSparqlEngineOptions {
  store: D1RdfjsStore;
  quadStore: D1QuadStore;
}

/**
 * ProvenanceSparqlEngine commits each SPARQL update with its request's writer
 * and source. The engine opens transactions without saying which request they
 * are for, so a request that names them gets an engine of its own: updates
 * running at the same time cannot take each other's writer.
 */
export class ProvenanceSparqlEngine implements SparqlEngineInterface {
  private readonly compilePattern = createPatternCompiler();
  private readonly shared: WazooSparqlEngine;

  public constructor(private readonly options: ProvenanceSparqlEngineOptions) {
    this.shared = this.engineFor();
  }

  public execute(request: SparqlRequest): Promise<SparqlResponse> {
    const { provenance, ...query } = request;
    const engine = provenance ? this.engineFor(provenance) : this.shared;
    return engine.execute(query);
  }

  private engineFor(
    provenance?: SparqlRequest["provenance"],
  ): WazooSparqlEngine {
    const { store, quadStore } = this.options;
    return new WazooSparqlEngine({
      store,
      compilePattern: this.compilePattern,
      // sparqlTransaction makes an update return its commit's SHACL warnings.
      createTransaction: () =>
        sparqlTransaction(
          quadStore.createTransaction(provenance && { provenance }),
        ),
    });
  }
}
