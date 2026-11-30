import { parseArgs } from "node:util"
import { defaultConfigPath } from "./config.ts"
import { FORMAT_KEYS } from "./provider/formats.ts"
import { ModelSync } from "./provider/sync.ts"
import { log } from "./utils/log.ts"

try {
  const {
    values: flags,
    positionals: [command, ...names],
  } = parseArgs({
    allowPositionals: true,
    options: {
      help: { type: "boolean", short: "h" },
      config: { type: "string" },
      format: { type: "string" },
      "base-url": { type: "string" },
      "api-key": { type: "string" },
      models: { type: "string" },
      context: { type: "string" },
    },
  })
  const configPath = flags.config || defaultConfigPath()
  const [name] = names
  const models = flags.models
    ?.split(",")
    .map((model) => model.trim())
    .filter(Boolean)
  const parseFormat = () => {
    if (flags.format === undefined) return
    const format = FORMAT_KEYS.find((key) => key === flags.format)
    if (!format) throw new TypeError(`unknown --format: ${flags.format} (valid: ${FORMAT_KEYS.join(", ")})`)
    return format
  }
  const parseContext = () => {
    if (flags.context === undefined) return
    const context = Number(flags.context)
    if (!Number.isSafeInteger(context) || context < 1) throw new TypeError("--context must be a positive integer")
    return context
  }
  switch (flags.help || !command ? undefined : command) {
    case undefined:
      console.log(`Usage: bun run cli <command> [options]

  add <name> --format <key> [--base-url <url>] [--api-key <key>] [--models <a,b,...>] [--context <tokens>]
      add a provider from an API endpoint (all discovered models by default)
  edit <name> [--format <key>] [--base-url <url>] [--api-key <key>]
      update provider settings without changing models (empty value clears a setting)
  sync [<name>...] [--models <a,b,...>] [--context <tokens>]
      re-sync API model lists (all providers when no name given)
      --context applies to all selected models
  remove <name>
      remove a provider from the config
  list
      list configured providers

Options:
  --config <path>   config file (default: ${defaultConfigPath()})
  --help, -h        show this help`)
      break
    case "add": {
      if (!name) throw new TypeError("add requires a provider name")
      const format = parseFormat()
      if (!format) throw new TypeError(`add requires --format (${FORMAT_KEYS.join(", ")})`)
      const sync = new ModelSync(configPath)
      const provider = sync.draftProvider(name, format, { baseURL: flags["base-url"], apiKey: flags["api-key"] })
      await sync.addProvider(name, provider, models, parseContext())
      break
    }
    case "edit":
      if (!name) throw new TypeError("edit requires a provider name")
      new ModelSync(configPath).editProvider(name, {
        format: parseFormat(),
        baseURL: flags["base-url"],
        apiKey: flags["api-key"],
      })
      break
    case "sync":
      await new ModelSync(configPath).syncProviders(names, models, parseContext())
      break
    case "remove":
      if (!name) throw new TypeError("remove requires a provider name")
      new ModelSync(configPath).deleteProvider(name)
      break
    case "list":
      new ModelSync(configPath).listProviders()
      break
    default:
      throw new TypeError(`unknown command: ${command}`)
  }
} catch (error) {
  log.error(error instanceof Error ? error.message : String(error))
  process.exit(1)
}
