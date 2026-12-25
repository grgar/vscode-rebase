import * as vscode from "vscode";
import { registerActions } from "./actions";
import { registerCommits } from "./commit";
import { completionProvider } from "./completion";
import { registerDiagnostics } from "./diagnostics";
import { registerLabels } from "./labels";
import { registerShortcuts } from "./shortcuts";

const selector: vscode.DocumentSelector = { language: "git-rebase" };

export function activate(context: vscode.ExtensionContext) {
	context.subscriptions.push(
		vscode.languages.registerCompletionItemProvider(selector, completionProvider, " ", "-"),
		...registerCommits(selector),
		...registerDiagnostics(selector),
		...registerLabels(selector),
		...registerShortcuts(),
		...registerActions(selector),
	);
}

export function deactivate() { }
