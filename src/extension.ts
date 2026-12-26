import * as vscode from "vscode";
import { registerActions } from "./actions";
import { registerBranches } from "./branches";
import { registerCommits } from "./commit";
import { completionProvider } from "./completion";
import { registerDiagnostics } from "./diagnostics";
import { registerHints } from "./hints";
import { registerLabels } from "./labels";
import { registerOutline } from "./outline";
import { registerProgress } from "./progress";
import { registerShortcuts } from "./shortcuts";

const selector: vscode.DocumentSelector = { language: "git-rebase" };

export function activate(context: vscode.ExtensionContext) {
	context.subscriptions.push(
		vscode.languages.registerCompletionItemProvider(selector, completionProvider, " ", "-"),
		...registerCommits(selector),
		...registerDiagnostics(selector),
		...registerLabels(selector),
		...registerOutline(selector),
		...registerShortcuts(),
		...registerActions(selector),
		...registerBranches(selector),
		...registerHints(selector),
		...registerProgress(),
	);
}

export function deactivate() { }
