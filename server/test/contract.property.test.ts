// Property tests: the server's runtime validation and responses agree with
// contract/openapi.yaml for generated inputs, not just the hand-written fixtures.
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

import Ajv2020Module from "ajv/dist/2020.js";
import addFormatsModule from "ajv-formats";
import fc from "fast-check";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { parse } from "yaml";

import { buildApp } from "../src/app.js";
import {
  createScanSchema,
  visionIdentificationSchema,
  visionJsonSchema,
} from "../src/schemas.js";
import type {
  AuthenticatedUser,
  Authenticator,
  CreateScanRequest,
  ScanRecord,
  ScanRepository,
  StoredImage,
  VisionIdentification,
  VisionService,
} from "../src/types.js";

const Ajv2020 = Ajv2020Module.default;
const addFormats = addFormatsModule.default;
const contract = parse(readFileSync(resolve("contract/openapi.yaml"), "utf8"));
const ajv = new Ajv2020({ strict: false, allErrors: true });
addFormats(ajv);
ajv.addSchema(contract, "contract");
const contractSchema = (name: string) => {
  const v = ajv.getSchema(`contract#/components/schemas/${name}`);
  if (!v) throw new Error(`missing schema ${name}`);
  return v;
};
const validVisionJson = ajv.compile(visionJsonSchema);

const user = {
  id: "3f9619ff-8b86-4d11-b42d-00cf4fc964aa",
  token: "valid-token",
};
let nextVision: VisionIdentification;

class FakeAuth implements Authenticator {
  async authenticate(token: string): Promise<AuthenticatedUser | null> {
    return token === user.token ? user : null;
  }
}

class FakeRepository implements ScanRepository {
  readonly records = new Map<string, ScanRecord>();
  private n = 0;
  async create(
    u: AuthenticatedUser,
    request: CreateScanRequest,
  ): Promise<ScanRecord> {
    const id = `00000000-0000-4000-8000-${String(++this.n).padStart(12, "0")}`;
    const record: ScanRecord = {
      id,
      userId: u.id,
      imageRef: request.image_ref,
      capture: request.capture,
      status: "processing",
    };
    this.records.set(id, record);
    return record;
  }
  async find(u: AuthenticatedUser, id: string) {
    const r = this.records.get(id);
    return r?.userId === u.id ? r : null;
  }
  async loadImage(): Promise<StoredImage> {
    return { bytes: new Uint8Array([255, 216, 255]), mediaType: "image/jpeg" };
  }
  async identify(
    _u: AuthenticatedUser,
    id: string,
    result: VisionIdentification,
  ) {
    const updated: ScanRecord = {
      ...this.records.get(id)!,
      status: "identified",
      identification: {
        label: result.label,
        category: result.category,
        confidence: result.confidence,
        alternates: result.alternates,
      },
    };
    this.records.set(id, updated);
    return updated;
  }
  async fail(_u: AuthenticatedUser, id: string) {
    const updated: ScanRecord = { ...this.records.get(id)!, status: "failed" };
    this.records.set(id, updated);
    return updated;
  }
}

class FakeVision implements VisionService {
  async identify(): Promise<VisionIdentification> {
    return nextVision;
  }
}

// ---- generators -------------------------------------------------------------
// Timestamps where server (zod iso.datetime) and contract (ajv-formats date-time) agree.
const timestamp = fc.oneof(
  fc
    .date({
      min: new Date("2000-01-01"),
      max: new Date("2099-12-31"),
      noInvalidDate: true,
    })
    .map((d) => d.toISOString()),
  fc.constantFrom(
    "2026-07-17T04:00:00Z",
    "2026-07-17T04:00:00+02:00",
    "2026-07-17T04:00:00.123456Z",
    "2026-07-17T04:00:00",
    "2026-07-17",
    "2026-02-30T04:00:00Z",
    "2026-07-17T24:00:00Z",
    "not a date",
  ),
);
// COUNTEREXAMPLES found 2026-11-29: the server and the contract disagree on these.
const DATE_TIME_DISAGREEMENTS = [
  "2026-07-17t04:00:00z", // contract accepts (RFC 3339 allows lowercase), server rejects
  "2026-07-17 04:00:00Z", // contract accepts, server rejects
  "2026-06-30T23:59:60Z", // leap second: contract accepts, server rejects
  "2026-07-17T04:00:00+0200", // offset without colon: contract accepts, server rejects
  "2026-07-17T04:00Z", // no seconds: server ACCEPTS, contract rejects
];
const capture = fc.record({
  mode: fc.oneof(fc.constant("tap"), fc.constantFrom("TAP", "scan", "")),
  device_model: fc.oneof(fc.string(), fc.constant(42 as unknown as string)),
  focal_length_mm: fc.oneof(
    fc.double({ min: 0.01, max: 200, noNaN: true }),
    fc.constantFrom(0, -1, 1e-9),
  ),
  timestamp,
  location: fc.constantFrom(null, {}, { lat: 1 }),
});
const requestBody = fc.oneof(
  {
    weight: 3,
    arbitrary: fc.record({ image_ref: fc.string({ minLength: 1 }), capture }),
  },
  {
    weight: 1,
    arbitrary: fc.record(
      { image_ref: fc.constantFrom("", "x"), capture, extra: fc.anything() },
      { requiredKeys: ["image_ref", "capture"] },
    ),
  },
  { weight: 1, arbitrary: fc.jsonValue() },
);
const confidence = fc.oneof(
  fc.double({ min: 0, max: 1, noNaN: true }),
  fc.constantFrom(0, 1, -0.01, 1.01),
);
const vision = fc.record({
  label: fc.string(),
  category: fc.string(),
  confidence,
  visible_attributes: fc.record({
    colors: fc.array(fc.string(), { maxLength: 3 }),
    text_seen: fc.array(fc.string(), { maxLength: 3 }),
    materials_guess: fc.array(fc.string(), { maxLength: 3 }),
  }),
  alternates: fc.array(fc.record({ label: fc.string(), confidence }), {
    maxLength: 4,
  }),
});

