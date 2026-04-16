/**
 * Analyzer that delegates the actual LLM call to a parent coding agent.
 *
 * Instead of invoking an LLM itself, the handoff analyzer writes the
 * prompt, image, DOM, and schema to a scratch directory under
 * `.libretto/sessions/<session>/analysis/<jobId>/` and emits a
 * `needs-analysis` JSON payload to an output stream (stdout by default).
 *
 * The parent agent reads the payload, spawns a bundled subagent
 * (e.g. `libretto-snapshot-analyzer`) that reads the scratch files and
 * writes `result.json`, then invokes `npx libretto analyze-complete
 * --job-id <id>`. That command writes a completion sentinel and the
 * analyzer wakes up, validates the result against the original Zod
 * schema, and returns it.
 *
 * This keeps the parent agent's context free of PNG bytes and DOM, while
 * routing analysis through the user's coding agent subscription instead
 * of a provider API key.
 */

import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { rm } from "node:fs/promises";
import { setTimeout as delay } from "node:timers/promises";
import { z } from "zod";
import {
  buildHandoffJobPaths,
  type HandoffJobPaths,
} from "./handoff-paths.js";
import type {
  Analyzer,
  AnalyzerImage,
  AnalyzerIntent,
  AnalyzerRequest,
} from "./types.js";

export type HandoffSubagentMap = Partial<Record<AnalyzerIntent, string>>;

export type HandoffAnalyzerOptions = {
  /**
   * Absolute path to the analysis root for the active session, typically
   * `getSessionAnalysisDir(session)`. Job scratch directories are created
   * beneath this path as `<analysisRoot>/<jobId>/`.
   */
  analysisRoot: string;
  /**
   * Subagent name to request per intent. Callers should provide at least
   * a default subagent; requests with no matching entry fall back to the
   * one keyed under "snapshot".
   */
  subagents: HandoffSubagentMap;
  /**
   * Command the parent agent should invoke once the subagent has written
   * `result.json`. Defaults to `{"command": "npx libretto analyze-complete"}`.
   */
  continuationCommand?: string;
  /**
   * Extra CLI flags appended to the continuation command, before the
   * `--job-id` flag that the analyzer always adds.
   */
  continuationExtraArgs?: string[];
  /**
   * Where to emit the `needs-analysis` JSON payload. Defaults to
   * `process.stdout`.
   */
  output?: NodeJS.WritableStream;
  /**
   * Maximum time to wait for the parent agent to produce `result.json`
   * and write the completion sentinel. Defaults to 5 minutes.
   */
  timeoutMs?: number;
  /**
   * How frequently to poll for the completion sentinel. Defaults to
   * 250 ms.
   */
  pollIntervalMs?: number;
  /**
   * When true, leave scratch files on disk after a successful analyze()
   * call. Useful when debugging. Defaults to false.
   */
  keepFilesOnSuccess?: boolean;
  /**
   * Override for the JSON-schema serializer. Defaults to
   * `z.toJSONSchema`.
   */
  serializeSchema?: (schema: z.ZodType) => unknown;
  /**
   * Injection point for generating job identifiers. Defaults to a short
   * timestamp + random suffix.
   */
  generateJobId?: () => string;
};

export type HandoffPayload = {
  status: "needs-analysis";
  jobId: string;
  subagent: string;
  intent: AnalyzerIntent;
  files: {
    prompt: string;
    screenshot: string | null;
    dom: string | null;
    schema: string;
    resultTarget: string;
  };
  continuation: {
    command: string;
    args: string[];
  };
  instructions: {
    "claude-code": string;
    codex: string;
    default: string;
  };
};

const DEFAULT_CONTINUATION_COMMAND = "npx libretto analyze-complete";
const DEFAULT_TIMEOUT_MS = 5 * 60 * 1000;
const DEFAULT_POLL_INTERVAL_MS = 250;

function defaultJobIdGenerator(): string {
  const stamp = Date.now().toString(36);
  const suffix = Math.random().toString(36).slice(2, 8);
  return `j-${stamp}-${suffix}`;
}

function resolveSubagent(
  map: HandoffSubagentMap,
  intent: AnalyzerIntent,
): string {
  const chosen = map[intent] ?? map.snapshot;
  if (!chosen) {
    throw new Error(
      `HandoffAnalyzer has no subagent configured for intent "${intent}" and no "snapshot" fallback.`,
    );
  }
  return chosen;
}

function writeFirstImageIfPresent(
  images: AnalyzerImage[] | undefined,
  pngPath: string,
): boolean {
  const first = images?.[0];
  if (!first) return false;
  writeFileSync(pngPath, first.bytes);
  return true;
}

function writeDomIfPresent(
  prompt: string,
  domPath: string,
  explicitDom: string | undefined,
): boolean {
  if (typeof explicitDom === "string") {
    writeFileSync(domPath, explicitDom);
    return true;
  }
  // No explicit DOM attached to the request; callers who want DOM on
  // disk should populate the dom field on the request (added in a later
  // PR). For now the prompt itself carries any DOM context.
  const _unused = prompt;
  void _unused;
  return false;
}

