import type * as rdfjs from "@rdfjs/types";

/** termKey identifies a term by its type and value, datatype, language and direction included. */
export function termKey(term: rdfjs.Term): string {
  switch (term.termType) {
    case "Literal":
      return `"${term.datatype.value} ${term.language} ${term.direction ?? ""} ${term.value}`;
    case "Quad":
      return `<<${tripleKey(term)}`;
    default:
      return `${term.termType[0]}${term.value}`;
  }
}

/** tripleKey identifies a quad without its graph. */
export function tripleKey(quad: rdfjs.BaseQuad): string {
  return JSON.stringify([
    termKey(quad.subject),
    quad.predicate.value,
    termKey(quad.object),
  ]);
}

/**
 * TermIndex files facts by a term and then by predicate. The predicate matters: a
 * class has few subclasses, but may have every node in the world as an instance.
 */
type TermIndex = Map<string, Map<string, Set<rdfjs.Quad>>>;

/**
 * TripleIndex is an RDF/JS dataset that looks facts up by subject or object and
 * ignores graphs. SHACL checks one graph, so a fact stated in two counts once.
 */
export class TripleIndex implements rdfjs.DatasetCore {
  private readonly triples = new Map<string, rdfjs.Quad>();
  private readonly bySubject: TermIndex = new Map();
  private readonly byObject: TermIndex = new Map();

  public constructor(quads: Iterable<rdfjs.Quad> = []) {
    for (const quad of quads) this.add(quad);
  }

  public get size(): number {
    return this.triples.size;
  }

  public add(quad: rdfjs.Quad): this {
    const key = tripleKey(quad);
    if (this.triples.has(key)) return this;
    this.triples.set(key, quad);
    file(this.bySubject, termKey(quad.subject), quad);
    file(this.byObject, termKey(quad.object), quad);
    return this;
  }

  public has(quad: rdfjs.Quad): boolean {
    return this.triples.has(tripleKey(quad));
  }

  public delete(quad: rdfjs.Quad): this {
    const key = tripleKey(quad);
    const stored = this.triples.get(key);
    if (stored === undefined) return this;
    this.triples.delete(key);
    const name = stored.predicate.value;
    this.bySubject.get(termKey(stored.subject))?.get(name)?.delete(stored);
    this.byObject.get(termKey(stored.object))?.get(name)?.delete(stored);
    return this;
  }

  public match(
    subject?: rdfjs.Term | null,
    predicate?: rdfjs.Term | null,
    object?: rdfjs.Term | null,
  ): TripleIndex {
    return new TripleIndex(this.find(subject, predicate, object));
  }

  /** find returns the facts that match, without building an index of them. */
  public find(
    subject?: rdfjs.Term | null,
    predicate?: rdfjs.Term | null,
    object?: rdfjs.Term | null,
  ): rdfjs.Quad[] {
    let candidates: Iterable<rdfjs.Quad> = this.triples.values();
    if (subject) candidates = lookUp(this.bySubject, subject, predicate);
    else if (object) candidates = lookUp(this.byObject, object, predicate);
    const found: rdfjs.Quad[] = [];
    for (const quad of candidates) {
      if (predicate && quad.predicate.value !== predicate.value) continue;
      if (subject && object && !quad.object.equals(object)) continue;
      found.push(quad);
    }
    return found;
  }

  public [Symbol.iterator](): Iterator<rdfjs.Quad> {
    return this.triples.values();
  }
}

function file(index: TermIndex, key: string, quad: rdfjs.Quad): void {
  let byPredicate = index.get(key);
  if (!byPredicate) index.set(key, (byPredicate = new Map()));
  const quads = byPredicate.get(quad.predicate.value);
  if (quads) quads.add(quad);
  else byPredicate.set(quad.predicate.value, new Set([quad]));
}

function lookUp(
  index: TermIndex,
  term: rdfjs.Term,
  predicate?: rdfjs.Term | null,
): Iterable<rdfjs.Quad> {
  const byPredicate = index.get(termKey(term));
  if (!byPredicate) return [];
  if (predicate) return byPredicate.get(predicate.value) ?? [];
  return [...byPredicate.values()].flatMap((quads) => [...quads]);
}
