function api(pkg: string, description: string, baseURL = "") {
  return { package: pkg, description, baseURL, catalog: false }
}

function catalog(pkg: string, description: string) {
  return { package: pkg, description, baseURL: "", catalog: true }
}

export const SDK_FORMATS = {
  openai: api("@ai-sdk/openai-compatible", "OpenAI Compatible API"),
  responses: api("@ai-sdk/openai", "OpenAI Official API", "https://api.openai.com/v1"),
  anthropic: api("@ai-sdk/anthropic", "Anthropic Claude API", "https://api.anthropic.com/v1"),
  gemini: api("@ai-sdk/google", "Gemini API", "https://generativelanguage.googleapis.com/v1beta"),
  azure: catalog("@ai-sdk/azure", "Azure OpenAI"),
  bedrock: catalog("@ai-sdk/amazon-bedrock", "Amazon Bedrock"),
  vertex: catalog("@ai-sdk/google-vertex", "Google Vertex AI"),
  vertexAnthropic: catalog("@ai-sdk/google-vertex/anthropic", "Anthropic on Google Vertex AI"),
  xai: catalog("@ai-sdk/xai", "xAI Grok"),
  mistral: catalog("@ai-sdk/mistral", "Mistral AI"),
  groq: catalog("@ai-sdk/groq", "Groq"),
  cohere: catalog("@ai-sdk/cohere", "Cohere"),
  openrouter: catalog("@openrouter/ai-sdk-provider", "OpenRouter"),
  deepinfra: catalog("@ai-sdk/deepinfra", "DeepInfra"),
  cerebras: catalog("@ai-sdk/cerebras", "Cerebras"),
  togetherai: catalog("@ai-sdk/togetherai", "Together AI"),
  perplexity: catalog("@ai-sdk/perplexity", "Perplexity"),
  gateway: catalog("@ai-sdk/gateway", "Vercel AI Gateway"),
  vercel: catalog("@ai-sdk/vercel", "Vercel v0"),
}

export type FormatKey = keyof typeof SDK_FORMATS

export const FORMAT_KEYS = Object.keys(SDK_FORMATS) as FormatKey[]

const AISDK_PREFIX = /^aisdk:/

export function parsePackage(value: string | undefined) {
  return value?.replace(AISDK_PREFIX, "")
}

export function formatOf(value: string | undefined) {
  const pkg = parsePackage(value)
  return FORMAT_KEYS.find((key) => SDK_FORMATS[key].package === pkg)
}
