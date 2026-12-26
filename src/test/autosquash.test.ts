import * as assert from "assert";
import * as vscode from "vscode";
import { autosquash } from "../autosquash";
import { parse } from "../parser";
import { open } from "./extension.test";
import { Repository } from "./git";

const commands = (lines: string[]) => lines.filter(line => line && !line.startsWith("#"))
	.map(line => line.replace(/ [0-9a-f]{4,}( #)?/, ""));

suite("Autosquash", () => {
	test("orders a list the way git does", async () => {
		const repository = await Repository.create(["root", "one", "two", "three"]);
		await repository.commit("fixup! one");
		await repository.commit("squash! two");
		await repository.commit("fixup! fixup! one");
		await repository.commit("amend! three");

		const result = autosquash(parse(await repository.todo("--no-autosquash", "HEAD~7")))!;
		const git = await repository.todo("--autosquash", "HEAD~7");
		assert.deepStrictEqual(commands(result.text), commands(git));
		assert.strictEqual(result.moved, 4);
	});

	test("leaves a fixup of a dropped commit where it is", () => {
		assert.strictEqual(autosquash(parse(["drop aaa111 one", "pick bbb222 two", "pick ccc333 fixup! one"])), undefined);
	});

	test("edits a document with no final line break", async () => {
		const document = await open("pick aaa111 one\npick bbb222 two\npick ccc333 fixup! one");
		await vscode.commands.executeCommand("rebase.autosquash", document.uri);
		assert.strictEqual(document.getText(), "pick aaa111 one\nfixup ccc333 fixup! one\npick bbb222 two");
	});

	test("edits the document", async () => {
		const document = await open("pick aaa111 one\npick bbb222 two\npick ccc333 fixup! one\n");
		await vscode.commands.executeCommand("rebase.autosquash", document.uri);
		assert.strictEqual(document.getText(), "pick aaa111 one\nfixup ccc333 fixup! one\npick bbb222 two\n");
	});
});
