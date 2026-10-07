import { describe, expect, it } from "vitest";

import { visionJsonSchema } from "../src/schemas.js";

describe("vision structured output", () => {
  it("does not send number bounds Anthropic rejects", () => {
    const encoded = JSON.stringify(visionJsonSchema);
    expect(encoded).not.toContain("minimum");
    expect(encoded).not.toContain("maximum");
    expect(encoded).toContain("font_name");
    expect(encoded).toContain("font_size");
    expect(encoded).toContain("exact_name");
  });
});
