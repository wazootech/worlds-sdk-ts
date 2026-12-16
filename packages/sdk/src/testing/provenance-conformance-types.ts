import type * as rdfjs from "@rdfjs/types";
import type {
  Patch,
  ProvenanceRecord,
  TransactionContext,
} from "@/client/quad-store/mod.ts";

/**
 * ProvenanceConformanceSubject is a backend's commit path with provenance on,
 * as the provenance suite drives it. Each case gets a fresh, empty one.
 */
export interface ProvenanceConformanceSubject {
  /** commit runs the backend's real commit path, provenance included. */
  commit(patch: Patch, context?: TransactionContext): Promise<void>;

  /** storedQuads returns every quad the backend currently stores. */
  storedQuads(): Promise<rdfjs.Quad[]>;

  /** records returns every provenance record, oldest first. */
  records(): Promise<ProvenanceRecord[]>;

  /**
   * failNextWrite is optional. It makes the next write to durable storage fail
   * once. Without it the suite skips the failed-write case and notes why.
   */
  failNextWrite?(): void;
}

/** ProvenanceConformanceSuiteOptions configures one run of the provenance suite. */
export interface ProvenanceConformanceSuiteOptions {
  /** create builds a fresh, empty subject per case. */
  create: () =>
    Promise<ProvenanceConformanceSubject> | ProvenanceConformanceSubject;

  /** randomCommits is how many commits the randomized case makes (default 200). */
  randomCommits?: number;
}
