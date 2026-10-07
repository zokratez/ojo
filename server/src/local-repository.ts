import { randomUUID } from "node:crypto";
import { access, mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";

import pg from "pg";

import { isJpeg } from "./jpeg.js";
import { visionIdentificationSchema } from "./schemas.js";
import type { VideoMediaType } from "./video.js";
import {
  VIDEO_FRAME_COUNT,
  extractVideoFrames,
  videoExtension,
} from "./video.js";
import type {
  AuthenticatedUser,
  Capture,
  CreateScanRequest,
  Identification,
  Problem,
  ScanRecord,
  ScanRepository,
  ScanStatus,
  StoredImage,
  VisionIdentification,
} from "./types.js";

/**
 * Local Postgres for public.users, public.scans, public.identifications, and
 * public.dossiers. Phase 1 writes the first three. Dossier rows stay in this
 * database under the same RLS session; this server does not invent them.
 * JPEGs are files under dataDir, and image_ref is `{userId}/{uuid}.jpg`.
 * Videos are `{userId}/{uuid}.{mp4|mov|webm}` with JPEG frames in
 * `{userId}/{uuid}/frame-N.jpg`.
 */
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

interface ScanRow {
  id: string;
  user_id: string;
  image_key: string;
  capture: Capture;
  status: ScanStatus;
  error: unknown;
  identification_payload: unknown;
}

export class LocalScanRepository implements ScanRepository {
  private readonly pool: pg.Pool;

  constructor(
    databaseUrl: string,
    private readonly dataDir: string,
  ) {
    this.pool = new pg.Pool({
      connectionString: databaseUrl,
      max: 10,
      connectionTimeoutMillis: 5_000,
    });
    this.pool.on("error", (error: Error) => {
      console.error(`postgres pool error: ${error.message}`);
    });
  }

  async close(): Promise<void> {
    await this.pool.end();
  }

  async storeImage(
    user: AuthenticatedUser,
    bytes: Uint8Array,
  ): Promise<string> {
    if (!isJpeg(bytes)) throw new Error("Image must be a JPEG");
    const imageRef = `${user.id}/${randomUUID()}.jpg`;
    const file = resolveStoredImage(this.dataDir, imageRef, user.id);
    await mkdir(path.dirname(file), { recursive: true });
    await writeFile(file, bytes);
    return imageRef;
  }

  async storeVideo(
    user: AuthenticatedUser,
    bytes: Uint8Array,
    mediaType: VideoMediaType,
  ): Promise<string> {
    const extension = videoExtension(mediaType);
    const frames = await extractVideoFrames(bytes, extension);
    const id = randomUUID();
    const imageRef = `${user.id}/${id}.${extension}`;
    const file = resolveStoredCapture(this.dataDir, imageRef, user.id);
    const frameDir = path.join(path.dirname(file), id);
    await mkdir(frameDir, { recursive: true });
    await writeFile(file, bytes);
    for (let index = 0; index < frames.length; index += 1) {
      const frame = frames[index];
      if (!frame) continue;
      await writeFile(path.join(frameDir, `frame-${index + 1}.jpg`), frame);
    }
    return imageRef;
  }

  async create(
    user: AuthenticatedUser,
    request: CreateScanRequest,
  ): Promise<ScanRecord> {
    const file = resolveStoredCapture(this.dataDir, request.image_ref, user.id);
    try {
      await access(file);
    } catch {
      throw new Error("Image file is not stored for this image_ref");
    }
    return this.withUser(user.id, async (client) => {
      await client.query(
        "INSERT INTO public.users (id) VALUES ($1::uuid) ON CONFLICT (id) DO NOTHING",
        [user.id],
      );
      const { rows } = await client.query<ScanRow>(
        `INSERT INTO public.scans (user_id, image_key, capture, status)
         VALUES ($1::uuid, $2, $3::jsonb, 'processing')
         RETURNING id, user_id, image_key, capture, status, error,
                   NULL::jsonb AS identification_payload`,
        [user.id, request.image_ref, JSON.stringify(request.capture)],
      );
      const row = rows[0];
      if (!row) throw new Error("Insert did not return a scan");
      return rowToRecord(row);
    });
  }

  async find(user: AuthenticatedUser, id: string): Promise<ScanRecord | null> {
    return this.withUser(user.id, async (client) => {
      const { rows } = await client.query<ScanRow>(
        `SELECT s.id, s.user_id, s.image_key, s.capture, s.status, s.error,
                i.payload AS identification_payload,
                d.scan_id AS dossier_id
         FROM public.scans s
         LEFT JOIN public.identifications i ON i.scan_id = s.id
         LEFT JOIN public.dossiers d ON d.scan_id = s.id
         WHERE s.id = $1::uuid`,
        [id],
      );
      const row = rows[0];
      return row ? rowToRecord(row) : null;
    });
  }

  async loadImage(
    user: AuthenticatedUser,
    imageRef: string,
  ): Promise<StoredImage> {
    const file = resolveStoredImage(this.dataDir, imageRef, user.id);
    const bytes = new Uint8Array(await readFile(file));
    if (!isJpeg(bytes)) throw new Error("Image must be a JPEG");
    return { bytes, mediaType: "image/jpeg" };
  }

  async loadImages(
    user: AuthenticatedUser,
    imageRef: string,
  ): Promise<StoredImage[]> {
    if (imageRef.endsWith(".jpg")) {
      return [await this.loadImage(user, imageRef)];
    }
    const file = resolveStoredCapture(this.dataDir, imageRef, user.id);
    const id = path.basename(file, path.extname(file));
    const frameDir = path.join(path.dirname(file), id);
    const frames: StoredImage[] = [];
    for (let index = 1; index <= VIDEO_FRAME_COUNT; index += 1) {
      try {
        const bytes = new Uint8Array(
          await readFile(path.join(frameDir, `frame-${index}.jpg`)),
        );
        if (!isJpeg(bytes)) break;
        frames.push({ bytes, mediaType: "image/jpeg" });
      } catch (error) {
        const code = (error as NodeJS.ErrnoException).code;
        if (code === "ENOENT") break;
        throw error;
      }
    }
    if (frames.length === 0) {
      throw new Error("Video frames are not stored for this capture");
    }
    return frames;
  }

  async identify(
    user: AuthenticatedUser,
    id: string,
    result: VisionIdentification,
    latencyMs: number,
  ): Promise<ScanRecord> {
    await this.withUser(user.id, async (client) => {
      const { rowCount } = await client.query(
        `INSERT INTO public.identifications (scan_id, user_id, payload, confidence)
         VALUES ($1::uuid, $2::uuid, $3::jsonb, $4)`,
        [id, user.id, JSON.stringify(result), result.confidence],
      );
      if (!rowCount) throw new Error("Identification was not stored");
      const updated = await client.query(
        `UPDATE public.scans
         SET status = 'identified', latency_ms = $2, error = NULL
         WHERE id = $1::uuid`,
        [id, latencyMs],
      );
      if (!updated.rowCount)
        throw new Error("Scan disappeared during identify");
    });
    const record = await this.find(user, id);
    if (!record) throw new Error("Scan disappeared during identify");
    return { ...record, status: "identified" };
  }

  async fail(
    user: AuthenticatedUser,
    id: string,
    problem: Problem,
    latencyMs: number,
  ): Promise<ScanRecord> {
    await this.withUser(user.id, async (client) => {
      const updated = await client.query(
        `UPDATE public.scans
         SET status = 'failed', latency_ms = $2, error = $3::jsonb
         WHERE id = $1::uuid`,
        [id, latencyMs, JSON.stringify(problem)],
      );
      if (!updated.rowCount) throw new Error("Scan disappeared during failure");
    });
    const record = await this.find(user, id);
    if (!record) throw new Error("Scan disappeared during failure");
    return { ...record, status: "failed", failure: problem };
  }

  private async withUser<T>(
    userId: string,
    fn: (client: pg.PoolClient) => Promise<T>,
  ): Promise<T> {
    const client = await this.pool.connect();
    try {
      await client.query("BEGIN");
      await client.query(
        "INSERT INTO auth.users (id) VALUES ($1::uuid) ON CONFLICT (id) DO NOTHING",
        [userId],
      );
      await client.query(
        "SELECT set_config('request.jwt.claim.sub', $1, true)",
        [userId],
      );
      await client.query(
        "SELECT set_config('request.jwt.claims', json_build_object('sub', $1::text)::text, true)",
        [userId],
      );
      await client.query("SET LOCAL ROLE authenticated");
      const result = await fn(client);
      await client.query("COMMIT");
      return result;
    } catch (error) {
      try {
        await client.query("ROLLBACK");
      } catch {
        // The connection is already unusable.
      }
      throw error;
    } finally {
      client.release();
    }
  }
}

const CAPTURE_SUFFIXES = [".jpg", ".mp4", ".mov", ".webm"] as const;

export function resolveStoredImage(
  dataDir: string,
  imageRef: string,
  userId: string,
): string {
  return resolveStoredCapture(dataDir, imageRef, userId, [".jpg"]);
}

export function resolveStoredCapture(
  dataDir: string,
  imageRef: string,
  userId: string,
  suffixes: readonly string[] = CAPTURE_SUFFIXES,
): string {
  if (!UUID.test(userId)) throw new Error("User id is not a UUID");
  const slash = imageRef.indexOf("/");
  if (slash <= 0 || imageRef.includes("\\") || imageRef.includes("..")) {
    throw new Error("Capture ref must be {userId}/{uuid}.{jpg,mp4,mov,webm}");
  }
  const owner = imageRef.slice(0, slash);
  const name = imageRef.slice(slash + 1);
  if (owner !== userId || name.includes("/")) {
    throw new Error("Capture ref must be {userId}/{uuid}.{jpg,mp4,mov,webm}");
  }
  const suffix = suffixes.find((item) => name.endsWith(item));
  if (!suffix) {
    throw new Error("Capture ref must be {userId}/{uuid}.{jpg,mp4,mov,webm}");
  }
  const fileId = name.slice(0, -suffix.length);
  if (!UUID.test(fileId)) {
    throw new Error("Capture ref must be {userId}/{uuid}.{jpg,mp4,mov,webm}");
  }
  const root = path.resolve(dataDir);
  const file = path.resolve(root, owner, `${fileId}${suffix}`);
  const folder = path.resolve(root, owner);
  if (path.dirname(file) !== folder || !file.startsWith(root + path.sep)) {
    throw new Error("Capture ref escapes the scan directory");
  }
  return file;
}

function asProblem(value: unknown): Problem | undefined {
  if (!value || typeof value !== "object") return undefined;
  const problem = value as Partial<Problem>;
  if (
    typeof problem.type !== "string" ||
    typeof problem.title !== "string" ||
    typeof problem.status !== "number"
  ) {
    return undefined;
  }
  return {
    type: problem.type,
    title: problem.title,
    status: problem.status,
    ...(typeof problem.detail === "string" ? { detail: problem.detail } : {}),
    ...(typeof problem.instance === "string"
      ? { instance: problem.instance }
      : {}),
  };
}

function asIdentification(payload: unknown): Identification | undefined {
  const parsed = visionIdentificationSchema.safeParse(payload);
  if (parsed.success) return parsed.data;
  if (!payload || typeof payload !== "object") return undefined;
  const value = payload as Partial<VisionIdentification>;
  if (
    typeof value.label !== "string" ||
    typeof value.category !== "string" ||
    typeof value.confidence !== "number" ||
    !Array.isArray(value.alternates)
  ) {
    return undefined;
  }
  const alternates = value.alternates.flatMap((item) => {
    if (
      !item ||
      typeof item.label !== "string" ||
      typeof item.confidence !== "number"
    ) {
      return [];
    }
    return [{ label: item.label, confidence: item.confidence }];
  });
  return {
    label: value.label,
    category: value.category,
    confidence: value.confidence,
    alternates,
  };
}

function rowToRecord(row: ScanRow): ScanRecord {
  const identification = asIdentification(row.identification_payload);
  const failure = row.status === "failed" ? asProblem(row.error) : undefined;
  return {
    id: row.id,
    userId: row.user_id,
    imageRef: row.image_key,
    capture: row.capture,
    status: row.status,
    ...(identification ? { identification } : {}),
    ...(failure ? { failure } : {}),
  };
}
