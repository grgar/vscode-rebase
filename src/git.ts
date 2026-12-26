import * as cp from "child_process";
import * as fs from "fs/promises";
import * as path from "path";

export interface Commit {
	oid: string;
	/** Abbreviated as git would in this repository. */
	short: string;
	subject: string;
}

export type Resolution = { oid: string; parents: string[] } | "missing" | "ambiguous";

export interface Ref {
	/** The full name, such as `refs/heads/main`. */
	name: string;
	/** The shortest name that still means this ref, such as `main`. */
	short: string;
	/** The commit it points at, through any tag object. */
	commit: string;
	/** The worktree it is checked out in. */
	worktree?: string;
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

	run(args: string[], input?: string, env?: NodeJS.ProcessEnv): Promise<string> {
		return new Promise((resolve, reject) => {
			const child = cp.execFile(this.executable, ["-c", "core.quotePath=false", ...args],
				{ cwd: this.directory, maxBuffer: 16 * 1024 * 1024, windowsHide: true, env: env && { ...process.env, ...env } },
				// The output of a command that exits non-zero can still matter.
				(error, stdout) => error ? reject(Object.assign(error, { stdout })) : resolve(stdout));
			if (input !== undefined) {
				// Git may exit before reading everything; the exit status reports that.
				child.stdin!.on("error", () => { });
				child.stdin!.end(input);
			}
		});
	}

	/** Looks up what each revision names, in as few git processes as possible. */
	async resolve(revisions: string[]): Promise<Map<string, Resolution>> {
		const resolved = new Map<string, Resolution>();
		const unique = [...new Set(revisions)];
		if (!unique.length) {
			return resolved;
		}
		const found = new Map<string, string[]>();
		const output = await this.run(["cat-file", "--batch-check=%(objectname)"], unique.map(revision => `${revision}^{commit}\n`).join(""));
		output.split("\n").slice(0, unique.length).forEach((line, index) => {
			if (/^[0-9a-f]+$/.test(line)) {
				found.set(line, [...found.get(line) ?? [], unique[index]]);
			} else {
				resolved.set(unique[index], line.endsWith(" ambiguous") ? "ambiguous" : "missing");
			}
		});
		if (found.size) {
			const parents = await this.run(["log", "--no-show-signature", "--no-walk=unsorted", "--stdin", "--format=%H %P"],
				[...found.keys()].join("\n") + "\n");
			for (const line of parents.split("\n").filter(line => line)) {
				const [oid, ...rest] = line.trim().split(" ");
				for (const revision of found.get(oid) ?? []) {
					resolved.set(revision, { oid, parents: rest });
				}
			}
		}
		return resolved;
	}

	/** The files each commit changes, by full hash. */
	async changedFiles(oids: string[]): Promise<Map<string, string[]>> {
		const files = new Map<string, string[]>();
		if (oids.length) {
			const output = await this.run(["log", "--no-show-signature", "--no-walk=unsorted", "--stdin", "--no-renames", "--name-only", "--format=%x01%H"],
				oids.join("\n") + "\n");
			for (const commit of output.split("\x01").slice(1)) {
				const [oid, ...names] = commit.split("\n").filter(line => line);
				files.set(oid, names);
			}
		}
		return files;
	}

	/** `rebase.missingCommitsCheck`, or undefined when it is not set. */
	async missingCommitsCheck(): Promise<string | undefined> {
		try {
			return (await this.run(["config", "--get", "rebase.missingCommitsCheck"])).trim().toLowerCase();
		} catch {
			return undefined;
		}
	}

	/** Labels already made by a rebase in progress. */
	async rewrittenLabels(): Promise<string[]> {
		return (await this.run(["for-each-ref", "--format=%(refname)", "refs/rewritten/"])).split("\n")
			.filter(ref => ref).map(ref => ref.slice("refs/rewritten/".length));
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

	/** The top of the working tree. `--show-toplevel` can't be used from inside the git directory. */
	async workTree(): Promise<string | undefined> {
		const gitDirectory = path.resolve(this.directory, (await this.run(["rev-parse", "--git-dir"])).trim());
		// A linked worktree's git directory records where its .git file is.
		const linked = await fs.readFile(path.join(gitDirectory, "gitdir"), "utf8").catch(() => undefined);
		if (linked) {
			return path.dirname(linked.trim());
		}
		// Submodules record the working tree in their config.
		const configured = await this.run(["config", "--get", "core.worktree"]).catch(() => "");
		if (configured.trim()) {
			return path.resolve(gitDirectory, configured.trim());
		}
		return path.basename(gitDirectory) === ".git" ? path.dirname(gitDirectory) : undefined;
	}

	/** Local branches, tags and remote branches. */
	async refs(): Promise<Ref[]> {
		const output = await this.run(["for-each-ref", "--format=%(refname)%00%(refname:short)%00%(objectname)%00%(*objectname)%00%(worktreepath)%00%(symref)",
			"refs/heads", "refs/tags", "refs/remotes"]);
		return output.split("\n").filter(line => line).flatMap(line => {
			const [name, short, object, peeled, worktree, symref] = line.split("\0");
			// `origin/HEAD` only points at another branch.
			return symref ? [] : [{ name, short, commit: peeled || object, worktree: worktree || undefined }];
		});
	}

	async isAncestor(commit: string, of: string): Promise<boolean> {
		try {
			await this.run(["merge-base", "--is-ancestor", commit, of]);
			return true;
		} catch {
			return false;
		}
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
