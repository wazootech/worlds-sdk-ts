import type {
  SparqlRequest as EngineSparqlRequest,
  SparqlResponse,
} from "@wazootech/sparql-engine";
import type { ImportProvenance } from "@/client/quad-store/mod.ts";

/**
 * SparqlRequest is the engine's request plus what the SDK needs to say about an
 * update.
 */
export interface SparqlRequest extends EngineSparqlRequest {
  /**
   * provenance names who ran a SPARQL update and where its data came from, as
   * on ImportRequest. Queries ignore it, and so does a backend that does not
   * record provenance for updates.
   */
  provenance?: ImportProvenance;
}

/**
 * SparqlEngineInterface evaluates SPARQL queries and updates. An engine that
 * only knows the @wazootech/sparql-engine request, such as WazooSparqlEngine,
 * satisfies it and ignores provenance.
 */
export interface SparqlEngineInterface {
  /** execute runs one SPARQL query or update. */
  execute(request: SparqlRequest): Promise<SparqlResponse>;
}
