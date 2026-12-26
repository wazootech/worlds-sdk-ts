import type * as rdfjs from "@rdfjs/types";
import type { D1QuadPattern } from "@/cloudflare/quad-store/d1-quad-sql-types.ts";

/** TermsMatch is a pattern with a list of terms at its subject or object. */
export interface TermsMatch {
  position: "subject" | "object";
  terms: readonly rdfjs.Term[];
  /** pattern has the other terms, and null at `position`. */
  pattern: D1QuadPattern;
}

/** MatchAnyTerms are the arguments of D1RdfjsStore.matchAny(). */
export type MatchAnyTerms = [
  subjects: rdfjs.Term[] | null,
  predicate: rdfjs.Term | null,
  objects: rdfjs.Term[] | null,
  graph: rdfjs.Term | null,
];

/** termsMatch makes a TermsMatch of two lists, or null if both have several terms. */
export function termsMatch(
  ...[subjects, predicate, objects, graph]: MatchAnyTerms
): TermsMatch | null {
  if (subjects?.length === 0 || objects?.length === 0) {
    const pattern = { subject: null, predicate, object: null, graph };
    return { position: "subject", terms: [], pattern };
  }
  const [subject = null, ...moreSubjects] = subjects ?? [];
  const [object = null, ...moreObjects] = objects ?? [];
  if (moreSubjects.length > 0 && moreObjects.length > 0) return null;
  if (subjects && moreObjects.length === 0) {
    const pattern = { subject: null, predicate, object, graph };
    return { position: "subject", terms: subjects, pattern };
  }
  const pattern = { subject, predicate, object: null, graph };
  return objects && { position: "object", terms: objects, pattern };
}
