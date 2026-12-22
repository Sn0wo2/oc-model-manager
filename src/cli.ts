import { resolve } from "node:path"

import { Command, InvalidArgumentError, Option } from "commander"

import { defaultConfigPath } from "./config.ts"
import { log } from "./log.ts"
import {
  DISCOVERY_FORMATS,
  type DiscoveryFormat,
  FORMAT_KEYS,
  type FormatKey,
  isDiscoveryFormat,
  isFormatKey,
} from "./provider/presets.ts"
import { createProviderService } from "./provider/service.ts"

type GlobalOptions = { config: string; oc: boolean }
type AddOptions = {
  format: string
  baseUrl?: string | undefined
  apiKey?: string | undefined
  models?: string | undefined
  discovery?: DiscoveryFormat | undefined
}
type EditOptions = {
  format?: string | undefined
  baseUrl?: string | undefined
  apiKey?: string | undefined
  discovery?: string | undefined
}
type SyncOptions = { models?: string | undefined }

const formatOption = () => new Option("-f, --format <format>", "API format").choices(FORMAT_KEYS)
const discoveryOption = () =>
  new Option("--discovery <format>", "let OpenCode discover models").choices(DISCOVERY_FORMATS)

function parseFormat(value: string): FormatKey {
  if (!isFormatKey(value)) throw new InvalidArgumentError(`unknown format: ${value}`)
  return value
}

function parseDiscovery(value: string): DiscoveryFormat {
  if (!isDiscoveryFormat(value)) throw new InvalidArgumentError(`unknown discovery format: ${value}`)
  return value
}

function parseList(value: string | undefined) {
  return value
    ?.split(",")
    .map((entry) => entry.trim())
    .filter(Boolean)
}

function service(command: Command) {
  const { config, oc } = command.optsWithGlobals<GlobalOptions>()
  return createProviderService(resolve(config), { oc })
}

const program = new Command()
  .name("oc-model-manager")
  .description("Manage OpenCode providers and model lists")
  .option("--config <path>", "config file", defaultConfigPath())
  .option("--no-oc", "do not use the OpenCode API")
  .showHelpAfterError()
  .action(() => program.help())

program
  .command("add <name>")
  .description("add a provider from an API endpoint (all discovered models by default)")
  .addOption(formatOption().makeOptionMandatory())
  .option("-b, --base-url <url>", "API base URL")
  .option("-k, --api-key <key>", "API key")
  .option("-m, --models <ids>", "comma-separated model IDs")
  .addOption(discoveryOption())
  .action(async (name: string, options: AddOptions) => {
    const models = parseList(options.models)
    if (options.discovery && models?.length) throw new TypeError("--discovery cannot be combined with --models")
    const svc = service(program)
    const provider = svc.draftProvider(name, parseFormat(options.format), {
      baseURL: options.baseUrl,
      apiKey: options.apiKey,
      discovery: options.discovery,
    })
    if (!(await svc.addProvider(name, provider, models))) process.exitCode = 1
  })

program
  .command("edit <name>")
  .description("update provider settings without changing models (empty value clears a setting)")
  .addOption(new Option("-f, --format <format>", "API format").choices(FORMAT_KEYS))
  .option("-b, --base-url <url>", "API base URL (empty clears)")
  .option("-k, --api-key <key>", "API key (empty clears)")
  .option("--discovery <format>", `OpenCode discovery format (empty clears; ${DISCOVERY_FORMATS.join(", ")})`)
  .action((name: string, options: EditOptions) => {
    const discovery =
      options.discovery === undefined ? undefined : options.discovery === "" ? null : parseDiscovery(options.discovery)
    const ok = service(program).editProvider(name, {
      format: options.format === undefined ? undefined : parseFormat(options.format),
      baseURL: options.baseUrl,
      apiKey: options.apiKey,
      discovery,
    })
    if (!ok) process.exitCode = 1
  })

program
  .command("sync [names...]")
  .description("re-sync API model lists (all providers when no name given)")
  .option("-m, --models <ids>", "comma-separated model IDs (one provider)")
  .action(async (names: string[], options: SyncOptions) => {
    if (!(await service(program).syncProviders(names, parseList(options.models)))) process.exitCode = 1
  })

program
  .command("remove <name>")
  .description("remove a provider from the config")
  .action((name: string) => {
    if (!service(program).deleteProvider(name)) process.exitCode = 1
  })

program
  .command("list")
  .description("list configured providers")
  .action(() => {
    service(program).listProviders()
  })

program
  .command("status")
  .description("show providers and models loaded by OpenCode")
  .action(async () => {
    await service(program).status()
  })

program
  .command("reload")
  .description("reload OpenCode's configuration (run after changes)")
  .action(async () => {
    await service(program).reload()
  })

program
  .command("tui")
  .description("start the interactive manager")
  .action(async () => {
    const { runTui } = await import("./tui.ts")
    await runTui(service(program))
  })

try {
  await program.parseAsync()
} catch (error) {
  log.error(error instanceof Error ? error.message : String(error))
  process.exit(1)
}
