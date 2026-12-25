import { styleText } from "node:util"

export const log = {
	ok: (message: string) => console.log(`${styleText("green", "[+]")} ${message}`),
	error: (message: string) => console.log(`${styleText("red", "[x]")} ${message}`),
	warn: (message: string) => console.log(`${styleText("yellow", "[!]")} ${message}`),
	info: (message: string) => console.log(`${styleText("cyan", "[i]")} ${message}`),
	run: (message: string) => console.log(`${styleText("cyan", "[>]")} ${message}`),
}
