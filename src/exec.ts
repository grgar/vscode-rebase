import * as fs from "fs/promises";
import * as path from "path";
import { TodoLine } from "./parser";

const lockfiles = [["bun.lock", "bun"], ["bun.lockb", "bun"], ["pnpm-lock.yaml", "pnpm"], ["yarn.lock", "yarn"]];

/** Commands the project defines: package.json scripts and Makefile targets. */
export async function projectCommands(root: string): Promise<string[]> {
	const read = (name: string) => fs.readFile(path.join(root, name), "utf8").catch(() => undefined);
	const commands: string[] = [];

	const manifest = await read("package.json");
	if (manifest) {
		let manager = "npm";
		for (const [lockfile, name] of lockfiles) {
			if (await read(lockfile) !== undefined) {
				manager = name;
				break;
			}
		}
		try {
			// A name with a space or shell characters would not run as written.
			commands.push(...Object.keys(JSON.parse(manifest).scripts ?? {})
				.filter(script => /^[\w.:-]+$/.test(script))
				.map(script => `${manager} run ${script}`));
		} catch {
			// Not valid JSON, so there are no scripts to offer.
		}
	}

	for (const match of (await read("Makefile"))?.matchAll(/^([A-Za-z0-9][\w.-]*)\s*:(?!:?=)/gm) ?? []) {
		commands.push(`make ${match[1]}`);
	}
	return [...new Set(commands)];
}

/**
 * The lines of the list with `exec` after every commit, or undefined if there are none. Commits melded
 * together count as one, as with `git rebase --exec`.
 */
export function addExec(lines: TodoLine[], command: string): string[] | undefined {
	// Comments, blank lines and dropped commits don't separate a commit from its fixups.
	const commands = lines.filter(line => line.command && line.command !== "drop");
	const ends = new Set(commands.filter((line, index) => {
		const next = commands[index + 1];
		return ["pick", "reword", "edit", "squash", "fixup", "merge"].includes(line.command!)
			&& next?.command !== "squash" && next?.command !== "fixup"
			&& !(next?.command === "exec" && next.text.trim().slice(next.word!.text.length).trim() === command);
	}));
	return ends.size ? lines.flatMap(line => ends.has(line) ? [line.text, `exec ${command}`] : [line.text]) : undefined;
}
