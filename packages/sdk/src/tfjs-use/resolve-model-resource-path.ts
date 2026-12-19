/**
 * resolveModelResourcePath converts a local path into a file:// URL that TF.js
 * can load, and returns a URL as it is.
 *
 * It asks the runtime for the `node:` modules instead of importing them, because
 * esbuild can't bundle even a dynamic `node:` import for browsers. Where the
 * runtime has none, as in a browser, the path is returned for `fetch` to resolve
 * against the page.
 */
export function resolveModelResourcePath(pathOrUrl: string): string {
  if (/^(https?|file):\/\//.test(pathOrUrl)) return pathOrUrl;

  const getBuiltinModule = globalThis.process?.getBuiltinModule;
  if (!getBuiltinModule) return pathOrUrl;

  const { pathToFileURL } = getBuiltinModule("node:url");
  if (getBuiltinModule("node:path").isAbsolute(pathOrUrl)) {
    return pathToFileURL(pathOrUrl).toString();
  }

  try {
    const { realpathSync } = getBuiltinModule("node:fs");
    return pathToFileURL(realpathSync(pathOrUrl)).toString();
  } catch {
    return pathOrUrl;
  }
}