function buildInstructions(subagent: string): HandoffPayload["instructions"] {
  const claudeCode =
    `Use the Task tool to invoke the "${subagent}" subagent. Pass only the ` +
    `file paths from this payload; do not inline the image, DOM, or prompt ` +
    `content. After the subagent writes resultTarget, run the continuation ` +
    `command exactly as specified.`;
  const codex =
    `Delegate this analysis to the "${subagent}" subagent. The subagent ` +
    `reads the files on disk and writes the JSON result to resultTarget. ` +
    `After it completes, run the continuation command.`;
  const fallback =
    `Launch a subagent named "${subagent}" with only the file paths from ` +
    `this payload. After it writes resultTarget, run the continuation command.`;
  return {
    "claude-code": claudeCode,
    codex,
    default: fallback,
  };
}

async function waitForCompletion(
  paths: HandoffJobPaths,
  timeoutMs: number,
  pollIntervalMs: number,
): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (existsSync(paths.completedSentinelPath) && existsSync(paths.resultPath)) {
      return;
    }
    await delay(pollIntervalMs);
  }
  throw new Error(
    `HandoffAnalyzer timed out after ${timeoutMs} ms waiting for the ` +
      `parent agent to produce ${paths.resultPath}. ` +
      `The parent agent must invoke the configured subagent and then ` +
      `run \`npx libretto analyze-complete --job-id <jobId>\` to resolve ` +
      `this handoff.`,
  );
}

export class HandoffAnalyzer implements Analyzer {
  readonly name = "handoff";
  private readonly options: Required<
    Omit<
      HandoffAnalyzerOptions,
      "continuationExtraArgs" | "serializeSchema" | "generateJobId"
    >
  > & {
    continuationExtraArgs: string[];
    serializeSchema: (schema: z.ZodType) => unknown;
    generateJobId: () => string;
  };

  constructor(options: HandoffAnalyzerOptions) {
    this.options = {
      analysisRoot: options.analysisRoot,
      subagents: options.subagents,
      continuationCommand:
        options.continuationCommand ?? DEFAULT_CONTINUATION_COMMAND,
      continuationExtraArgs: options.continuationExtraArgs ?? [],
      output: options.output ?? process.stdout,
      timeoutMs: options.timeoutMs ?? DEFAULT_TIMEOUT_MS,
      pollIntervalMs: options.pollIntervalMs ?? DEFAULT_POLL_INTERVAL_MS,
      keepFilesOnSuccess: options.keepFilesOnSuccess ?? false,
      serializeSchema:
        options.serializeSchema ??
        ((schema) => z.toJSONSchema(schema as z.ZodType)),
      generateJobId: options.generateJobId ?? defaultJobIdGenerator,
    };
  }

  async analyze<T extends z.ZodType>(
    request: AnalyzerRequest<T>,
  ): Promise<z.infer<T>> {
    const intent: AnalyzerIntent = request.intent ?? "snapshot";
    const subagent = resolveSubagent(this.options.subagents, intent);
    const jobId = request.jobId ?? this.options.generateJobId();
    const jobDir = `${this.options.analysisRoot}/${jobId}`;
    mkdirSync(jobDir, { recursive: true });
    const paths = buildHandoffJobPaths(jobDir);

    writeFileSync(paths.promptPath, request.prompt);
    writeFileSync(
      paths.schemaPath,
      JSON.stringify(this.options.serializeSchema(request.schema), null, 2),
    );
    const wroteScreenshot = writeFirstImageIfPresent(
      request.images,
      paths.screenshotPath,
    );
    const wroteDom = writeDomIfPresent(request.prompt, paths.domPath, undefined);

    const continuationArgs = [
      ...this.options.continuationExtraArgs,
      "--job-id",
      jobId,
    ];
    const payload: HandoffPayload = {
      status: "needs-analysis",
      jobId,
      subagent,
      intent,
      files: {
        prompt: paths.promptPath,
        screenshot: wroteScreenshot ? paths.screenshotPath : null,
        dom: wroteDom ? paths.domPath : null,
        schema: paths.schemaPath,
        resultTarget: paths.resultPath,
      },
      continuation: {
        command: this.options.continuationCommand,
        args: continuationArgs,
      },
      instructions: buildInstructions(subagent),
    };
    const payloadJson = `${JSON.stringify(payload, null, 2)}\n`;
    writeFileSync(paths.handoffPath, payloadJson);
    this.options.output.write(payloadJson);

    await waitForCompletion(
      paths,
      this.options.timeoutMs,
      this.options.pollIntervalMs,
    );

    const raw = readFileSync(paths.resultPath, "utf-8");
    let parsed: unknown;
    try {
      parsed = JSON.parse(raw);
    } catch (error) {
      const message =
        error instanceof Error ? error.message : String(error);
      throw new Error(
        `HandoffAnalyzer could not parse ${paths.resultPath} as JSON: ${message}`,
      );
    }
    const validated = request.schema.parse(parsed);

    if (!this.options.keepFilesOnSuccess) {
      await rm(jobDir, { recursive: true, force: true });
    }

    return validated;
  }
}
