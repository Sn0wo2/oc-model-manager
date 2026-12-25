import { existsSync, readFileSync } from "node:fs"
import { homedir } from "node:os"
import { join, resolve } from "node:path"
import { isDeepStrictEqual } from "node:util"

import { writeFileSync } from "atomically"
import { applyEdits, modify, type ParseError, parse, printParseErrorCode } from "jsonc-parser"
import { z } from "zod"

import { log } from "./log.ts"

const providerSchema = z.looseObject({
  package: z.string().optional(),
  settings: z.record(z.string(), z.unknown()).optional(),
  models: z.record(z.string(), z.looseObject({})).optional(),
  discovery: z
    .looseObject({
      format: z.string(),
      path: z.string().optional(),
    })
    .optional(),
})
const configSchema = z.looseObject({ providers: z.record(z.string(), providerSchema).optional() })

export type Config = z.infer<typeof configSchema>
export type ProviderConfig = z.infer<typeof providerSchema>

export function defaultConfigPath() {
  const { OPENCODE_CONFIG_DIR, XDG_CONFIG_HOME } = process.env
  const directory =
    OPENCODE_CONFIG_DIR?.trim() || join(XDG_CONFIG_HOME?.trim() || join(homedir(), ".config"), "opencode")
  const jsonc = join(directory, "opencode.jsonc")
  const json = join(directory, "opencode.json")
  return existsSync(json) && !existsSync(jsonc) ? json : jsonc
}

export function isDefaultConfigPath(configPath: string) {
  const normalize = (value: string) => {
    const path = resolve(value)
    return process.platform === "win32" ? path.toLowerCase() : path
  }
  return normalize(configPath) === normalize(defaultConfigPath())
}

function parseConfig(text: string, source: string): Record<string, unknown> {
  const errors: ParseError[] = []
  const config: unknown = parse(text, errors, { allowTrailingComma: true })
  const [error] = errors
  if (error)
    throw new SyntaxError(
      `${source}: JSONC syntax error near offset ${error.offset} (${printParseErrorCode(error.error)})`,
    )
  if (typeof config !== "object" || config === null || Array.isArray(config))
    throw new TypeError(`${source} must be an object`)
  return config as Record<string, unknown>
}

export function loadConfig(configPath: string): Config {
  let text: string
  try {
    text = readFileSync(configPath, "utf8")
  } catch (error) {
    if (error instanceof Error && "code" in error && error.code === "ENOENT") return {}
    throw error
  }
  const parsed = configSchema.safeParse(parseConfig(text, configPath))
  if (!parsed.success) throw new SyntaxError(`${configPath}: ${z.prettifyError(parsed.error)}`)
  return parsed.data
}

export function saveConfig(configPath: string, config: Config) {
  let text = "{}\n"
  try {
    text = readFileSync(configPath, "utf8")
  } catch (error) {
    if (!(error instanceof Error && "code" in error && error.code === "ENOENT")) throw error
  }
  const previous = parseConfig(text, configPath)
  for (const key of new Set([...Object.keys(previous), ...Object.keys(config)])) {
    if (isDeepStrictEqual(previous[key], config[key])) continue
    text = applyEdits(
      text,
      modify(text, [key], config[key], { formattingOptions: { insertSpaces: true, tabSize: 2, eol: "\n" } }),
    )
  }
  writeFileSync(configPath, text, { encoding: "utf8", mode: 0o600 })
  log.ok(`saved to ${configPath}`)
}
