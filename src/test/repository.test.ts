import * as assert from "assert";
import * as fs from "fs/promises";
import * as path from "path";
import * as vscode from "vscode";
import { complete } from "./extension.test";
import { Repository } from "./git";

async function openTodo(repository: Repository, lines: string[], files?: { [name: string]: string[] }) {
	await vscode.extensions.getExtension("grg.rebase")!.activate();
	const document = await vscode.workspace.openTextDocument(await repository.writeTodo(lines, files));
	await vscode.window.showTextDocument(document);
	return document;
}

const text = (hint: vscode.InlayHint) => typeof hint.label === "string" ? hint.label : hint.label.map(part => part.value).join("");

suite("Todo list in a repository", () => {
	let repository: Repository;
	let one: string, two: string, three: string;

	suiteSetup(async () => {
		repository = await Repository.create([]);
		one = await repository.commit("one");
		two = await repository.commit("two");
		three = await repository.commit("three");
	});

	test("completes removed commits first, then history", async () => {
		const backup = [`pick ${two} # two`, `pick ${three} # three`];
		const document = await openTodo(repository, [`pick ${two} # two`, "pick "], { "git-rebase-todo.backup": backup });
		assert.deepStrictEqual(await complete(document, 1, 5), [three, one]);
	});

	test("shortens the full hashes git keeps in its copy of the list", async () => {
		const full = repository.git("rev-parse", one);
		const document = await openTodo(repository, [`pick ${two} # two`, "pick "], { "git-rebase-todo.backup": [`pick ${full} # one`] });
		assert.strictEqual((await complete(document, 1, 5))[0], one);
	});

	test("completes labels defined above, and branches", async () => {
		const document = await openTodo(repository, ["label onto", "reset ", "label later", "update-ref "]);
		assert.deepStrictEqual(await complete(document, 1, 6), ["onto", "main"]);
		assert.deepStrictEqual(await complete(document, 3, 11), ["refs/heads/main"]);
	});

	test("completes labels after a merge's commit", async () => {
		const document = await openTodo(repository, ["label topic", `merge -C ${one} to`]);
		assert.deepStrictEqual(await complete(document, 1, document.lineAt(1).text.length), ["topic", "main"]);
	});

	test("replaces the old subject along with the commit", async () => {
		const document = await openTodo(repository, [`pick ${two} # two`]);
		const position = new vscode.Position(0, 5);
		const list = await vscode.commands.executeCommand<vscode.CompletionList>("vscode.executeCompletionItemProvider", document.uri, position);
		const item = list.items.find(item => item.insertText === `${one} # one`)!;
		assert.deepStrictEqual(item.range, new vscode.Range(0, 5, 0, document.lineAt(0).text.length));
	});

	test("never passes the list's text to git as an option", async () => {
		const target = path.join(repository.root, "written");
		const document = await openTodo(repository, [`pick --output=${target}`]);
		await vscode.commands.executeCommand("vscode.executeHoverProvider", document.uri, new vscode.Position(0, 8));
		assert.deepStrictEqual(await fs.readdir(repository.root).then(names => names.filter(name => name.startsWith("written"))), []);
	});

	test("shows a commit on hover and opens its diff from the hash", async () => {
		const document = await openTodo(repository, [`pick ${two} # two`]);
		const position = new vscode.Position(0, 6);
		const hovers = await vscode.commands.executeCommand<vscode.Hover[]>("vscode.executeHoverProvider", document.uri, position);
		const hover = hovers.flatMap(h => h.contents).map(content => (content as vscode.MarkdownString).value).join();
		assert.match(hover, /two\.txt/);

		const [definition] = await vscode.commands.executeCommand<vscode.LocationLink[]>("vscode.executeDefinitionProvider", document.uri, position);
		const diff = await vscode.workspace.openTextDocument(definition.targetUri);
		assert.match(diff.getText(), /^\+two$/m);
	});

	/** Waits for diagnostics that satisfy the test, since they are computed after a delay. */
	async function diagnostics(document: vscode.TextDocument, done: (found: vscode.Diagnostic[]) => boolean) {
		for (let attempt = 0; ; attempt++) {
			const found = vscode.languages.getDiagnostics(document.uri);
			if (done(found) || attempt === 100) {
				return found;
			}
			await new Promise(resolve => setTimeout(resolve, 50));
		}
	}
	const summary = (found: vscode.Diagnostic[]) => found.map(d => [d.range.start.line, d.code]).sort();

	test("finds nothing wrong in a list git wrote", async () => {
		const todo = await repository.todo("--rebase-merges", "--update-refs", "--root");
		const document = await openTodo(repository, todo, { "git-rebase-todo.backup": todo });
		await new Promise(resolve => setTimeout(resolve, 500));
		assert.deepStrictEqual(summary(vscode.languages.getDiagnostics(document.uri)), []);
	});

	test("checks references", async () => {
		const document = await openTodo(repository, [
			`fixup ${one}`,
			"pick 0000000",
			`pick ${two}`,
			`pick ${two}`,
			"reset later",
			"reset nowhere",
			"label later",
			"reset main",
			"pik abc",
		]);
		assert.deepStrictEqual(summary(await diagnostics(document, found => found.length >= 6)), [
			[0, "no-previous-commit"],
			[1, "missing-object"],
			[3, "duplicate"],
			[4, "label-order"],
			[5, "unknown-label"],
			[8, "unknown-command"],
		]);
	});

	test("rejects picking a merge commit", async () => {
		const merges = await Repository.create(["base"]);
		merges.git("switch", "-qc", "side");
		await merges.commit("side");
		merges.git("switch", "-q", "main");
		merges.git("merge", "-q", "--no-ff", "side", "-m", "Merge side");
		const document = await openTodo(merges, [`pick ${merges.git("rev-parse", "--short", "HEAD")}`]);
		assert.deepStrictEqual(summary(await diagnostics(document, found => found.length > 0)), [[0, "merge-commit"]]);
	});

	test("accepts fixup first once earlier commands have run", async () => {
		const document = await openTodo(repository, [`fixup ${two}`, "pick 0000000"], { done: [`pick ${one}`] });
		assert.deepStrictEqual(summary(await diagnostics(document, found => found.length > 0)), [[1, "missing-object"]]);
	});

	test("warns about a removed commit and can restore it", async () => {
		const backup = [`pick ${one} # one`, `pick ${two} # two`, `pick ${three} # three`];
		const document = await openTodo(repository, [backup[0], backup[2]], { "git-rebase-todo.backup": backup });
		const [warning] = await diagnostics(document, found => found.length > 0);
		assert.strictEqual(warning.severity, vscode.DiagnosticSeverity.Warning);

		const actions = await vscode.commands.executeCommand<vscode.CodeAction[]>("vscode.executeCodeActionProvider", document.uri, warning.range);
		const restore = actions.find(action => action.title.startsWith("Restore"))!;
		await vscode.workspace.applyEdit(restore.edit!);
		assert.deepStrictEqual(document.getText().trimEnd().split("\n"), backup);
		assert.deepStrictEqual(await diagnostics(document, found => found.length === 0), []);
		await vscode.commands.executeCommand("workbench.action.files.revert");
	});

	test("shows the files each commit changes", async () => {
		const document = await openTodo(repository, [`pick ${two} # two`]);
		const hints = await vscode.commands.executeCommand<vscode.InlayHint[]>("vscode.executeInlayHintProvider", document.uri, new vscode.Range(0, 0, 1, 0));
		assert.deepStrictEqual(hints.map(text), ["· two.txt"]);
	});

	test("warns about a fixup of unrelated files", async () => {
		const document = await openTodo(repository, [`pick ${one}`, `fixup ${two}`]);
		assert.deepStrictEqual(summary(await diagnostics(document, found => found.length > 0)), [[1, "unrelated-fixup"]]);
	});

	test("warns about a line likely to conflict", async () => {
		const conflicting = await Repository.create(["base"]);
		const commit = async (content: string) => {
			await fs.writeFile(path.join(conflicting.root, "file"), content);
			conflicting.git("add", "-A");
			conflicting.git("commit", "-q", "-m", content.trim());
			return conflicting.git("rev-parse", "--short", "HEAD");
		};
		const onto = conflicting.git("rev-parse", "HEAD");
		const first = await commit("one\n");
		const second = await commit("two\n");
		const document = await openTodo(conflicting, [`pick ${second}`, `pick ${first}`], { onto: [onto] });
		assert.deepStrictEqual(summary(await diagnostics(document, found => found.length > 0)), [[0, "conflict"]]);
	});

	test("follows rebase.missingCommitsCheck", async () => {
		repository.git("config", "rebase.missingCommitsCheck", "error");
		try {
			const document = await openTodo(repository, [`pick ${one}`], { "git-rebase-todo.backup": [`pick ${one}`, `pick ${two}`] });
			const [error] = await diagnostics(document, found => found.length > 0);
			assert.strictEqual(error.severity, vscode.DiagnosticSeverity.Error);
		} finally {
			repository.git("config", "--unset", "rebase.missingCommitsCheck");
		}
	});
});
