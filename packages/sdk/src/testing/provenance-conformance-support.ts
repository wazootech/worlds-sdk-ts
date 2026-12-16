import type * as rdfjs from "@rdfjs/types";
import { DataFactory } from "n3";
import { hashQuad } from "@/client/quad-store/mod.ts";
import type { ProvenanceRecord } from "@/client/quad-store/mod.ts";
import type { ConformanceCaseContext } from "./run-conformance-cases.ts";
import type {
  ProvenanceConformanceSubject,
  ProvenanceConformanceSuiteOptions,
} from "./provenance-conformance-types.ts";

const { quad, namedNode, literal } = DataFactory;
const graph = namedNode("urn:provenance:g");
const predicate = namedNode("urn:provenance:p");

/** ProvenanceCaseContext is what every provenance case receives. */
export type ProvenanceCaseContext =
  ConformanceCaseContext<ProvenanceConformanceSuiteOptions>;

/** fact builds the quad `<urn:provenance:{subject}> p "{value}"` in the suite's graph. */
export function fact(subject: string, value: string): rdfjs.Quad {
  return quad(
    namedNode(`urn:provenance:${subject}`),
    predicate,
    literal(value),
    graph,
  );
}

/** latestTypes maps each quad ID to the type of its newest record. */
export function latestTypes(records: ProvenanceRecord[]): Map<string, string> {
  return new Map(
    records.map((record) => [record.quadId, record.type ?? "write"]),
  );
}

/**
 * checkRecordsMatchStore fails unless the records describe the store: every
 * stored quad's newest record is a write, and every quad whose newest record
 * is a write is stored. It returns false when it found a mismatch.
 */
export async function checkRecordsMatchStore(
  ctx: ProvenanceCaseContext,
  subject: ProvenanceConformanceSubject,
  when: string,
): Promise<boolean> {
  const failures: string[] = [];
  const stored = new Set((await subject.storedQuads()).map(hashQuad));
  const latest = latestTypes(await subject.records());
  for (const [quadId, type] of latest) {
    if (type === "write" && !stored.has(quadId)) {
      failures.push(`${when}: ${quadId} has a write record but is not stored`);
    }
    if (type === "remove" && stored.has(quadId)) {
      failures.push(
        `${when}: ${quadId} is stored but its newest record is a remove`,
      );
    }
  }
  for (const quadId of stored) {
    if (!latest.has(quadId)) {
      failures.push(`${when}: ${quadId} is stored with no record`);
    }
  }
  failures.forEach((message) => ctx.fail(message));
  return failures.length === 0;
}

/** newRecords returns the records added since `before` was taken. */
export async function newRecords(
  subject: ProvenanceConformanceSubject,
  before: number,
): Promise<ProvenanceRecord[]> {
  return (await subject.records()).slice(before);
}

/** describe lists records as "type quadId" for failure messages. */
export function describe(records: ProvenanceRecord[]): string {
  return (
    records.map((r) => `${r.type ?? "write"} ${r.quadId}`).join(", ") || "none"
  );
}
