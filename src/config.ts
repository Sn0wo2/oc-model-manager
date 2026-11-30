import { existsSync, readFileSync } from "node:fs"
import { homedir } from "node:os"
import { join } from "node:path"
import { writeFileSync } from "atomically"
import { isEqual, isPlainObject } from "es-toolkit/predicate"
import { applyEdits, modify, type ParseError, parse, printParseErrorCode } from "jsonc-parser"
import { z } from "zod"
import { log } from "./utils/log.ts"

const providerSchema = z.looseObject({
  package: z.string().optional(),
  settings: z.record(z.string(), z.unknown()).optional(),
  models: z
    .record(z.string(), z.looseObject({ limit: z.looseObject({ context: z.number().optional() }).optional() }))
    .optional(),
})
const configSchema = z.looseObject({ providers: z.record(z.string(), providerSchema).optional() })

export type ProviderConfig = z.infer<typeof providerSchema>

export function defaultConfigPath() {
  const { OPENCODE_CONFIG_DIR, XDG_CONFIG_HOME } = process.env
  const directory =
    OPENCODE_CONFIG_DIR?.trim() || join(XDG_CONFIG_HOME?.trim() || join(homedir(), ".config"), "opencode")
  const jsonc = join(directory, "opencode.jsonc")
  const json = join(directory, "opencode.json")
  return existsSync(json) && !existsSync(jsonc) ? json : jsonc
}

function parseConfig(text: string, source: string): Record<string, unknown> {
  const errors: ParseError[] = []
  const config: unknown = parse(text, errors, { allowTrailingComma: true })
  const [error] = errors
  if (error)
    throw new SyntaxError(
      `${source}: JSONC syntax error near offset ${error.offset} (${printParseErrorCode(error.error)})`,
    )
  if (!isPlainObject(config)) throw new TypeError(`${source} must be an object`)
  return config
}

export function loadConfig(configPath: string) {
  const parsed = configSchema.safeParse(
    existsSync(configPath) ? parseConfig(readFileSync(configPath, "utf8"), configPath) : {},
  )
  if (!parsed.success) throw new SyntaxError(`${configPath}: ${z.prettifyError(parsed.error)}`)
  return parsed.data
}

export function saveConfig(configPath: string, config: Record<string, unknown>) {
  let text = existsSync(configPath) ? readFileSync(configPath, "utf8") : "{}\n"
  const previous = parseConfig(text, configPath)
  for (const key of new Set([...Object.keys(previous), ...Object.keys(config)])) {
    if (isEqual(previous[key], config[key])) continue
    text = applyEdits(
      text,
      modify(text, [key], config[key], { formattingOptions: { insertSpaces: true, tabSize: 2, eol: "\n" } }),
    )
  }
  writeFileSync(configPath, text, { encoding: "utf8", mode: 0o600 })
  log.ok(`saved to ${configPath}`)
}
