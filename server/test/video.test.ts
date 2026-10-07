import { execFile } from "node:child_process";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { promisify } from "node:util";

import { afterAll, describe, expect, it } from "vitest";

import { buildApp } from "../src/app.js";
import { LocalAuthenticator } from "../src/local-auth.js";
import { LocalScanRepository } from "../src/local-repository.js";
import { UnavailableVisionService } from "../src/vision.js";
import { VideoRejected, extractVideoFrames } from "../src/video.js";

const exec = promisify(execFile);
const userId = "22222222-2222-4222-8222-222222222222";

async function renderClip(seconds: number): Promise<Buffer> {
  const dir = await mkdtemp(path.join(tmpdir(), "ojo-render-"));
  const file = path.join(dir, "clip.mp4");
  try {
    await exec("ffmpeg", [
      "-y",
      "-hide_banner",
      "-loglevel",
      "error",
      "-f",
      "lavfi",
      "-i",
      "testsrc=size=160x120:rate=8",
      "-t",
      String(seconds),
      "-pix_fmt",
      "yuv420p",
      file,
    ]);
    const { readFile } = await import("node:fs/promises");
    return await readFile(file);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

describe("short video captures", () => {
  let dir: string | undefined;
  let repository: LocalScanRepository | undefined;
  let app: ReturnType<typeof buildApp> | undefined;

  afterAll(async () => {
    await app?.close();
    await repository?.close();
    if (dir) await rm(dir, { recursive: true, force: true });
  });

  it("stores an mp4 and the frames, and rejects a clip over 8 seconds", async () => {
    dir = await mkdtemp(path.join(tmpdir(), "ojo-video-store-"));
    repository = new LocalScanRepository("postgres://127.0.0.1/ojo", dir);
    app = buildApp({
      auth: new LocalAuthenticator("ojo-local-dev", userId),
      repository,
      vision: new UnavailableVisionService(),
    });

    const clip = await renderClip(2);
    const stored = await app.inject({
      method: "POST",
      url: "/v1/videos",
      headers: {
        authorization: "Bearer ojo-local-dev",
        "content-type": "video/mp4",
      },
      payload: clip,
    });
    expect(stored.statusCode).toBe(201);
    const imageRef = stored.json().image_ref as string;
    expect(imageRef.startsWith(`${userId}/`)).toBe(true);
    expect(imageRef.endsWith(".mp4")).toBe(true);

    if (!repository) throw new Error("repository missing");
    const frames = await repository.loadImages(
      { id: userId, token: "ojo-local-dev" },
      imageRef,
    );
    expect(frames).toHaveLength(3);
    expect(frames.every((frame) => frame.mediaType === "image/jpeg")).toBe(
      true,
    );

    const long = await renderClip(9);
    const rejected = await app.inject({
      method: "POST",
      url: "/v1/videos",
      headers: {
        authorization: "Bearer ojo-local-dev",
        "content-type": "video/mp4",
      },
      payload: long,
    });
    expect(rejected.statusCode).toBe(400);
    expect(rejected.json().detail).toContain("8 seconds");

    const notVideo = await app.inject({
      method: "POST",
      url: "/v1/videos",
      headers: {
        authorization: "Bearer ojo-local-dev",
        "content-type": "video/webm",
      },
      payload: Buffer.from("not-a-video"),
    });
    expect(notVideo.statusCode).toBe(400);
    expect(notVideo.json().detail).toContain("MP4, MOV, or WebM");
  }, 30_000);

  it("rejects a non-video with VideoRejected before ffmpeg keeps it", async () => {
    await expect(
      extractVideoFrames(new Uint8Array([0xff, 0xd8, 0xff]), "mp4"),
    ).rejects.toBeInstanceOf(VideoRejected);
  });
});
