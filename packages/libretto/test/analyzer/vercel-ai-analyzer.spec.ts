import { beforeEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";
import type { LanguageModel } from "ai";

const generateObjectMock = vi.hoisted(() => vi.fn());

vi.mock("ai", () => ({
  generateObject: generateObjectMock,
}));

const { VercelAiAnalyzer } = await import(
  "../../src/shared/analyzer/vercel-ai-analyzer.js"
);

describe("VercelAiAnalyzer", () => {
  beforeEach(() => {
    generateObjectMock.mockReset();
  });

  it("forwards prompt, schema, temperature, and model to generateObject", async () => {
    generateObjectMock.mockResolvedValueOnce({ object: { value: 42 } });

    const model = { id: "fake" } as unknown as LanguageModel;
    const schema = z.object({ value: z.number() });
    const analyzer = new VercelAiAnalyzer(model);

    const result = await analyzer.analyze({
      prompt: "analyze this",
      schema,
      temperature: 0.25,
    });

    expect(result).toEqual({ value: 42 });
    expect(generateObjectMock).toHaveBeenCalledTimes(1);
    const callArgs = generateObjectMock.mock.calls[0]?.[0];
    expect(callArgs).toMatchObject({
      model,
      schema,
      temperature: 0.25,
    });
    expect(callArgs.messages).toEqual([
      {
        role: "user",
        content: [{ type: "text", text: "analyze this" }],
      },
    ]);
  });

  it("appends image content entries with default mediaType image/png", async () => {
    generateObjectMock.mockResolvedValueOnce({ object: { ok: true } });

    const schema = z.object({ ok: z.boolean() });
    const analyzer = new VercelAiAnalyzer(
      {} as unknown as LanguageModel,
    );
    const bytes = Buffer.from([0x89, 0x50, 0x4e, 0x47]);

    await analyzer.analyze({
      prompt: "p",
      schema,
      images: [{ bytes }],
    });

    const content = generateObjectMock.mock.calls[0]?.[0].messages[0].content;
    expect(content).toEqual([
      { type: "text", text: "p" },
      { type: "image", image: bytes, mediaType: "image/png" },
    ]);
  });

  it("honors an explicit mediaType on the image", async () => {
    generateObjectMock.mockResolvedValueOnce({ object: { ok: true } });

    const schema = z.object({ ok: z.boolean() });
    const analyzer = new VercelAiAnalyzer(
      {} as unknown as LanguageModel,
    );
    const bytes = Buffer.from([1, 2, 3]);

    await analyzer.analyze({
      prompt: "p",
      schema,
      images: [{ bytes, mediaType: "image/jpeg" }],
    });

    const content = generateObjectMock.mock.calls[0]?.[0].messages[0].content;
    expect(content[1]).toEqual({
      type: "image",
      image: bytes,
      mediaType: "image/jpeg",
    });
  });

  it("validates the returned object against the schema", async () => {
    generateObjectMock.mockResolvedValueOnce({
      object: { value: "not a number" },
    });

    const analyzer = new VercelAiAnalyzer(
      {} as unknown as LanguageModel,
    );

    await expect(
      analyzer.analyze({
        prompt: "p",
        schema: z.object({ value: z.number() }),
      }),
    ).rejects.toThrow();
  });
});
