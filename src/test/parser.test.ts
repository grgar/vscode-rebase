import * as assert from "assert";
import { detectCommentPrefix, parse, TodoLine } from "../parser";
import { Repository } from "./git";

const commandLines = (lines: TodoLine[]) => lines.filter(line => line.kind === "command" || line.kind === "unknown");
const problems = (text: string) => parse([text])[0].problems.map(problem => problem.code);

suite("Parser", () => {
	test("reads a todo list with merges and update-ref from git", async () => {
		const repository = await Repository.create(["one", "two"]);
		repository.git("switch", "-qc", "side");
		await repository.commit("side work");
		repository.git("switch", "-q", "main");
		await repository.commit("three");
		repository.git("merge", "-q", "--no-ff", "side", "-m", "Merge side");

		const lines = commandLines(parse(await repository.todo("--rebase-merges", "--update-refs", "--root")));
		assert.deepStrictEqual(lines.flatMap(line => line.problems), []);
		assert.ok(lines.some(line => line.command === "merge" && line.commit && line.targets.length === 1));
		assert.ok(lines.some(line => line.command === "update-ref" && line.name?.text === "refs/heads/side"));
		assert.ok(lines.filter(line => line.command === "pick").every(line => /^[0-9a-f]+$/.test(line.commit!.text)));
		assert.ok(lines.some(line => line.command === "pick" && line.subject === "side work"));
	});

	test("detects a custom comment character", async () => {
		const repository = await Repository.create(["one", "two"]);
		repository.git("config", "core.commentChar", ";");
		const todo = await repository.todo("HEAD~1");
		assert.strictEqual(detectCommentPrefix(todo), ";");
		assert.deepStrictEqual(commandLines(parse(todo)).map(line => line.command), ["pick"]);
	});

	test("accepts both subject styles", () => {
		assert.deepStrictEqual(parse(["pick abc123 # Add a", "p abc123 Add a"]).map(line => line.subject), ["Add a", "Add a"]);
	});

	test("reads fixup and merge flags", () => {
		const [fixup, joined, merge] = parse(["fixup -C abc123 subject", "f -cabc123", "merge -c abc123 topic other # Merge"]);
		assert.deepStrictEqual([fixup.flag?.text, fixup.commit?.text], ["-C", "abc123"]);
		assert.deepStrictEqual([joined.flag?.text, joined.commit?.text], ["-c", "abc123"]);
		assert.deepStrictEqual([merge.commit?.text, merge.targets.map(t => t.text), merge.subject], ["abc123", ["topic", "other"], "Merge"]);
	});

	test("reports malformed lines", () => {
		assert.deepStrictEqual(problems("pik abc123"), ["unknown-command"]);
		assert.deepStrictEqual(problems("pick"), ["missing-argument"]);
		assert.deepStrictEqual(problems("merge -C abc123"), ["missing-argument"]);
		assert.deepStrictEqual(problems("break now"), ["unexpected-argument"]);
		assert.deepStrictEqual(problems("label a b"), ["invalid-name"]);
		assert.deepStrictEqual(problems("update-ref main"), ["invalid-name"]);
		assert.deepStrictEqual(problems("update-ref refs/heads/main"), []);
		assert.deepStrictEqual(problems("reset [new root]"), []);
	});
});
