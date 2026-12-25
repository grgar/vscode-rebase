import * as vscode from "vscode";
import { registerCommits } from "./commit";
import { completionProvider } from "./completion";
import { registerDiagnostics } from "./diagnostics";

const selector: vscode.DocumentSelector = { language: "git-rebase" };

export function activate(context: vscode.ExtensionContext) {
	context.subscriptions.push(
		vscode.languages.registerCompletionItemProvider(selector, completionProvider, " ", "-"),
		...registerCommits(selector),
		...registerDiagnostics(selector),
	);
}

export function deactivate() { }
