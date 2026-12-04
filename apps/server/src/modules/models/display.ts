/**
 * How a manager model is named on the public site. The registry slug is the record; this is only its
 * label and its provider, whose mark the web shows from /model-icons/<provider>.svg.
 */
import type { TeamModel } from "@autosoccer/contracts";
import { modelBySlug, PROVIDERS, type Provider } from "./registry.ts";

const NAMES: Record<string, string> = {
  "openai/gpt-6.2-astra": "GPT-6.2 Astra",
  "openai/gpt-6.2-sol": "GPT-6.2 Sol",
  "openai/gpt-6.1-terra": "GPT-6.1 Terra",
  "anthropic/claude-fable-5-2": "Claude Fable 5.2",
  "anthropic/claude-opus-5-5": "Claude Opus 5.5",
  "anthropic/claude-sonnet-5-5": "Claude Sonnet 5.5",
  "anthropic/claude-haiku-5-5": "Claude Haiku 5.5",
  "google/gemini-4-argon": "Gemini 4 Argon",
  "google/gemini-4-neon": "Gemini 4 Neon",
  "mistral/mistral-large-4-0": "Mistral Large 4",
  "mistral/mistral-small-4": "Mistral Small 4",
  "deepseek/deepseek-v4-pro": "DeepSeek V4 Pro",
  "deepseek/deepseek-flash": "DeepSeek Flash",
  "alibaba/qwen4-max": "Qwen4 Max",
  "alibaba/qwen3.8-max": "Qwen3.8 Max",
  "meta/muse-spark-1.3": "Muse Spark 1.3",
  "meta/muse-ember-1.0": "Muse Ember 1.0",
  "xai/grok-4.7": "Grok 4.7",
  "cohere/command-a-plus": "Command A+",
  "moonshot/kimi-k3.1-pro": "Kimi K3.1 Pro",
  "zai/glm-5.3": "GLM 5.3",
  "minimax/minimax-m3": "MiniMax M3",
};

/**
 * The label beside the provider's mark, where the mark already says whose model it is: the family
 * name goes (Claude Opus 5.5 → Opus 5.5, Mistral Large 4 → Large 4). Names whose family word is the
 * model itself (GPT, Gemini, Grok…) stay whole.
 */
const BRAND = /^(Claude|Mistral) /;
export const shortModelName = (name: string) => name.replace(BRAND, "");

/** The original league's managers record a bare API id (e.g. claude-opus-5-5) rather than a registry slug. */
const BARE: Array<[RegExp, Provider]> = [
  [/^claude-/, "anthropic"],
  [/^gpt-/, "openai"],
];

/** A display label for a manager's model, or null for one that isn't a known model (the offline provider). */
export function teamModel(model: string | null | undefined): TeamModel | null {
  if (!model) return null;
  const spec = modelBySlug(model);
  let provider: Provider | undefined = spec?.provider;
  let slug = model;
  if (!provider) {
    const bare = BARE.find(([re]) => re.test(model));
    if (!bare) return null;
    provider = bare[1];
    slug = `${provider}/${model}`;
  }
  const name = NAMES[slug] ?? slug.split("/")[1]!;
  return {
    slug,
    name,
    shortName: shortModelName(name),
    provider,
    providerName: PROVIDERS[provider].name.replace(/ \(.*\)$/, ""),
  };
}
