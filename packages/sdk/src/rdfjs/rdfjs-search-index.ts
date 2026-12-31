import type * as rdfjs from "@rdfjs/types";
import type {
  ReindexRequest,
  ReindexResponse,
  SearchIndexInterface,
  SearchRequest,
  SearchResponse,
} from "@/client/search-index/mod.ts";
import { buildSearchResultId } from "@/client/search-index/build-search-result-id.ts";
import { queryWords } from "@/client/search-index/query-words.ts";
import { filterQuads, isTextualLiteral } from "@/client/quad-store/mod.ts";
import type { RdfjsStoreLike } from "@/client/quad-store/rdfjs-store-like.ts";

/**
 * normalizeText splits stored text where `queryWords` splits a query, with a
 * space around every word, so " cat " is not found in "catalog".
 */
function normalizeText(text: string): string {
  return ` ${text.toLowerCase().replace(/[^\p{L}\p{N}\p{M}]+/gu, " ")} `;
}

/**
 * RdfjsSearchIndex is the implementation of SearchIndexInterface that uses an RDF/JS store.
 */
export class RdfjsSearchIndex implements SearchIndexInterface {
  /**
   * The search index only reads via match() and size, so any RDF/JS store
   * exposing those (N3.Store, @wazootech/sparql-engine MemoryStore,
   * @wazootech/worlds-sqlite SqliteStore, LibsqlStore) is interchangeable here — no
   * N3-specific surface needed.
   */
  public constructor(
    private readonly store: RdfjsStoreLike & { size: number },
  ) {}

  /**
   * search finds the text literals that hold any word of the query. Texts with
   * more of the words come first, and score is the share of the words found.
   */
  public async search(request: SearchRequest): Promise<SearchResponse> {
    const words = queryWords(request.query);
    if (words.length === 0) return { results: [] };
    const matcher = filterQuads(request);
    const hits: Array<{ quad: rdfjs.Quad; score: number }> = [];

    const stream = this.store.match(null, null, null, null);
    await new Promise<void>((resolve, reject) => {
      stream.on("data", (quad: rdfjs.Quad) => {
        if (!matcher(quad) || !isTextualLiteral(quad.object)) return;
        const text = normalizeText(quad.object.value);
        const found = words.filter((word) => text.includes(` ${word} `)).length;
        const score = found / words.length;
        if (found > 0 && score >= (request.minScore ?? 0))
          hits.push({ quad, score });
      });
      stream.on("end", resolve);
      stream.on("error", reject);
    });

    hits.sort((first, second) => second.score - first.score);
    const results = await Promise.all(
      hits.slice(0, request.topK).map(async ({ quad, score }) => {
        const searchResultBase = {
          subject: quad.subject.value,
          predicate: quad.predicate.value,
          graph: quad.graph.value,
          text: quad.object.value,
        };
        const id = await buildSearchResultId(searchResultBase);
        return { id, ...searchResultBase, score };
      }),
    );
    return { results };
  }

  /**
   * reindex is a no-op for in-memory RDF/JS search, which scans the live store on each query.
   */
  public reindex(_request?: ReindexRequest): Promise<ReindexResponse> {
    return Promise.resolve({
      processedQuadCount: this.store.size,
      chunkRowCount: 0,
    });
  }
}
