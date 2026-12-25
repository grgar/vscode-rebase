import * as assert from "assert";
import * as fs from "fs/promises";
import * as path from "path";
import * as vscode from "vscode";
import { addExec, projectCommands } from "../exec";
import { Git } from "../git";
import { parse } from "../parser";
import { complete, open } from "./extension.test";
import { Repository } from "./git";

suite("Exec", () => {
	let repository: Repository;

	suiteSetup(async () => {
		repository = await Repository.create(["one"]);
		await fs.writeFile(path.join(repository.root, "package.json"), JSON.stringify({ scripts: { test: "x", "lint:fix": "y", "a b": "z" } }));
		await fs.writeFile(path.join(repository.root, "yarn.lock"), "");
		await fs.writeFile(path.join(repository.root, "Makefile"), ".PHONY: build\nversion := 1\nbuild:\n\techo\n");
	});

	test("finds the project's commands", async () => {
		assert.deepStrictEqual(await projectCommands(repository.root), ["yarn run test", "yarn run lint:fix", "make build"]);
	});

	test("finds the working tree from the git directory, including a linked worktree's", async () => {
		const linked = `${repository.root}-linked`;
		repository.git("worktree", "add", "-q", linked, "-b", "linked");
		const real = async (directory: string) => fs.realpath((await new Git(directory).workTree())!);
		assert.strictEqual(await real(path.join(repository.root, ".git")), await fs.realpath(repository.root));
		assert.strictEqual(await real(path.join(repository.root, ".git", "worktrees", path.basename(linked))), await fs.realpath(linked));
	});

	test("completes them after exec", async () => {
		const todo = await repository.writeTodo(["exec make "]);
		await vscode.extensions.getExtension("grg.rebase")!.activate();
		const document = await vscode.workspace.openTextDocument(todo);
		assert.ok((await complete(document, 0, 10)).includes("make build"));
	});

	test("adds a command after each commit and its fixups", () => {
		const list = ["pick a", "# comment", "fixup b", "pick c", "exec make", "drop d", "label x"];
		assert.deepStrictEqual(addExec(parse(list), "make"), ["pick a", "# comment", "fixup b", "exec make", "pick c", "exec make", "drop d", "label x"]);
		assert.strictEqual(addExec(parse(["label x"]), "make"), undefined);
	});

	test("edits the document", async () => {
		const document = await open("pick aaa111 one\npick bbb222 two\n");
		await vscode.commands.executeCommand("rebase.addExec", document.uri, "npm test");
		assert.strictEqual(document.getText(), "pick aaa111 one\nexec npm test\npick bbb222 two\nexec npm test\n");
	});
});
