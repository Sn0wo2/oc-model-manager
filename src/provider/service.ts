import { execFile } from "node:child_process"
import { homedir } from "node:os"
import { promisify } from "node:util"

import pLimit from "p-limit"
import which from "which"

import type { Config, ProviderConfig } from "../config.ts"
import { isDefaultConfigPath, loadConfig, saveConfig } from "../config.ts"
import { log } from "../log.ts"
import { discoverModels } from "./discovery.ts"
import type { DiscoveryFormat, FormatKey } from "./presets.ts"
import { descriptionOf, FORMATS, formatOf } from "./presets.ts"

type DraftOptions = {
	baseURL?: string | undefined
	apiKey?: string | undefined
	discovery?: DiscoveryFormat | undefined
}
type EditOptions = {
	format?: FormatKey | undefined
	baseURL?: string | undefined
	apiKey?: string | undefined
	discovery?: DiscoveryFormat | null | undefined
}

const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: "base" })

export class ProviderService {
	readonly config: Config
	private readonly fetched = new Map<string, { key: string; ids: string[] }>()

	readonly configPath: string
	private readonly oc: boolean

	constructor(configPath: string, options: { oc?: boolean } = {}) {
		this.configPath = configPath
		this.oc = options.oc !== false
		this.config = loadConfig(configPath)
	}

	providerNames() {
		return Object.keys(this.config.providers ?? {}).sort(collator.compare)
	}

	draftProvider(name: string, format: FormatKey, { baseURL, apiKey, discovery }: DraftOptions = {}) {
		const providers = this.config.providers
		const existing = providers && Object.hasOwn(providers, name) ? providers[name] : undefined
		const preset = FORMATS[format]
		const url = baseURL || preset.baseURL
		if (discovery && !url) throw new TypeError(`--base-url is required for ${format} discovery`)
		const settings = { ...existing?.settings, ...(url && { baseURL: url }), ...(apiKey && { apiKey }) }
		const provider: ProviderConfig = { ...existing, package: preset.package }
		if (Object.keys(settings).length) provider.settings = settings
		if (discovery) provider.discovery = { ...existing?.discovery, format: discovery }
		return provider
	}

	async fetchModelIds(name: string, provider: ProviderConfig) {
		if (provider.discovery) {
			log.info(`${name} is managed by OpenCode discovery`)
			return null
		}
		const { baseURL, apiKey } = provider.settings ?? {}
		const key = JSON.stringify([provider.package, baseURL, apiKey])
		const cached = this.fetched.get(name)
		if (cached?.key === key) return cached.ids
		const ids = await discoverModels(name, provider)
		if (ids) this.fetched.set(name, { key, ids })
		return ids
	}

	private async syncProvider(name: string, provider: ProviderConfig, selection?: readonly string[]) {
		const ids = await this.fetchModelIds(name, provider)
		if (!ids) return false
		log.ok(`found ${ids.length} models for ${name}`)
		const wanted = selection?.length ? new Set(selection) : undefined
		const selected = wanted ? ids.filter((id) => wanted.has(id)) : ids
		if (!selected.length) {
			log.warn(`no models selected for ${name}, skipping`)
			return false
		}
		log.run(`building ${selected.length} models...`)
		const existingModels = provider.models
		provider.models = Object.fromEntries(
			selected.map((id) => {
				log.ok(`  ${id}`)
				return [id, existingModels && Object.hasOwn(existingModels, id) ? (existingModels[id] ?? {}) : {}]
			}),
		)
		this.config.providers = { ...this.config.providers, [name]: provider }
		log.ok(`updated ${name} (${selected.length} models)`)
		return true
	}

	async addProvider(name: string, provider: ProviderConfig, selection?: readonly string[]) {
		if (provider.discovery) {
			if (selection?.length) throw new TypeError("--models cannot be used with discovery")
			this.config.providers = { ...this.config.providers, [name]: provider }
			this.persist()
			log.ok(`added ${name} (OpenCode will discover models)`)
			return true
		}
		if (await this.syncProvider(name, provider, selection)) {
			this.persist()
			return true
		}
		return false
	}

