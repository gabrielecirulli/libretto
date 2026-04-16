/**
 * Filesystem layout for handoff-based analysis jobs.
 *
 * For a given analysis directory (typically
 * `.libretto/sessions/<session>/analysis/<jobId>`) the handoff protocol
 * uses a fixed set of files. Keeping the layout in one place lets both the
 * producer ({@link HandoffAnalyzer}) and the consumer (the
 * `analyze-complete` CLI command) agree on what to read and write.
 */

import { join } from "node:path";

export type HandoffJobPaths = {
  dir: string;
  promptPath: string;
  schemaPath: string;
  screenshotPath: string;
  domPath: string;
  handoffPath: string;
  resultPath: string;
  completedSentinelPath: string;
};

export function buildHandoffJobPaths(dir: string): HandoffJobPaths {
  return {
    dir,
    promptPath: join(dir, "prompt.md"),
    schemaPath: join(dir, "schema.json"),
    screenshotPath: join(dir, "snap.png"),
    domPath: join(dir, "dom.html"),
    handoffPath: join(dir, "handoff.json"),
    resultPath: join(dir, "result.json"),
    completedSentinelPath: join(dir, "complete"),
  };
}