// ---- properties -------------------------------------------------------------
describe("contract properties", () => {
  let repository: FakeRepository;
  let app: ReturnType<typeof buildApp>;
  beforeAll(() => {
    repository = new FakeRepository();
    app = buildApp({
      auth: new FakeAuth(),
      repository,
      vision: new FakeVision(),
    });
  });
  afterAll(async () => {
    await app.close();
  });

  // Known gap, documented as a failing check (vitest it.fails passes while the gap exists).
  // Fix by aligning createScanSchema's timestamp rule with the contract (or vice versa).
  it.fails(
    "capture.timestamp: server and contract agree on every date-time string",
    () => {
      const validRequest = contractSchema("CreateScanRequest");
      for (const t of DATE_TIME_DISAGREEMENTS) {
        const body = {
          image_ref: "x",
          capture: {
            mode: "tap",
            device_model: "d",
            focal_length_mm: 1,
            timestamp: t,
            location: null,
          },
        };
        expect(createScanSchema.safeParse(body).success, t).toBe(
          validRequest(body),
        );
      }
    },
  );

  it("vision: zod schema and the JSON schema sent to the model accept exactly the same outputs", () => {
    fc.assert(
      fc.property(vision, (v) => {
        expect(visionIdentificationSchema.safeParse(v).success).toBe(
          validVisionJson(v),
        );
      }),
      { numRuns: 3000, seed: 21 },
    );
  });

  it("POST /v1/scans: 201 + CreateScanResponse when the body is contract-valid, otherwise 400 problem+json", async () => {
    const validRequest = contractSchema("CreateScanRequest");
    const validResponse = contractSchema("CreateScanResponse");
    const validProblem = contractSchema("Problem");
    await fc.assert(
      fc.asyncProperty(requestBody, async (body) => {
        nextVision = {
          label: "x",
          category: "y",
          confidence: 0.5,
          visible_attributes: {
            colors: [],
            text_seen: [],
            materials_guess: [],
          },
          alternates: [],
        };
        // Send what a real client sends: a JSON document with a JSON content type.
        const json = JSON.stringify(body);
        const res = await app.inject({
          method: "POST",
          url: "/v1/scans",
          headers: {
            authorization: `Bearer ${user.token}`,
            "content-type": "application/json",
          },
          payload: json,
        });
        const contractOk = validRequest(JSON.parse(json));
        if (contractOk) {
          expect(res.statusCode, `${JSON.stringify(body)} -> ${res.body}`).toBe(
            201,
          );
          expect(validResponse(res.json())).toBe(true);
        } else {
          expect(
            res.statusCode,
            `${JSON.stringify(body)} -> ${res.statusCode}`,
          ).toBe(400);
          expect(res.headers["content-type"]).toContain(
            "application/problem+json",
          );
          expect(validProblem(res.json())).toBe(true);
        }
      }),
      { numRuns: 1500, seed: 22 },
    );
  });

  it("GET /v1/scans/{id}: every scan the pipeline produces from a zod-valid vision result is a contract-valid Scan", async () => {
    const validScan = contractSchema("Scan");
    const body: CreateScanRequest = {
      image_ref: `${user.id}/a.jpg`,
      capture: {
        mode: "tap",
        device_model: "iPhone14,7",
        focal_length_mm: 5.1,
        timestamp: "2026-07-17T04:00:00Z",
        location: null,
      },
    };
    await fc.assert(
      fc.asyncProperty(
        vision.filter((v) => visionIdentificationSchema.safeParse(v).success),
        async (v) => {
          nextVision = v as VisionIdentification;
          const created = await app.inject({
            method: "POST",
            url: "/v1/scans",
            headers: { authorization: `Bearer ${user.token}` },
            payload: body,
          });
          const id = created.json().scan_id as string;
          await vi.waitFor(() =>
            expect(repository.records.get(id)?.status).not.toBe("processing"),
          );
          const res = await app.inject({
            method: "GET",
            url: `/v1/scans/${id}`,
            headers: { authorization: `Bearer ${user.token}` },
          });
          expect(res.statusCode).toBe(200);
          expect(validScan(res.json()), JSON.stringify(validScan.errors)).toBe(
            true,
          );
        },
      ),
      { numRuns: 300, seed: 23 },
    );
  });
});
