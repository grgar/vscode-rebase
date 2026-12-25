import * as cp from "child_process";

export interface Commit {
	oid: string;
	/** Abbreviated as git would in this repository. */
	short: string;
	subject: string;
}

export interface CommitDetails {
	oid: string;
	author: string;
	date: string;
	message: string;
	stat: string;
}

/** Read-only git queries, run from the directory holding the todo list so git finds its repository or worktree. */
export class Git {
	constructor(readonly directory: string, private readonly executable = "git") { }

	/** `git show` options that stop repository config from running other programs. */
	private static readonly safe = ["--no-ext-diff", "--no-textconv", "--no-show-signature", "--no-color"];

	run(args: string[], input?: string): Promise<string> {
		return new Promise((resolve, reject) => {
			const child = cp.execFile(this.executable, ["-c", "core.quotePath=false", ...args],
				{ cwd: this.directory, maxBuffer: 16 * 1024 * 1024, windowsHide: true },
				(error, stdout) => error ? reject(error) : resolve(stdout));
			if (input !== undefined) {
				// Git may exit before reading everything; the exit status reports that.
				child.stdin!.on("error", () => { });
				child.stdin!.end(input);
			}
		});
	}

	/** Branches, tags and remote branches, newest commits first. */
	async recentCommits(limit: number): Promise<Commit[]> {
		const output = await this.run(["log", "--no-show-signature", `--max-count=${limit}`,
			"--format=%H%x00%h%x00%s", "HEAD", "--branches", "--tags", "--remotes", "--"]);
		return output.split("\n").filter(line => line).map(line => {
			const [oid, short, subject] = line.split("\0");
			return { oid, short, subject };
		});
	}

	async branches(): Promise<string[]> {
		return (await this.run(["for-each-ref", "--format=%(refname)", "refs/heads"])).split("\n").filter(ref => ref);
	}

	async show(oid: string): Promise<string> {
		return this.run(["show", ...Git.safe, "-m", "--first-parent", "--stat", "--patch", "--format=fuller", oid, "--"]);
	}

	async details(revision: string): Promise<CommitDetails> {
		const output = await this.run(["show", ...Git.safe, "-m", "--first-parent", "--stat", "--date=short",
			"--format=%H%x00%an%x00%ad%x00%B%x00", "--end-of-options", `${revision}^{commit}`, "--"]);
		const [oid, author, date, message, stat] = output.split("\0");
		return { oid, author, date, message: message.trim(), stat: stat.replace(/^\n+|\n+$/g, "") };
	}
}
