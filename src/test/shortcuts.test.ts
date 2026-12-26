import * as assert from "assert";
import * as vscode from "vscode";
import { open } from "./extension.test";

async function press(content: string, at: vscode.Selection, command: string, key?: string): Promise<string> {
	const document = await open(content);
	const editor = vscode.window.activeTextEditor!;
	editor.selection = at;
	await vscode.commands.executeCommand("rebase.shortcut", { command, key });
	return document.getText();
}
const cursor = (line: number, character: number) => new vscode.Selection(line, character, line, character);

suite("Shortcuts", () => {
	test("change the command when the cursor is on it", async () => {
		assert.strictEqual(await press("pick abc123 a", cursor(0, 0), "reword", "r"), "reword abc123 a");
		assert.strictEqual(await press("p abc123 a", cursor(0, 1), "squash", "s"), "squash abc123 a");
	});

	test("type the key anywhere else", async () => {
		assert.strictEqual(await press("pick abc123 a", cursor(0, 13), "reword", "r"), "pick abc123 ar");
		assert.strictEqual(await press("", cursor(0, 0), "fixup", "f"), "f");
		assert.strictEqual(await press("f", cursor(0, 1), "reword", "r"), "fr");
		assert.strictEqual(await press("label ", cursor(0, 6), "pick", "p"), "label p");
		assert.strictEqual(await press("# a", cursor(0, 0), "break", "b"), "b# a");
	});

	test("drop fixup's flag for other commands", async () => {
		assert.strictEqual(await press("fixup -C abc123 a", cursor(0, 0), "pick", "p"), "pick abc123 a");
		assert.strictEqual(await press("fixup -C abc123 a", cursor(0, 0), "fixup", "f"), "fixup -C abc123 a");
	});

	test("apply to the selected lines that take a commit", async () => {
		const content = "pick aaa111 a\nexec make\nmerge -C bbb222 x\n# pick ccc333\npick ddd444 d\npick eee555 e";
		assert.strictEqual(await press(content, new vscode.Selection(0, 3, 5, 0), "fixup", "f"),
			"fixup aaa111 a\nexec make\nmerge -C bbb222 x\n# pick ccc333\nfixup ddd444 d\npick eee555 e");
	});

	test("with Vim, do nothing on lines they don't apply to", async () => {
		assert.strictEqual(await press("label onto", cursor(0, 0), "pick"), "label onto");
	});

	test("insert a break below", async () => {
		assert.strictEqual(await press("pick aaa111 a\npick bbb222 b", new vscode.Selection(0, 0, 1, 2), "break", "b"),
			"pick aaa111 a\nbreak\npick bbb222 b\nbreak");
	});
});
