import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";

import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { DEFAULT_DATABASE_URL } from "../src/config.js";
import { LocalScanRepository } from "../src/local-repository.js";
import type { Problem, VisionIdentification } from "../src/types.js";

const user = {
  id: "33333333-3333-4333-8333-333333333333",
  token: "test",
};

const capture = {
  mode: "tap" as const,
  device_model: "test",
  focal_length_mm: 4.25,
  timestamp: "2026-10-02T18:00:00Z",
  location: null,
};

const jpeg = new Uint8Array([0xff, 0xd8, 0xff, 0xd9]);

async function databaseReachable(): Promise<boolean> {
  const pool = new pg.Pool({
    connectionString: DEFAULT_DATABASE_URL,
    connectionTimeoutMillis: 1000,
    max: 1,
  });
  try {
    await pool.query("select 1");
    return true;
  } catch {
    return false;
  } finally {
    await pool.end();
  }
}

describe("local ojo database", () => {
  let ready = false;
  let repository: LocalScanRepository | undefined;
  let dir: string | undefined;

  beforeAll(async () => {
    ready = await databaseReachable();
    if (!ready) return;
    const pool = new pg.Pool({
      connectionString: DEFAULT_DATABASE_URL,
      max: 1,
    });
    try {
      await pool.query("delete from auth.users where id = $1::uuid", [user.id]);
    } finally {
      await pool.end();
    }
    dir = await mkdtemp(path.join(tmpdir(), "ojo-scans-"));
    repository = new LocalScanRepository(DEFAULT_DATABASE_URL, dir);
  });

  afterAll(async () => {
    if (ready) {
      const pool = new pg.Pool({
        connectionString: DEFAULT_DATABASE_URL,
        max: 1,
      });
      try {
        await pool.query("delete from auth.users where id = $1::uuid", [
          user.id,
        ]);
      } finally {
        await pool.end();
      }
    }
    await repository?.close();
    if (dir) await rm(dir, { recursive: true, force: true });
  });

  it("stores a jpeg, records rows, and fails identify without a product", async (ctx) => {
    if (!ready || !repository) {
      ctx.skip();
      return;
    }
    const imageRef = await repository.storeImage(user, jpeg);
    expect(imageRef).toBe(`${user.id}/${imageRef.split("/")[1]}`);
    const created = await repository.create(user, {
      image_ref: imageRef,
      capture,
    });
    expect(created.status).toBe("processing");
    const loaded = await repository.loadImage(user, imageRef);
    expect(Array.from(loaded.bytes)).toEqual(Array.from(jpeg));

    const problem: Problem = {
      type: "https://api.ojo.app/problems/502",
      title: "Identification failed",
      status: 502,
      detail:
        "ANTHROPIC_API_KEY is not set. Identification cannot run, and no product name is returned.",
    };
    const failed = await repository.fail(user, created.id, problem, 3);
    expect(failed.status).toBe("failed");
    expect(failed.identification).toBeUndefined();
    expect(failed.failure?.detail).toContain("ANTHROPIC_API_KEY");

    const fixture: VisionIdentification = {
      label: "fixture",
      category: "test",
      confidence: 0.2,
      exact_name: null,
      printed_text: [],
      model_codes: [],
      colors: [],
      materials: [],
      font_name: null,
      font_size: null,
      size: null,
      depth: null,
      visible_attributes: { colors: [], text_seen: [], materials_guess: [] },
      alternates: [],
    };
    const secondRef = await repository.storeImage(user, jpeg);
    const second = await repository.create(user, {
      image_ref: secondRef,
      capture,
    });
    const identified = await repository.identify(user, second.id, fixture, 4);
    expect(identified.status).toBe("identified");
    expect(identified.identification?.label).toBe("fixture");
    expect(identified.identification?.font_name).toBeNull();
    expect(identified.identification?.size).toBeNull();
    expect(identified.identification?.depth).toBeNull();
  });
});
