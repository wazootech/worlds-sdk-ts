import type { ParityReport } from "./parity-types.ts";
import type { ProvenanceConformanceSuiteOptions } from "./provenance-conformance-types.ts";
import {
  correctionCase,
  deleteAndReAddCase,
  deleteCase,
  failedWriteCase,
  newQuadCase,
  replaceCase,
  rewriteCase,
} from "./provenance-conformance-cases.ts";
import { commitIdCase } from "./provenance-conformance-commit-case.ts";
import { randomCase } from "./provenance-conformance-random-case.ts";
import {
  type ConformanceCase,
  runConformanceCases,
} from "./run-conformance-cases.ts";

/** provenanceCases lists every case; the key is the name reported on failure. */
const provenanceCases: ConformanceCase<ProvenanceConformanceSuiteOptions>[] = [
  ["a new quad gets one write record", newQuadCase],
  ["writing a stored quad again records nothing", rewriteCase],
  ["deleting records a remove only for a stored quad", deleteCase],
  ["deleting and re-adding in one commit records nothing", deleteAndReAddCase],
  ["a correction links to the value it replaced", correctionCase],
  ["a replace import records only the difference", replaceCase],
  ["a failed write leaves records that match the store", failedWriteCase],
  ["records of one commit share one commit ID", commitIdCase],
  ["random commits keep records matching the store", randomCase],
];

/**
 * runProvenanceConformanceSuite checks that a backend records provenance for
 * what each commit really changes, and nothing else: one write record per
 * quad it adds, one remove record per stored quad it takes out, a link from a
 * correction to the value it replaced, one commit ID shared by the records of
 * each commit, and records that match the stored quads
 * after every commit, including failed ones. Every backend with provenance
 * runs it, so a world's provenance is the same wherever it is stored.
 *
 * The result has the same shape as `runCommitConformanceSuite`'s report.
 */
export async function runProvenanceConformanceSuite(
  options: ProvenanceConformanceSuiteOptions,
): Promise<ParityReport> {
  return await runConformanceCases(provenanceCases, options);
}
