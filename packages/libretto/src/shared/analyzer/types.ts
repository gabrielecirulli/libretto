/**
 * Analyzer abstraction for LLM-driven snapshot, recovery, extraction, and
 * error-detection calls.
 *
 * Call sites pass a prompt, optional images, and a Zod schema; an Analyzer
 * implementation is responsible for producing a value that matches the
 * schema. Different implementations route the request to different backends
 * (direct API, subprocess-spawned agent, subagent handoff, etc.) while
 * exposing the same contract.
 */

import type { z } from "zod";

export type AnalyzerIntent =
  | "snapshot"
  | "recovery"
  | "error-detect"
  | "extract";

export type AnalyzerImage = {
  /** Raw image bytes. */
  bytes: Buffer;
  /**
   * MIME type of the image. Defaults to "image/png" when omitted.
   */
  mediaType?: string;
};

export type AnalyzerRequest<T extends z.ZodType> = {
  /** Full user-role prompt text. */
  prompt: string;
  /** Images attached to the prompt. */
  images?: AnalyzerImage[];
  /** Zod schema that the returned object must match. */
  schema: T;
  /**
   * Sampling temperature. Analyzers MAY ignore this (e.g. handoff analyzers
   * that delegate to a subagent whose sampling is controlled elsewhere).
   */
  temperature?: number;
  /**
   * Optional intent hint. Analyzers that route based on call site
   * (e.g. picking a specific subagent for snapshot vs recovery) can use
   * this. In-process analyzers ignore it.
   */
  intent?: AnalyzerIntent;
  /**
   * Optional stable job identifier. When omitted, analyzers that need one
   * (e.g. {@link HandoffAnalyzer}) generate it themselves.
   */
  jobId?: string;
};

export interface Analyzer {
  readonly name: string;
  analyze<T extends z.ZodType>(
    request: AnalyzerRequest<T>,
  ): Promise<z.infer<T>>;
}
