/** Position is a 1-based line and column in Stryker's JSON report. */
interface Position {
  line: number;
  column: number;
}

/** Span is where a mutant sits; the end column is exclusive. */
interface Span {
  start: Position;
  end: Position;
}

/** ReportMutant is the part of a Stryker JSON report mutant this report reads. */
interface ReportMutant {
  mutatorName: string;
  replacement?: string;
  status: string;
  location: Span;
}

/** ReportFile is one mutated file in the report. */
interface ReportFile {
  source: string;
  mutants: ReportMutant[];
}

/** MutationReport is the part of Stryker's `mutation.json` this report reads. */
export interface MutationReport {
  files: Record<string, ReportFile>;
}

/** RunFacts is what the scope script knows about the run besides the report. */
export interface RunFacts {
  /** Wall-clock seconds the Stryker run took. */
  seconds: number;
  /** The related test files, or empty when the run fell back to the full suite. */
  tests: string[];
  /** Why the run used the full suite, when it did. */
  fallback?: string;
  /** Mutants on the changed lines before sampling, when the run sampled. */
  sampledFrom?: number;
  /** Results reused from an earlier run of this branch with the same tests. */
  reused?: number;
}

/** marker finds the single comment this workflow keeps up to date. */
export const marker = "<!-- mutation-pr -->";

const listed = 50;

function code(text: string): string {
  const flat = text.replace(/\s+/g, " ").trim();
  const short = flat.length > 80 ? `${flat.slice(0, 77)}...` : flat;
  const escaped = short
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll("|", "&#124;");
  return `<code>${escaped}</code>`;
}

function original(source: string, { start, end }: Span): string {
  const lines = source.split(/\r?\n/).slice(start.line - 1, end.line);
  if (lines.length === 0) return "";
  lines[lines.length - 1] = lines[lines.length - 1].slice(0, end.column - 1);
  lines[0] = lines[0].slice(start.column - 1);
  return lines.join("\n");
}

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

function survivorRows(report: MutationReport): string[] {
  return Object.entries(report.files).flatMap(([file, { source, mutants }]) =>
    mutants
      .filter(({ status }) => status === "Survived")
      .map(({ location, mutatorName, replacement }) => {
        const before = code(original(source, location));
        const after = code(replacement ?? "");
        return `| \`${file}:${location.start.line}\` | ${mutatorName} | ${before} → ${after} |`;
      }),
  );
}

/** summaryLine states the counts and the time in one sentence. */
export function summaryLine(report: MutationReport, seconds: number): string {
  const counts = tally(report);
  const total = [...counts.values()].reduce((sum, n) => sum + n, 0);
  const n = (status: string) => counts.get(status) ?? 0;
  const errors = n("RuntimeError") + n("CompileError");
  const time = `${Math.floor(seconds / 60)}m ${Math.round(seconds % 60)}s`;
  return `${total} mutants in ${time}: ${n("Killed")} killed, ${n("Survived")} survived, ${n("Timeout")} timed out${errors ? `, ${errors} errors` : ""}.`;
}

/** renderComment writes the pull request comment for one run. */
export function renderComment(report: MutationReport, facts: RunFacts): string {
  const lines = [marker, "### Mutation testing on the changed lines", ""];
  lines.push(summaryLine(report, facts.seconds), "");
  if (facts.fallback) lines.push(`Ran the full test suite: ${facts.fallback}.`);
  else
    lines.push(
      `Ran ${facts.tests.length} related test files: ${facts.tests.map((t) => `\`${t}\``).join(", ")}.`,
    );
  if (facts.sampledFrom) {
    lines.push(
      `Sampled the changed lines evenly: ${facts.sampledFrom} mutants were over the cap.`,
    );
  }
  if (facts.reused) {
    lines.push(
      `Reused ${facts.reused} results from an earlier run with the same tests.`,
    );
  }
  const rows = survivorRows(report);
  if (rows.length === 0) lines.push("", "No mutant survived.");
  else {
    lines.push(
      "",
      "Each survivor is a change no test noticed. Add an assertion, or say why it behaves the same.",
      "",
    );
    lines.push(
      "| Where | Mutator | Original → mutated |",
      "| --- | --- | --- |",
    );
    lines.push(...rows.slice(0, listed));
    if (rows.length > listed)
      lines.push("", `And ${rows.length - listed} more in the job's report.`);
  }
  lines.push(
    "",
    "Report only: survivors never fail this check. Add the `no-mutation` label to skip it.",
  );
  return `${lines.join("\n")}\n`;
}

/** nothingComment is the comment for a pull request with no source lines to mutate. */
export function nothingComment(): string {
  return `${marker}\n### Mutation testing on the changed lines\n\nNothing to mutate: no source lines that Stryker mutates changed.\n`;
}
