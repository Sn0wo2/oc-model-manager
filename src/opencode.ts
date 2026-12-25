import { execFile } from "node:child_process"
import { homedir } from "node:os"
import { promisify } from "node:util"

import which from "which"
import { z } from "zod"

const providerListSchema = z.object({
	data: z.array(
		z.object({
			id: z.string(),
			activation: z.string().optional(),
		}),
	),
})
const modelListSchema = z.object({
	data: z.array(z.object({ providerID: z.string() })),
})

export class OpenCodeApi {
	private readonly executable = which.sync("opencode", { nothrow: true })

	get available() {
		return Boolean(this.executable)
	}

	private async invoke(operation: string, args: readonly string[], maxBuffer: number) {
		if (!this.executable) throw new TypeError("opencode CLI not found")
		try {
			const { stdout } = await promisify(execFile)(
				this.executable,
				["api", operation, "--log-level", "none", ...args],
				{ cwd: homedir(), timeout: 20_000, maxBuffer },
			)
			return stdout
		} catch (cause) {
			throw new Error(`opencode api ${operation} failed`, { cause })
		}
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

	async providers() {
		return (await this.call("provider.list", providerListSchema)).data
	}

	async models() {
		return (await this.call("model.list", modelListSchema, ["--param", "types=chat"])).data
	}

	async reload() {
		await this.invoke("location.reload", [], 1024 * 1024)
	}
}
