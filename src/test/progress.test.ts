import * as assert from "assert";
import * as path from "path";
import { Progress, readProgress } from "../progress";
import { Repository } from "./git";

const steps = ({ done, current, todo }: Progress) =>
	[done, [current], todo].map(lines => lines.map(line => `${line.command} ${line.subject || line.text.slice(line.word!.end).trim()}`.trim()));

suite("Progress", () => {
	let repository: Repository;

	setup(async () => {
		repository = await Repository.create(["root", "one", "two"]);
	});

	const progress = () => readProgress(path.join(repository.root, ".git"));

	/** Rebases the last two commits, editing the list with a sed script. */
	const rebase = (script: string, ...args: string[]) => {
		try {
			repository.git("-c", `sequence.editor=sed -i.bak -e '${script}'`, "rebase", "-i", ...args, "HEAD~2");
		} catch {
			// A failed exec exits non-zero.
		}
	};

	test("is nothing without a rebase", async () => {
		assert.strictEqual(await progress(), undefined);
	});

	test("finds the line git stopped on, and moves on with the rebase", async () => {
		rebase("s/^pick \\(.*one\\)$/edit \\1/;$a break");
		const stopped = (await progress())!;
		assert.deepStrictEqual(steps(stopped), [[], ["edit one"], ["pick two", "break"]]);
		assert.strictEqual(stopped.branch, "main");
		repository.git("rebase", "--continue");
		assert.deepStrictEqual(steps((await progress())!), [["edit one", "pick two"], ["break"], []]);
		repository.git("rebase", "--continue");
		assert.strictEqual(await progress(), undefined);
	});

	test("lists a rescheduled exec once", async () => {
		rebase("1a exec false", "--reschedule-failed-exec");
		assert.deepStrictEqual(steps((await progress())!), [["pick one"], ["exec false"], ["pick two"]]);
	});
});
