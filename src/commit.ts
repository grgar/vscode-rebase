import * as vscode from "vscode";
import { parse } from "./parser";
import { decorations, updatedRefs } from "./refs";
import { documentLines, gitFor, readTodo } from "./todo";

const scheme = "git-rebase-commit";

interface CommitLocation {
	directory: string;
	oid: string;
}

function commitAt(document: vscode.TextDocument, position: vscode.Position) {
	const commit = parse(documentLines(document))[position.line].commit;
	if (!commit) {
		return undefined;
	}
	const range = new vscode.Range(position.line, commit.start, position.line, commit.end);
	return range.contains(position) ? { revision: commit.text, range } : undefined;
}

// Only directories the extension has made a link for are read, whatever a URI says.
const directories = new Set<string>();

/** A read-only document showing a commit's diff. */
export function commitUri(directory: string, oid: string): vscode.Uri {
	directories.add(directory);
	return vscode.Uri.from({ scheme, path: `/${oid.slice(0, 12)}.diff`, query: JSON.stringify({ directory, oid } satisfies CommitLocation) });
}

export function registerCommits(selector: vscode.DocumentSelector): vscode.Disposable[] {
	const find = async (document: vscode.TextDocument, position: vscode.Position) => {
		const at = commitAt(document, position);
		const git = at && (await readTodo(document)).git;
		if (!at || !git) {
			return undefined;
		}
		try {
			const details = await git.details(at.revision);
			return { details, git, range: at.range, uri: commitUri(git.directory, details.oid) };
		} catch {
			// Not a commit, which the diagnostics report.
			return undefined;
		}
	};

	return [
		vscode.languages.registerHoverProvider(selector, {
			async provideHover(document, position) {
				const found = await find(document, position);
				if (!found) {
					return undefined;
				}
				const { details, git, range, uri } = found;
				const markdown = new vscode.MarkdownString();
				markdown.isTrusted = { enabledCommands: ["vscode.open", "rebase.updateBranches"] };
				const link = (title: string, command: string, args: unknown[]) =>
					`[${title}](command:${command}?${encodeURIComponent(JSON.stringify(args)).replace(/\(/g, "%28").replace(/\)/g, "%29")})`;
				// Commit messages and file names are appended as plain text so they can't add links.
				markdown.appendText(`${details.author}, ${details.date}\n\n${details.message}`);
				if (details.stat) {
					markdown.appendCodeblock(details.stat, "text");
				}
				const todo = await readTodo(document);
				const refs = await git.refs().catch(() => []);
				const line = todo.lines[position.line];
				for (const { ref, label, stays } of decorations(refs, details.oid, updatedRefs([...todo.done, ...todo.lines]), todo.head)) {
					markdown.appendText(`\n\n${label}`);
					if (stays && line.command !== "drop" && !ref.worktree) {
						markdown.appendMarkdown(` ${link("Add update-ref line", "rebase.updateBranches", [document.uri, ref.name])}`);
					}
				}
				markdown.appendMarkdown(`\n\n${link("Show diff", "vscode.open", [uri])}`);
				return new vscode.Hover(markdown, range);
			},
		}),
		// Makes Ctrl/Cmd+click and F12 on a hash open the diff.
		vscode.languages.registerDefinitionProvider(selector, {
			async provideDefinition(document, position) {
				const found = await find(document, position);
				return found && [{ originSelectionRange: found.range, targetUri: found.uri, targetRange: new vscode.Range(0, 0, 0, 0) }];
			},
		}),
		vscode.workspace.registerTextDocumentContentProvider(scheme, {
			async provideTextDocumentContent(uri) {
				const { directory, oid } = JSON.parse(uri.query) as CommitLocation;
				const git = directories.has(directory) && /^[0-9a-f]+$/.test(oid) ? gitFor(directory) : undefined;
				return git?.show(oid);
			},
		}),
	];
}
