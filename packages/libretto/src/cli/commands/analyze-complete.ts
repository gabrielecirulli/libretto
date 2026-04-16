import {
  existsSync,
  readFileSync,
  readdirSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { z } from "zod";
import { buildHandoffJobPaths } from "../../shared/analyzer/handoff-paths.js";
import {
  LIBRETTO_SESSIONS_DIR,
  getSessionAnalysisJobDir,
} from "../core/context.js";
import { SimpleCLI } from "../framework/simple-cli.js";
import { sessionOption } from "./shared.js";

type LocatedJob = {
  session: string;
  jobDir: string;
};

function findJobDirectory(
  jobId: string,
  explicitSession: string | undefined,
): LocatedJob {
  if (explicitSession) {
    const jobDir = getSessionAnalysisJobDir(explicitSession, jobId);
    if (!existsSync(jobDir)) {
      throw new Error(
        `Analysis job "${jobId}" not found under session "${explicitSession}". ` +
          `Expected directory: ${jobDir}`,
      );
    }
    return { session: explicitSession, jobDir };
  }

  if (!existsSync(LIBRETTO_SESSIONS_DIR)) {
    throw new Error(
      `No Libretto sessions directory found at ${LIBRETTO_SESSIONS_DIR}.`,
    );
  }

  const matches: LocatedJob[] = [];
  for (const entry of readdirSync(LIBRETTO_SESSIONS_DIR)) {
    const candidate = getSessionAnalysisJobDir(entry, jobId);
    if (existsSync(candidate) && statSync(candidate).isDirectory()) {
      matches.push({ session: entry, jobDir: candidate });
    }
  }

  if (matches.length === 0) {
    throw new Error(
      `Analysis job "${jobId}" not found in any session under ${LIBRETTO_SESSIONS_DIR}.`,
    );
  }
  if (matches.length > 1) {
    const sessions = matches.map((m) => m.session).join(", ");
    throw new Error(
      `Analysis job "${jobId}" exists in multiple sessions (${sessions}). ` +
        `Pass --session to disambiguate.`,
    );
  }
  const sole = matches[0];
  if (!sole) {
    throw new Error(
      `Analysis job "${jobId}" lookup returned no result. This is a bug.`,
    );
  }
  return sole;
}

function readHandoffPayloadIntent(handoffPath: string): string {
  if (!existsSync(handoffPath)) return "snapshot";
  try {
    const raw = readFileSync(handoffPath, "utf-8");
    const parsed = JSON.parse(raw) as { intent?: unknown };
    return typeof parsed.intent === "string" ? parsed.intent : "snapshot";
  } catch {
    return "snapshot";
  }
}

function formatSnapshotResult(parsed: unknown): string {
  if (!parsed || typeof parsed !== "object") {
    return JSON.stringify(parsed, null, 2);
  }
  const record = parsed as Record<string, unknown>;
  const lines: string[] = [];
  if (typeof record.answer === "string" && record.answer.trim().length > 0) {
    lines.push("Analysis:");
    lines.push(record.answer);
  }
  const selectors = Array.isArray(record.selectors) ? record.selectors : [];
  if (selectors.length > 0) {
    lines.push("");
    lines.push("Selectors:");
    selectors.forEach((entry, index) => {
      if (!entry || typeof entry !== "object") return;
      const row = entry as Record<string, unknown>;
      const label = typeof row.label === "string" ? row.label : "(unnamed)";
      const selector =
        typeof row.selector === "string" ? row.selector : "(missing)";
      lines.push(`  ${index + 1}. ${label}: ${selector}`);
    });
  }
  if (typeof record.notes === "string" && record.notes.trim().length > 0) {
    lines.push("");
    lines.push(`Notes: ${record.notes.trim()}`);
  }
  if (lines.length === 0) {
    return JSON.stringify(parsed, null, 2);
  }
  return lines.join("\n");
}

export type AnalyzeCompleteInput = {
  jobId: string;
  session?: string;
};

export async function runAnalyzeComplete(
  input: AnalyzeCompleteInput,
): Promise<void> {
  const { session, jobDir } = findJobDirectory(input.jobId, input.session);
  const paths = buildHandoffJobPaths(jobDir);

  if (!existsSync(paths.resultPath)) {
    throw new Error(
      `No result found at ${paths.resultPath}. The subagent has not yet ` +
        `written its JSON result for job "${input.jobId}" in session "${session}".`,
    );
  }

  const rawResult = readFileSync(paths.resultPath, "utf-8");
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawResult);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    throw new Error(
      `Result file ${paths.resultPath} is not valid JSON: ${message}`,
    );
  }

  // Mark the job complete. The producer (HandoffAnalyzer) polls for this
  // sentinel to know the parent agent has finished.
  writeFileSync(paths.completedSentinelPath, "");

  const intent = readHandoffPayloadIntent(paths.handoffPath);
  if (intent === "snapshot") {
    console.log(formatSnapshotResult(parsed));
  } else {
    console.log(JSON.stringify(parsed, null, 2));
  }
  // Intentionally quiet about session — emit a trailer that scripts can
  // parse if they want to correlate back to the session.
  console.log("");
  console.log(`(job ${input.jobId} in session ${session} complete)`);
}

export const analyzeCompleteInput = SimpleCLI.input({
  positionals: [],
  named: {
    jobId: SimpleCLI.option(z.string(), { help: "Analysis job identifier" }),
    session: sessionOption("Session containing the analysis job"),
  },
});

export const analyzeCompleteCommand = SimpleCLI.command({
  description:
    "Validate a completed handoff analysis and surface the result to the parent agent",
})
  .input(analyzeCompleteInput)
  .handle(async ({ input }) => {
    await runAnalyzeComplete(input);
  });
