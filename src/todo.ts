import * as fs from "fs/promises";
import * as path from "path";
import * as vscode from "vscode";
import { Git } from "./git";
import { detectCommentPrefix, parse, TodoLine } from "./parser";

export interface Todo {
	lines: TodoLine[];
	commentPrefix: string;
	/** Commands git has already run, when editing a rebase in progress. */
	done: TodoLine[];
	/** The list as git wrote it, before this edit. */
	backup?: TodoLine[];
	/** The commit the first line of the list is applied to. */
	base?: string;
	/** The branch being rebased, as a full ref. */
	head?: string;
	git?: Git;
}

export function documentLines(document: vscode.TextDocument): string[] {
	return Array.from({ length: document.lineCount }, (_, line) => document.lineAt(line).text);
}

/** The directory of a todo list on disk, which is where git keeps the rebase state. */
function rebaseDirectory(document: vscode.TextDocument): string | undefined {
	return document.uri.scheme === "file" && path.basename(document.uri.fsPath) === "git-rebase-todo"
		? path.dirname(document.uri.fsPath)
		: undefined;
}

export function gitFor(directory: string): Git | undefined {
	if (!vscode.workspace.isTrusted) {
		return undefined;
	}
	const configured = vscode.workspace.getConfiguration("git").get("path");
	return new Git(directory, typeof configured === "string" && configured ? configured : undefined);
}

/** git keeps full hashes in its own files; shorten them to the length the edited list uses. */
function abbreviate(written: string[], lines: TodoLine[]): string[] {
	const length = Math.max(7, ...lines.map(line => line.commit?.text.length ?? 0).filter(length => length < 40));
	return written.map(line => line.replace(/^(\s*[a-z-]+\s+(?:-[Cc]\s+)?)([0-9a-f]{40,64})(?=\s|$)/,
		(_, start: string, hash: string) => start + hash.slice(0, length)));
}

export async function readTodo(document: vscode.TextDocument): Promise<Todo> {
	const text = documentLines(document);
	const commentPrefix = detectCommentPrefix(text);
	const todo: Todo = { lines: parse(text, commentPrefix), commentPrefix, done: [] };
	const directory = rebaseDirectory(document);
	if (!directory) {
		return todo;
	}
	const read = async (name: string) => {
		try {
			const written = (await fs.readFile(path.join(directory, name), "utf8")).split(/\r?\n/);
			return parse(abbreviate(written, todo.lines), commentPrefix);
		} catch {
			return undefined;
		}
	};
	todo.done = await read("done") ?? [];
	todo.backup = await read("git-rebase-todo.backup");
	const state = (name: string) => fs.readFile(path.join(directory, name), "utf8").then(text => text.trim(), () => undefined);
	todo.head = await state("head-name");
	// Once git has started on the list, the rest applies to what it has built so far.
	todo.base = todo.done.length ? "HEAD" : await state("onto");
	todo.git = gitFor(directory);
	return todo;
}
