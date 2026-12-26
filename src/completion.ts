import * as vscode from "vscode";
import { projectCommands } from "./exec";
import { commandNamed, commands, commitCommands, sameHash, TodoLine } from "./parser";
import { updatedRefs } from "./refs";
import { readTodo, Todo } from "./todo";

export const completionProvider: vscode.CompletionItemProvider = {
	async provideCompletionItems(document, position) {
		const todo = await readTodo(document);
		const before = document.lineAt(position).text.slice(0, position.character);
		if (before.trimStart().startsWith(todo.commentPrefix)) {
			return [];
		}
		const word = /^\s*(\S*)$/.exec(before);
		if (word) {
			return commandItems(document, position, word[1]);
		}

		const exec = /^\s*(?:exec|x)\s+/.exec(before);
		if (exec) {
			return execItems(todo, document, position, exec[0].length);
		}

		const merge = /^\s*(?:merge|m)\s+(-[Cc]\s+)?((?:\S+\s+)*)(\S*)$/.exec(before);
		if (merge) {
			const [, flag, words, typed] = merge;
			if (words.split(/\s+/).includes("#")) {
				return [];
			}
			if (flag && !words) {
				return commitItems(todo, document, position, typed, false);
			}
			const flags = !flag && !words && /^(-[Cc]?)?$/.test(typed) ? flagItems(position, "merge", typed) : [];
			return [...flags, ...await targetItems(todo, position, typed)];
		}

		const [, written, flag, typed] = /^\s*(\S+)\s+(-[Cc]\s+)?(\S*)$/.exec(before) ?? [];
		const command = written ? commandNamed(written)?.name : undefined;
		if (!command) {
			return [];
		}
		const flags = !flag && command === "fixup" && /^(-[Cc]?)?$/.test(typed) ? flagItems(position, command, typed) : [];
		if (commitCommands.has(command)) {
			return typed.startsWith("-") ? flags : [...flags, ...await commitItems(todo, document, position, typed, true)];
		}
		if (command === "reset") {
			return targetItems(todo, position, typed);
		}
		if (command === "update-ref") {
			return refItems(todo, position, typed);
		}
		return [];
	},
};

/** The text being completed: what has been typed plus the rest of that word. */
function wordRange(document: vscode.TextDocument, position: vscode.Position, typed: string) {
	const rest = /^\S*/.exec(document.lineAt(position).text.slice(position.character))![0];
	const start = position.translate(0, -typed.length);
	return { inserting: new vscode.Range(start, position), replacing: new vscode.Range(start, position.translate(0, rest.length)) };
}

async function commitItems(todo: Todo, document: vscode.TextDocument, position: vscode.Position, typed: string, subject: boolean): Promise<vscode.CompletionItem[]> {
	const listed = (lines: TodoLine[], hash: string) => lines.some(line => line.commit && sameHash(line.commit.text, hash));
	// Choosing a commit also replaces the old subject, written the way the rest of the list writes it.
	const marker = todo.lines.some(line => line.commit && line.text.slice(line.commit.end).trimStart().startsWith("#")) ? "# " : "";
	// A single range, so the old subject is replaced whatever `editor.suggest.insertMode` says.
	const range = subject
		? new vscode.Range(position.translate(0, -typed.length), document.lineAt(position).range.end)
		: wordRange(document, position, typed);

	const item = (hash: string, text: string, removed: boolean, order: number) => {
		const item = new vscode.CompletionItem({ label: hash, description: text }, vscode.CompletionItemKind.Reference);
		item.detail = removed ? "Removed from this list" : undefined;
		item.insertText = subject ? `${hash} ${marker}${text}` : hash;
		item.filterText = hash;
		item.sortText = `${removed ? 0 : 1}${String(order).padStart(4, "0")}`;
		item.range = range;
		return item;
	};

	const current = todo.lines.filter(line => line.index !== position.line);
	const removed = (todo.backup ?? []).filter(line => line.commit && !listed(current, line.commit.text) && !listed(todo.done, line.commit.text));
	const items = removed.map((line, order) => item(line.commit!.text, line.subject, true, order));

	const history = await todo.git?.recentCommits(200).catch(() => []) ?? [];
	history.forEach((commit, order) => {
		if (!listed(current, commit.oid) && !listed(removed, commit.oid)) {
			items.push(item(commit.short, commit.subject, false, order));
		}
	});
	return items;
}

