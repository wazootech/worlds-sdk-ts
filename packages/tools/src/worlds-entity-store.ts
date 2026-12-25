import type { WorldsSdkInterface } from "@wazootech/worlds-sdk";
import type { EntityStore, StoredEntity } from "./entity-resolution.ts";
import { entityChanges } from "./worlds-entity-store-changes.ts";
import {
  entityFromFacts,
  type Fact,
  factsFromRows,
  safeIri,
} from "./worlds-entity-store-rdf.ts";
import {
  DELETE_SIZE,
  deleteEntityQuery,
  deleteQuery,
  PAGE_SIZE,
  selectedRows,
  selectQuery,
} from "./worlds-entity-store-sparql.ts";

export class WorldsEntityStore implements EntityStore {
  constructor(private readonly client: WorldsSdkInterface) {}

  async get(id: string): Promise<StoredEntity | undefined> {
    return entityFromFacts(id, await this.facts(id));
  }

  async list(): Promise<StoredEntity[]> {
    return [...(await this.factsByEntity())].flatMap(
      ([id, facts]) => entityFromFacts(id, facts) ?? [],
    );
  }

  /**
   * Makes the stored entity equal to the given one, and rewrites what is stored
   * in older terms. Facts that aren't part of a StoredEntity are left alone.
   */
  async put(entity: StoredEntity): Promise<void> {
    await this.write(entity.id, await this.facts(entity.id), entity);
  }

  /**
   * convertTerms rewrites every entity of the world that is stored in older
   * terms, and returns how many it changed. What `get` and `list` return stays
   * the same. If it stops part way, run it again. Run it while nothing else
   * writes entities, and only once every app that uses the world has a version
   * that reads the new terms: older ones would create the entities again.
   */
  async convertTerms(): Promise<number> {
    let converted = 0;
    for (const id of (await this.factsByEntity()).keys()) {
      if (await this.write(id, await this.facts(id))) converted++;
    }
    return converted;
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

  /** Sends what has to change, and returns whether there was anything. */
  private async write(
    id: string,
    facts: Fact[],
    entity?: StoredEntity,
  ): Promise<boolean> {
    const { added, removed } = entityChanges(id, facts, entity);
    // Add before removing: if a later request fails, nothing is lost, and
    // doing the same again finishes the job.
    if (added.length > 0) await this.importTurtle(added.join("\n"));
    for (let start = 0; start < removed.length; start += DELETE_SIZE) {
      const some = removed.slice(start, start + DELETE_SIZE);
      await this.client.sparql({ query: await deleteQuery(id, some) });
    }
    return added.length + removed.length > 0;
  }

  private async factsByEntity(): Promise<Map<string, Fact[]>> {
    const byEntity = new Map<string, Fact[]>();
    for (const fact of await this.facts()) {
      const facts = byEntity.get(fact.entity);
      if (facts) facts.push(fact);
      else byEntity.set(fact.entity, [fact]);
    }
    return byEntity;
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
