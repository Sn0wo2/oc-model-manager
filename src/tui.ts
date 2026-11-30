import { parseArgs, styleText } from "node:util"
import { checkbox, input, password, select } from "@inquirer/prompts"
import { defaultConfigPath } from "./config.ts"
import { FORMAT_KEYS, formatOf, parsePackage, SDK_FORMATS } from "./provider/formats.ts"
import { ModelSync } from "./provider/sync.ts"
import { log } from "./utils/log.ts"

const theme = {
  style: {
    keysHelpTip: (keys: [string, string][]) =>
      [...keys, ["esc", "back"] as const]
        .map(([key, action]) => `${styleText("bold", key)} ${styleText("dim", action)}`)
        .join(styleText("dim", " • ")),
  },
}
const FORMAT_CHOICES = FORMAT_KEYS.map((value) => {
  return { name: SDK_FORMATS[value].description, value }
})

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
    select<T>({ message, choices, theme, ...(value !== undefined && { default: value }) }, context),
  )
}

async function pick(message: string, values: readonly string[]) {
  const choices = values.map((value) => {
    return { value, checked: true }
  })
  return (await escapable((context) => checkbox({ message, choices, theme }, context))) ?? []
}

async function selectProvider(sync: ModelSync, message: string) {
  const names = sync.providerNames()
  if (!names.length) {
    log.warn("no providers configured")
    return
  }
  return await choose(message, names)
}

async function pickModels(sync: ModelSync, name: string, provider = sync.config.providers?.[name]) {
  const ids = provider && (await sync.fetchModelIds(name, provider))
  if (!ids) return
  const selection = await pick(`select models for ${name}`, ids)
  if (!selection.length) {
    log.warn("no models selected, aborting")
    return
  }
  return selection
}

async function promptContext() {
  const context = (
    await input({
      message: "context for all selected models (tokens; blank leaves unchanged; - deletes):",
      validate: (value) =>
        !value.trim() ||
        value.trim() === "-" ||
        (Number.isSafeInteger(Number(value)) && Number(value) > 0) ||
        "Enter a positive integer, - to delete, or leave blank",
    })
  ).trim()
  return context === "-" ? null : context ? Number(context) : undefined
}

async function addProvider(sync: ModelSync) {
  const format = await choose("select API format", FORMAT_CHOICES)
  if (!format) return
  const name = (await input({ message: "provider name:" })).trim()
  if (!name) {
    log.warn("no name given, aborting")
    return
  }
  const defaultURL = SDK_FORMATS[format].baseURL
  const baseURL = (await input({ message: `baseURL${defaultURL ? "" : " (optional)"}:`, default: defaultURL })).trim()
  const apiKey = (await password({ message: "apiKey (optional):", mask: "*", toggleMask: false })).trim()
  const provider = sync.draftProvider(name, format, { baseURL, apiKey })
  const selection = await pickModels(sync, name, provider)
  if (selection) await sync.addProvider(name, provider, selection, await promptContext())
}

async function syncProviders(sync: ModelSync) {
  const names = sync.providerNames()
  if (!names.length) {
    log.warn("no providers configured")
    return
  }
  const selected = await pick("select providers to sync", names)
  const [first] = selected
  if (first === undefined) {
    log.warn("no providers selected")
    return
  }
  const selection = selected.length === 1 ? await pickModels(sync, first) : []
  if (selection) await sync.syncProviders(selected, selection, await promptContext())
}

async function removeProvider(sync: ModelSync) {
  const name = await selectProvider(sync, "select provider to delete")
  if (name) sync.deleteProvider(name)
}

async function editProvider(sync: ModelSync) {
  const name = await selectProvider(sync, "select provider")
  if (!name) return
  const provider = sync.config.providers?.[name]
  if (!provider) return
  const format = await choose(
    `select API format (current: ${parsePackage(provider.package) ?? "unknown"})`,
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
  sync.editProvider(name, {
    format,
    baseURL: nextURL === "-" ? "" : nextURL || undefined,
    apiKey: nextKey === "-" ? "" : nextKey || undefined,
  })
}

const ACTIONS = [
  { name: "add provider", value: addProvider },
  { name: "sync providers", value: syncProviders },
  { name: "remove provider", value: removeProvider },
  { name: "list providers", value: (sync: ModelSync) => sync.listProviders() },
  { name: "edit provider", value: editProvider },
  { name: "exit", value: undefined },
]

try {
  const { values: flags } = parseArgs({ options: { config: { type: "string" } } })
  const configPath = flags.config || defaultConfigPath()
  if (!process.stdin.isTTY) throw new Error("interactive terminal required")
  while (true) {
    log.header("opencode config manager")
    const action = await choose("select action", ACTIONS, syncProviders)
    if (!action) break
    await action(new ModelSync(configPath))
  }
} catch (error) {
  if (error instanceof Error && error.name === "ExitPromptError") process.exit(0)
  log.error(error instanceof Error ? error.message : String(error))
  process.exit(1)
}
