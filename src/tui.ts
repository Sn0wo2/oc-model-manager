import { styleText } from "node:util"

import { checkbox, confirm, input, password, select } from "@inquirer/prompts"

import { log } from "./log.ts"
import { descriptionOf, FORMAT_KEYS, FORMATS, type Format, formatOf } from "./provider/presets.ts"
import type { ProviderService } from "./provider/service.ts"

const theme = {
  style: {
    keysHelpTip: (keys: [string, string][]) =>
      [...keys, ["esc", "back"] as const]
        .map(([key, action]) => `${styleText("bold", key)} ${styleText("dim", action)}`)
        .join(styleText("dim", " • ")),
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
  const selection = await pick(`select models for ${name}`, ids)
  if (!selection) return
  if (!selection.length) {
    log.warn("no models selected, aborting")
    return
  }
  return selection
}

async function addProvider(service: ProviderService) {
  const format = await choose("select API format", FORMAT_CHOICES)
  if (!format) return
  const name = (await input({ message: "provider name:" })).trim()
  if (!name) {
    log.warn("no name given, aborting")
    return
  }
  const preset: Format = FORMATS[format]
  const defaultURL = preset.baseURL
  const baseURL = (await input({ message: `baseURL${defaultURL ? "" : " (optional)"}:`, default: defaultURL })).trim()
  const apiKey = (await password({ message: "apiKey (optional):", mask: "*", toggleMask: false })).trim()
  const discovery = preset.discovery
  if (discovery) {
    const useDiscovery = await escapable((context) =>
      confirm({ message: "let OpenCode discover models?", default: false }, context),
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
  const selected = await pick("select providers to sync", names)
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
  const name = await selectProvider(service, "select provider to delete")
  if (name) service.deleteProvider(name)
}

async function editProvider(service: ProviderService) {
  const name = await selectProvider(service, "select provider")
  if (!name) return
  const provider = service.config.providers?.[name]
  if (!provider) return
  const format = await choose(
    `select API format (current: ${descriptionOf(provider.package)})`,
    FORMAT_CHOICES,
    formatOf(provider.package),
  )
  const { baseURL } = provider.settings ?? {}
  const current = typeof baseURL === "string" && baseURL ? ` [${baseURL}]` : ""
  const nextURL = (await input({ message: `baseURL${current} (blank keeps current; - clears):` })).trim()
  const nextKey = (
    await password({
      message: "apiKey (blank keeps current unless format changes; - clears):",
      mask: "*",
      toggleMask: false,
    })
  ).trim()
  service.editProvider(name, {
    format,
    baseURL: nextURL === "-" ? "" : nextURL || undefined,
    apiKey: nextKey === "-" ? "" : nextKey || undefined,
  })
}

type Action = (service: ProviderService) => void | Promise<void>

const ACTIONS: { name: string; value: Action | undefined }[] = [
  { name: "add provider", value: addProvider },
  { name: "sync providers", value: syncProviders },
  { name: "remove provider", value: removeProvider },
  { name: "list providers", value: (service) => service.listProviders() },
  { name: "edit provider", value: editProvider },
  { name: "show OpenCode status", value: (service) => service.status() },
  { name: "reload OpenCode", value: (service) => service.reload() },
  { name: "exit", value: undefined },
]

export async function runTui(service: ProviderService) {
  if (!process.stdin.isTTY) throw new Error("interactive terminal required")
  while (true) {
    log.header("opencode config manager")
    try {
      const action = await choose("select action", ACTIONS, syncProviders)
      if (!action) break
      await action(service)
    } catch (error) {
      if (error instanceof Error && error.name === "ExitPromptError") return
      log.error(error instanceof Error ? error.message : String(error))
    }
  }
}
