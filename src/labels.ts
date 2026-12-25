import * as vscode from "vscode";
import { isValidLabel, parse, TodoLine } from "./parser";
import { documentLines } from "./todo";

interface Occurrence {
	range: vscode.Range;
	definition: boolean;
}

/** Every definition of and reference to the label under the cursor. */
function occurrences(document: vscode.TextDocument, position: vscode.Position) {
	const lines = parse(documentLines(document));
	const tokens = (line: TodoLine) => [
		...line.command === "label" && line.name ? [{ token: line.name, definition: true }] : [],
		...line.targets.map(token => ({ token, definition: false })),
	];
	const range = (line: TodoLine, token: { start: number; end: number }) => new vscode.Range(line.index, token.start, line.index, token.end);

	const line = lines[position.line];
	const at = tokens(line).find(({ token }) => range(line, token).contains(position));
	if (!at) {
		return undefined;
	}
	const found: Occurrence[] = lines.flatMap(line => tokens(line)
		.filter(({ token }) => token.text === at.token.text)
		.map(({ token, definition }) => ({ range: range(line, token), definition })));
	// A target with no `label` line is a branch or commit, not a label.
	return found.some(occurrence => occurrence.definition)
		? { name: at.token.text, range: range(line, at.token), found }
		: undefined;
}

export function registerLabels(selector: vscode.DocumentSelector): vscode.Disposable[] {
	return [
		vscode.languages.registerDefinitionProvider(selector, {
			provideDefinition(document, position) {
				const label = occurrences(document, position);
				return label?.found.filter(o => o.definition).map(o => new vscode.Location(document.uri, o.range));
			},
		}),
		vscode.languages.registerReferenceProvider(selector, {
			provideReferences(document, position, context) {
				const label = occurrences(document, position);
				return label?.found.filter(o => context.includeDeclaration || !o.definition).map(o => new vscode.Location(document.uri, o.range));
			},
		}),
		vscode.languages.registerDocumentHighlightProvider(selector, {
			provideDocumentHighlights(document, position) {
				return occurrences(document, position)?.found.map(o => new vscode.DocumentHighlight(o.range,
					o.definition ? vscode.DocumentHighlightKind.Write : vscode.DocumentHighlightKind.Read));
			},
		}),
		vscode.languages.registerRenameProvider(selector, {
			prepareRename(document, position) {
				const label = occurrences(document, position);
				if (!label) {
					throw new Error("Only labels can be renamed.");
				}
				return { range: label.range, placeholder: label.name };
			},
			provideRenameEdits(document, position, newName) {
				if (/\s/.test(newName) || !isValidLabel(newName)) {
					throw new Error(`'${newName}' is not a valid label.`);
				}
				const edit = new vscode.WorkspaceEdit();
				occurrences(document, position)?.found.forEach(o => edit.replace(document.uri, o.range, newName));
				return edit;
			},
		}),
	];
}
