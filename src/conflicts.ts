import { rmSync } from "fs";
import * as fs from "fs/promises";
import * as os from "os";
import * as path from "path";
import { Git, Resolution } from "./git";
import { TodoLine } from "./parser";

export interface Conflict {
	line: TodoLine;
	files: string[];
}

/** Commits past this aren't simulated, to keep editing a very long list responsive. */
const limit = 200;

type Merged = { tree: string } | { files: string[] };
type Commit = Exclude<Resolution, string>;

/** A fixed identity and date make the same simulated commit get the same hash, so results can be reused. */
const identity = {
	GIT_AUTHOR_NAME: "rebase", GIT_AUTHOR_EMAIL: "rebase@localhost", GIT_AUTHOR_DATE: "2000-01-01T00:00:00Z",
	GIT_COMMITTER_NAME: "rebase", GIT_COMMITTER_EMAIL: "rebase@localhost", GIT_COMMITTER_DATE: "2000-01-01T00:00:00Z",
};

/**
 * Replays a todo list with `git merge-tree`, which touches neither the working tree nor the index. The objects
 * it creates go to a temporary directory, not the repository. Needs git 2.40.
 */
export class Simulation {
	private env?: Promise<NodeJS.ProcessEnv>;
	private objects?: string;
	private disposed = false;
	private readonly merges = new Map<string, Merged>();
	private readonly commits = new Map<string, string>();

	constructor(private readonly git: Git) { }

	/** The first line expected to stop with a conflict. Lines after it can't be predicted. */
	async firstConflict(lines: TodoLine[], base: string): Promise<Conflict | undefined> {
		const resolved = await this.git.resolve([base, ...lines.flatMap(line => line.commit ? [line.commit.text] : []),
			...lines.flatMap(line => line.targets.map(target => target.text))]);
		const lookup = (revision: string): Commit | undefined => {
			const found = resolved.get(revision);
			return typeof found === "object" ? found : undefined;
		};
		const onto = lookup(base);
		if (!onto) {
			return undefined;
		}

		const labels = new Map<string, string>();
		let head = onto.oid;
		let applied = 0;
		for (const line of lines) {
			switch (line.command) {
				case "label":
					if (line.name) {
						labels.set(line.name.text, head);
					}
					break;
				case "reset": {
					const target = line.targets[0]?.text;
					const next = target && (labels.get(target) ?? lookup(target)?.oid);
					if (!next) {
						return undefined;
					}
					head = next;
					break;
				}
				case "pick":
				case "reword":
				case "edit":
				case "squash":
				case "fixup": {
					const commit = line.commit && lookup(line.commit.text);
					if (!commit || commit.parents.length > 1 || ++applied > limit) {
						return undefined;
					}
					const [parent] = commit.parents;
					// Git reuses a commit that is already where it belongs. A root commit starts a `--root` rebase.
					if (parent === head || (!parent && head === onto.oid && !onto.parents.length)) {
						head = commit.oid;
						break;
					}
					if (!parent) {
						return undefined;
					}
					const merged = await this.merge(head, commit.oid, parent);
					if ("files" in merged) {
						return { line, files: merged.files };
					}
					head = await this.commit(merged.tree, [head]);
					break;
				}
				case "merge": {
					// Octopus merges aren't simulated.
					const target = line.targets.length === 1 ? line.targets[0].text : undefined;
					const other = target && (labels.get(target) ?? lookup(target)?.oid);
					if (!other) {
						return undefined;
					}
					const original = line.commit && lookup(line.commit.text);
					if (original && original.parents.join() === [head, other].join()) {
						head = original.oid;
						break;
					}
					const merged = await this.merge(head, other);
					if ("files" in merged) {
						return { line, files: merged.files };
					}
					head = await this.commit(merged.tree, [head, other]);
					break;
				}
				case "revert":
					return undefined;
			}
		}
		return undefined;
	}

	/** Synchronous, so the objects are removed even when the window is closing. */
	dispose(): void {
		this.disposed = true;
		if (this.objects) {
			rmSync(this.objects, { recursive: true, force: true });
		}
	}

	private environment(): Promise<NodeJS.ProcessEnv> {
		return this.env ??= (async () => {
			const objects = (await this.git.run(["rev-parse", "--git-path", "objects"])).trim();
			this.objects = await fs.mkdtemp(path.join(os.tmpdir(), "rebase-objects-"));
			// Closed while the directory was being made.
			if (this.disposed) {
				this.dispose();
				throw new Error("The simulation was disposed.");
			}
			return {
				...identity,
				GIT_OBJECT_DIRECTORY: this.objects,
				GIT_ALTERNATE_OBJECT_DIRECTORIES: path.resolve(this.git.directory, objects),
			};
		})();
	}

	private async merge(ours: string, theirs: string, base?: string): Promise<Merged> {
		const key = [ours, theirs, base].join(" ");
		let merged = this.merges.get(key);
		if (!merged) {
			const args = ["merge-tree", "--write-tree", "--name-only", "--no-messages", ...base ? [`--merge-base=${base}`] : [], ours, theirs];
			try {
				merged = { tree: (await this.git.run(args, undefined, await this.environment())).trim() };
			} catch (error) {
				const { code, stdout } = error as { code?: number; stdout?: string };
				// Exit status 1 means conflicts, listed after the tree.
				if (code !== 1 || !stdout) {
					throw error;
				}
				merged = { files: stdout.trim().split("\n").slice(1) };
			}
			this.merges.set(key, merged);
		}
		return merged;
	}

	private async commit(tree: string, parents: string[]): Promise<string> {
		const key = [tree, ...parents].join(" ");
		let oid = this.commits.get(key);
		if (!oid) {
			const args = ["commit-tree", tree, ...parents.flatMap(parent => ["-p", parent]), "-m", "simulated"];
			oid = (await this.git.run(args, undefined, await this.environment())).trim();
			this.commits.set(key, oid);
		}
		return oid;
	}
}
