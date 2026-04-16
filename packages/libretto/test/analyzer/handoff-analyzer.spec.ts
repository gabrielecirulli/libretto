import {
  existsSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PassThrough } from "node:stream";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { z } from "zod";
import {
  HandoffAnalyzer,
  type HandoffPayload,
} from "../../src/shared/analyzer/handoff-analyzer.js";
import { buildHandoffJobPaths } from "../../src/shared/analyzer/handoff-paths.js";

const schema = z.object({
  answer: z.string(),
  selectors: z.array(
    z.object({
      label: z.string(),
      selector: z.string(),
      rationale: z.string(),
    }),
  ),
  notes: z.string(),
});

function readOutput(stream: PassThrough): string {
  const chunks: Buffer[] = [];
  stream.on("data", (chunk) => chunks.push(Buffer.from(chunk)));
  return Buffer.concat(chunks).toString("utf-8");
}

describe("HandoffAnalyzer", () => {
  let analysisRoot: string;

  beforeEach(() => {
    analysisRoot = mkdtempSync(join(tmpdir(), "libretto-handoff-test-"));
  });

  afterEach(() => {
    rmSync(analysisRoot, { recursive: true, force: true });
  });

  it("writes scratch files, emits handoff JSON, and resolves once result.json and completion sentinel exist", async () => {
    const output = new PassThrough();
    let captured = "";
    output.on("data", (chunk) => {
      captured += chunk.toString();
    });

    const analyzer = new HandoffAnalyzer({
      analysisRoot,
      subagents: { snapshot: "libretto-snapshot-analyzer" },
      output,
      pollIntervalMs: 10,
      timeoutMs: 5_000,
      generateJobId: () => "j-test-1",
    });

    const pngBytes = Buffer.from([0x89, 0x50, 0x4e, 0x47]);

    const expected = {
      answer: "The heading reads 'Hello'",
      selectors: [
        {
          label: "heading",
          selector: "h1",
          rationale: "Only h1 on page",
        },
      ],
      notes: "No blockers",
    };

    const completionPromise = analyzer.analyze({
      prompt: "Analyze this page",
      images: [{ bytes: pngBytes }],
      schema,
      intent: "snapshot",
    });

    // Simulate the parent agent + subagent: wait a tick, then write
    // result.json and the completion sentinel.
    await new Promise((resolve) => setTimeout(resolve, 20));
    const paths = buildHandoffJobPaths(join(analysisRoot, "j-test-1"));
    expect(existsSync(paths.promptPath)).toBe(true);
    expect(existsSync(paths.schemaPath)).toBe(true);
    expect(existsSync(paths.screenshotPath)).toBe(true);
    expect(existsSync(paths.handoffPath)).toBe(true);

    const payload = JSON.parse(
      readFileSync(paths.handoffPath, "utf-8"),
    ) as HandoffPayload;
    expect(payload.status).toBe("needs-analysis");
    expect(payload.jobId).toBe("j-test-1");
    expect(payload.subagent).toBe("libretto-snapshot-analyzer");
    expect(payload.intent).toBe("snapshot");
    expect(payload.files.prompt).toBe(paths.promptPath);
    expect(payload.files.screenshot).toBe(paths.screenshotPath);
    expect(payload.files.resultTarget).toBe(paths.resultPath);
    expect(payload.continuation.args).toEqual(["--job-id", "j-test-1"]);
    expect(captured).toContain('"status": "needs-analysis"');

    writeFileSync(paths.resultPath, JSON.stringify(expected));
    writeFileSync(paths.completedSentinelPath, "");

    const result = await completionPromise;
    expect(result).toEqual(expected);
    // scratch files should be cleaned up when keepFilesOnSuccess is false
    expect(existsSync(paths.dir)).toBe(false);
  });

  it("times out with a helpful error when no result.json appears", async () => {
    const output = new PassThrough();
    readOutput(output);

    const analyzer = new HandoffAnalyzer({
      analysisRoot,
      subagents: { snapshot: "libretto-snapshot-analyzer" },
      output,
      pollIntervalMs: 5,
      timeoutMs: 30,
      generateJobId: () => "j-timeout",
    });

    await expect(
      analyzer.analyze({
        prompt: "never answered",
        schema,
        intent: "snapshot",
      }),
    ).rejects.toThrow(/HandoffAnalyzer timed out/);
  });

  it("rejects a result.json that does not satisfy the schema", async () => {
    const output = new PassThrough();
    readOutput(output);

    const analyzer = new HandoffAnalyzer({
      analysisRoot,
      subagents: { snapshot: "libretto-snapshot-analyzer" },
      output,
      pollIntervalMs: 5,
      timeoutMs: 2_000,
      keepFilesOnSuccess: true,
      generateJobId: () => "j-bad",
    });

    const pending = analyzer.analyze({
      prompt: "p",
      schema,
      intent: "snapshot",
    });

    await new Promise((resolve) => setTimeout(resolve, 15));
    const paths = buildHandoffJobPaths(join(analysisRoot, "j-bad"));
    writeFileSync(paths.resultPath, JSON.stringify({ wrong: "shape" }));
    writeFileSync(paths.completedSentinelPath, "");

    await expect(pending).rejects.toThrow();
  });

  it("falls back to the snapshot subagent when no entry matches the requested intent", async () => {
    const output = new PassThrough();
    readOutput(output);

    const analyzer = new HandoffAnalyzer({
      analysisRoot,
      subagents: { snapshot: "libretto-snapshot-analyzer" },
      output,
      pollIntervalMs: 5,
      timeoutMs: 1_000,
      generateJobId: () => "j-fallback",
    });

    const pending = analyzer.analyze({
      prompt: "p",
      schema,
      intent: "extract",
    });

    await new Promise((resolve) => setTimeout(resolve, 15));
    const paths = buildHandoffJobPaths(join(analysisRoot, "j-fallback"));
    const payload = JSON.parse(
      readFileSync(paths.handoffPath, "utf-8"),
    ) as HandoffPayload;
    expect(payload.subagent).toBe("libretto-snapshot-analyzer");
    expect(payload.intent).toBe("extract");

    writeFileSync(
      paths.resultPath,
      JSON.stringify({
        answer: "fallback ok",
        selectors: [],
        notes: "",
      }),
    );
    writeFileSync(paths.completedSentinelPath, "");
    await pending;
  });
});
