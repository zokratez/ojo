import { readFileSync } from "node:fs";
import { resolve } from "node:path";

import Ajv2020Module from "ajv/dist/2020.js";
import addFormatsModule from "ajv-formats";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { parse } from "yaml";

import { buildApp } from "../src/app.js";
import { UnavailableVisionService } from "../src/vision.js";
import type {
  AuthenticatedUser,
  Authenticator,
  CreateScanRequest,
  Problem,
  ScanRecord,
  ScanRepository,
  StoredImage,
  VisionIdentification,
  VisionService,
} from "../src/types.js";

const scanId = "6f9619ff-8b86-4d11-b42d-00cf4fc964ff";
const user = {
  id: "3f9619ff-8b86-4d11-b42d-00cf4fc964aa",
  token: "valid-token",
};
const requestBody: CreateScanRequest = {
  image_ref: `${user.id}/test.jpg`,
  capture: {
    mode: "tap",
    device_model: "iPhone14,7",
    focal_length_mm: 5.1,
    timestamp: "2026-07-17T04:00:00Z",
    location: null,
  },
};

const Ajv2020 = Ajv2020Module.default;
const addFormats = addFormatsModule.default;
const contract = parse(readFileSync(resolve("contract/openapi.yaml"), "utf8"));
const ajv = new Ajv2020({ strict: false, allErrors: true });
addFormats(ajv);
ajv.addSchema(contract, "contract");

function expectContract(schema: string, value: unknown): void {
  const validate = ajv.getSchema(`contract#/components/schemas/${schema}`);
  expect(validate, `Missing contract schema ${schema}`).toBeTypeOf("function");
  expect(validate?.(value), JSON.stringify(validate?.errors)).toBe(true);
}

class FakeAuth implements Authenticator {
  async authenticate(token: string): Promise<AuthenticatedUser | null> {
    return token === user.token ? user : null;
  }
}

class FakeRepository implements ScanRepository {
  readonly records = new Map<string, ScanRecord>();

  async create(
    authenticated: AuthenticatedUser,
    request: CreateScanRequest,
  ): Promise<ScanRecord> {
    const record: ScanRecord = {
      id: scanId,
      userId: authenticated.id,
      imageRef: request.image_ref,
      capture: request.capture,
      status: "processing",
    };
    this.records.set(scanId, record);
    return record;
  }

  async find(
    authenticated: AuthenticatedUser,
    id: string,
  ): Promise<ScanRecord | null> {
    const record = this.records.get(id);
    return record?.userId === authenticated.id ? record : null;
  }

  async loadImage(): Promise<StoredImage> {
    return { bytes: new Uint8Array([255, 216, 255]), mediaType: "image/jpeg" };
  }

  async identify(
    _user: AuthenticatedUser,
    id: string,
    result: VisionIdentification,
  ): Promise<ScanRecord> {
    const current = this.records.get(id);
    if (!current) throw new Error("missing test scan");
    const updated: ScanRecord = {
      ...current,
      status: "identified",
      identification: {
        label: result.label,
        category: result.category,
        confidence: result.confidence,
        alternates: result.alternates,
        exact_name: result.exact_name,
        printed_text: result.printed_text,
        model_codes: result.model_codes,
        colors: result.colors,
        materials: result.materials,
        font_name: result.font_name,
        font_size: result.font_size,
        size: result.size,
        depth: result.depth,
        visible_attributes: result.visible_attributes,
      },
    };
    this.records.set(id, updated);
    return updated;
  }

  async fail(
    _user: AuthenticatedUser,
    id: string,
    _problem: Problem,
  ): Promise<ScanRecord> {
    const current = this.records.get(id);
    if (!current) throw new Error("missing test scan");
    const updated: ScanRecord = {
      ...current,
      status: "failed",
      failure: _problem,
    };
    this.records.set(id, updated);
    return updated;
  }
}

class FakeVision implements VisionService {
  async identify(): Promise<VisionIdentification> {
    return {
      label: "Ray-Ban Wayfarer RB2140, tortoise",
      category: "eyewear",
      confidence: 0.87,
      exact_name: "Ray-Ban Wayfarer RB2140",
      printed_text: ["Ray-Ban"],
      model_codes: ["RB2140"],
      colors: ["tortoise"],
      materials: ["acetate"],
      font_name: null,
      font_size: null,
      size: null,
      depth: null,
      visible_attributes: {
        colors: ["tortoise"],
        text_seen: ["Ray-Ban"],
        materials_guess: ["acetate"],
      },
      alternates: [{ label: "Wayfarer-style sunglasses", confidence: 0.61 }],
    };
  }
}

