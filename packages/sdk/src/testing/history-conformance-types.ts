import type * as rdfjs from "@rdfjs/types";
import type {
  HistoryRequest,
  HistoryResponse,
  HistoryStart,
} from "@/client/quad-store/mod.ts";
import type { ProvenanceConformanceSubject } from "./provenance-conformance-types.ts";

/**
 * HistoryConformanceSubject is a backend's commit path with provenance on and
 * its history calls, as the history suite drives them. History starts off.
 */
export interface HistoryConformanceSubject extends ProvenanceConformanceSubject {
  /** startHistory turns history on from now (see HistoryHandler.startHistory). */
  startHistory(): Promise<HistoryStart>;

  /** stopHistory turns history off (see HistoryHandler.stopHistory). */
  stopHistory(): Promise<void>;

  /** stateAt reads one past state (see HistoryHandler.stateAt). */
  stateAt(request: HistoryRequest): Promise<HistoryResponse>;

  /** erase takes facts out for good (see HistoryHandler.erase). */
  erase(quads: rdfjs.Quad[]): Promise<void>;
}

/** HistoryConformanceSuiteOptions configures one run of the history suite. */
export interface HistoryConformanceSuiteOptions {
  /** create builds a fresh, empty subject per case, with history off. */
  create: () => Promise<HistoryConformanceSubject> | HistoryConformanceSubject;

  /** randomCommits is how many commits the randomized case makes (default 200). */
  randomCommits?: number;
}
