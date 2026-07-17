import { buildApp } from "./app.js";
import { SupabaseAuthenticator } from "./auth.js";
import { loadConfig } from "./config.js";
import { SupabaseScanRepository } from "./repository.js";
import { AnthropicVisionService } from "./vision.js";

const config = loadConfig();
const app = buildApp({
  auth: new SupabaseAuthenticator(
    config.SUPABASE_URL,
    config.SUPABASE_PUBLISHABLE_KEY,
  ),
  repository: new SupabaseScanRepository(
    config.SUPABASE_URL,
    config.SUPABASE_PUBLISHABLE_KEY,
    config.SUPABASE_STORAGE_BUCKET,
  ),
  vision: new AnthropicVisionService(config.ANTHROPIC_API_KEY),
});

await app.listen({ port: config.PORT, host: config.HOST });
