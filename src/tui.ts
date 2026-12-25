import { styleText } from "node:util"

import { checkbox, confirm, input, password, select } from "@inquirer/prompts"

import { log } from "./log.ts"
import { descriptionOf, FORMAT_KEYS, FORMATS, type Format, formatOf } from "./provider/presets.ts"
import type { ProviderService } from "./provider/service.ts"

const theme = {
	prefix: { idle: styleText("cyan", "[>]"), done: styleText("green", "[+]") },
	icon: { cursor: ">", checked: styleText("cyan", "[x]"), unchecked: "[ ]" },
	indexMode: "number" as const,
	style: {
		keysHelpTip: (keys: [string, string][]) =>
			[...keys, ["esc", "back"] as const]
				.map(([key, action]) => `${styleText("cyan", key)} ${styleText("dim", action)}`)
				.join(styleText("dim", (process.stdout.columns || 80) < 40 ? "  " : "  /  ")),
	},
}
const FORMAT_CHOICES = FORMAT_KEYS.map((value) => ({ name: FORMATS[value].description, value }))

async function escapable<T>(prompt: (context: { signal: AbortSignal }) => Promise<T>) {
	const controller = new AbortController()
	const onKeypress = (_input: string, key: { name?: string }) => {
		if (key.name === "escape") controller.abort()
	}
	process.stdin.on("keypress", onKeypress)
	try {
		return await prompt({ signal: controller.signal })
	} catch (error) {
		if (controller.signal.aborted) return
		throw error
	} finally {
		process.stdin.off("keypress", onKeypress)
	}
}

function choose<T>(message: string, choices: readonly (T | { name: string; value: T })[], value?: T) {
	return escapable((context) =>
		select({ message, choices, theme, ...(value !== undefined && { default: value }) }, context),
	)
}

function pick(message: string, values: readonly string[]) {
	const choices = values.map((value) => ({ value, checked: true }))
	return escapable((context) => checkbox({ message, choices, theme }, context))
}

async function selectProvider(service: ProviderService, message: string) {
	const names = service.providerNames()
	if (!names.length) {
		log.warn("no providers configured")
		return
	}
	return await choose(message, names)
}

async function pickModels(service: ProviderService, name: string, provider = service.config.providers?.[name]) {
	const ids = provider && (await service.fetchModelIds(name, provider))
	if (!ids) return
	const selection = await pick(`Select models for ${name}`, ids)
	if (!selection) return
	if (!selection.length) {
		log.warn("no models selected, aborting")
		return
	}
	return selection
}

async function addProvider(service: ProviderService) {
	const format = await choose("Select API format", FORMAT_CHOICES)
	if (!format) return
	const name = (await escapable((context) => input({ theme, message: "Provider name" }, context)))?.trim()
	if (name === undefined) return
	if (!name) {
		log.warn("no name given, aborting")
		return
	}
	const preset: Format = FORMATS[format]
	const defaultURL = preset.baseURL
	const baseURL = (
		await escapable((context) =>
			input({ theme, message: defaultURL ? "Base URL" : "Base URL (optional)", default: defaultURL }, context),
		)
	)?.trim()
	if (baseURL === undefined) return
	const apiKey = (
		await escapable((context) =>
			password({ theme, message: "API key (optional)", mask: "*", toggleMask: false }, context),
		)
	)?.trim()
	if (apiKey === undefined) return
	const discovery = preset.discovery
	if (discovery) {
		const useDiscovery = await escapable((context) =>
			confirm({ theme, message: "Let OpenCode discover models?", default: false }, context),
		)
		if (useDiscovery === undefined) return
		if (useDiscovery) {
			await service.addProvider(name, service.draftProvider(name, format, { baseURL, apiKey, discovery }))
			return
		}
	}
	const draft = service.draftProvider(name, format, { baseURL, apiKey })
	const selection = await pickModels(service, name, draft)
	if (selection) await service.addProvider(name, draft, selection)
}

async function syncProviders(service: ProviderService) {
	const names = service.providerNames()
	if (!names.length) {
		log.warn("no providers configured")
		return
	}
	const selected = await pick("Select providers to sync", names)
	if (!selected) return
	const [first] = selected
	if (first === undefined) {
		log.warn("no providers selected")
		return
	}
	if (selected.length === 1) {
		const selection = await pickModels(service, first)
		if (!selection) return
		await service.syncProviders(selected, selection)
		return
	}
	await service.syncProviders(selected)
}

async function removeProvider(service: ProviderService) {
	const name = await selectProvider(service, "Select provider to delete")
	if (name) service.deleteProvider(name)
}

async function editProvider(service: ProviderService) {
	const name = await selectProvider(service, "Select provider")
	if (!name) return
	const provider = service.config.providers?.[name]
	if (!provider) return
	const format = await choose(
		`Select API format (current: ${descriptionOf(provider.package)})`,
		FORMAT_CHOICES,
		formatOf(provider.package),
	)
	if (!format) return
	const { baseURL } = provider.settings ?? {}
	const current = typeof baseURL === "string" && baseURL ? ` [${baseURL}]` : ""
	const nextURL = (
		await escapable((context) =>
			input({ theme, message: `Base URL${current} (blank keeps current, - clears)` }, context),
		)
	)?.trim()
	if (nextURL === undefined) return
	const nextKey = (
		await escapable((context) =>
			password(
				{
					theme,
					message: "API key (blank keeps current unless format changes, - clears)",
					mask: "*",
					toggleMask: false,
				},
				context,
			),
		)
	)?.trim()
	if (nextKey === undefined) return
	service.editProvider(name, {
		format,
		baseURL: nextURL === "-" ? "" : nextURL || undefined,
		apiKey: nextKey === "-" ? "" : nextKey || undefined,
	})
}

type Action = (service: ProviderService) => void | Promise<void>

const ACTIONS: { name: string; value: Action | undefined }[] = [
	{ name: "Sync providers", value: syncProviders },
	{ name: "List providers", value: (service) => service.listProviders() },
	{ name: "Add provider", value: addProvider },
	{ name: "Edit provider", value: editProvider },
	{ name: "Remove provider", value: removeProvider },
	{ name: "Reload OpenCode", value: (service) => service.reload() },
	{ name: "Exit", value: undefined },
]

export async function runTui(service: ProviderService) {
	if (!process.stdin.isTTY) throw new Error("interactive terminal required")
	while (true) {
		const providers = Object.values(service.config.providers ?? {})
		const models = providers.reduce((sum, provider) => sum + Object.keys(provider.models ?? {}).length, 0)
		const width = Math.min(process.stdout.columns || 60, 66)
		const label =
			width < 36
				? ` P ${providers.length} / M ${models} `
				: ` Providers ${providers.length}  /  Models ${models} `
		console.log("\n" + styleText("dim", "+--" + label + "-".repeat(Math.max(0, width - label.length - 5)) + "+"))
		try {
			const action = await choose("Main menu", ACTIONS, syncProviders)
			if (!action) break
			await action(service)
		} catch (error) {
			if (error instanceof Error && error.name === "ExitPromptError") return
			log.error(error instanceof Error ? error.message : String(error))
		}
	}
}
