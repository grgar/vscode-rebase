import * as path from "path";
import * as vscode from "vscode";
import { check, Diagnosis, Facts, revisions } from "./check";
import { readTodo } from "./todo";

const source = "rebase";

async function diagnose(document: vscode.TextDocument): Promise<Diagnosis[]> {
	const todo = await readTodo(document);
	const facts: Facts = { ...todo };
	if (todo.git) {
		try {
			[facts.resolved, facts.missingCommits, facts.rewrittenLabels] = await Promise.all([
				todo.git.resolve(revisions(facts)),
				todo.git.missingCommitsCheck(),
				todo.git.rewrittenLabels(),
			]);
		} catch (error) {
			// Without git the list is still checked for everything that doesn't need it.
			console.warn("rebase: git failed", error);
		}
	}
	return check(facts);
}

export function registerDiagnostics(selector: vscode.DocumentSelector): vscode.Disposable[] {
	const collection = vscode.languages.createDiagnosticCollection(source);
	const diagnoses = new Map<string, Diagnosis[]>();
	const timers = new Map<string, NodeJS.Timeout>();

	// `done` uses the same language but records history, so there is nothing to check.
	const checked = (document: vscode.TextDocument) =>
		document.languageId === "git-rebase" && path.basename(document.uri.path) !== "done";

	const clear = (document: vscode.TextDocument) => {
		const id = document.uri.toString();
		clearTimeout(timers.get(id));
		timers.delete(id);
		diagnoses.delete(id);
		collection.delete(document.uri);
	};

	const update = (document: vscode.TextDocument, delay = 0) => {
		if (!checked(document)) {
			return;
		}
		const id = document.uri.toString();
		clearTimeout(timers.get(id));
		timers.set(id, setTimeout(async () => {
			const version = document.version;
			const found = await diagnose(document);
			// A later edit, or closing the document, supersedes this result.
			if (document.version !== version || document.isClosed) {
				return;
			}
			diagnoses.set(id, found);
			collection.set(document.uri, found.map(diagnosis => {
				const diagnostic = new vscode.Diagnostic(
					new vscode.Range(diagnosis.line, diagnosis.start, diagnosis.line, diagnosis.end),
					diagnosis.message,
					diagnosis.severity === "error" ? vscode.DiagnosticSeverity.Error : vscode.DiagnosticSeverity.Warning);
				diagnostic.source = source;
				diagnostic.code = diagnosis.code;
				return diagnostic;
			}));
		}, delay));
	};

	vscode.workspace.textDocuments.forEach(document => update(document));

	return [
		collection,
		vscode.workspace.onDidOpenTextDocument(document => update(document)),
		vscode.workspace.onDidChangeTextDocument(event => update(event.document, 200)),
		vscode.workspace.onDidCloseTextDocument(clear),
		vscode.workspace.onDidGrantWorkspaceTrust(() => vscode.workspace.textDocuments.forEach(document => update(document))),
		{ dispose: () => timers.forEach(clearTimeout) },
		vscode.languages.registerCodeActionsProvider(selector, {
			provideCodeActions(document, _range, context) {
				const found = diagnoses.get(document.uri.toString()) ?? [];
				return context.diagnostics.filter(diagnostic => diagnostic.source === source).flatMap(diagnostic => found
					.filter(diagnosis => diagnosis.message === diagnostic.message && diagnosis.line === diagnostic.range.start.line)
					.flatMap(diagnosis => diagnosis.fixes.map(fix => {
						const action = new vscode.CodeAction(fix.title, vscode.CodeActionKind.QuickFix);
						action.diagnostics = [diagnostic];
						action.edit = new vscode.WorkspaceEdit();
						action.edit.replace(document.uri, new vscode.Range(fix.start.line, fix.start.character, fix.end.line, fix.end.character), fix.newText);
						return action;
					})));
			},
		}, { providedCodeActionKinds: [vscode.CodeActionKind.QuickFix] }),
	];
}
