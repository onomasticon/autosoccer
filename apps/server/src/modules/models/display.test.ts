import { describe, expect, it } from "vitest";
import { teamModel } from "./display.ts";
import { REGISTRY } from "./registry.ts";

describe("teamModel", () => {
  it("names every registry model, with an icon-bearing provider", () => {
    for (const m of REGISTRY) {
      const t = teamModel(m.slug)!;
      expect(t.slug).toBe(m.slug);
      expect(t.provider).toBe(m.provider);
      expect(t.name).not.toContain("/");
    }
    expect(teamModel("anthropic/claude-opus-5-5")).toEqual({
      slug: "anthropic/claude-opus-5-5",
      name: "Claude Opus 5.5",
      shortName: "Opus 5.5",
      provider: "anthropic",
      providerName: "Anthropic",
    });
    expect(teamModel("zai/glm-5.3")?.providerName).toBe("Z.ai");
    expect(teamModel("mistral/mistral-large-4-0")?.shortName).toBe("Large 4");
    expect(teamModel("openai/gpt-6.2-astra")?.shortName).toBe("GPT-6.2 Astra");
  });

  it("reads the original league's bare API ids and ignores the offline provider", () => {
    expect(teamModel("claude-opus-5-5")?.name).toBe("Claude Opus 5.5");
    expect(teamModel("offline")).toBeNull();
    expect(teamModel(null)).toBeNull();
  });
});
