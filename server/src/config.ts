import { z } from "zod";

import {
  DEFAULT_LOCAL_DEV_TOKEN,
  DEFAULT_LOCAL_USER_ID,
} from "./local-auth.js";

const cloudSchema = z.object({
  SUPABASE_URL: z.url(),
  SUPABASE_PUBLISHABLE_KEY: z.string().min(1),
  SUPABASE_STORAGE_BUCKET: z.string().min(1).default("scan-images"),
  ANTHROPIC_API_KEY: z.string().min(1),
  ANTHROPIC_WORKSPACE_ID: z.string().min(1).optional(),
  PORT: z.coerce.number().int().positive().default(3000),
  HOST: z.string().min(1).default("0.0.0.0"),
});

const localSchema = z.object({
  PORT: z.coerce.number().int().positive().default(3000),
  HOST: z.string().min(1).default("0.0.0.0"),
  DATABASE_URL: z
    .string()
    .min(1)
    .default("postgres:///ojo?host=/var/run/postgresql"),
  LOCAL_DEV_TOKEN: z.string().min(1).default(DEFAULT_LOCAL_DEV_TOKEN),
  LOCAL_USER_ID: z.uuid().default(DEFAULT_LOCAL_USER_ID),
  SCAN_DATA_DIR: z.string().min(1).default("/workspace/ojo/data/scans"),
  ANTHROPIC_API_KEY: z.string().min(1).optional(),
  ANTHROPIC_WORKSPACE_ID: z.string().min(1).optional(),
});

export const DEFAULT_DATABASE_URL = "postgres:///ojo?host=/var/run/postgresql";

type CloudConfig = z.infer<typeof cloudSchema> & { LOCAL_MODE: false };
type LocalConfig = z.infer<typeof localSchema> & { LOCAL_MODE: true };

export type Config = CloudConfig | LocalConfig;

function blankToUndefined(value: string | undefined): string | undefined {
  const trimmed = value?.trim() ?? "";
  return trimmed.length > 0 ? trimmed : undefined;
}

export function loadConfig(
  environment: NodeJS.ProcessEnv = process.env,
): Config {
  if (environment.LOCAL_MODE === "1") {
    const local = localSchema.parse({
      PORT: environment.PORT,
      HOST: environment.HOST,
      DATABASE_URL: blankToUndefined(environment.DATABASE_URL),
      LOCAL_DEV_TOKEN: blankToUndefined(environment.LOCAL_DEV_TOKEN),
      LOCAL_USER_ID: blankToUndefined(environment.LOCAL_USER_ID),
      SCAN_DATA_DIR: blankToUndefined(environment.SCAN_DATA_DIR),
      ANTHROPIC_API_KEY: blankToUndefined(environment.ANTHROPIC_API_KEY),
      ANTHROPIC_WORKSPACE_ID: blankToUndefined(
        environment.ANTHROPIC_WORKSPACE_ID,
      ),
    });
    return { LOCAL_MODE: true, ...local };
  }
  return {
    LOCAL_MODE: false,
    ...cloudSchema.parse({
      ...environment,
      ANTHROPIC_WORKSPACE_ID: blankToUndefined(
        environment.ANTHROPIC_WORKSPACE_ID,
      ),
    }),
  };
}
