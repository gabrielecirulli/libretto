/**
 * Bridge helper for callers that historically supplied a `LanguageModel`.
 *
 * Given an optional explicit `Analyzer` and an optional legacy
 * `LanguageModel`, returns the Analyzer to use. An explicit analyzer wins;
 * otherwise the model is wrapped in a {@link VercelAiAnalyzer}. If neither
 * is supplied, returns `undefined` so the caller can preserve its existing
 * "no LLM configured" behavior.
 */

import type { LanguageModel } from "ai";
import type { Analyzer } from "./types.js";
import { VercelAiAnalyzer } from "./vercel-ai-analyzer.js";

export function coerceAnalyzer(
  analyzer: Analyzer | undefined,
  model: LanguageModel | undefined,
): Analyzer | undefined {
  if (analyzer) return analyzer;
  if (model) return new VercelAiAnalyzer(model);
  return undefined;
}
