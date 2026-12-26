import * as fs from "fs/promises";
import * as path from "path";
import * as vscode from "vscode";
import { commitUri } from "./commit";
import { parse, TodoLine } from "./parser";
import { gitFor } from "./todo";

/** The parts of the built-in Git extension's API used here. */
interface Repository {
	rootUri: vscode.Uri;
	state: { mergeChanges: unknown[]; onDidChange: vscode.Event<void> };
}

interface GitAPI {
	repositories: Repository[];
	onDidOpenRepository: vscode.Event<Repository>;
	onDidCloseRepository: vscode.Event<Repository>;
}

export interface Progress {
	done: TodoLine[];
	/** The line git stopped on. */
	current: TodoLine;
	todo: TodoLine[];
	/** The branch being rebased, unless HEAD was detached. */
	branch?: string;
	onto?: string;
}

/** Where a stopped rebase has got to, from the files git keeps in its directory. */
export async function readProgress(gitDirectory: string): Promise<Progress | undefined> {
	const read = (name: string) => fs.readFile(path.join(gitDirectory, "rebase-merge", name), "utf8").then(text => text.trim(), () => "");
	const commands = async (name: string) => parse((await read(name)).split(/\r?\n/)).filter(line => line.command);
	const [done, todo, head, onto] = await Promise.all([commands("done"), commands("git-rebase-todo"), read("head-name"), read("onto")]);
	// Nothing is done while the list is first being edited.
	const current = done.pop();
	if (!current) {
		return undefined;
	}
	// A command that could not run is put back at the start of the list.
	if (current.command !== "break" && todo[0]?.text === current.text) {
		todo.shift();
	}
	return { done, current, todo, branch: head.startsWith("refs/heads/") ? head.slice("refs/heads/".length) : undefined, onto: onto.slice(0, 7) };
}

type Status = "done" | "current" | "todo";

interface Step {
	line: TodoLine;
	status: Status;
	repository: Repository;
}

interface Rebase {
	repository: Repository;
	steps: Step[];
	summary: string;
}

type Node = Rebase | Step;

function stepItem({ line, status, repository }: Step): vscode.TreeItem {
	const hash = line.commit?.text.slice(0, 7);
	const rest = line.text.slice(line.word!.end).trim();
	const item = new vscode.TreeItem(line.subject || (line.commit ? hash! : rest || line.command!));
	const conflicted = status === "current" && repository.state.mergeChanges.length > 0;
	// The state comes first so a narrow view doesn't cut it off.
	const state = conflicted ? "conflicts ·" : status === "current" && "stopped here ·";
	item.description = [state, line.command, line.subject && hash].filter(Boolean).join(" ");
	item.tooltip = line.text;
	item.iconPath = conflicted ? new vscode.ThemeIcon("warning", new vscode.ThemeColor("list.warningForeground"))
		: status === "current" ? new vscode.ThemeIcon("debug-stackframe")
			: status === "done" ? new vscode.ThemeIcon("check", new vscode.ThemeColor("disabledForeground"))
				: new vscode.ThemeIcon("circle-outline");
	if (line.commit && /^[0-9a-f]+$/.test(line.commit.text)) {
		item.command = { command: "vscode.open", title: "Show Diff", arguments: [commitUri(repository.rootUri.fsPath, line.commit.text)] };
	}
	return item;
}

export function registerProgress(): vscode.Disposable[] {
	const changed = new vscode.EventEmitter<void>();
	const disposables: vscode.Disposable[] = [changed];
	const gitDirectories = new Map<Repository, Promise<string | undefined>>();
	let api: GitAPI | undefined;
	let rebases: Rebase[] = [];
	let latest = 0;

	const view = vscode.window.createTreeView<Node>("rebase.progress", {
		treeDataProvider: {
			onDidChangeTreeData: changed.event,
			getChildren: node => !node ? rebases.length === 1 ? rebases[0].steps : rebases : "steps" in node ? node.steps : [],
			getParent: node => "steps" in node || rebases.length === 1 ? undefined : rebases.find(rebase => rebase.steps.includes(node)),
			getTreeItem: node => {
				if (!("steps" in node)) {
					return stepItem(node);
				}
				const item = new vscode.TreeItem(path.basename(node.repository.rootUri.fsPath), vscode.TreeItemCollapsibleState.Expanded);
				item.description = node.summary;
				return item;
			},
		},
	});

	const rebaseIn = async (repository: Repository): Promise<Rebase | undefined> => {
		let directory = gitDirectories.get(repository);
		if (!directory) {
			directory = Promise.resolve(gitFor(repository.rootUri.fsPath)?.run(["rev-parse", "--absolute-git-dir"])).then(output => output?.trim(), () => undefined);
			gitDirectories.set(repository, directory);
		}
		const gitDirectory = await directory;
		const progress = gitDirectory ? await readProgress(gitDirectory) : undefined;
		if (!progress) {
			return undefined;
		}
		const { done, current, todo, branch, onto } = progress;
		const step = (status: Status) => (line: TodoLine): Step => ({ line, status, repository });
		return {
			repository,
			steps: [...done.map(step("done")), step("current")(current), ...todo.map(step("todo"))],
			summary: `${branch ?? "HEAD"} onto ${onto} · ${done.length + 1} of ${done.length + 1 + todo.length}`,
		};
	};

	const reveal = () => {
		const current = rebases[0]?.steps.find(step => step.status === "current");
		if (current && view.visible) {
			// Revealing fails if the tree changes under it, and the next refresh reveals again.
			view.reveal(current, { select: true }).then(undefined, () => { });
		}
	};

	const refresh = async () => {
		const request = ++latest;
		const found = await Promise.all((api?.repositories ?? []).map(rebaseIn));
		// A newer refresh supersedes this one.
		if (request !== latest) {
			return;
		}
		rebases = found.filter((rebase): rebase is Rebase => !!rebase);
		view.description = rebases.length === 1 ? rebases[0].summary : undefined;
		await vscode.commands.executeCommand("setContext", "rebase.inProgress", rebases.length > 0);
		changed.fire();
		reveal();
	};

	// The Git extension reads the status again whenever anything in the git directory changes.
	const watch = (repository: Repository) => {
		disposables.push(repository.state.onDidChange(refresh));
		refresh();
	};

	const start = async () => {
		const extension = vscode.extensions.getExtension<{ enabled: boolean; getAPI(version: 1): GitAPI }>("vscode.git");
		const exports = await extension?.activate();
		if (api || !exports?.enabled) {
			return;
		}
		api = exports.getAPI(1);
		disposables.push(api.onDidOpenRepository(watch), api.onDidCloseRepository(refresh));
		api.repositories.forEach(watch);
	};

	// Neither the Git extension nor git runs until the workspace is trusted.
	if (vscode.workspace.isTrusted) {
		start();
	}

	disposables.push(view, view.onDidChangeVisibility(reveal), vscode.workspace.onDidGrantWorkspaceTrust(start));
	return [{ dispose: () => disposables.forEach(disposable => disposable.dispose()) }];
}
