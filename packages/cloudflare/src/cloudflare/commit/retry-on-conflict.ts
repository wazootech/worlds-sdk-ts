import { isVersionConflict } from "./world-version.ts";

/** MAX_COMMIT_ATTEMPTS is how often one commit is planned before it gives up. */
export const MAX_COMMIT_ATTEMPTS = 8;

/** No single wait is longer than this, in milliseconds. */
const LONGEST_WAIT = 5_000;

/**
 * ConcurrentWriteError is thrown when other writes changed the world during every
 * attempt to commit, or until inference had no work left for another. Nothing was written, so the same write can be sent again.
 */
export class ConcurrentWriteError extends Error {
  public constructor(options?: ErrorOptions) {
    super(
      "Other writes kept changing this world during the attempts to commit. Nothing was written. Try again.",
      options,
    );
    this.name = "ConcurrentWriteError";
  }
}

/**
 * retryOnConflict runs `attempt` again when another write got in between its reads
 * and its batch. Any other error would come back the same, so it is thrown.
 *
 * Writes that collide need random waits that are long compared with an attempt, or
 * they collide again. So a wait is at most twice as long as the attempt before it
 * took, and that factor doubles each time.
 */
export async function retryOnConflict<T>(
  attempt: () => Promise<T>,
): Promise<T> {
  for (let tried = 1; ; tried++) {
    const start = performance.now();
    try {
      return await attempt();
    } catch (error) {
      if (!isVersionConflict(error)) throw error;
      if (tried === MAX_COMMIT_ATTEMPTS) {
        throw new ConcurrentWriteError({ cause: error });
      }
    }
    const took = performance.now() - start;
    const longest = Math.min(took * 2 ** tried, LONGEST_WAIT);
    const wait = Math.random() * longest;
    await new Promise((resolve) => setTimeout(resolve, wait));
  }
}
