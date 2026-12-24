import type { WorldsSdkInterface } from "@wazootech/worlds-sdk";
import type { EntityStore, StoredEntity } from "./entity-resolution.ts";
import {
  entityFromFacts,
  type Fact,
  factsFromRows,
  factsOf,
  literal,
  safeIri,
  valuesFromEntity,
} from "./worlds-entity-store-rdf.ts";
import {
  deleteEntityQuery,
  deleteQuery,
  PAGE_SIZE,
  selectedRows,
  selectQuery,
} from "./worlds-entity-store-sparql.ts";
import {
  CANONICAL_ENTITY,
  type Field,
  PREDICATES,
} from "./worlds-entity-store-terms.ts";

export class WorldsEntityStore implements EntityStore {
  constructor(private readonly client: WorldsSdkInterface) {}

  async get(id: string): Promise<StoredEntity | undefined> {
    return entityFromFacts(id, await this.facts(id));
  }

  async list(): Promise<StoredEntity[]> {
    const byEntity = new Map<string, Fact[]>();
    for (const fact of await this.facts()) {
      const facts = byEntity.get(fact.entity);
      if (facts) facts.push(fact);
      else byEntity.set(fact.entity, [fact]);
    }
    return [...byEntity].flatMap(
      ([id, facts]) => entityFromFacts(id, facts) ?? [],
    );
  }

  /**
   * Makes the stored entity equal to the given one. A field that already reads
   * the same is left as it is, and so is every fact that isn't part of a
   * StoredEntity. A changed field loses its old value in every term that the
   * store reads, or that value could come back.
   */
  async put(entity: StoredEntity): Promise<void> {
    const subject = safeIri(entity.id);
    const facts = await this.facts(entity.id);
    const stored = entityFromFacts(entity.id, facts);
    const before = stored && valuesFromEntity(stored);
    const after = valuesFromEntity(entity);

    const lines = before
      ? []
      : [`${subject} a ${safeIri(CANONICAL_ENTITY[0])} .`];
    const stale: Fact[] = [];
    for (const field of Object.keys(PREDICATES) as Field[]) {
      const wanted = after[field];
      const present = factsOf(field, facts);
      const same = before && sameValues(before[field], wanted);
      if (same && !termsDisagree(present)) continue;
      const isIri = field === "class" || field === "aliasUrn";
      const [predicate] = PREDICATES[field];
      stale.push(...present.filter((fact) => !wanted.includes(fact.value)));
      for (const value of wanted) {
        if (present.some((fact) => fact.value === value)) continue;
        const object = isIri ? safeIri(value) : literal(value);
        lines.push(`${subject} ${safeIri(predicate)} ${object} .`);
      }
    }

    // Add before removing: if the second request fails, nothing is lost, and
    // putting the same entity again finishes the job.
    if (lines.length > 0) await this.importTurtle(lines.join("\n"));
    if (stale.length > 0) {
      await this.client.sparql({ query: await deleteQuery(entity.id, stale) });
    }
  }

  /** Removes the facts this store keeps for an entity, and leaves the rest. */
  async delete(id: string): Promise<void> {
    await this.client.sparql({ query: deleteEntityQuery(id) });
  }

  async recordLink(
    canonicalId: string,
    scopedUrn: string,
    predicateIri: string,
  ): Promise<void> {
    await this.importTurtle(
      `${safeIri(scopedUrn)} ${safeIri(predicateIri)} ${safeIri(canonicalId)} .`,
    );
  }

  /** Reads the facts of one entity, or of all of them, page by page. */
  private async facts(id?: string): Promise<Fact[]> {
    const facts: Fact[] = [];
    for (let offset = 0; ; offset += PAGE_SIZE) {
      const query = selectQuery(offset, id);
      const rows = selectedRows(await this.client.sparql({ query }));
      facts.push(...factsFromRows(rows));
      if (rows.length < PAGE_SIZE) return facts;
    }
  }

  private async importTurtle(data: string): Promise<void> {
    await this.client.import({
      source: { kind: "serialized", data, contentType: "text/turtle" },
    });
  }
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
