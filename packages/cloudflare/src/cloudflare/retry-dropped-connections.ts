import type {
  D1DatabaseLike,
  D1PreparedStatementLike,
} from "@/cloudflare/d1/d1-connection-driver.ts";

/** ATTEMPTS is how often a request is sent in all, and FIRST_WAIT the first wait in ms. */
const ATTEMPTS = 5;
const FIRST_WAIT = 50;

/**
 * retryDroppedConnections wraps the local D1 of a test, so that a dropped connection
 * to Miniflare doesn't fail the test. The waits double, and are partly random so
 * that requests that failed together don't all return at once.
 *
 * Only for tests. The database may have done the work before the connection
 * dropped, so a write can run twice. A test then fails, as it did without a retry.
 */
export function retryDroppedConnections(
  database: D1DatabaseLike,
  wait: (ms: number) => Promise<void> = sleep,
): D1DatabaseLike {
  const originals = new WeakMap<
    D1PreparedStatementLike,
    D1PreparedStatementLike
  >();
  const wrap = (original: D1PreparedStatementLike): D1PreparedStatementLike => {
    const wrapped: D1PreparedStatementLike = {
      bind: (...values) => wrap(original.bind(...values)),
      all: <T>() => retry(() => original.all<T>(), wait),
      first: <T>() => retry(() => original.first<T>(), wait),
      run: () => retry(() => original.run(), wait),
    };
    originals.set(wrapped, original);
    return wrapped;
  };
  return {
    prepare: (sql) => wrap(database.prepare(sql)),
    batch: (statements) => {
      const own = statements.map((one) => originals.get(one) ?? one);
      return retry(() => database.batch(own), wait);
    },
    exec: (sql) => retry(() => database.exec(sql), wait),
  };
}

async function retry<T>(
  send: () => Promise<T>,
  wait: (ms: number) => Promise<void>,
): Promise<T> {
  for (let attempt = 1; ; attempt++) {
    try {
      return await send();
    } catch (error) {
      if (attempt === ATTEMPTS || !isDropped(error)) throw error;
      const longest = FIRST_WAIT * 2 ** (attempt - 1);
      await wait(longest / 2 + (Math.random() * longest) / 2);
    }
  }
}

/** isDropped tells a lost connection from an error that the database reports. */
function isDropped(error: unknown): boolean {
  return (
    error instanceof Error &&
    ((error as { code?: unknown }).code === "ECONNRESET" ||
      error.message.startsWith("ECONNRESET"))
  );
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
