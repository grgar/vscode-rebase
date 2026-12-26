import * as vscode from "vscode";
import { changedFiles, summarize } from "./files";
import { decorations, updatedRefs } from "./refs";
import { readTodo } from "./todo";

/** Refs past this many are counted, so a commit with many doesn't push its line off the screen. */
const shownRefs = 3;

/** What is shown at the end of each commit's line: the refs pointing at it, then the files it changes. */
export function registerHints(selector: vscode.DocumentSelector): vscode.Disposable[] {
	const changed = new vscode.EventEmitter<void>();
	return [
		changed,
		vscode.workspace.onDidChangeConfiguration(event => {
			if (event.affectsConfiguration("rebase")) {
				changed.fire();
			}
		}),
		vscode.workspace.onDidGrantWorkspaceTrust(() => changed.fire()),
		vscode.languages.registerInlayHintsProvider(selector, {
			onDidChangeInlayHints: changed.event,
			async provideInlayHints(document, range) {
				const configuration = vscode.workspace.getConfiguration("rebase", document.uri);
				const showRefs = configuration.get("showRefs", true);
				const showFiles = configuration.get("showChangedFiles", true);
				const todo = showRefs || showFiles ? await readTodo(document) : undefined;
				if (!todo?.git) {
					return [];
				}
				const lines = todo.lines.slice(range.start.line, range.end.line + 1).filter(line => line.commit);
				try {
					const [resolved, refs] = await Promise.all([
						todo.git.resolve(lines.map(line => line.commit!.text)),
						showRefs ? todo.git.refs() : [],
					]);
					const files = showFiles ? await changedFiles(todo.git, lines, resolved) : undefined;
					const updated = updatedRefs([...todo.done, ...todo.lines]);

					return lines.flatMap(line => {
						const found = resolved.get(line.commit!.text);
						if (typeof found !== "object") {
							return [];
						}
						const end = document.lineAt(line.index).range.end;
						const hint = (label: string | vscode.InlayHintLabelPart[]) => {
							const hint = new vscode.InlayHint(end, label);
							hint.paddingLeft = true;
							return hint;
						};
						const hints: vscode.InlayHint[] = [];

						const all = decorations(refs, found.oid, updated, todo.head);
						if (all.length) {
							const parts = all.slice(0, shownRefs).flatMap((decoration, index) => {
								const part = new vscode.InlayHintLabelPart(decoration.label);
								part.tooltip = decoration.stays
									? `${decoration.ref.name}\nHas no update-ref line, so it stays on this commit if the commit is rewritten.`
									: decoration.ref.name;
								if (decoration.stays && line.command !== "drop" && !decoration.ref.worktree) {
									part.command = { title: "Add update-ref line", command: "rebase.updateBranches", arguments: [document.uri, decoration.ref.name] };
								}
								return index ? [new vscode.InlayHintLabelPart(", "), part] : [part];
							});
							if (all.length > shownRefs) {
								const more = new vscode.InlayHintLabelPart(` +${all.length - shownRefs}`);
								more.tooltip = all.slice(shownRefs).map(decoration => decoration.label).join("\n");
								parts.push(more);
							}
							hints.push(hint([new vscode.InlayHintLabelPart("("), ...parts, new vscode.InlayHintLabelPart(")")]));
						}

						const names = files?.get(found.oid);
						if (names?.length) {
							const changes = hint(`· ${summarize(names)}`);
							changes.tooltip = names.join("\n");
							hints.push(changes);
						}
						return hints;
					});
				} catch (error) {
					console.warn("rebase: git failed", error);
					return [];
				}
			},
		}),
	];
}
