import * as vscode from "vscode";
import { commands, detectCommentPrefix } from "./parser";

export const completionProvider: vscode.CompletionItemProvider = {
	provideCompletionItems(document, position) {
		const before = document.lineAt(position).text.slice(0, position.character);
		if (before.trimStart().startsWith(detectCommentPrefix(document.getText().split(/\r?\n/)))) {
			return [];
		}
		const word = /^\s*(\S*)$/.exec(before);
		if (word) {
			return commandItems(document, position, word[1]);
		}
		const flag = /^\s*(fixup|f|merge|m)\s+(-[Cc]?)?$/.exec(before);
		if (flag) {
			return flagItems(position, flag[1], flag[2] ?? "");
		}
		return [];
	},
};

function commandItems(document: vscode.TextDocument, position: vscode.Position, typed: string): vscode.CompletionItem[] {
	// Replace the whole command when the cursor is in or before an existing one.
	const rest = /^\S*/.exec(document.lineAt(position).text.slice(position.character))![0];
	const start = position.translate(0, -typed.length);
	const range = { inserting: new vscode.Range(start, position), replacing: new vscode.Range(start, position.translate(0, rest.length)) };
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
	const merge = command === "merge" || command === "m";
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
