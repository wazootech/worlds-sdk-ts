import type { StoredEntity } from "./entity-types.ts";
import {
  type AliasUrn,
  entityFromFacts,
  type Fact,
  factsOf,
  literal,
  safeIri,
  unpairedUrns,
} from "./worlds-entity-store-rdf.ts";
import {
  CANONICAL_ENTITY,
  type Field,
  PREDICATES,
  sameSchemaOrg,
} from "./worlds-entity-store-terms.ts";

/** What to send to change one stored entity. */
export interface EntityChanges {
  /** Turtle, one fact in each line. */
  added: string[];
  removed: Fact[];
}

type NewFact = Omit<Fact, "entity">;

/**
 * Finds what turns the stored facts of an entity into the given entity, in the
 * new terms only. Without an entity, only the terms change. A field that already
 * reads the same keeps all its facts, such as a translated name. A changed field
 * loses its old value in every term, or that value could come back.
 */
export function entityChanges(
  id: string,
  facts: Fact[],
  entity?: StoredEntity,
): EntityChanges {
  const subject = safeIri(id);
  const stored = entityFromFacts(id, facts);
  const unpaired = unpairedUrns(facts);
  const before = stored && valuesFromEntity(stored, unpaired);
  const after = entity ? valuesFromEntity(entity, unpaired) : before;

  const changes: EntityChanges = { added: [], removed: [] };
  for (const field of Object.keys(PREDICATES) as Field[]) {
    const present = factsOf(field, facts);
    const wanted = after?.[field] ?? [];
    const same =
      !after ||
      (before !== undefined &&
        sameValues(before[field], wanted) &&
        !termsDisagree(present));

    const target: NewFact[] = present
      .map((fact) => inNewTerms(field, fact))
      .filter(({ value }) => same || wanted.includes(value));
    for (const value of same && present.length > 0 ? [] : wanted) {
      if (target.some((fact) => fact.value === value)) continue;
      target.push({ predicate: PREDICATES[field][0], value });
    }

    changes.added.push(
      ...target
        .filter((fact) => !present.some((other) => sameFact(fact, other)))
        .map((fact) => `${subject} ${turtle(field, fact)} .`),
    );
    changes.removed.push(
      ...present.filter((fact) => !target.some((kept) => sameFact(fact, kept))),
    );
  }
  return changes;
}

/**
 * The values the store keeps for an entity, by field. A StoredEntity can't show
 * the `unpaired` URNs, so they are kept until the entity is deleted.
 */
function valuesFromEntity(
  entity: StoredEntity,
  unpaired: string[],
): Record<Field, string[]> {
  const urns: AliasUrn[] = [...entity.aliases].filter(([, urn]) => urn);
  const paired = new Set(urns.map(([, urn]) => urn));
  for (const urn of unpaired) if (!paired.has(urn)) urns.push([null, urn]);
  const json = (value: unknown) => (value ? [JSON.stringify(value)] : []);
  return {
    class: [
      CANONICAL_ENTITY[0],
      ...(entity.classIri ? [sameSchemaOrg(entity.classIri)] : []),
    ],
    name: [entity.name],
    alias: [...entity.aliases.keys()],
    aliasUrn: [...new Set(urns.map(([, urn]) => urn))],
    aliasUrnsJson: json(urns.length > 0 ? urns : undefined),
    session: [...entity.sessions],
    embedding: json(entity.embedding),
    metadata: json(entity.metadata),
  };
}

function inNewTerms(field: Field, { value, language }: Fact): NewFact {
  const [predicate] = PREDICATES[field];
  if (field !== "class") return { predicate, value, language };
  const isMarker = CANONICAL_ENTITY.includes(value);
  return {
    predicate,
    value: isMarker ? CANONICAL_ENTITY[0] : sameSchemaOrg(value),
  };
}

function turtle(field: Field, { predicate, value, language }: NewFact): string {
  const isIri = field === "class" || field === "aliasUrn";
  const tag = language ? `@${language}` : "";
  const object = isIri ? safeIri(value) : literal(value) + tag;
  return `${safeIri(predicate)} ${object}`;
}

function sameFact(a: NewFact, b: NewFact): boolean {
  return (
    a.predicate === b.predicate &&
    a.value === b.value &&
    a.language === b.language
  );
}

function sameValues(a: string[], b: string[]): boolean {
  return a.length === b.length && a.every((value) => b.includes(value));
}

/** Whether another term than the preferred one holds another value. */
function termsDisagree(facts: Fact[]): boolean {
  const [first, ...rest] = facts.filter((fact) => !fact.language);
  return rest.some(
    (fact) => fact.predicate !== first.predicate && fact.value !== first.value,
  );
}
