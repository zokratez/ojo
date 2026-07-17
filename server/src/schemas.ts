import { z } from "zod";

export const createScanSchema = z
  .object({
    image_ref: z.string().min(1),
    capture: z
      .object({
        mode: z.literal("tap"),
        device_model: z.string(),
        focal_length_mm: z.number().positive(),
        timestamp: z.iso.datetime({ offset: true }),
        location: z.union([z.null(), z.object({}).strict()]),
      })
      .strict(),
  })
  .strict();

export const visionIdentificationSchema = z
  .object({
    label: z.string().min(1),
    category: z.string().min(1),
    confidence: z.number().min(0).max(1),
    visible_attributes: z
      .object({
        colors: z.array(z.string()),
        text_seen: z.array(z.string()),
        materials_guess: z.array(z.string()),
      })
      .strict(),
    alternates: z.array(
      z
        .object({
          label: z.string().min(1),
          confidence: z.number().min(0).max(1),
        })
        .strict(),
    ),
  })
  .strict();

export const visionJsonSchema = {
  type: "object",
  additionalProperties: false,
  required: [
    "label",
    "category",
    "confidence",
    "visible_attributes",
    "alternates",
  ],
  properties: {
    label: { type: "string", minLength: 1 },
    category: { type: "string", minLength: 1 },
    confidence: { type: "number", minimum: 0, maximum: 1 },
    visible_attributes: {
      type: "object",
      additionalProperties: false,
      required: ["colors", "text_seen", "materials_guess"],
      properties: {
        colors: { type: "array", items: { type: "string" } },
        text_seen: { type: "array", items: { type: "string" } },
        materials_guess: { type: "array", items: { type: "string" } },
      },
    },
    alternates: {
      type: "array",
      items: {
        type: "object",
        additionalProperties: false,
        required: ["label", "confidence"],
        properties: {
          label: { type: "string", minLength: 1 },
          confidence: { type: "number", minimum: 0, maximum: 1 },
        },
      },
    },
  },
} as const;
