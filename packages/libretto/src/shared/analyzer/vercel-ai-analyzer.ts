/**
 * Analyzer implementation that routes requests to the Vercel AI SDK's
 * `generateObject`. Preserves the pre-existing behavior of Libretto's LLM
 * call sites: API key authentication, direct provider invocation, Zod
 * validation of the returned object.
 */

import { generateObject, type LanguageModel } from "ai";
import type { z } from "zod";
import type { Analyzer, AnalyzerRequest } from "./types.js";

type UserMessageContent =
  | { type: "text"; text: string }
  | { type: "image"; image: Buffer; mediaType: string };

export class VercelAiAnalyzer implements Analyzer {
  readonly name = "vercel-ai";

  constructor(private readonly model: LanguageModel) {}

  async analyze<T extends z.ZodType>(
    request: AnalyzerRequest<T>,
  ): Promise<z.infer<T>> {
    const content: UserMessageContent[] = [
      { type: "text", text: request.prompt },
    ];
    for (const image of request.images ?? []) {
      content.push({
        type: "image",
        image: image.bytes,
        mediaType: image.mediaType ?? "image/png",
      });
    }

    const { object } = await generateObject({
      model: this.model,
      schema: request.schema,
      messages: [{ role: "user", content }],
      temperature: request.temperature,
    });

    return request.schema.parse(object);
  }
}
