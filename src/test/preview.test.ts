import * as assert from "assert";
import * as vscode from "vscode";
import { previewUri } from "../actions";
import { parse } from "../parser";
import { preview } from "../preview";
import { open } from "./extension.test";

suite("Preview", () => {
	test("describes the resulting history", () => {
		const list = ["pick aaa111 one", "fixup -C bbb222 better one", "reword ccc333 two", "exec make", "drop ddd444 three", "update-ref refs/heads/x"];
		assert.strictEqual(preview(parse(list), [], parse([...list, "pick eee555 four"])), `2 commits, oldest first

   1. aaa111  better one
        + fixup  bbb222  better one
   2. ccc333  two  (message to edit)
      run make
      move refs/heads/x here

Dropped
      ddd444  three

Removed without 'drop'
      eee555  four
`);
	});

	test("follows the list as it is edited", async () => {
		const document = await open("pick aaa111 one\n");
		await vscode.commands.executeCommand("rebase.preview", document.uri);
		const result = await vscode.workspace.openTextDocument(previewUri(document.uri));
		assert.match(result.getText(), /1 commit,/);

		const edit = new vscode.WorkspaceEdit();
		edit.insert(document.uri, new vscode.Position(1, 0), "pick bbb222 two\n");
		await vscode.workspace.applyEdit(edit);
		for (let attempt = 0; attempt < 100 && !result.getText().includes("2 commits"); attempt++) {
			await new Promise(resolve => setTimeout(resolve, 50));
		}
		assert.match(result.getText(), /2 commits,/);
	});
});
