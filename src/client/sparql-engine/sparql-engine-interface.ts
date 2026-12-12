import type {
  SparqlRequest as EngineSparqlRequest,
  SparqlResponse,
} from "@wazootech/sparql-engine";
import type { ImportProvenance } from "@/client/quad-store/mod.ts";
import type { ShaclViolation } from "@/shacl/shacl-errors.ts";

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
 * WorldsSparqlResponse is what WorldsSdk.sparql returns: the engine's response,
 * except that an update reports its commit's SHACL warnings.
 */
export type WorldsSparqlResponse =
  | Exclude<SparqlResponse, { kind: "void" }>
  | {
      kind: "void";
      /**
       * warnings are the update's new SHACL results at `sh:Warning` or
       * `sh:Info`. Absent when there are none.
       */
      warnings?: ShaclViolation[];
    };

/**
 * SparqlEngineInterface evaluates SPARQL queries and updates. An engine that
 * only knows the @wazootech/sparql-engine request, such as WazooSparqlEngine,
 * satisfies it and ignores provenance.
 */
export interface SparqlEngineInterface {
  /** execute runs one SPARQL query or update. */
  execute(request: SparqlRequest): Promise<SparqlResponse>;
}
