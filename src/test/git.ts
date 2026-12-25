import * as cp from "child_process";
import * as fs from "fs/promises";
import * as os from "os";
import * as path from "path";

const env = {
	...process.env,
	GIT_AUTHOR_NAME: "Test", GIT_AUTHOR_EMAIL: "test@example.com",
	GIT_COMMITTER_NAME: "Test", GIT_COMMITTER_EMAIL: "test@example.com",
	GIT_CONFIG_GLOBAL: os.devNull, GIT_CONFIG_NOSYSTEM: "1",
};

export class Repository {
	private todos = 0;

	private constructor(readonly root: string) { }

	static async create(subjects: string[]): Promise<Repository> {
		const repository = new Repository(await fs.mkdtemp(path.join(os.tmpdir(), "rebase-test-")));
		repository.git("init", "-q", "-b", "main");
		for (const subject of subjects) {
			await repository.commit(subject);
		}
		return repository;
	}

	git(...args: string[]): string {
		return cp.execFileSync("git", args, { cwd: this.root, env, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
	}

	async commit(subject: string): Promise<string> {
		await fs.writeFile(path.join(this.root, `${subject.replace(/\W+/g, "-")}.txt`), subject);
		this.git("add", "-A");
		this.git("commit", "-q", "-m", subject);
		return this.git("rev-parse", "--short", "HEAD");
	}

	/** The todo list git would open in the editor for `git rebase -i`. */
	async todo(...args: string[]): Promise<string[]> {
		const copy = path.join(this.root, ".git", "todo-copy");
		await fs.rm(copy, { force: true });
		// The editor fails after copying the list, so git stops there and history stays as it was.
		const { error } = cp.spawnSync("git", ["rebase", "-i", ...args], {
			cwd: this.root,
			env: { ...env, GIT_SEQUENCE_EDITOR: `f() { cp "$1" '${copy.replace(/\\/g, "/")}'; false; }; f` },
			stdio: "ignore",
		});
		if (error) {
			throw error;
		}
		return (await fs.readFile(copy, "utf8")).split("\n");
	}

	/** Writes the files git leaves beside the todo list while it is being edited. */
	async writeTodo(todo: string[], files: { [name: string]: string[] } = {}): Promise<string> {
		// A new directory each time, so VS Code never hands back an earlier test's document.
		const directory = path.join(this.root, ".git", `rebase-merge-${this.todos++}`);
		await fs.mkdir(directory, { recursive: true });
		for (const [name, lines] of Object.entries({ "git-rebase-todo": todo, ...files })) {
			await fs.writeFile(path.join(directory, name), lines.join("\n") + "\n");
		}
		return path.join(directory, "git-rebase-todo");
	}
}
