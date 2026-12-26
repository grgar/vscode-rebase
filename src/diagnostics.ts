import * as path from "path";
import * as vscode from "vscode";
import { check, Diagnosis, Facts, revisions } from "./check";
import { Simulation } from "./conflicts";
import { changedFiles } from "./files";
import { Ref } from "./git";
import { updatedRefs } from "./refs";
import { readTodo, Todo } from "./todo";

const source = "rebase";

async function diagnose(todo: Todo): Promise<Diagnosis[]> {
	const facts: Facts = { ...todo };
	if (todo.git) {
		try {
			[facts.resolved, facts.missingCommits, facts.rewrittenLabels] = await Promise.all([
				todo.git.resolve(revisions(facts)),
				todo.git.missingCommitsCheck(),
				todo.git.rewrittenLabels(),
			]);
			facts.files = await changedFiles(todo.git, facts.lines, facts.resolved);
			if (facts.lines.some(line => line.command === "update-ref")) {
				facts.refs = await todo.git.refs();
				facts.kept = await keptTips(todo, facts.refs);
			}
		} catch (error) {
			// Without git the list is still checked for everything that doesn't need it.
			console.warn("rebase: git failed", error);
		}
	}
	return check(facts);
}

/** Tips of the refs being updated that are already part of the new base, so moving them on loses nothing. */
async function keptTips({ git, base, lines }: Todo, refs: Ref[]): Promise<Set<string>> {
	const names = updatedRefs(lines);
	const tips = refs.filter(ref => names.has(ref.name)).map(ref => ref.commit);
	const kept = await Promise.all(tips.map(async tip => base && await git!.isAncestor(tip, base) ? [tip] : []));
	return new Set(kept.flat());
}

export function registerDiagnostics(selector: vscode.DocumentSelector): vscode.Disposable[] {
	const collection = vscode.languages.createDiagnosticCollection(source);
	const diagnoses = new Map<string, Diagnosis[]>();
	const timers = new Map<string, NodeJS.Timeout>();
	const simulations = new Map<string, Simulation>();

	// `done` uses the same language but records history, so there is nothing to check.
	const checked = (document: vscode.TextDocument) =>
		document.languageId === "git-rebase" && path.basename(document.uri.path) !== "done";

	const clear = (document: vscode.TextDocument) => {
		const id = document.uri.toString();
		clearTimeout(timers.get(id));
		timers.delete(id);
		diagnoses.delete(id);
		collection.delete(document.uri);
		simulations.get(id)?.dispose();
		simulations.delete(id);
	};

	const update = (document: vscode.TextDocument, delay = 0) => {
		if (!checked(document)) {
			return;
		}
		const id = document.uri.toString();
		clearTimeout(timers.get(id));
		timers.set(id, setTimeout(async () => {
			const version = document.version;
			// A later edit, or closing the document, supersedes this result.
			const stale = () => document.version !== version || document.isClosed;
			const todo = await readTodo(document);
			const found = await diagnose(todo);
			if (stale()) {
				return;
			}
			publish(document, found);

			// Simulating takes longer, so everything else is shown first. It needs a list without errors.
			const enabled = vscode.workspace.getConfiguration("rebase", document.uri).get("conflictWarnings", true);
			if (!enabled || !todo.git || !todo.base || found.some(diagnosis => diagnosis.severity === "error")) {
				return;
			}
			const simulation = simulations.get(id) ?? new Simulation(todo.git);
			simulations.set(id, simulation);
			try {
				const conflict = await simulation.firstConflict(todo.lines, todo.base);
				if (conflict && !stale()) {
					const at = conflict.line.commit ?? conflict.line.word!;
					publish(document, [...found, {
						code: "conflict",
						severity: "warning",
						message: `Likely to conflict in ${conflict.files.join(", ")}. Later lines aren't checked.`,
						line: conflict.line.index,
						start: at.start,
						end: at.end,
						fixes: [],
					}]);
				}
			} catch (error) {
				// Git older than 2.40 can't simulate merges.
				console.warn("rebase: could not check for conflicts", error);
			}
		}, delay));
	};

	const publish = (document: vscode.TextDocument, found: Diagnosis[]) => {
		diagnoses.set(document.uri.toString(), found);
		collection.set(document.uri, found.map(diagnosis => {
			const diagnostic = new vscode.Diagnostic(
				new vscode.Range(diagnosis.line, diagnosis.start, diagnosis.line, diagnosis.end),
				diagnosis.message,
				diagnosis.severity === "error" ? vscode.DiagnosticSeverity.Error : vscode.DiagnosticSeverity.Warning);
			diagnostic.source = source;
			diagnostic.code = diagnosis.code;
			return diagnostic;
		}));
	};

	vscode.workspace.textDocuments.forEach(document => update(document));

	return [
		collection,
		vscode.workspace.onDidOpenTextDocument(document => update(document)),
		vscode.workspace.onDidChangeTextDocument(event => update(event.document, 200)),
		vscode.workspace.onDidCloseTextDocument(clear),
		vscode.workspace.onDidGrantWorkspaceTrust(() => vscode.workspace.textDocuments.forEach(document => update(document))),
		vscode.workspace.onDidChangeConfiguration(event => {
			if (event.affectsConfiguration("rebase")) {
				vscode.workspace.textDocuments.forEach(document => update(document));
			}
		}),
		{
			dispose: () => {
				timers.forEach(clearTimeout);
				simulations.forEach(simulation => simulation.dispose());
			},
		},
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
