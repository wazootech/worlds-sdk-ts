import { posix } from "node:path";

/** PathAlias is one `compilerOptions.paths` entry from tsconfig.json. */
export interface PathAlias {
  /** The specifier, with at most one `*`. */
  pattern: string;
  /** Repository-relative targets, each with the same `*` as the pattern. */
  targets: string[];
}

/** ReadSource reads a repository-relative file; it returns undefined when missing. */
export type ReadSource = (file: string) => string | undefined;

const specifierPatterns = [
  /\b(?:import|export)\s[^"'`;]*?\bfrom\s*["']([^"']+)["']/g,
  /\bimport\s*["']([^"']+)["']/g,
  /\bimport\(\s*["']([^"']+)["']\s*\)/g,
];

/** importSpecifiers lists the module specifiers a file imports or re-exports. */
export function importSpecifiers(source: string): string[] {
  return specifierPatterns.flatMap((pattern) =>
    [...source.matchAll(pattern)].map((match) => match[1]),
  );
}

/** readAliases turns tsconfig `paths` into aliases relative to the repository. */
export function readAliases(tsconfig: string | undefined): PathAlias[] {
  if (!tsconfig) return [];
  const parsed: unknown = JSON.parse(tsconfig);
  const paths = (parsed as { compilerOptions?: { paths?: unknown } })
    .compilerOptions?.paths;
  if (typeof paths !== "object" || paths === null) return [];
  return Object.entries(paths).map(([pattern, targets]) => ({
    pattern,
    targets: (targets as string[]).map((target) => posix.normalize(target)),
  }));
}

/** candidates lists the paths a relative or aliased specifier may name. */
function candidates(
  spec: string,
  from: string,
  aliases: PathAlias[],
): string[] {
  if (spec.startsWith("./") || spec.startsWith("../")) {
    return [posix.join(posix.dirname(from), spec)];
  }
  return aliases.flatMap(({ pattern, targets }) => {
    const star = pattern.indexOf("*");
    if (star === -1) return spec === pattern ? targets : [];
    const [prefix, suffix] = [pattern.slice(0, star), pattern.slice(star + 1)];
    if (!spec.startsWith(prefix) || !spec.endsWith(suffix)) return [];
    const middle = spec.slice(prefix.length, spec.length - suffix.length);
    return targets.map((target) => target.replace("*", middle));
  });
}

/**
 * resolveImport finds the local file a specifier names, trying the TypeScript
 * extensions and folder entry points. Package imports resolve to undefined.
 */
export function resolveImport(
  spec: string,
  from: string,
  aliases: PathAlias[],
  exists: (file: string) => boolean,
): string | undefined {
  for (const base of candidates(spec, from, aliases)) {
    const tries = [base, `${base}.ts`, `${base}/mod.ts`, `${base}/index.ts`];
    const found = tries.find(
      (file) => /\.[cm]?[jt]sx?$/.test(file) && exists(file),
    );
    if (found) return found;
  }
  return undefined;
}

/**
 * relatedTests lists the test files that reach one of the changed files through
 * local imports, directly or through other local files.
 */
export function relatedTests(
  changed: string[],
  tests: string[],
  read: ReadSource,
  aliases: PathAlias[],
): string[] {
  const targets = new Set(changed);
  const edges = new Map<string, string[]>();
  const importsOf = (file: string): string[] => {
    let list = edges.get(file);
    if (!list) {
      const source = read(file) ?? "";
      const exists = (path: string) => read(path) !== undefined;
      list = importSpecifiers(source)
        .map((spec) => resolveImport(spec, file, aliases, exists))
        .filter((path): path is string => path !== undefined);
      edges.set(file, list);
    }
    return list;
  };
  return tests.filter((test) => {
    const seen = new Set([test]);
    const queue = [test];
    for (let file = queue.pop(); file !== undefined; file = queue.pop()) {
      for (const next of importsOf(file)) {
        if (targets.has(next)) return true;
        if (seen.has(next)) continue;
        seen.add(next);
        queue.push(next);
      }
    }
    return false;
  });
}
