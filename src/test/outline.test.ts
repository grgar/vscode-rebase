import * as assert from "assert";
import { sections } from "../outline";
import { parse } from "../parser";
import { Repository } from "./git";

suite("Outline", () => {
	test("has a section for each branch of a rebase with merges", async () => {
		const repository = await Repository.create(["one"]);
		repository.git("switch", "-qc", "side");
		await repository.commit("side work");
		repository.git("switch", "-q", "main");
		await repository.commit("two");
		repository.git("merge", "-q", "--no-ff", "side", "-m", "Merge side");

		const found = sections(parse(await repository.todo("--rebase-merges", "--root")));
		assert.ok(found.some(section => section.name.startsWith("Branch ") && section.commits.some(line => line.subject === "side work")));
		assert.ok(found.every((section, index) => section.start <= section.end && (index === 0 || section.start > found[index - 1].end)));
	});

	test("has none for a plain list", () => {
		assert.deepStrictEqual(sections(parse(["pick aaa111 one"])), []);
	});
});
