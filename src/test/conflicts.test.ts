import * as assert from "assert";
import * as fs from "fs/promises";
import * as path from "path";
import { Simulation } from "../conflicts";
import { Git } from "../git";
import { parse } from "../parser";
import { Repository } from "./git";

suite("Conflicts", () => {
	let repository: Repository;
	let base: string, create: string, change: string, other: string;

	async function write(file: string, content: string): Promise<string> {
		await fs.writeFile(path.join(repository.root, file), content);
		repository.git("add", "-A");
		repository.git("commit", "-q", "-m", `write ${file}`);
		return repository.git("rev-parse", "--short", "HEAD");
	}

	suiteSetup(async () => {
		repository = await Repository.create(["base"]);
		base = repository.git("rev-parse", "HEAD");
		create = await write("file", "one\n");
		change = await write("file", "two\n");
		other = await write("other", "x\n");
	});

	async function conflict(...lines: string[]) {
		const simulation = new Simulation(new Git(path.join(repository.root, ".git")));
		try {
			const found = await simulation.firstConflict(parse(lines), base);
			return found && { line: found.line.index, files: found.files };
		} finally {
			simulation.dispose();
		}
	}

	test("finds none in the original order", async () => {
		assert.strictEqual(await conflict(`pick ${create}`, `pick ${change}`, `pick ${other}`), undefined);
	});

	test("finds a reorder that conflicts", async () => {
		assert.deepStrictEqual(await conflict(`pick ${other}`, `pick ${change}`, `pick ${create}`), { line: 1, files: ["file"] });
	});

	test("allows reorders of unrelated commits, without adding objects to the repository", async () => {
		const objects = () => repository.git("count-objects");
		const before = objects();
		assert.strictEqual(await conflict(`pick ${other}`, `pick ${create}`, `pick ${change}`), undefined);
		assert.strictEqual(objects(), before);
	});

	test("follows labels and merges", async () => {
		assert.strictEqual(await conflict("label onto", `pick ${create}`, "label side", "reset onto", `pick ${other}`, "merge side"), undefined);
		assert.deepStrictEqual(await conflict("label onto", `pick ${create}`, "label side", "reset onto", `pick ${change}`), { line: 4, files: ["file"] });
	});
});
