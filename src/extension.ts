import * as vscode from "vscode";
import { registerCommits } from "./commit";
import { completionProvider } from "./completion";
import { registerDiagnostics } from "./diagnostics";
import { registerLabels } from "./labels";

const selector: vscode.DocumentSelector = { language: "git-rebase" };

export function activate(context: vscode.ExtensionContext) {
	context.subscriptions.push(
		vscode.languages.registerCompletionItemProvider(selector, completionProvider, " ", "-"),
		...registerCommits(selector),
		...registerDiagnostics(selector),
		...registerLabels(selector),
	);
}

export function deactivate() { }
