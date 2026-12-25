import * as path from "path";
import * as vscode from "vscode";
import { autosquash } from "./autosquash";
import { parse } from "./parser";
import { documentLines } from "./todo";

/** Replaces the lines that differ, so the rest of the document keeps its cursors and decorations. */
export async function replaceLines(document: vscode.TextDocument, lines: string[]): Promise<void> {
	const current = documentLines(document);
	let start = 0;
	while (start < current.length && current[start] === lines[start]) {
		start++;
	}
	let end = 0;
	while (end < current.length - start && end < lines.length - start && current[current.length - 1 - end] === lines[lines.length - 1 - end]) {
		end++;
	}
	const edit = new vscode.WorkspaceEdit();
	const eol = document.eol === vscode.EndOfLine.CRLF ? "\r\n" : "\n";
	const replacement = lines.slice(start, lines.length - end);
	if (end) {
		edit.replace(document.uri, new vscode.Range(start, 0, current.length - end, 0), replacement.map(line => line + eol).join(""));
	} else {
		// The change reaches the last line, which has no line break after it.
		const from = start ? document.lineAt(start - 1).range.end : new vscode.Position(0, 0);
		const text = (start ? [""] : []).concat(replacement).join(eol);
		edit.replace(document.uri, new vscode.Range(from, document.lineAt(current.length - 1).range.end), text);
	}
	await vscode.workspace.applyEdit(edit);
}

/** The document a command from a code lens or the command palette is meant for. */
export function targetDocument(uri?: vscode.Uri): vscode.TextDocument | undefined {
	return uri
		? vscode.workspace.textDocuments.find(document => document.uri.toString() === uri.toString())
		: vscode.window.activeTextEditor?.document;
}

export function registerActions(selector: vscode.DocumentSelector): vscode.Disposable[] {
	const changed = new vscode.EventEmitter<void>();
	return [
		changed,
		vscode.workspace.onDidChangeTextDocument(event => {
			if (event.document.languageId === "git-rebase") {
				changed.fire();
			}
		}),
		vscode.commands.registerCommand("rebase.autosquash", async (uri?: vscode.Uri) => {
			const document = targetDocument(uri);
			const result = document && autosquash(parse(documentLines(document)));
			if (!document || !result) {
				vscode.window.showInformationMessage("There are no fixup!, squash! or amend! commits to move.");
				return;
			}
			await replaceLines(document, result.text);
		}),
		vscode.languages.registerCodeLensProvider(selector, {
			onDidChangeCodeLenses: changed.event,
			provideCodeLenses(document) {
				if (path.basename(document.uri.path) === "done") {
					return [];
				}
				const lines = parse(documentLines(document));
				const result = autosquash(lines);
				const first = lines.find(line => line.command);
				if (!result || !first) {
					return [];
				}
				const range = new vscode.Range(first.index, 0, first.index, 0);
				return [new vscode.CodeLens(range, {
					title: `Autosquash ${result.moved} commit${result.moved === 1 ? "" : "s"}`,
					command: "rebase.autosquash",
					arguments: [document.uri],
				})];
			},
		}),
	];
}
