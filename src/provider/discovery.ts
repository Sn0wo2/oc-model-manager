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
        typeof entry === "string"
          ? entry.trim() || undefined
          : entry.id?.trim() || entry.name?.trim() || entry.model?.trim() || undefined,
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
const USER_AGENT = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36"
const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: "base" })

export async function discoverModels(name: string, provider: ProviderConfig) {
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
  const headers: Record<string, string> = { "User-Agent": USER_AGENT }
  if (auth === "anthropic") headers["anthropic-version"] = "2023-06-01"
  if (key) {
    switch (auth) {
      case "anthropic":
        headers["x-api-key"] = key
        break
      case "gemini":
        headers["x-goog-api-key"] = key
        break
      case "azure":
        headers["api-key"] = key
        break
      case "bearer":
        headers["Authorization"] = `Bearer ${key}`
        break
    }
  }
  log.run(`fetching models from ${name}...`)
  let body: unknown
  try {
    const response = await fetch(url, {
      headers,
      signal: AbortSignal.timeout(30_000),
    })
    if (!response.ok) {
      const reason = `HTTP ${response.status}${response.statusText ? ` ${response.statusText}` : ""}`
      log.error(`failed to fetch models from ${name} (${endpoint}): ${reason}`)
      return null
    }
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
  const unique = new Set<string>()
  for (const id of ids.data) {
    unique.add(format === "gemini" && id.startsWith("models/") ? id.slice(7) : id)
  }
  return [...unique].sort(collator.compare)
}
