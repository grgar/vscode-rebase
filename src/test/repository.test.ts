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
		assert.deepStrictEqual(await complete(document, 1, 6), ["onto"]);
		assert.deepStrictEqual(await complete(document, 3, 11), ["refs/heads/main"]);
	});

	test("completes labels after a merge's commit", async () => {
		const document = await openTodo(repository, ["label topic", `merge -C ${one} to`]);
		assert.deepStrictEqual(await complete(document, 1, document.lineAt(1).text.length), ["topic"]);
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
});
