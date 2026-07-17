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

  constructor(apiKey: string) {
    this.client = new Anthropic({ apiKey });
  }

  async identify(image: StoredImage): Promise<VisionIdentification> {
    let lastError: unknown;
    for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt += 1) {
      try {
        const message = await this.client.messages.create({
          model: "claude-sonnet-4-6",
          max_tokens: 700,
          output_config: {
            format: { type: "json_schema", schema: visionJsonSchema },
          },
          messages: [
            {
              role: "user",
              content: [
                {
                  type: "image",
                  source: {
                    type: "base64",
                    media_type: image.mediaType,
                    data: Buffer.from(image.bytes).toString("base64"),
                  },
                },
                {
                  type: "text",
                  text: "Identify the primary visible object. Confidence values must be honest model-derived probabilities from 0 to 1. Report only attributes visibly supported by the image.",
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
    throw new Error("Vision output failed schema validation after 3 attempts", {
      cause: lastError,
    });
  }
}