	editProvider(name: string, changes: EditOptions) {
		const providers = this.config.providers
		const provider = providers && Object.hasOwn(providers, name) ? providers[name] : undefined
		if (!provider) {
			log.warn(`unknown provider: ${name}`)
			return false
		}
		const { format, baseURL, apiKey, discovery } = changes
		const currentFormat = formatOf(provider.package)
		const pkg = format ? FORMATS[format].package : undefined
		const packageChanged = pkg !== undefined && pkg !== provider.package
		const formatChanged = format !== undefined && format !== currentFormat
		const selectedURL = format ? FORMATS[format].baseURL : ""
		const applyPresetURL = formatChanged && selectedURL !== ""
		if (
			!(packageChanged || applyPresetURL) &&
			baseURL === undefined &&
			apiKey === undefined &&
			discovery === undefined
		) {
			log.warn(`nothing to change for ${name}`)
			return false
		}
		const { baseURL: storedURL, apiKey: storedKey, ...settings } = provider.settings ?? {}
		const resetKey = formatChanged && packageChanged
		if (resetKey && storedKey && !apiKey)
			log.warn(`cleared the stored API key for ${name}; pass --api-key to set a new one`)
		const nextURL = baseURL ?? (applyPresetURL ? selectedURL : storedURL)
		const nextKey = apiKey ?? (resetKey ? undefined : storedKey)
		const providerFormat = format ?? currentFormat
		const presetURL = providerFormat ? FORMATS[providerFormat].baseURL : ""
		if (discovery && !(typeof nextURL === "string" && nextURL) && !presetURL)
			throw new TypeError("--discovery requires --base-url")
		if (pkg) provider.package = pkg
		const nextSettings = {
			...settings,
			...(nextURL ? { baseURL: nextURL } : {}),
			...(nextKey ? { apiKey: nextKey } : {}),
		}
		if (Object.keys(nextSettings).length) provider.settings = nextSettings
		else delete provider.settings
		if (discovery === null) delete provider.discovery
		else if (discovery !== undefined) provider.discovery = { ...provider.discovery, format: discovery }
		this.persist()
		log.ok(`updated ${name}`)
		return true
	}

	async syncProviders(names: readonly string[], selection?: readonly string[]) {
		const configured = this.config.providers
		if (!configured || !Object.keys(configured).length) {
			log.warn("no providers configured")
			return false
		}
		const targets = [...new Set(names.length ? names : Object.keys(configured).sort(collator.compare))].flatMap(
			(name) => {
				const provider = Object.hasOwn(configured, name) ? configured[name] : undefined
				if (provider) return [{ name, provider }]
				log.warn(`unknown provider: ${name}`)
				return []
			},
		)
		if (!targets.length) return false
		if (selection?.length && targets.length !== 1) throw new TypeError("--models requires exactly one provider")
		const limit = pLimit(4)
		const results = await Promise.all(
			targets.map(({ name, provider }) => limit(() => this.syncProvider(name, provider, selection))),
		)
		const synced = results.includes(true)
		if (synced) this.persist()
		return synced
	}

	deleteProvider(name: string) {
		const { providers } = this.config
		if (!providers || !Object.hasOwn(providers, name)) {
			log.warn(`unknown provider: ${name}`)
			return false
		}
		delete providers[name]
		this.persist()
		log.ok(`deleted ${name}`)
		return true
	}

	listProviders() {
		const names = this.providerNames()
		if (!names.length) log.warn("no providers configured")
		for (const name of names) {
			const { package: pkg, models = {}, discovery } = this.config.providers?.[name] ?? {}
			const managed = discovery ? " (OpenCode discovery)" : ""
			log.info(`  ${name} [${descriptionOf(pkg)}] ${Object.keys(models).length} models${managed}`)
		}
	}

	async reload() {
		if (!this.oc || !isDefaultConfigPath(this.configPath))
			throw new TypeError("OpenCode API is unavailable; use the default config path and do not pass --no-oc")
		const executable = await which("opencode", { nothrow: true })
		if (!executable) throw new TypeError("opencode CLI not found")
		try {
			await promisify(execFile)(executable, ["api", "location.reload", "--log-level", "none"], {
				cwd: homedir(),
				timeout: 20_000,
			})
		} catch (cause) {
			throw new Error("opencode api location.reload failed", { cause })
		}
		log.ok("OpenCode reloaded")
	}

	private persist() {
		saveConfig(this.configPath, this.config)
		this.fetched.clear()
	}
}
