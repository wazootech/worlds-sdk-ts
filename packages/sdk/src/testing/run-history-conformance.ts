import type { ParityReport } from "./parity-types.ts";
import type { HistoryConformanceSuiteOptions } from "./history-conformance-types.ts";
import {
  badRequestCase,
  beforeStartCase,
  commitStatesCase,
  timeStatesCase,
} from "./history-conformance-cases.ts";
import { stopCase } from "./history-conformance-stop-case.ts";
import {
  eraseBeforeStartCase,
  eraseCase,
  eraseWithoutHistoryCase,
} from "./history-conformance-erase-cases.ts";
import { historyRandomCase } from "./history-conformance-random-case.ts";
import {
  type ConformanceCase,
  runConformanceCases,
} from "./run-conformance-cases.ts";

/** historyCases lists every case; the key is the name reported on failure. */
const historyCases: ConformanceCase<HistoryConformanceSuiteOptions>[] = [
  ["the state at a commit is what was stored after it", commitStatesCase],
  ["the state at a time includes the commits made by then", timeStatesCase],
  ["states from before history started cannot be read", beforeStartCase],
  ["a request must name exactly one state", badRequestCase],
  ["random commits can all be read back", historyRandomCase],
  ["stopping history refuses earlier states", stopCase],
  ["erasing leaves no trace of a fact", eraseCase],
  ["erasing works with history off", eraseWithoutHistoryCase],
  ["erasing a fact from before the start keeps history", eraseBeforeStartCase],
];

/**
 * runHistoryConformanceSuite checks that a backend keeps a world's history:
 * once history starts, the state right after any commit, or at any time since
 * the start, can be read back exactly, and earlier states are refused; and an
 * erased fact leaves no trace in the store, the records or the past. Every
 * backend with history runs it, so past states read the same everywhere.
 * Run `runProvenanceConformanceSuite` too: history is read from provenance.
 *
 * The result has the same shape as `runCommitConformanceSuite`'s report.
 */
export async function runHistoryConformanceSuite(
  options: HistoryConformanceSuiteOptions,
): Promise<ParityReport> {
  return await runConformanceCases(historyCases, options);
}
