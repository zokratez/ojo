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

export const sizeBasisSchema = z.enum([
  "printed on package",
  "known product record",
  "visual estimate",
]);

export const fontBasisSchema = z.enum(["printed", "visual estimate"]);

const sizeFactSchema = z
  .object({
    length: z.number().nullable(),
    width: z.number().nullable(),
    height: z.number().nullable(),
    unit: z.string().nullable(),
    basis: sizeBasisSchema.nullable(),
  })
  .strict();

const depthFactSchema = z
  .object({
    value: z.number().nullable(),
    unit: z.string().nullable(),
    basis: sizeBasisSchema.nullable(),
  })
  .strict();

const fontSizeSchema = z
  .object({
    value: z.number().nullable(),
    unit: z.string().nullable(),
    basis: fontBasisSchema.nullable(),
  })
  .strict();

export const visionIdentificationSchema = z
  .object({
    label: z.string().min(1),
    category: z.string().min(1),
    confidence: z.number().min(0).max(1),
    exact_name: z.string().nullable(),
    printed_text: z.array(z.string()),
    model_codes: z.array(z.string()),
    colors: z.array(z.string()),
    materials: z.array(z.string()),
    font_name: z.string().nullable(),
    font_size: fontSizeSchema.nullable(),
    size: sizeFactSchema.nullable(),
    depth: depthFactSchema.nullable(),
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

const nullableString = {
  anyOf: [{ type: "string" }, { type: "null" }],
} as const;

const nullableNumber = {
  anyOf: [{ type: "number" }, { type: "null" }],
} as const;

const sizeBasisJson = {
  anyOf: [
    {
      type: "string",
      enum: ["printed on package", "known product record", "visual estimate"],
    },
    { type: "null" },
  ],
} as const;

const fontBasisJson = {
  anyOf: [
    { type: "string", enum: ["printed", "visual estimate"] },
    { type: "null" },
  ],
} as const;

const stringArray = { type: "array", items: { type: "string" } } as const;

export const visionJsonSchema = {
  type: "object",
  additionalProperties: false,
  required: [
    "label",
    "category",
    "confidence",
    "exact_name",
    "printed_text",
    "model_codes",
    "colors",
    "materials",
    "font_name",
    "font_size",
    "size",
    "depth",
    "visible_attributes",
    "alternates",
  ],
  properties: {
    label: { type: "string", minLength: 1 },
    category: { type: "string", minLength: 1 },
    confidence: { type: "number" },
    exact_name: nullableString,
    printed_text: stringArray,
    model_codes: stringArray,
    colors: stringArray,
    materials: stringArray,
    font_name: nullableString,
    font_size: {
      anyOf: [
        {
          type: "object",
          additionalProperties: false,
          required: ["value", "unit", "basis"],
          properties: {
            value: nullableNumber,
            unit: nullableString,
            basis: fontBasisJson,
          },
        },
        { type: "null" },
      ],
    },
    size: {
      anyOf: [
        {
          type: "object",
          additionalProperties: false,
          required: ["length", "width", "height", "unit", "basis"],
          properties: {
            length: nullableNumber,
            width: nullableNumber,
            height: nullableNumber,
            unit: nullableString,
            basis: sizeBasisJson,
          },
        },
        { type: "null" },
      ],
    },
    depth: {
      anyOf: [
        {
          type: "object",
          additionalProperties: false,
          required: ["value", "unit", "basis"],
          properties: {
            value: nullableNumber,
            unit: nullableString,
            basis: sizeBasisJson,
          },
        },
        { type: "null" },
      ],
    },
    visible_attributes: {
      type: "object",
      additionalProperties: false,
      required: ["colors", "text_seen", "materials_guess"],
      properties: {
        colors: stringArray,
        text_seen: stringArray,
        materials_guess: stringArray,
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
          confidence: { type: "number" },
        },
      },
    },
  },
} as const;
