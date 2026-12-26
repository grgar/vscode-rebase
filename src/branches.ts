import * as path from "path";
import * as vscode from "vscode";
import { replaceLines, targetDocument } from "./actions";
import { isValidRef, parse } from "./parser";
import { addUpdateRefs, missingBranches, updatedRefs } from "./refs";
import { documentLines, readTodo, Todo } from "./todo";

/** The branches `--update-refs` would have added, and whether git could be asked. */
async function missing(todo: Todo) {
	if (!todo.git) {
		return [];
	}
	const [refs, resolved] = await Promise.all([
		todo.git.refs(),
		todo.git.resolve(todo.lines.flatMap(line => line.commit ? [line.commit.text] : [])),
	]);
	const oid = (hash: string) => {
		const found = resolved.get(hash);
		return typeof found === "object" ? found.oid : hash;
	};
	return missingBranches(todo.lines, todo.done, refs, oid, todo.head);
}

/** The line naming the commit at or above `line`. */
function commitLine(document: vscode.TextDocument, line: number): number | undefined {
	const lines = parse(documentLines(document)).slice(0, line + 1);
	return lines.reverse().find(candidate => candidate.commit && candidate.command !== "drop")?.index;
}

/** A full ref for a typed branch name, or why it can't be one. */
function branchRef(name: string, todo: Todo): { ref: string } | { error: string } {
	const ref = name.startsWith("refs/") ? name : `refs/heads/${name}`;
	if (!isValidRef(ref)) {
		return { error: `'${name}' is not a valid branch name.` };
	}
	if (ref === todo.head) {
		return { error: "That is the branch being rebased." };
	}
	return updatedRefs([...todo.done, ...todo.lines]).has(ref) ? { error: "The list already updates that branch." } : { ref };
}

async function insert(document: vscode.TextDocument, insertions: { line: number; ref: string }[]) {
	await replaceLines(document, addUpdateRefs(parse(documentLines(document)), insertions));
}

export function registerBranches(selector: vscode.DocumentSelector): vscode.Disposable[] {
	const changed = new vscode.EventEmitter<void>();
	const information = (message: string) => void vscode.window.showInformationMessage(message);

	return [
		changed,
		vscode.workspace.onDidChangeTextDocument(event => {
			if (event.document.languageId === "git-rebase") {
				changed.fire();
			}
		}),
		vscode.workspace.onDidGrantWorkspaceTrust(() => changed.fire()),

		vscode.commands.registerCommand("rebase.createBranch", async (uri?: vscode.Uri, line?: number, name?: string) => {
			const document = targetDocument(uri);
			const at = document && commitLine(document, line ?? vscode.window.activeTextEditor?.selection.active.line ?? 0);
			if (!document || at === undefined) {
				information("Put the cursor on the commit the branch should end at.");
				return;
			}
			const todo = await readTodo(document);
			name ??= await vscode.window.showInputBox({
				prompt: "Branch to create or move to this commit",
				validateInput: value => {
					const result = branchRef(value.trim(), todo);
					return "error" in result ? result.error : undefined;
				},
			});
			// The list may have changed while the name was typed.
			const result = name?.trim() ? branchRef(name.trim(), await readTodo(document)) : undefined;
			if (result && "ref" in result) {
				await insert(document, [{ line: at, ref: result.ref }]);
			}
		}),

		vscode.commands.registerCommand("rebase.updateBranches", async (uri?: vscode.Uri, ref?: string) => {
			const document = targetDocument(uri && vscode.Uri.from(uri));
			if (!document) {
				return;
			}
			const found = (await missing(await readTodo(document))).filter(branch => !ref || branch.ref === ref);
			// Like git, leave branches that are checked out somewhere else alone.
			const free = found.filter(branch => !branch.worktree);
			const busy = found.filter(branch => branch.worktree);
			if (free.length) {
				await insert(document, free);
			}
			if (busy.length) {
				information(`Left alone, as checked out elsewhere: ${busy.map(branch => branch.ref.replace("refs/heads/", "")).join(", ")}`);
			} else if (!free.length) {
				information("Every branch on these commits already has an update-ref line.");
			}
		}),

		vscode.languages.registerCodeLensProvider(selector, {
			onDidChangeCodeLenses: changed.event,
			async provideCodeLenses(document) {
				if (path.basename(document.uri.path) === "done") {
					return [];
				}
				const todo = await readTodo(document);
				const count = (await missing(todo).catch(() => [])).filter(branch => !branch.worktree).length;
				const first = todo.lines.find(line => line.command);
				if (!count || !first) {
					return [];
				}
				return [new vscode.CodeLens(new vscode.Range(first.index, 0, first.index, 0), {
					title: `Also update ${count} branch${count === 1 ? "" : "es"}`,
					tooltip: "Add update-ref lines for branches pointing at these commits, as --update-refs would",
					command: "rebase.updateBranches",
					arguments: [document.uri],
				})];
			},
		}),

		vscode.languages.registerCodeActionsProvider(selector, {
			async provideCodeActions(document, range) {
				const todo = await readTodo(document);
				const line = todo.lines[range.start.line];
				if (!line.commit || line.command === "drop") {
					return [];
				}
				const action = (title: string, command: string, ...args: unknown[]) => {
					const item = new vscode.CodeAction(title, vscode.CodeActionKind.Refactor);
					item.command = { title, command, arguments: [document.uri, ...args] };
					return item;
				};
				const here = (await missing(todo).catch(() => [])).filter(branch => branch.line === line.index && !branch.worktree);
				return [
					action("Create a branch here…", "rebase.createBranch", line.index),
					...here.map(branch => action(`Update '${branch.ref.replace("refs/heads/", "")}' with this commit`, "rebase.updateBranches", branch.ref)),
				];
			},
		}, { providedCodeActionKinds: [vscode.CodeActionKind.Refactor] }),
	];
}
