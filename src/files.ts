import * as path from "path";
import { Git, Resolution } from "./git";
import { TodoLine } from "./parser";

// A commit's files never change, so each is only asked for once.
const cache = new Map<string, string[]>();

/** The files changed by the commits of the given lines, by full hash. */
export async function changedFiles(git: Git, lines: TodoLine[], resolved: Map<string, Resolution>): Promise<Map<string, string[]>> {
	const oids = [...new Set(lines.flatMap(line => {
		const found = line.commit && resolved.get(line.commit.text);
		return typeof found === "object" && found.parents.length < 2 ? [found.oid] : [];
	}))];
	(await git.changedFiles(oids.filter(oid => !cache.has(oid)))).forEach((files, oid) => cache.set(oid, files));
	return new Map(oids.map(oid => [oid, cache.get(oid) ?? []]));
}

/** `a.ts, b.ts, c.ts +2`, naming only the files to keep the line short. */
export function summarize(files: string[]): string {
	const shown = files.slice(0, 3).map(file => path.posix.basename(file)).join(", ");
	return files.length > 3 ? `${shown} +${files.length - 3}` : shown;
}
