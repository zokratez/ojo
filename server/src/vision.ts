import Anthropic from "@anthropic-ai/sdk";

import { visionIdentificationSchema, visionJsonSchema } from "./schemas.js";
import type {
  StoredImage,
  VisionIdentification,
  VisionService,
} from "./types.js";

const MAX_ATTEMPTS = 3;

export class AnthropicVisionService implements VisionService {
  private readonly client: Anthropic;

  constructor(apiKey: string, workspaceId?: string) {
    this.client = new Anthropic({
      apiKey,
      ...(workspaceId
        ? { defaultHeaders: { "anthropic-workspace-id": workspaceId } }
        : {}),
    });
  }

  async identify(
    images: readonly StoredImage[],
  ): Promise<VisionIdentification> {
    if (images.length === 0) throw new Error("No frames to identify");
    const facts =
      'Report only facts supported by the pixels. Do not invent a seller, a maker, a font name, a size, or a depth. exact_name is null unless the exact product name is printed or unmistakable from visible text. printed_text lists only text you can read. model_codes lists only codes printed on the object. font_name is null when the typeface cannot be named from the pixels; never guess a font. font_size is null unless a size is printed (basis "printed") or a visual estimate is justified (basis "visual estimate"). size is null unless dimensions are printed on the package (basis "printed on package") or a visual estimate is justified (basis "visual estimate"). Do not use "known product record". A visual estimate is not a measurement. depth is null unless a thickness is printed or a visual estimate is clearly justified: there is no depth sensor and no LiDAR. colors and materials are only what is visible. visible_attributes.colors must equal colors, text_seen must equal printed_text, and materials_guess must equal materials.';
    const prompt =
      images.length === 1
        ? `Identify the primary visible object. Confidence values must be honest model-derived probabilities from 0 to 1. ${facts}`
        : `These frames are different moments of one short video of a single object. Identify that one object only. Do not treat the frames as separate objects and do not make a second guess. Confidence values must be honest model-derived probabilities from 0 to 1. ${facts}`;
    let lastError: unknown;
    for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt += 1) {
      try {
        const message = await this.client.messages.create({
          model: "claude-sonnet-4-6",
          max_tokens: 1600,
          output_config: {
            format: { type: "json_schema", schema: visionJsonSchema },
          },
          messages: [
            {
              role: "user",
              content: [
                ...images.map((image) => ({
                  type: "image" as const,
                  source: {
                    type: "base64" as const,
                    media_type: image.mediaType,
                    data: Buffer.from(image.bytes).toString("base64"),
                  },
                })),
                {
                  type: "text" as const,
                  text: prompt,
                },
              ],
            },
          ],
        });
        const text = message.content.find((block) => block.type === "text");
        if (!text || text.type !== "text")
          throw new Error("Vision response contained no text");
        return visionIdentificationSchema.parse(JSON.parse(text.text));
      } catch (error) {
        lastError = error;
      }
    }
    const causeText =
      lastError instanceof Error
        ? lastError.message
        : "The vision pipeline failed.";
    const safe = causeText
      .replace(/sk-ant-[A-Za-z0-9_-]+/g, "[redacted]")
      .slice(0, 500);
    throw new Error(safe, { cause: lastError });
  }
}

/** Shown when local mode boots without ANTHROPIC_API_KEY. Not a product name. */
export const MISSING_ANTHROPIC_KEY_DETAIL =
  "ANTHROPIC_API_KEY is not set. Identification cannot run, and no product name is returned.";

export class UnavailableVisionService implements VisionService {
  async identify(
    _images: readonly StoredImage[],
  ): Promise<VisionIdentification> {
    throw new Error(MISSING_ANTHROPIC_KEY_DETAIL);
  }
}
