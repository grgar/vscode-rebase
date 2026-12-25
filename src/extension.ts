import * as vscode from "vscode";
import { completionProvider } from "./completion";

const selector: vscode.DocumentSelector = { language: "git-rebase" };

export function activate(context: vscode.ExtensionContext) {
	context.subscriptions.push(
		vscode.languages.registerCompletionItemProvider(selector, completionProvider, " ", "-"),
	);
}

export function deactivate() { }
