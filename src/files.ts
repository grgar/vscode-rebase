import * as path from "path";
import * as vscode from "vscode";
import { Git, Resolution } from "./git";
import { TodoLine } from "./parser";
import { readTodo } from "./todo";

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

export function registerChangedFiles(selector: vscode.DocumentSelector): vscode.Disposable[] {
	const changed = new vscode.EventEmitter<void>();
	return [
		changed,
		vscode.workspace.onDidChangeConfiguration(event => {
			if (event.affectsConfiguration("rebase.showChangedFiles")) {
				changed.fire();
			}
		}),
		vscode.workspace.onDidGrantWorkspaceTrust(() => changed.fire()),
		vscode.languages.registerInlayHintsProvider(selector, {
			onDidChangeInlayHints: changed.event,
			async provideInlayHints(document, range) {
				if (!vscode.workspace.getConfiguration("rebase", document.uri).get("showChangedFiles", true)) {
					return [];
				}
				const todo = await readTodo(document);
				if (!todo.git) {
					return [];
				}
				const lines = todo.lines.slice(range.start.line, range.end.line + 1).filter(line => line.commit);
				try {
					const resolved = await todo.git.resolve(lines.map(line => line.commit!.text));
					const files = await changedFiles(todo.git, lines, resolved);
					return lines.flatMap(line => {
						const found = resolved.get(line.commit!.text);
						const names = typeof found === "object" ? files.get(found.oid) : undefined;
						if (!names?.length) {
							return [];
						}
						const hint = new vscode.InlayHint(document.lineAt(line.index).range.end, `· ${summarize(names)}`);
						hint.paddingLeft = true;
						hint.tooltip = names.join("\n");
						return [hint];
					});
				} catch (error) {
					console.warn("rebase: git failed", error);
					return [];
				}
			},
		}),
	];
}
