import * as vscode from "vscode";
import { parse, TodoLine } from "./parser";
import { documentLines } from "./todo";

export interface Section {
	name: string;
	start: number;
	end: number;
	commits: TodoLine[];
}

/**
 * The branches of a `--rebase-merges` list, each starting at a `reset`. A plain list has no labels and so no
 * sections.
 */
export function sections(lines: TodoLine[]): Section[] {
	if (!lines.some(line => line.command === "label")) {
		return [];
	}
	const blocks: TodoLine[][] = [];
	for (const line of lines) {
		if (!line.command) {
			continue;
		}
		if (!blocks.length || line.command === "reset") {
			blocks.push([]);
		}
		blocks[blocks.length - 1].push(line);
	}

	return blocks.filter(block => block.some(line => line.commit)).map(block => {
		let start = block[0].index;
		// git heads each branch with a comment such as `# Branch topic`.
		let title: string | undefined;
		while (start > 0 && lines[start - 1].kind === "comment") {
			const text = lines[--start].text.trim().replace(/^\S+\s*/, "");
			title = /^Branch /.test(text) ? text : title;
		}
		const label = [...block].reverse().find(line => line.command === "label")?.name?.text;
		const from = block[0].targets[0]?.text;
		return {
			name: title ?? label ?? (from ? `from ${from}` : "start"),
			start,
			end: block[block.length - 1].index,
			commits: block.filter(line => line.commit),
		};
	});
}

export function registerOutline(selector: vscode.DocumentSelector): vscode.Disposable[] {
	return [
		vscode.languages.registerDocumentSymbolProvider(selector, {
			provideDocumentSymbols(document) {
				const range = (start: number, end: number) => new vscode.Range(start, 0, end, document.lineAt(end).text.length);
				return sections(parse(documentLines(document))).map(section => {
					const symbol = new vscode.DocumentSymbol(section.name, "", vscode.SymbolKind.Namespace,
						range(section.start, section.end), range(section.start, section.start));
					symbol.children = section.commits.map(line => new vscode.DocumentSymbol(
						line.subject || line.commit!.text, `${line.command} ${line.commit!.text}`, vscode.SymbolKind.Event,
						range(line.index, line.index), range(line.index, line.index)));
					return symbol;
				});
			},
		}),
		vscode.languages.registerFoldingRangeProvider(selector, {
			provideFoldingRanges(document) {
				return sections(parse(documentLines(document))).filter(section => section.end > section.start)
					.map(section => new vscode.FoldingRange(section.start, section.end, vscode.FoldingRangeKind.Region));
			},
		}),
	];
}