/** What `reset` and `merge` can name: labels defined above, then branches and tags. */
async function targetItems(todo: Todo, position: vscode.Position, typed: string): Promise<vscode.CompletionItem[]> {
	const labels = new Set([...todo.done, ...todo.lines.slice(0, position.line)]
		.flatMap(line => line.command === "label" && line.name ? [line.name.text] : []));
	const range = new vscode.Range(position.translate(0, -typed.length), position);
	const item = (name: string, kind: vscode.CompletionItemKind, rank: number) => {
		const item = new vscode.CompletionItem(name, kind);
		item.sortText = `${rank}${name}`;
		item.range = range;
		return item;
	};
	// A label hides a ref of the same name, as it does for git.
	const refs = (await todo.git?.refs().catch(() => []) ?? []).filter(ref => !labels.has(ref.short));
	return [
		...[...labels].map(label => item(label, vscode.CompletionItemKind.Constant, 0)),
		...refs.map(ref => {
			const rank = ref.name.startsWith("refs/heads/") ? 1 : ref.name.startsWith("refs/tags/") ? 2 : 3;
			const found = item(ref.short, vscode.CompletionItemKind.Reference, rank);
			found.detail = ref.name;
			return found;
		}),
	];
}

async function refItems(todo: Todo, position: vscode.Position, typed: string): Promise<vscode.CompletionItem[]> {
	const others = todo.lines.filter(line => line.index !== position.line);
	const listed = updatedRefs([...todo.done, ...others]);
	const refs = (await todo.git?.refs().catch(() => []) ?? [])
		.filter(ref => !ref.name.startsWith("refs/remotes/") && ref.name !== todo.head && !listed.has(ref.name));
	const resolved = await todo.git?.resolve(others.flatMap(line => line.commit ? [line.commit.text] : [])).catch(() => undefined);
	const inList = new Map([...resolved ?? []].flatMap(([hash, found]) => typeof found === "object" ? [[found.oid, hash] as const] : []));

	return refs.map(ref => {
		const item = new vscode.CompletionItem(ref.name, vscode.CompletionItemKind.Reference);
		const hash = inList.get(ref.commit);
		// Branches on the commits being rebased are the likely ones; those checked out elsewhere the least.
		const rank = ref.worktree ? 3 : ref.name.startsWith("refs/tags/") ? 2 : hash ? 0 : 1;
		item.detail = ref.worktree ? `Checked out at ${ref.worktree}` : hash ? `Points at ${hash} in this list` : undefined;
		item.sortText = `${rank}${ref.name}`;
		item.range = new vscode.Range(position.translate(0, -typed.length), position);
		return item;
	});
}

function commandItems(document: vscode.TextDocument, position: vscode.Position, typed: string): vscode.CompletionItem[] {
	// Replace the whole command when the cursor is in or before an existing one.
	const range = wordRange(document, position, typed);
	return commands.map((command, index) => {
		const item = new vscode.CompletionItem(command.name, vscode.CompletionItemKind.Keyword);
		item.detail = command.short ? `${command.short}, ${command.name}` : command.name;
		item.documentation = command.description;
		item.sortText = String(index).padStart(2, "0");
		item.range = range;
		// Typing a short command such as `t` should offer the long one, `reset`.
		if (typed && typed === command.short) {
			item.filterText = command.short;
			item.preselect = true;
		}
		return item;
	});
}

function flagItems(position: vscode.Position, command: string, typed: string): vscode.CompletionItem[] {
	const merge = command === "merge";
	const descriptions = {
		"-C": merge ? "Reuse the message of a merge commit" : "Keep only this commit's message",
		"-c": merge ? "Reuse the message of a merge commit and edit it" : "Keep only this commit's message and edit it",
	};
	return Object.entries(descriptions).map(([flag, description]) => {
		const item = new vscode.CompletionItem(flag, vscode.CompletionItemKind.Operator);
		item.documentation = description;
		item.range = new vscode.Range(position.translate(0, -typed.length), position);
		return item;
	});
}

async function execItems(todo: Todo, document: vscode.TextDocument, position: vscode.Position, start: number): Promise<vscode.CompletionItem[]> {
	const root = await todo.git?.workTree().catch(() => undefined);
	return (root ? await projectCommands(root) : []).map((command, order) => {
		const item = new vscode.CompletionItem(command, vscode.CompletionItemKind.Event);
		item.sortText = String(order).padStart(4, "0");
		// The whole command, which may have spaces in it.
		item.range = new vscode.Range(position.line, start, position.line, document.lineAt(position).text.length);
		return item;
	});
}
