import { intersection, mapAsync } from "es-toolkit/array"
import { omit } from "es-toolkit/object"
import { isEmptyObject } from "es-toolkit/predicate"
import { z } from "zod"
import { loadConfig, type ProviderConfig, saveConfig } from "../config.ts"
import { log } from "../utils/log.ts"
import { type FormatKey, formatOf, parsePackage, SDK_FORMATS } from "./formats.ts"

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

export class ModelSync {
  readonly config
  private readonly fetched = new Map<string, Promise<string[] | null>>()

  constructor(readonly configPath: string) {
    this.config = loadConfig(configPath)
  }

  providerNames() {
    return Object.keys(this.config.providers ?? {}).sort(collator.compare)
  }

  draftProvider(
    name: string,
    format: FormatKey,
    { baseURL, apiKey }: { baseURL?: string | undefined; apiKey?: string | undefined },
  ) {
    const existing = this.config.providers?.[name]
    const url = baseURL || SDK_FORMATS[format].baseURL
    return {
      ...existing,
      package: `aisdk:${SDK_FORMATS[format].package}`,
      settings: { ...existing?.settings, ...(url && { baseURL: url }), ...(apiKey && { apiKey }) },
    }
  }

  fetchModelIds(name: string, provider: ProviderConfig) {
    const ids = this.fetched.get(name) ?? this.fetchModels(name, provider)
    this.fetched.set(name, ids)
    return ids
  }

  private async fetchModels(name: string, provider: ProviderConfig) {
    const format = formatOf(provider.package) ?? "openai"
    const { baseURL, apiKey } = provider.settings ?? {}
    const customURL = typeof baseURL === "string" ? baseURL : ""
    if (SDK_FORMATS[format].catalog && !customURL) {
      log.info(`${name} is managed by OpenCode V2's model catalog; provide --base-url to sync a custom endpoint`)
      return null
    }
    const url = URL.parse(customURL || SDK_FORMATS[format].baseURL)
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
    log.run(`fetching models from ${name}...`)
    let body: unknown
    try {
      const response = await fetch(url, {
        headers: {
          "User-Agent": USER_AGENT,
          ...(format === "anthropic" && { "anthropic-version": "2023-06-01" }),
          ...(key &&
            (format === "anthropic"
              ? { "x-api-key": key }
              : format === "gemini"
                ? { "x-goog-api-key": key }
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

  private async syncProvider(
    name: string,
    provider: ProviderConfig,
    selection?: readonly string[],
    context?: number | null,
  ) {
    const ids = await this.fetchModelIds(name, provider)
    if (!ids) return false
    log.ok(`found ${ids.length} models for ${name}`)
    const selected = selection?.length ? intersection(ids, selection) : ids
    if (!selected.length) {
      log.warn(`no models selected for ${name}, skipping`)
      return false
    }
    log.run(`building ${selected.length} models...`)
    provider.models = Object.fromEntries(
      selected.map((id) => {
        log.ok(`  ${id}`)
        const model = provider.models?.[id] ?? {}
        if (context === undefined) return [id, model]
        if (context !== null) return [id, { ...model, limit: { ...model.limit, context } }]
        const limit = omit({ ...model.limit }, ["context"])
        return [id, isEmptyObject(limit) ? omit(model, ["limit"]) : { ...model, limit }]
      }),
    )
    this.config.providers = { ...this.config.providers, [name]: provider }
    log.ok(`updated ${name} (${selected.length} models)`)
    return true
  }

  async addProvider(name: string, provider: ProviderConfig, selection?: readonly string[], context?: number | null) {
    if (await this.syncProvider(name, provider, selection, context)) saveConfig(this.configPath, this.config)
  }

  editProvider(
    name: string,
    changes: { format?: FormatKey | undefined; baseURL?: string | undefined; apiKey?: string | undefined },
  ) {
    const provider = this.config.providers?.[name]
    if (!provider) {
      log.warn(`unknown provider: ${name}`)
      return
    }
    const { format, baseURL, apiKey } = changes
    const pkg = format && `aisdk:${SDK_FORMATS[format].package}`
    if ((!pkg || pkg === provider.package) && baseURL === undefined && apiKey === undefined) {
      log.warn(`nothing to change for ${name}`)
      return
    }
    const reset = format !== undefined && format !== formatOf(provider.package)
    const { baseURL: storedURL, apiKey: storedKey, ...settings } = provider.settings ?? {}
    if (reset && storedKey && !apiKey)
      log.warn(`cleared the stored API key for ${name}; pass --api-key to set a new one`)
    const nextURL = baseURL ?? (reset ? SDK_FORMATS[format].baseURL : storedURL)
    const nextKey = apiKey ?? (reset ? undefined : storedKey)
    if (pkg) provider.package = pkg
    provider.settings = {
      ...settings,
      ...(nextURL ? { baseURL: nextURL } : {}),
      ...(nextKey ? { apiKey: nextKey } : {}),
    }
    saveConfig(this.configPath, this.config)
    log.ok(`updated ${name}`)
  }

  async syncProviders(names: readonly string[], selection?: readonly string[], context?: number | null) {
    const known = this.providerNames()
    if (!known.length) {
      log.warn("no providers configured")
      return
    }
    const targets = [...new Set(names.length ? names : known)].flatMap((name) => {
      const provider = this.config.providers?.[name]
      if (provider) return [{ name, provider }]
      log.warn(`unknown provider: ${name}`)
      return []
    })
    if (!targets.length) return
    if (selection?.length && targets.length !== 1) throw new TypeError("--models requires exactly one provider")
    const results = await mapAsync(
      targets,
      ({ name, provider }) => this.syncProvider(name, provider, selection, context),
      { concurrency: 4 },
    )
    if (results.includes(true)) saveConfig(this.configPath, this.config)
  }

  deleteProvider(name: string) {
    const { providers } = this.config
    if (!providers?.[name]) {
      log.warn(`unknown provider: ${name}`)
      return
    }
    delete providers[name]
    log.ok(`deleted ${name}`)
    saveConfig(this.configPath, this.config)
  }

  listProviders() {
    const names = this.providerNames()
    if (!names.length) log.warn("no providers configured")
    for (const name of names) {
      const { package: pkg, models = {} } = this.config.providers?.[name] ?? {}
      log.info(`  ${name} [${parsePackage(pkg) ?? ""}] ${Object.keys(models).length} models`)
    }
  }
}
