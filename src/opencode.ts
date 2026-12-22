import { homedir } from "node:os"

import { z } from "zod"

const providerInfoSchema = z.object({
  id: z.string(),
  activation: z.string().optional(),
})
const providerListSchema = z.object({ data: z.array(providerInfoSchema) })
const modelInfoSchema = z.object({ providerID: z.string() })
const modelListSchema = z.object({ data: z.array(modelInfoSchema) })

export type OpenCodeProvider = z.infer<typeof providerInfoSchema>
export type OpenCodeModel = z.infer<typeof modelInfoSchema>

export class OpenCodeApi {
  private readonly executable = Bun.which("opencode")

  get available() {
    return Boolean(this.executable)
  }

  private async invoke(operation: string, args: readonly string[], maxBuffer: number) {
    if (!this.executable) throw new TypeError("opencode CLI not found")
    const proc = Bun.spawn({
      cmd: [this.executable, "api", operation, "--log-level", "none", ...args],
      cwd: homedir(),
      stdout: "pipe",
      stderr: "pipe",
      timeout: 20_000,
      maxBuffer,
    })
    const [stdout, , exitCode] = await Promise.all([
      new Response(proc.stdout).text(),
      new Response(proc.stderr).text(),
      proc.exited,
    ])
    if (exitCode !== 0) throw new Error(`opencode api ${operation} failed (exit ${exitCode})`)
    return stdout
  }

  private async call<T>(operation: string, schema: z.ZodType<T>, args: readonly string[] = []): Promise<T> {
    const stdout = await this.invoke(operation, args, 16 * 1024 * 1024)
    let body: unknown
    try {
      body = JSON.parse(stdout)
    } catch (error) {
      throw new SyntaxError(`opencode api ${operation} returned invalid JSON`, { cause: error })
    }
    const parsed = schema.safeParse(body)
    if (!parsed.success) throw new SyntaxError(`opencode api ${operation} returned an unexpected response`)
    return parsed.data
  }

  private async run(operation: string): Promise<void> {
    await this.invoke(operation, [], 1024 * 1024)
  }

  async providers(): Promise<OpenCodeProvider[]> {
    return (await this.call("provider.list", providerListSchema)).data
  }

  async models(): Promise<OpenCodeModel[]> {
    return (await this.call("model.list", modelListSchema, ["--param", "types=chat"])).data
  }

  async reload(): Promise<void> {
    await this.run("location.reload")
  }
}
