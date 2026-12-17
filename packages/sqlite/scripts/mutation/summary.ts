import type { MutationReport } from "./report.ts";

/** tally counts the mutants in each status. */
export function tally(report: MutationReport): Map<string, number> {
  const counts = new Map<string, number>();
  for (const { mutants } of Object.values(report.files)) {
    for (const { status } of mutants) {
      counts.set(status, (counts.get(status) ?? 0) + 1);
    }
  }
  return counts;
}

/** formatDuration writes seconds as minutes and seconds, such as `2m 5s`. */
export function formatDuration(seconds: number): string {
  const total = Math.round(seconds);
  return `${Math.floor(total / 60)}m ${total % 60}s`;
}

/** summaryLine states the counts and the time in one sentence. */
export function summaryLine(report: MutationReport, seconds: number): string {
  const counts = tally(report);
  const count = (status: string) => counts.get(status) ?? 0;
  const total = [...counts.values()].reduce((sum, value) => sum + value, 0);
  const errors = count("RuntimeError") + count("CompileError");
  const parts = [
    `${count("Killed")} killed`,
    `${count("Survived")} survived`,
    `${count("Timeout")} timed out`,
    ...(errors ? [`${errors} errors`] : []),
  ];
  return `${total} mutants in ${formatDuration(seconds)}: ${parts.join(", ")}.`;
}
