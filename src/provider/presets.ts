export const DISCOVERY_FORMATS = ["openai", "openrouter", "litellm"] as const
export type DiscoveryFormat = (typeof DISCOVERY_FORMATS)[number]

export type Format = {
  package: string
  description: string
  baseURL: string
  catalog?: boolean
  discovery?: DiscoveryFormat
  auth?: "azure" | "bearer" | "gemini" | "anthropic"
  aliases?: readonly string[]
}

export const FORMATS = {
  openai: {
    package: "@opencode/ai/providers/openai-compatible",
    description: "OpenAI-compatible API",
    baseURL: "",
    discovery: "openai",
    aliases: ["@ai-sdk/openai-compatible", "@opencode/ai/providers/openai-compatible/responses"],
  },
  responses: {
    package: "@opencode/ai/providers/openai",
    description: "OpenAI API",
    baseURL: "https://api.openai.com/v1",
    discovery: "openai",
    aliases: ["@ai-sdk/openai", "@opencode/ai/providers/openai/chat", "@opencode/ai/providers/openai/responses"],
  },
  anthropic: {
    package: "@opencode/ai/providers/anthropic",
    description: "Anthropic Claude API",
    baseURL: "https://api.anthropic.com/v1",
    auth: "anthropic",
    aliases: ["@ai-sdk/anthropic"],
  },
  "anthropic-compatible": {
    package: "@opencode/ai/providers/anthropic-compatible",
    description: "Anthropic-compatible API",
    baseURL: "",
    auth: "anthropic",
  },
  gemini: {
    package: "@opencode/ai/providers/google",
    description: "Google Gemini API",
    baseURL: "https://generativelanguage.googleapis.com/v1beta",
    auth: "gemini",
    aliases: ["@ai-sdk/google"],
  },
  azure: {
    package: "@opencode/ai/providers/azure",
    description: "Azure OpenAI",
    baseURL: "",
    catalog: true,
    auth: "azure",
    aliases: ["@ai-sdk/azure"],
  },
  bedrock: {
    package: "@opencode/ai/providers/amazon-bedrock",
    description: "Amazon Bedrock",
    baseURL: "",
    catalog: true,
    aliases: ["@ai-sdk/amazon-bedrock"],
  },
  vertex: {
    package: "@opencode/ai/providers/google-vertex",
    description: "Google Vertex AI",
    baseURL: "",
    catalog: true,
    aliases: ["@ai-sdk/google-vertex"],
  },
  vertexAnthropic: {
    package: "@opencode/ai/providers/google-vertex/messages",
    description: "Anthropic on Google Vertex AI",
    baseURL: "",
    catalog: true,
    aliases: ["@ai-sdk/google-vertex/anthropic"],
  },
  xai: {
    package: "@opencode/ai/providers/xai",
    description: "xAI Grok",
    baseURL: "https://api.x.ai/v1",
    catalog: true,
    discovery: "openai",
    aliases: ["@ai-sdk/xai"],
  },
  mistral: {
    package: "@opencode/ai/providers/mistral",
    description: "Mistral AI",
    baseURL: "https://api.mistral.ai/v1",
    catalog: true,
    discovery: "openai",
    aliases: ["@ai-sdk/mistral"],
  },
  groq: {
    package: "@opencode/ai/providers/groq",
    description: "Groq",
    baseURL: "https://api.groq.com/openai/v1",
    catalog: true,
    discovery: "openai",
    aliases: ["@ai-sdk/groq"],
  },
  cohere: {
    package: "@opencode/ai/providers/cohere",
    description: "Cohere",
    baseURL: "",
    catalog: true,
    aliases: ["@ai-sdk/cohere"],
  },
  openrouter: {
    package: "@opencode/ai/providers/openrouter",
    description: "OpenRouter",
    baseURL: "https://openrouter.ai/api/v1",
    catalog: true,
    discovery: "openrouter",
    aliases: ["@openrouter/ai-sdk-provider"],
  },
  deepinfra: {
    package: "@opencode/ai/providers/deepinfra",
    description: "DeepInfra",
    baseURL: "https://api.deepinfra.com/v1/openai",
    catalog: true,
    discovery: "openai",
    aliases: ["@ai-sdk/deepinfra"],
  },
  cerebras: {
    package: "@opencode/ai/providers/cerebras",
    description: "Cerebras",
    baseURL: "https://api.cerebras.ai/v1",
    catalog: true,
    discovery: "openai",
    aliases: ["@ai-sdk/cerebras"],
  },
  togetherai: {
    package: "@opencode/ai/providers/togetherai",
    description: "Together AI",
    baseURL: "https://api.together.xyz/v1",
    catalog: true,
    discovery: "openai",
    aliases: ["@ai-sdk/togetherai"],
  },
  perplexity: {
    package: "@opencode/ai/providers/openai-compatible",
    description: "Perplexity",
    baseURL: "https://api.perplexity.ai",
    catalog: true,
    aliases: ["@ai-sdk/perplexity"],
  },
  gateway: {
    package: "@opencode/ai/providers/vercel-ai-gateway",
    description: "Vercel AI Gateway",
    baseURL: "",
    catalog: true,
    aliases: ["@ai-sdk/gateway"],
  },
  vercel: {
    package: "@opencode/ai/providers/openai-compatible",
    description: "Vercel v0",
    baseURL: "",
    catalog: true,
    aliases: ["@ai-sdk/vercel"],
  },
} satisfies Record<string, Format>

export type FormatKey = keyof typeof FORMATS

export const FORMAT_KEYS = Object.keys(FORMATS) as FormatKey[]

const DISCOVERY_FORMAT_SET = new Set<string>(DISCOVERY_FORMATS)
const FORMAT_BY_PACKAGE = new Map<string, FormatKey>()
for (const key of FORMAT_KEYS) {
  const preset: Format = FORMATS[key]
  for (const pkg of [preset.package, ...(preset.aliases ?? [])]) {
    if (!FORMAT_BY_PACKAGE.has(pkg)) FORMAT_BY_PACKAGE.set(pkg, key)
  }
}

export function isFormatKey(value: string): value is FormatKey {
  return Object.hasOwn(FORMATS, value)
}

export function isDiscoveryFormat(value: string): value is DiscoveryFormat {
  return DISCOVERY_FORMAT_SET.has(value)
}

export function formatOf(value: string | undefined) {
  const pkg = value?.startsWith("aisdk:") ? value.slice(6) : value
  return pkg ? FORMAT_BY_PACKAGE.get(pkg) : undefined
}

export function descriptionOf(value: string | undefined) {
  const pkg = value?.startsWith("aisdk:") ? value.slice(6) : value
  const format = pkg ? FORMAT_BY_PACKAGE.get(pkg) : undefined
  return format ? FORMATS[format].description : (pkg ?? "unknown")
}
