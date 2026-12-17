import type * as rdfjs from "@rdfjs/types";
import { DataFactory } from "@wazootech/sparql-engine/data-model";
import { EventEmitter } from "node:events";
import type { TransactionContext } from "@/client/quad-store/mod.ts";
import type { CommitResult } from "./commit-result.ts";
import { buildNetPatch, type QuadChange } from "./net-patch.ts";

const { namedNode } = DataFactory;

/** MatchFunction represents a stream-based query against a graph store. */
export type MatchFunction = (
  subject?: rdfjs.Term | null,
  predicate?: rdfjs.Term | null,
  object?: rdfjs.Term | null,
  graph?: rdfjs.Term | null,
) => rdfjs.Stream<rdfjs.Quad>;

/**
 * TransactionOptions configures the handlers used when a transaction commits.
 */
export interface TransactionOptions {
  /** commit persists the net patch: the last operation on each quad. */
  commit?: (
    patch: import("./patch.ts").Patch,
    context?: TransactionContext,
  ) => Promise<void | CommitResult>;

  /** fallbackCommit runs when commit is omitted. */
  fallbackCommit?: (
    patch: import("./patch.ts").Patch,
    context?: TransactionContext,
  ) => Promise<void | CommitResult>;
}

/**
 * Transaction collects mutations natively before flushing them as one Patch. The
 * last operation on a quad wins, whether or not the quad is stored.
 * It deeply implements the mutation boundary for an rdfjs.Store, providing rich bulk
 * ingestion without requiring wrapper classes.
 */
export class Transaction {
  /** changes are the buffered operations in the order they were made. */
  private changes: QuadChange[] = [];

  public constructor(private readonly options: TransactionOptions) {}

  /** add buffers a single quad for insertion on the next commit. */
  public add(quad: rdfjs.Quad): this {
    this.changes.push({ quad, insert: true });
    return this;
  }

  /** addQuad buffers a single quad for insertion on the next commit. */
  public addQuad(quad: rdfjs.Quad): this {
    return this.add(quad);
  }

  /** addQuads buffers multiple quads for insertion on the next commit. */
  public addQuads(quads: rdfjs.Quad[]): this {
    for (const quad of quads) this.add(quad);
    return this;
  }

  /** removeQuads buffers multiple quads for deletion on the next commit. */
  public removeQuads(quads: rdfjs.Quad[]): this {
    for (const quad of quads) this.delete(quad);
    return this;
  }

  /** delete buffers a single quad for deletion on the next commit. */
  public delete(quad: rdfjs.Quad): this {
    this.changes.push({ quad, insert: false });
    return this;
  }

  /** removeQuad buffers a single quad for deletion on the next commit. */
  public removeQuad(quad: rdfjs.Quad): this {
    return this.delete(quad);
  }

  /** import consumes an RDF/JS stream, buffering all quads for later commit. */
  public import(stream: rdfjs.Stream<rdfjs.Quad>): EventEmitter {
    return bridgeStream(stream, (quad) => this.add(quad));
  }

  /** remove consumes a stream and buffers all quads from it for deletion on commit. */
  public remove(stream: rdfjs.Stream<rdfjs.Quad>): EventEmitter {
    return bridgeStream(stream, (quad) => this.delete(quad));
  }

  /** removeMatches buffers all quads matching the given quad pattern for deletion on commit. */
  public removeMatches(
    match: MatchFunction,
    subject?: rdfjs.Term | null,
    predicate?: rdfjs.Term | null,
    object?: rdfjs.Term | null,
    graph?: rdfjs.Term | null,
  ): EventEmitter {
    const stream = match(subject, predicate, object, graph);
    return bridgeStream(stream, (quad) => this.delete(quad));
  }

  /** deleteGraph buffers all quads in the named graph for deletion on commit. */
  public deleteGraph(
    match: MatchFunction,
    graph: rdfjs.Term | string,
  ): EventEmitter {
    const graphTerm = typeof graph === "string" ? namedNode(graph) : graph;
    return this.removeMatches(match, null, null, null, graphTerm);
  }

  /**
   * commit persists the net patch through the configured commitHandler. It
   * resolves to nothing, as WazooSparqlTransaction requires; use
   * commitWithResult for the commit ID.
   */
  public async commit(context?: TransactionContext): Promise<void> {
    await this.commitWithResult(context);
  }

  /**
   * commitWithResult commits like commit and returns what the handler
   * reports, such as the commit ID.
   */
  public async commitWithResult(
    context?: TransactionContext,
  ): Promise<CommitResult> {
    const handler = this.options.commit ?? this.options.fallbackCommit;
    if (!handler) {
      throw new Error(
        "Transaction requires a commit or fallbackCommit handler",
      );
    }

    if (this.changes.length === 0) {
      return {};
    }

    const patch = buildNetPatch(this.changes);
    const result = await handler(patch, context);

    this.clearBuffer();
    return result ?? {};
  }

  /** rollback discards any uncommitted insertions and deletions. */
  public rollback(): void {
    this.clearBuffer();
  }

  private clearBuffer(): void {
    this.changes = [];
  }
}

/**
 * bridgeStream passes every quad of an RDF/JS stream to `receive`.
 */
function bridgeStream(
  stream: rdfjs.Stream<rdfjs.Quad>,
  receive: (quad: rdfjs.Quad) => unknown,
): EventEmitter {
  const emitter = new EventEmitter();

  stream.on("data", (quad: rdfjs.Quad) => {
    receive(quad);
  });

  stream.on("end", () => {
    emitter.emit("end");
  });

  stream.on("error", (error: Error) => {
    emitter.emit("error", error);
  });

  return emitter;
}

export { createRdfjsStoreCommitHandler } from "./rdfjs-store-commit-handler.ts";
