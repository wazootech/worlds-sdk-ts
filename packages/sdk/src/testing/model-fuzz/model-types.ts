import type { ImportMode } from "@/client/quad-store/mod.ts";

/** ModelIri is a generated IRI. */
export interface ModelIri {
  kind: "iri";
  value: string;
}

/** ModelBlank is a generated blank node; its label is scoped as RDF scopes it. */
export interface ModelBlank {
  kind: "blank";
  label: string;
}

/** ModelLiteral is a generated literal; no language and no datatype means a simple string. */
export interface ModelLiteral {
  kind: "literal";
  value: string;
  language?: string;
  direction?: "ltr" | "rtl";
  datatype?: string;
}

/** ModelTriple is an RDF 1.2 triple term, used only as an object. */
export interface ModelTriple {
  kind: "triple";
  subject: ModelIri;
  predicate: ModelIri;
  object: ModelIri | ModelLiteral;
}

/** ModelSubject is a term allowed in subject position. */
export type ModelSubject = ModelIri | ModelBlank;

/** ModelObject is a term allowed in object position. */
export type ModelObject = ModelIri | ModelBlank | ModelLiteral | ModelTriple;

/** ModelQuad is a generated quad; an absent graph is the default graph. */
export interface ModelQuad {
  subject: ModelSubject;
  predicate: ModelIri;
  object: ModelObject;
  graph?: ModelIri;
}

/** SerializedFormat is an import or export content type the tests use. */
export type SerializedFormat =
  "application/n-quads" | "application/n-triples" | "text/turtle";

/**
 * ModelGraphTarget is where a pattern looks: undefined is the default graph,
 * "named" is every named graph (`GRAPH ?g`), and an IRI is one named graph.
 */
export type ModelGraphTarget = ModelIri | "named" | undefined;

/** ModelPattern is one triple pattern; an absent position is a variable. */
export interface ModelPattern {
  graph: ModelGraphTarget;
  subject?: ModelIri;
  predicate?: ModelIri;
  object?: ModelIri | ModelLiteral;
}

/** UpdateStep is one operation of a SPARQL update request. */
export type UpdateStep =
  | { step: "insertData"; quads: ModelQuad[] }
  | { step: "deleteData"; quads: ModelQuad[] }
  | { step: "deleteWhere"; pattern: ModelPattern }
  | { step: "move"; graph?: ModelIri; from: ModelIri; to: ModelIri }
  | { step: "copyGraph"; from?: ModelIri; to?: ModelIri }
  | { step: "clear"; target: "default" | "named" | "all" | ModelIri };

/** ImportTextOperation imports quads written as a serialized document. */
export interface ImportTextOperation {
  op: "importText";
  mode: ImportMode;
  format: SerializedFormat;
  quads: ModelQuad[];
  /** escape writes non-ASCII characters as \u escapes (UCHAR). */
  escape: boolean;
}

/** ModelOperation is one call on the WorldsSdk under test. */
export type ModelOperation =
  | { op: "importQuads"; mode: ImportMode; quads: ModelQuad[] }
  | ImportTextOperation
  | { op: "update"; steps: UpdateStep[] }
  | { op: "roundTrip"; format: SerializedFormat | "quads" };

/** ModelQueryShape is how a pattern query asks for its answer. */
export type ModelQueryShape = "select" | "count" | "ask" | "terms";

/** ModelQuery is a read checked after an operation. */
export interface ModelQuery {
  pattern: ModelPattern;
  shape: ModelQueryShape;
}

/** ModelStep is one operation and the query run after it. */
export interface ModelStep {
  operation: ModelOperation;
  query: ModelQuery;
}
