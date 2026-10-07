import { spawn } from "node:child_process";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";

import { isJpeg } from "./jpeg.js";

/** Phone clips stay small enough for this box and for one Claude request. */
export const MAX_VIDEO_BYTES = 25 * 1024 * 1024;
export const MAX_VIDEO_SECONDS = 8;
export const VIDEO_FRAME_COUNT = 3;

/** ffprobe can report a hair over the cap for an 8 second phone clip. */
const DURATION_SLACK_SECONDS = 0.05;

const MEDIA_EXTENSIONS = {
  "video/mp4": "mp4",
  "video/quicktime": "mov",
  "video/webm": "webm",
} as const;

export type VideoMediaType = keyof typeof MEDIA_EXTENSIONS;
export type VideoExtension = (typeof MEDIA_EXTENSIONS)[VideoMediaType];

export class VideoRejected extends Error {
  readonly status: number;

  constructor(status: number, message: string) {
    super(message);
    this.name = "VideoRejected";
    this.status = status;
  }
}

export function videoMediaType(
  header: string | undefined,
): VideoMediaType | null {
  const base = header?.split(";")[0]?.trim().toLowerCase() ?? "";
  if (
    base === "video/mp4" ||
    base === "video/quicktime" ||
    base === "video/webm"
  ) {
    return base;
  }
  return null;
}

export function videoExtension(mediaType: VideoMediaType): VideoExtension {
  return MEDIA_EXTENSIONS[mediaType];
}

function looksLikeIsoBmff(bytes: Uint8Array): boolean {
  const window = Math.min(bytes.length, 64);
  for (let offset = 0; offset + 8 <= window; offset += 1) {
    if (
      bytes[offset + 4] === 0x66 &&
      bytes[offset + 5] === 0x74 &&
      bytes[offset + 6] === 0x79 &&
      bytes[offset + 7] === 0x70
    ) {
      return true;
    }
  }
  return false;
}

function looksLikeWebm(bytes: Uint8Array): boolean {
  return (
    bytes.length >= 4 &&
    bytes[0] === 0x1a &&
    bytes[1] === 0x45 &&
    bytes[2] === 0xdf &&
    bytes[3] === 0xa3
  );
}

export function sniffVideo(
  bytes: Uint8Array,
  extension: VideoExtension,
): boolean {
  if (extension === "webm") return looksLikeWebm(bytes);
  return looksLikeIsoBmff(bytes);
}

function run(
  command: string,
  args: string[],
): Promise<{ code: number; stdout: string }> {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, { stdio: ["ignore", "pipe", "pipe"] });
    let stdout = "";
    let stderr = "";
    child.stdout.setEncoding("utf8");
    child.stderr.setEncoding("utf8");
    child.stdout.on("data", (chunk: string) => {
      if (stdout.length < 2000) stdout += chunk;
    });
    child.stderr.on("data", (chunk: string) => {
      if (stderr.length < 2000) stderr += chunk;
    });
    child.on("error", (error: NodeJS.ErrnoException) => {
      if (error.code === "ENOENT") {
        reject(new VideoRejected(500, `${command} is not installed.`));
        return;
      }
      reject(error);
    });
    child.on("close", (code) => {
      resolve({ code: code ?? 1, stdout });
    });
  });
}

/**
 * Pull about three JPEGs spread across a short clip.
 * Rejects anything over the size or duration cap before frames are kept.
 */
export async function extractVideoFrames(
  bytes: Uint8Array,
  extension: VideoExtension,
): Promise<Uint8Array[]> {
  if (bytes.byteLength === 0) {
    throw new VideoRejected(400, "Video file is empty.");
  }
  if (bytes.byteLength > MAX_VIDEO_BYTES) {
    throw new VideoRejected(413, "Video must be 25 MB or smaller.");
  }
  if (!sniffVideo(bytes, extension)) {
    throw new VideoRejected(400, "Video must be an MP4, MOV, or WebM file.");
  }

  const dir = await mkdtemp(path.join(tmpdir(), "ojo-video-"));
  const source = path.join(dir, `clip.${extension}`);
  try {
    await writeFile(source, bytes);
    const probed = await run("ffprobe", [
      "-v",
      "error",
      "-show_entries",
      "format=duration",
      "-of",
      "default=noprint_wrappers=1:nokey=1",
      source,
    ]);
    const duration = Number(probed.stdout.trim());
    if (probed.code !== 0 || !Number.isFinite(duration) || duration <= 0) {
      throw new VideoRejected(
        400,
        "Could not read the video. It must be a short MP4, MOV, or WebM.",
      );
    }
    if (duration > MAX_VIDEO_SECONDS + DURATION_SLACK_SECONDS) {
      throw new VideoRejected(
        400,
        `Video must be ${MAX_VIDEO_SECONDS} seconds or shorter.`,
      );
    }

    const rate = (VIDEO_FRAME_COUNT / duration).toFixed(6);
    const extracted = await run("ffmpeg", [
      "-y",
      "-hide_banner",
      "-loglevel",
      "error",
      "-i",
      source,
      "-an",
      "-vf",
      `fps=${rate},scale='min(1280,iw)':-2`,
      "-frames:v",
      String(VIDEO_FRAME_COUNT),
      path.join(dir, "frame-%d.jpg"),
    ]);
    if (extracted.code !== 0) {
      throw new VideoRejected(400, "Could not pull frames from the video.");
    }

    const frames: Uint8Array[] = [];
    for (let index = 1; index <= VIDEO_FRAME_COUNT; index += 1) {
      try {
        const jpeg = new Uint8Array(
          await readFile(path.join(dir, `frame-${index}.jpg`)),
        );
        if (!isJpeg(jpeg) || jpeg.byteLength === 0) break;
        frames.push(jpeg);
      } catch (error) {
        const code = (error as NodeJS.ErrnoException).code;
        if (code === "ENOENT") break;
        throw error;
      }
    }
    if (frames.length === 0) {
      throw new VideoRejected(400, "Could not pull frames from the video.");
    }
    return frames;
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}
