import { z } from "zod"

import type { ProviderConfig } from "../config.ts"
import { log } from "../log.ts"
import { FORMATS, type Format, formatOf } from "./presets.ts"

const modelIdsSchema = z
  .array(
    z
      .union([
        z.string(),
        z.looseObject({ id: z.string().optional(), name: z.string().optional(), model: z.string().optional() }),
      ])
      .transform((entry) =>
        (typeof entry === "string" ? [entry] : [entry.id, entry.name, entry.model])
          .map((id) => id?.trim())
          .find(Boolean),
      )
      .catch(undefined),
  )
  .transform((ids) => ids.filter((id) => id !== undefined))
const modelListSchema = z.union([
  modelIdsSchema,
  z
    .looseObject({
      error: z.never().optional(),
      data: modelIdsSchema.optional().catch(undefined),
      models: modelIdsSchema.optional().catch(undefined),
    })
    .transform(({ data, models }) => data ?? models ?? []),
])
const TRAILING_SLASHES = /\/+$/
const MODELS_PREFIX = /^models\//
const USER_AGENT = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36"
const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: "base" })

export async function discoverModels(name: string, provider: ProviderConfig): Promise<string[] | null> {
  if (provider.discovery) {
    log.warn(`${name} is managed by OpenCode discovery`)
    return null
  }
  const format = formatOf(provider.package) ?? "openai"
  const preset: Format = FORMATS[format]
  const { baseURL, apiKey } = provider.settings ?? {}
  const customURL = typeof baseURL === "string" ? baseURL : ""
  if (preset.catalog && !customURL) {
    log.info(`${name} is managed by OpenCode's model catalog; provide --base-url to sync a custom endpoint`)
    return null
  }
  const url = URL.parse(customURL || preset.baseURL)
  if (url?.protocol !== "http:" && url?.protocol !== "https:") {
    log.warn(`no valid model endpoint configured for ${name}`)
    return null
  }
  const path = url.pathname.replace(TRAILING_SLASHES, "")
  url.pathname = path.endsWith("/models") ? path : `${path}/models`
  if (format === "anthropic") url.searchParams.set("limit", "1000")
  if (format === "gemini") url.searchParams.set("pageSize", "1000")
  const endpoint = `${url.origin}${url.pathname}`
  const key = typeof apiKey === "string" ? apiKey : ""
  const auth = preset.auth ?? "bearer"
  log.run(`fetching models from ${name}...`)
  let body: unknown
  try {
    const response = await fetch(url, {
      headers: {
        "User-Agent": USER_AGENT,
        ...(auth === "anthropic" && { "anthropic-version": "2023-06-01" }),
        ...(key &&
          (auth === "anthropic"
            ? { "x-api-key": key }
            : auth === "gemini"
              ? { "x-goog-api-key": key }
              : auth === "azure"
                ? { "api-key": key }
                : { Authorization: `Bearer ${key}` })),
      },
      signal: AbortSignal.timeout(30_000),
    })
    if (!response.ok) throw new Error(`HTTP ${response.status} ${response.statusText}`.trimEnd())
    body = await response.json()
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error)
    log.error(`failed to fetch models from ${name} (${endpoint}): ${reason}`)
    return null
  }
  const ids = modelListSchema.safeParse(body)
  if (!ids.success) {
    log.error(`unexpected model list from ${name} (${endpoint})`)
    return null
  }
  if (!ids.data.length) {
    log.warn(`no models found for ${name}`)
    return null
  }
  const unique = new Set(format === "gemini" ? ids.data.map((id) => id.replace(MODELS_PREFIX, "")) : ids.data)
  return [...unique].sort(collator.compare)
}
