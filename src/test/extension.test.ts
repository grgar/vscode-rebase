import * as assert from "assert";
import * as vscode from "vscode";

export async function open(content: string): Promise<vscode.TextDocument> {
	await vscode.extensions.getExtension("grg.rebase")!.activate();
	const document = await vscode.workspace.openTextDocument({ language: "git-rebase", content });
	await vscode.window.showTextDocument(document);
	return document;
}

export async function complete(document: vscode.TextDocument, line: number, character: number): Promise<string[]> {
	const list = await vscode.commands.executeCommand<vscode.CompletionList>(
		"vscode.executeCompletionItemProvider", document.uri, new vscode.Position(line, character));
	// Ignore VS Code's own word-based suggestions.
	return list.items.filter(item => item.kind !== vscode.CompletionItemKind.Text)
		.sort((a, b) => (a.sortText ?? "").localeCompare(b.sortText ?? ""))
		.map(item => typeof item.label === "string" ? item.label : item.label.label);
}

suite("Extension", () => {
	test("completes commands at the start of a line", async () => {
		const labels = await complete(await open(""), 0, 0);
		assert.deepStrictEqual(labels.slice(0, 3), ["pick", "reword", "edit"]);
		assert.ok(labels.includes("update-ref"));
	});

	test("completes fixup flags", async () => {
		assert.deepStrictEqual((await complete(await open("fixup "), 0, 6)).sort(), ["-C", "-c"]);
	});

	test("completes nothing in comments", async () => {
		assert.deepStrictEqual(await complete(await open("# "), 0, 2), []);
	});

	test("finds and renames labels", async () => {
		const document = await open("label topic\nreset topic\nmerge topic\nreset main");
		const at = new vscode.Position(2, 8);
		const [definition] = await vscode.commands.executeCommand<vscode.Location[]>("vscode.executeDefinitionProvider", document.uri, at);
		assert.strictEqual(definition.range.start.line, 0);

		const edit = await vscode.commands.executeCommand<vscode.WorkspaceEdit>("vscode.executeDocumentRenameProvider", document.uri, at, "feature");
		await vscode.workspace.applyEdit(edit);
		assert.strictEqual(document.getText(), "label feature\nreset feature\nmerge feature\nreset main");
	});
});
