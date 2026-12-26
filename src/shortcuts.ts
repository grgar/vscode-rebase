import * as vscode from "vscode";
import { isComplete, isShortcut, selectedLines, setCommand, takesCommit } from "./edits";
import { CommandName, parse, TodoLine } from "./parser";
import { documentLines } from "./todo";

interface Arguments {
	command: CommandName;
	/** The key bound without Vim, to be typed when it isn't meant as a shortcut. */
	key?: string;
}

/**
 * Tells the keybindings without Vim whether their keys are shortcuts where the cursor is. Elsewhere the keys must
 * not be bound at all: typing them through the command would let the other keys, typed natively, overtake them.
 */
function updateContext() {
	const editor = vscode.window.activeTextEditor;
	const lines = editor?.document.languageId === "git-rebase" ? parse(documentLines(editor.document)) : undefined;
	const set = (key: string, applies: (line: TodoLine) => boolean) =>
		vscode.commands.executeCommand("setContext", key, !!editor && !!lines && isShortcut(lines, editor.selections, applies));
	set("rebase.onCommit", takesCommit);
	set("rebase.onCompleteLine", isComplete);
}

export function registerShortcuts(): vscode.Disposable[] {
	updateContext();
	return [
		vscode.window.onDidChangeActiveTextEditor(updateContext),
		vscode.window.onDidChangeTextEditorSelection(updateContext),
		vscode.workspace.onDidOpenTextDocument(updateContext),
		vscode.workspace.onDidChangeTextDocument(event => {
			if (event.document === vscode.window.activeTextEditor?.document) {
				updateContext();
			}
		}),
		// Not a text editor command, which wouldn't wait for the edit: keys typed quickly must stay in order.
		vscode.commands.registerCommand("rebase.shortcut", async ({ command, key }: Arguments) => {
			const editor = vscode.window.activeTextEditor;
			if (!editor) {
				return;
			}
			const lines = parse(documentLines(editor.document));
			const applies = command === "break" ? isComplete : takesCommit;
			if (key && !isShortcut(lines, editor.selections, applies)) {
				await vscode.commands.executeCommand("type", { text: key });
				return;
			}
			const indexes = editor.selections.flatMap(selectedLines);
			if (command === "break") {
				const targets = [...new Set(indexes)].filter(index => applies(lines[index])).sort((a, b) => a - b);
				if (!targets.length) {
					return;
				}
				await editor.edit(edit => targets.forEach(index => edit.insert(editor.document.lineAt(index).range.end, "\nbreak")));
				// Leave the cursors on the new lines, each of which is one further down per insertion above it.
				editor.selections = targets.map((index, above) => {
					const end = new vscode.Position(index + above + 1, "break".length);
					return new vscode.Selection(end, end);
				});
				return;
			}
			await editor.edit(edit => setCommand(lines, indexes, command)
				.forEach(({ line, start, end, newText }) => edit.replace(new vscode.Range(line, start, line, end), newText)));
		}),
	];
}
