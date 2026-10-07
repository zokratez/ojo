import { describe, expect, it } from "vitest";

import { loadConfig } from "../src/config.js";
import { DEFAULT_LOCAL_DEV_TOKEN } from "../src/local-auth.js";

describe("loadConfig", () => {
  it("local mode boots without Supabase or an Anthropic key", () => {
    const config = loadConfig({
      LOCAL_MODE: "1",
      ANTHROPIC_API_KEY: "  ",
    } as NodeJS.ProcessEnv);
    expect(config.LOCAL_MODE).toBe(true);
    if (!config.LOCAL_MODE) return;
    expect(config.ANTHROPIC_API_KEY).toBeUndefined();
    expect(config.DATABASE_URL).toContain("/ojo");
    expect(config.LOCAL_DEV_TOKEN).toBe(DEFAULT_LOCAL_DEV_TOKEN);
    expect(config.SCAN_DATA_DIR).toBe("/workspace/ojo/data/scans");
    expect(config.ANTHROPIC_WORKSPACE_ID).toBeUndefined();
  });

  it("local mode keeps a workspace id and drops a blank one", () => {
    const set = loadConfig({
      LOCAL_MODE: "1",
      ANTHROPIC_WORKSPACE_ID: " wrkspc_test ",
    } as NodeJS.ProcessEnv);
    if (!set.LOCAL_MODE) return;
    expect(set.ANTHROPIC_WORKSPACE_ID).toBe("wrkspc_test");
    const blank = loadConfig({
      LOCAL_MODE: "1",
      ANTHROPIC_WORKSPACE_ID: "  ",
    } as NodeJS.ProcessEnv);
    if (!blank.LOCAL_MODE) return;
    expect(blank.ANTHROPIC_WORKSPACE_ID).toBeUndefined();
  });

  it("cloud mode still requires Supabase and Anthropic", () => {
    expect(() => loadConfig({} as NodeJS.ProcessEnv)).toThrow();
  });
});
