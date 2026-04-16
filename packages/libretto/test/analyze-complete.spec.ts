import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// The analyze-complete command resolves paths via the context module. Point
// its REPO_ROOT at a temp directory so we can control `.libretto/sessions/`.
const tmpRepo = mkdtempSync(join(tmpdir(), "libretto-analyze-complete-"));
const sessionsDir = join(tmpRepo, ".libretto", "sessions");
mkdirSync(sessionsDir, { recursive: true });

vi.mock("../src/shared/paths/repo-root.js", () => ({
  resolveLibrettoRepoRoot: () => tmpRepo,
}));

const { runAnalyzeComplete } = await import(
  "../src/cli/commands/analyze-complete.js"
);
const { buildHandoffJobPaths } = await import(
  "../src/shared/analyzer/handoff-paths.js"
);
const { getSessionAnalysisJobDir } = await import(
  "../src/cli/core/context.js"
);

function invokeAnalyzeComplete(jobId: string, session?: string): Promise<void> {
  return runAnalyzeComplete(
    session === undefined ? { jobId } : { jobId, session },
  );
}

function writeJob(
  session: string,
  jobId: string,
  result: unknown,
  intent: string,
): ReturnType<typeof buildHandoffJobPaths> {
  const jobDir = getSessionAnalysisJobDir(session, jobId);
  mkdirSync(jobDir, { recursive: true });
  const paths = buildHandoffJobPaths(jobDir);
  writeFileSync(paths.resultPath, JSON.stringify(result));
  writeFileSync(paths.handoffPath, JSON.stringify({ intent }));
  return paths;
}

describe("analyze-complete command", () => {
  let logSpy: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    logSpy = vi.spyOn(console, "log").mockImplementation(() => {});
  });

  afterEach(() => {
    logSpy.mockRestore();
    rmSync(sessionsDir, { recursive: true, force: true });
    mkdirSync(sessionsDir, { recursive: true });
  });

  it("writes the completion sentinel and prints a formatted snapshot result when session is explicit", async () => {
    mkdirSync(join(sessionsDir, "session-a"));
    const paths = writeJob(
      "session-a",
      "j-explicit",
      {
        answer: "Heading is Hello",
        selectors: [{ label: "h1", selector: "h1", rationale: "only h1" }],
        notes: "",
      },
      "snapshot",
    );

    await invokeAnalyzeComplete("j-explicit", "session-a");

    expect(existsSync(paths.completedSentinelPath)).toBe(true);
    const printed = logSpy.mock.calls
      .map((c: unknown[]) => c.join(" "))
      .join("\n");
    expect(printed).toContain("Analysis:");
    expect(printed).toContain("Heading is Hello");
    expect(printed).toContain("Selectors:");
    expect(printed).toContain("h1: h1");
    expect(printed).toContain("job j-explicit in session session-a");
  });

  it("auto-locates the job when session is omitted and exactly one session contains it", async () => {
    mkdirSync(join(sessionsDir, "solo-session"));
    const paths = writeJob(
      "solo-session",
      "j-auto",
      {
        answer: "ok",
        selectors: [],
        notes: "",
      },
      "snapshot",
    );

    await invokeAnalyzeComplete("j-auto");

    expect(existsSync(paths.completedSentinelPath)).toBe(true);
  });

  it("errors when multiple sessions contain the same job id", async () => {
    mkdirSync(join(sessionsDir, "left"));
    mkdirSync(join(sessionsDir, "right"));
    writeJob("left", "j-dup", { answer: "x", selectors: [], notes: "" }, "s");
    writeJob("right", "j-dup", { answer: "y", selectors: [], notes: "" }, "s");

    await expect(invokeAnalyzeComplete("j-dup")).rejects.toThrow(
      /multiple sessions/,
    );
  });

  it("errors when no session contains the job id", async () => {
    await expect(invokeAnalyzeComplete("j-missing")).rejects.toThrow(
      /not found/,
    );
  });

  it("errors when result.json is missing even though the directory exists", async () => {
    const jobDir = getSessionAnalysisJobDir("has-dir", "j-no-result");
    mkdirSync(jobDir, { recursive: true });

    await expect(
      invokeAnalyzeComplete("j-no-result", "has-dir"),
    ).rejects.toThrow(/No result found/);
  });
});
