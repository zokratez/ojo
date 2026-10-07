import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { buildApp } from "./app.js";
import { SupabaseAuthenticator } from "./auth.js";
import { loadConfig } from "./config.js";
import { LocalAuthenticator } from "./local-auth.js";
import { LocalScanRepository } from "./local-repository.js";
import { SupabaseScanRepository } from "./repository.js";
import type { VisionService } from "./types.js";
import { AnthropicVisionService, UnavailableVisionService } from "./vision.js";

loadWorkspaceId();
const config = loadConfig();
const vision: VisionService = config.ANTHROPIC_API_KEY
  ? new AnthropicVisionService(
      config.ANTHROPIC_API_KEY,
      config.ANTHROPIC_WORKSPACE_ID,
    )
  : new UnavailableVisionService();

const app = config.LOCAL_MODE
  ? buildApp({
      auth: new LocalAuthenticator(
        config.LOCAL_DEV_TOKEN,
        config.LOCAL_USER_ID,
      ),
      repository: new LocalScanRepository(
        config.DATABASE_URL,
        config.SCAN_DATA_DIR,
      ),
      vision,
    })
  : buildApp({
      auth: new SupabaseAuthenticator(
        config.SUPABASE_URL,
        config.SUPABASE_PUBLISHABLE_KEY,
      ),
      repository: new SupabaseScanRepository(
        config.SUPABASE_URL,
        config.SUPABASE_PUBLISHABLE_KEY,
        config.SUPABASE_STORAGE_BUCKET,
      ),
      vision,
    });

await app.listen({ port: config.PORT, host: config.HOST });
const visionState = config.ANTHROPIC_API_KEY ? "present" : "missing";
const workspaceState = config.ANTHROPIC_WORKSPACE_ID ? "present" : "missing";
console.log(
  config.LOCAL_MODE
    ? `ojo local mode listening on http://${config.HOST}:${config.PORT} (anthropic key ${visionState}, workspace id ${workspaceState})`
    : `ojo listening on http://${config.HOST}:${config.PORT}`,
);

/** Reads only ANTHROPIC_WORKSPACE_ID from server/.env.local. Never the API key. */
function loadWorkspaceId(): void {
  if (process.env.ANTHROPIC_WORKSPACE_ID?.trim()) return;
  const file = path.join(
    path.dirname(fileURLToPath(import.meta.url)),
    "../.env.local",
  );
  let text: string;
  try {
    text = readFileSync(file, "utf8");
  } catch {
    return;
  }
  for (const line of text.split("\n")) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;
    const eq = trimmed.indexOf("=");
    if (eq <= 0) continue;
    if (trimmed.slice(0, eq).trim() !== "ANTHROPIC_WORKSPACE_ID") continue;
    const value = trimmed
      .slice(eq + 1)
      .trim()
      .replace(/^["']|["']$/g, "");
    if (value) process.env.ANTHROPIC_WORKSPACE_ID = value;
  }
}
