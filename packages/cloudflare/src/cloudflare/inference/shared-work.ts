/** DELETION_FACTOR is how many times maxWork a commit that deletes may take. */
export const DELETION_FACTOR = 3;

/**
 * SharedWork is the reasoning that all attempts of one commit have done. Together
 * they may do as much as one deletion, so a commit that is planned again doesn't
 * cost a whole plan for each write that got in between.
 */
export class SharedWork {
  #done = 0;

  /** add counts what one attempt did. */
  add(work: number): void {
    this.#done += work;
  }

  /** left is how much the next attempt may do at `maxWork`. */
  left(maxWork: number): number {
    return Math.max(0, maxWork * DELETION_FACTOR - this.#done);
  }
}
