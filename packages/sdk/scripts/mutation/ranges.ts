import type { MutationReport } from "./report.ts";

/** LineRange is an inclusive range of 1-based line numbers in one file. */
export interface LineRange {
  start: number;
  end: number;
}

/** ChangedLines maps a repository-relative file path to its changed line ranges. */
export type ChangedLines = Map<string, LineRange[]>;

/** FileLine is one line of one file. */
interface FileLine {
  file: string;
  line: number;
}

/** countLines adds up the lines in every range. */
export function countLines(changed: ChangedLines): number {
  let total = 0;
  for (const ranges of changed.values()) {
    for (const { start, end } of ranges) total += end - start + 1;
  }
  return total;
}

/** toMutate writes Stryker's `mutate` form, one `src/a.ts:12-30` entry per range. */
export function toMutate(changed: ChangedLines): string[] {
  return [...changed].flatMap(([file, ranges]) =>
    ranges.map(({ start, end }) => `${file}:${start}-${end}`),
  );
}

/**
 * sampleLines keeps `keep` of the changed lines, spread evenly across all files,
 * and merges neighbours back into ranges. It returns the input when it is small
 * enough. Stryker only mutates code that lies wholly inside a range, so a sample
 * drops some mutants that span several lines.
 */
export function sampleLines(changed: ChangedLines, keep: number): ChangedLines {
  const lines: FileLine[] = [...changed].flatMap(([file, ranges]) =>
    ranges.flatMap(({ start, end }) =>
      Array.from({ length: end - start + 1 }, (_, i) => ({
        file,
        line: start + i,
      })),
    ),
  );
  if (lines.length <= keep) return changed;
  const sampled: ChangedLines = new Map();
  for (let i = 0; i < keep; i++) {
    const { file, line } = lines[Math.floor((i * lines.length) / keep)];
    const ranges = sampled.get(file) ?? [];
    const last = ranges.at(-1);
    if (last && last.end === line - 1) last.end = line;
    else ranges.push({ start: line, end: line });
    sampled.set(file, ranges);
  }
  return sampled;
}

/**
 * inScope keeps only the mutants that lie wholly inside the run's ranges. With
 * incremental mode on, Stryker also reports saved results for other mutants in the
 * same files, such as lines an earlier push changed or lines a sample left out.
 */
export function inScope(
  report: MutationReport,
  changed: ChangedLines,
): MutationReport {
  const files: MutationReport["files"] = {};
  for (const [file, entry] of Object.entries(report.files)) {
    const ranges = changed.get(file) ?? [];
    const mutants = entry.mutants.filter(({ location }) =>
      ranges.some(
        ({ start, end }) =>
          location.start.line >= start && location.end.line <= end,
      ),
    );
    if (mutants.length > 0) files[file] = { ...entry, mutants };
  }
  return { ...report, files };
}
