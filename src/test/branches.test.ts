import * as assert from "assert";
import * as vscode from "vscode";
import { addUpdateRefs } from "../refs";
import { parse } from "../parser";
import { complete } from "./extension.test";
import { Repository } from "./git";

suite("Branches", () => {
	let repository: Repository;
	let one: string, two: string, three: string;

	suiteSetup(async () => {
		repository = await Repository.create(["base"]);
		one = await repository.commit("one");
		two = await repository.commit("two");
		repository.git("branch", "middle", two);
		three = await repository.commit("three");
		repository.git("switch", "-qc", "other", one);
		await repository.commit("elsewhere");
		repository.git("switch", "-q", "main");
	});

	async function openTodo(lines: string[], backup?: string[]) {
		await vscode.extensions.getExtension("grg.rebase")!.activate();
		const files = { "head-name": ["refs/heads/main"], ...backup && { "git-rebase-todo.backup": backup } };
		const document = await vscode.workspace.openTextDocument(await repository.writeTodo(lines, files));
		await vscode.window.showTextDocument(document);
		return document;
	}
	const list = (document: vscode.TextDocument) => document.getText().trimEnd().split("\n");

	async function diagnostics(document: vscode.TextDocument, count: number) {
		let found: vscode.Diagnostic[] = [];
		for (let attempt = 0; attempt < 100 && found.length < count; attempt++) {
			await new Promise(resolve => setTimeout(resolve, 50));
			found = vscode.languages.getDiagnostics(document.uri);
		}
		return found.map(d => [d.range.start.line, d.code]).sort();
	}

	test("completes branches, those on listed commits first, without the one being rebased", async () => {
		const document = await openTodo([`pick ${one}`, `pick ${two}`, "update-ref "]);
		assert.deepStrictEqual(await complete(document, 2, 11), ["refs/heads/middle", "refs/heads/other"]);
	});

	test("shows the refs on each commit, marking branches that would stay", async () => {
		repository.git("tag", "-a", "-m", "v1", "v1", two);
		repository.git("update-ref", "refs/remotes/origin/middle", two);
		repository.git("symbolic-ref", "refs/remotes/origin/HEAD", "refs/remotes/origin/middle");
		try {
			const labels = async (lines: string[]) => {
				const document = await openTodo(lines);
				const hints = await vscode.commands.executeCommand<vscode.InlayHint[]>(
					"vscode.executeInlayHintProvider", document.uri, new vscode.Range(0, 0, lines.length, 0));
				return hints.map(hint => typeof hint.label === "string" ? hint.label : hint.label.map(part => part.value).join(""))
					.filter(label => label.startsWith("("));
			};
			assert.deepStrictEqual(await labels([`pick ${two}`]), ["(middle (stays), tag: v1, origin/middle)"]);
			assert.deepStrictEqual(await labels([`pick ${two}`, "update-ref refs/heads/middle"]), ["(middle, tag: v1, origin/middle)"]);
		} finally {
			repository.git("tag", "-d", "v1");
			repository.git("symbolic-ref", "-d", "refs/remotes/origin/HEAD");
			repository.git("update-ref", "-d", "refs/remotes/origin/middle");
		}
	});

	test("completes branches and tags after labels on reset and merge", async () => {
		repository.git("tag", "v2", one);
		try {
			const document = await openTodo(["label middle", "reset ", "merge "]);
			// The label hides the branch of the same name.
			const expected = ["middle", "main", "other", "v2"];
			assert.deepStrictEqual(await complete(document, 1, 6), expected);
			assert.deepStrictEqual((await complete(document, 2, 6)).filter(label => !label.startsWith("-")), expected);
		} finally {
			repository.git("tag", "-d", "v2");
		}
	});

	test("adds the update-ref lines --update-refs would", async () => {
		const document = await openTodo([`pick ${one}`, `pick ${two}`, `fixup ${three}`]);
		await vscode.commands.executeCommand("rebase.updateBranches", document.uri);
		assert.deepStrictEqual(list(document), [`pick ${one}`, `pick ${two}`, `fixup ${three}`, "update-ref refs/heads/middle"]);
		await vscode.commands.executeCommand("workbench.action.files.revert");
	});

	test("creates a branch after a commit and its fixups", async () => {
		const document = await openTodo([`pick ${one}`, `fixup ${two}`, `pick ${three}`]);
		await vscode.commands.executeCommand("rebase.createBranch", document.uri, 0, "topic");
		assert.deepStrictEqual(list(document), [`pick ${one}`, `fixup ${two}`, "update-ref refs/heads/topic", `pick ${three}`]);
		await vscode.commands.executeCommand("workbench.action.files.revert");
	});

	test("warns about lines git would accept but that lose commits", async () => {
		const document = await openTodo([
			`pick ${one}`,
			"update-ref refs/heads/main",
			"update-ref refs/heads/other",
			`pick ${two}`,
			"update-ref refs/heads/new",
			"update-ref refs/heads/new",
			"update-ref refs/heads/middle/sub",
		]);
		assert.deepStrictEqual(await diagnostics(document, 4), [[1, "update-head"], [2, "ref-moved"], [5, "duplicate-ref"], [6, "ref-clash"]]);
	});

	test("warns when a branch would be left behind, and restores its line", async () => {
		const backup = [`pick ${one}`, `pick ${two}`, "update-ref refs/heads/middle", `pick ${three}`];
		const document = await openTodo([backup[0], backup[1], backup[3]], backup);
		assert.deepStrictEqual(await diagnostics(document, 1), [[0, "removed-ref"]]);
		const [warning] = vscode.languages.getDiagnostics(document.uri);
		const actions = await vscode.commands.executeCommand<vscode.CodeAction[]>("vscode.executeCodeActionProvider", document.uri, warning.range);
		await vscode.workspace.applyEdit(actions.find(action => action.title.startsWith("Restore"))!.edit!);
		assert.deepStrictEqual(list(document), backup);
		await vscode.commands.executeCommand("workbench.action.files.revert");
	});

	test("inserts several after their commits", () => {
		assert.deepStrictEqual(addUpdateRefs(parse(["pick a", "pick b"]), [{ line: 0, ref: "refs/heads/x" }, { line: 0, ref: "refs/heads/y" }]),
			["pick a", "update-ref refs/heads/x", "update-ref refs/heads/y", "pick b"]);
	});
});
