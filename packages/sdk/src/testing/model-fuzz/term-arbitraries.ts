import fc from "fast-check";
import type { ModelFeatures, Vocabulary } from "./vocabulary-arbitrary.ts";
import type {
  ModelBlank,
  ModelGraphTarget,
  ModelObject,
  ModelPattern,
  ModelQuad,
  ModelSubject,
} from "./model-types.ts";

/** TermArbitrariesOptions is the term pool and the features to draw from. */
export interface TermArbitrariesOptions {
  vocabulary: Vocabulary;
  features: ModelFeatures;
}

/** TermArbitraries draws terms, quads and patterns from one case's vocabulary. */
export class TermArbitraries {
  public constructor(private readonly options: TermArbitrariesOptions) {}

  /** iri draws a subject or object IRI. */
  iri() {
    return fc.constantFrom(...this.options.vocabulary.iris);
  }

  /** predicate draws a predicate IRI. */
  predicate() {
    return fc.constantFrom(...this.options.vocabulary.predicates);
  }

  /** graph draws a named graph IRI. */
  graph() {
    return fc.constantFrom(...this.options.vocabulary.graphs);
  }

  /** literal draws a literal. */
  literal() {
    return fc.constantFrom(...this.options.vocabulary.literals);
  }

  /** blank draws a blank node. */
  blank(): fc.Arbitrary<ModelBlank> {
    return fc
      .constantFrom(...this.options.vocabulary.blanks)
      .map((label) => ({ kind: "blank", label }));
  }

  private object(withBlanks: boolean): fc.Arbitrary<ModelObject> {
    const kinds: fc.Arbitrary<ModelObject>[] = [
      this.iri(),
      this.literal(),
      this.literal(),
    ];
    if (withBlanks) kinds.push(this.blank());
    if (this.options.features.tripleTerms !== false) {
      const triple = fc.record({
        subject: this.iri(),
        predicate: this.predicate(),
        object: fc.oneof(this.iri(), this.literal()),
      });
      kinds.push(triple.map((parts) => ({ kind: "triple", ...parts })));
    }
    return fc.oneof(...kinds);
  }

  /** quad draws one quad; blank nodes only where the operation allows them. */
  quad(withBlanks: boolean): fc.Arbitrary<ModelQuad> {
    const subject: fc.Arbitrary<ModelSubject> = withBlanks
      ? fc.oneof(
          { weight: 3, arbitrary: this.iri() },
          { weight: 1, arbitrary: this.blank() },
        )
      : this.iri();
    return fc.record(
      {
        subject,
        predicate: this.predicate(),
        object: this.object(withBlanks),
        graph: this.graph(),
      },
      { requiredKeys: ["subject", "predicate", "object"] },
    );
  }

  /** quads draws one to four quads. */
  quads(withBlanks: boolean): fc.Arbitrary<ModelQuad[]> {
    return fc.array(this.quad(withBlanks), { minLength: 1, maxLength: 4 });
  }

  /** graphTarget draws the default graph, every named graph, or one. */
  graphTarget(): fc.Arbitrary<ModelGraphTarget> {
    return fc.oneof(
      fc.constant(undefined),
      fc.constant("named" as const),
      this.graph(),
    );
  }

  /** pattern draws a triple pattern with at most one bound position. */
  pattern(): fc.Arbitrary<ModelPattern> {
    const graph = this.graphTarget();
    const object = fc.oneof(this.iri(), this.literal());
    return fc.oneof(
      fc.record({ graph }),
      fc.record({ graph, subject: this.iri() }),
      fc.record({ graph, predicate: this.predicate() }),
      fc.record({ graph, object }),
    );
  }
}
