/**
 * Direct API providers — for use when you want to bypass subscription
 * and pay per-token via API key. Not used by default.
 *
 * The default path uses the Agent SDK (see core/engine.ts + core/mcp-server.ts)
 * which runs through your Claude subscription.
 */
import type { AIProvider, ProviderConfig } from "../types.js";
import { ClaudeProvider } from "./claude.js";
import { OpenAIProvider } from "./openai.js";

export function createProvider(config: ProviderConfig): AIProvider {
  switch (config.provider) {
    case "claude":
      return new ClaudeProvider(config.apiKey, config.model);
    case "openai":
      return new OpenAIProvider(config.apiKey, config.model, config.baseUrl);
    case "custom":
      // custom = openai-compatible endpoint
      return new OpenAIProvider(config.apiKey, config.model, config.baseUrl);
    default:
      throw new Error(`Unknown provider: ${config.provider}`);
  }
}