describe("Recognition Core API contract", () => {
  let repository: FakeRepository;
  let app: ReturnType<typeof buildApp>;

  beforeEach(() => {
    repository = new FakeRepository();
    app = buildApp({
      auth: new FakeAuth(),
      repository,
      vision: new FakeVision(),
    });
  });

  afterEach(async () => {
    await app.close();
  });

  it("POST /v1/scans returns a contract-valid processing response", async () => {
    const response = await app.inject({
      method: "POST",
      url: "/v1/scans",
      headers: { authorization: `Bearer ${user.token}` },
      payload: requestBody,
    });
    expect(response.statusCode).toBe(201);
    expectContract("CreateScanResponse", response.json());
  });

  it("GET /v1/scans/{id} returns a contract-valid identification", async () => {
    await app.inject({
      method: "POST",
      url: "/v1/scans",
      headers: { authorization: `Bearer ${user.token}` },
      payload: requestBody,
    });
    await vi.waitFor(() =>
      expect(repository.records.get(scanId)?.status).toBe("identified"),
    );
    const response = await app.inject({
      method: "GET",
      url: `/v1/scans/${scanId}`,
      headers: { authorization: `Bearer ${user.token}` },
    });
    expect(response.statusCode).toBe(200);
    expectContract("Scan", response.json());
    expect(response.json()).not.toHaveProperty("fast_dossier");
  });

  it("GET /v1/scans/{id}/events returns contract-valid scan event data", async () => {
    await app.inject({
      method: "POST",
      url: "/v1/scans",
      headers: { authorization: `Bearer ${user.token}` },
      payload: requestBody,
    });
    await vi.waitFor(() =>
      expect(repository.records.get(scanId)?.status).toBe("identified"),
    );
    const response = await app.inject({
      method: "GET",
      url: `/v1/scans/${scanId}/events`,
      headers: { authorization: `Bearer ${user.token}` },
    });
    expect(response.statusCode).toBe(200);
    expect(response.headers["content-type"]).toContain("text/event-stream");
    const data = response.body.match(/^data: (.+)$/m)?.[1];
    expect(data).toBeDefined();
    expectContract("Scan", JSON.parse(data ?? "null"));
  });

  it.each([
    ["POST", "/v1/scans", requestBody],
    ["GET", `/v1/scans/${scanId}`, undefined],
    ["GET", `/v1/scans/${scanId}/events`, undefined],
  ] as const)(
    "%s %s rejects missing authentication",
    async (method, url, payload) => {
      const response = await app.inject({
        method,
        url,
        ...(payload ? { payload } : {}),
      });
      expect(response.statusCode).toBe(401);
      expect(response.headers["content-type"]).toContain(
        "application/problem+json",
      );
      expectContract("Problem", response.json());
    },
  );

  it.each([`/v1/scans/${scanId}`, `/v1/scans/${scanId}/events`])(
    "GET %s returns problem+json when the scan is not found",
    async (url) => {
      const response = await app.inject({
        method: "GET",
        url,
        headers: { authorization: `Bearer ${user.token}` },
      });
      expect(response.statusCode).toBe(404);
      expectContract("Problem", response.json());
    },
  );

  it("does not invent a product when vision is unavailable", async () => {
    await app.close();
    repository = new FakeRepository();
    app = buildApp({
      auth: new FakeAuth(),
      repository,
      vision: new UnavailableVisionService(),
    });
    const created = await app.inject({
      method: "POST",
      url: "/v1/scans",
      headers: { authorization: `Bearer ${user.token}` },
      payload: requestBody,
    });
    expect(created.statusCode).toBe(201);
    await vi.waitFor(() =>
      expect(repository.records.get(scanId)?.status).toBe("failed"),
    );
    expect(repository.records.get(scanId)?.identification).toBeUndefined();
    const response = await app.inject({
      method: "GET",
      url: `/v1/scans/${scanId}/events`,
      headers: { authorization: `Bearer ${user.token}` },
    });
    expect(response.statusCode).toBe(200);
    const data = response.body.match(/^data: (.+)$/m)?.[1];
    const scan = JSON.parse(data ?? "null") as {
      status?: string;
      identification?: unknown;
      failure?: { detail?: string };
    };
    expect(scan.status).toBe("failed");
    expect(scan.identification).toBeUndefined();
    expect(scan.failure?.detail).toContain("ANTHROPIC_API_KEY");
    expectContract("Scan", scan);
  });

  it("POST /v1/scans rejects an invalid body with problem+json", async () => {
    const response = await app.inject({
      method: "POST",
      url: "/v1/scans",
      headers: { authorization: `Bearer ${user.token}` },
      payload: { ...requestBody, unexpected: true },
    });
    expect(response.statusCode).toBe(400);
    expectContract("Problem", response.json());
  });

  it.each(["/v1/scans/not-a-uuid", "/v1/scans/not-a-uuid/events"])(
    "GET %s rejects an invalid path parameter with problem+json",
    async (url) => {
      const response = await app.inject({
        method: "GET",
        url,
        headers: { authorization: `Bearer ${user.token}` },
      });
      expect(response.statusCode).toBe(400);
      expectContract("Problem", response.json());
    },
  );
});
