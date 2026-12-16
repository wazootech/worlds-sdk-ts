import type { ChangedLines, LineRange } from "./ranges.ts";

const fileHeader = /^\+\+\+ (?:b\/)?(.+)$/;
const hunkHeader = /^@@ -\d+(?:,\d+)? \+(\d+)(?:,(\d+))? @@/;

/**
 * parseDiff reads `git diff --unified=0` output and returns the lines each file
 * gained or changed. Lines that were only deleted have no new line to mutate, so
 * they are left out.
 */
export function parseDiff(diff: string): ChangedLines {
  const changed: ChangedLines = new Map();
  let ranges: LineRange[] | undefined;
  for (const line of diff.split(/\r?\n/)) {
    const file = fileHeader.exec(line);
    if (file) {
      ranges = file[1] === "/dev/null" ? undefined : [];
      if (ranges) changed.set(file[1], ranges);
      continue;
    }
    const hunk = hunkHeader.exec(line);
    if (!hunk || !ranges) continue;
    const start = Number(hunk[1]);
    const count = hunk[2] === undefined ? 1 : Number(hunk[2]);
    if (count > 0) ranges.push({ start, end: start + count - 1 });
  }
  for (const [file, list] of changed) {
    if (list.length === 0) changed.delete(file);
  }
  return changed;
}

/** testFile matches the file names `bun test` runs. */
export const testFile = /[._](test|spec)\.[cm]?[jt]sx?$/;

/**
 * globToRegExp handles the glob forms the Stryker configs here use: `**` for any
 * folders, and `*` and `?` within one path segment. Braces and classes are not used.
 */
export function globToRegExp(glob: string): RegExp {
  let source = "";
  for (let i = 0; i < glob.length; i++) {
    if (glob.startsWith("**/", i)) {
      source += "(?:.*/)?";
      i += 2;
    } else if (glob.startsWith("**", i)) {
      source += ".*";
      i += 1;
    } else if (glob[i] === "*") source += "[^/]*";
    else if (glob[i] === "?") source += "[^/]";
    else source += glob[i].replace(/[.+^${}()|[\]\\]/g, "\\$&");
  }
  return new RegExp(`^${source}$`);
}

/**
 * mutableFiles keeps the TypeScript files under src/ that the Stryker `mutate`
 * patterns select: at least one plain pattern matches and no `!` pattern does.
 */
export function mutableFiles(
  changed: ChangedLines,
  patterns: string[],
): ChangedLines {
  const include = patterns
    .filter((pattern) => !pattern.startsWith("!"))
    .map(globToRegExp);
  const exclude = patterns
    .filter((pattern) => pattern.startsWith("!"))
    .map((pattern) => globToRegExp(pattern.slice(1)));
  const kept: ChangedLines = new Map();
  for (const [file, ranges] of changed) {
    if (!file.startsWith("src/") || !file.endsWith(".ts")) continue;
    if (testFile.test(file)) continue;
    if (!include.some((glob) => glob.test(file))) continue;
    if (exclude.some((glob) => glob.test(file))) continue;
    kept.set(file, ranges);
  }
  return kept;
}
