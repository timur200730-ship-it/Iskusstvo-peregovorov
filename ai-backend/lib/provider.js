export class AIProviderNotConfiguredError extends Error {
  constructor() {
    super("AI provider is not configured");
    this.name = "AIProviderNotConfiguredError";
  }
}

// Set to true only after a real provider adapter is implemented and integration-tested.
const PROVIDER_ADAPTER_IMPLEMENTED = false;

export function isProviderConfigured(env = process.env) {
  return PROVIDER_ADAPTER_IMPLEMENTED && Boolean(env.AI_PROVIDER_URL && env.AI_PROVIDER_API_KEY);
}

// Provider-specific implementation is intentionally absent until a provider is selected.
// This adapter never fabricates a model response.
export async function createNegotiationReply() {
  if (!isProviderConfigured()) throw new AIProviderNotConfiguredError();
  throw new Error("AI_PROVIDER_ADAPTER_NOT_IMPLEMENTED");
}
