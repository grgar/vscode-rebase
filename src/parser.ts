export const commands = [
	{ name: "pick", short: "p", description: "Use commit" },
	{ name: "reword", short: "r", description: "Use commit, but edit the commit message" },
	{ name: "edit", short: "e", description: "Use commit, but stop for amending" },
	{ name: "squash", short: "s", description: "Use commit, but meld into previous commit" },
	{ name: "fixup", short: "f", description: "Like squash, but keep only the previous commit's message" },
	{ name: "exec", short: "x", description: "Run a shell command (the rest of the line)" },
	{ name: "break", short: "b", description: "Stop here (continue with git rebase --continue)" },
	{ name: "drop", short: "d", description: "Remove commit" },
	{ name: "label", short: "l", description: "Label current HEAD with a name" },
	{ name: "reset", short: "t", description: "Reset HEAD to a label" },
	{ name: "merge", short: "m", description: "Create a merge commit" },
	{ name: "update-ref", short: "u", description: "Update a ref to this position when the rebase finishes" },
	{ name: "noop", short: undefined, description: "Do nothing" },
	{ name: "revert", short: undefined, description: "Revert commit" },
] as const;

export type CommandName = typeof commands[number]["name"];

export function commandNamed(word: string) {
	return commands.find(command => command.name === word || command.short === word);
}

export interface Token {
	text: string;
	start: number;
	end: number;
}

export interface Problem {
	code: "unknown-command" | "missing-argument" | "unexpected-argument" | "invalid-name";
	message: string;
	start: number;
	end: number;
}

export interface TodoLine {
	index: number;
	text: string;
	kind: "blank" | "comment" | "command" | "unknown";
	command?: CommandName;
	/** The command as written, long or short. */
	word?: Token;
	/** `-C` or `-c` of `fixup` and `merge`. */
	flag?: Token;
	/** The commit this line names. */
	commit?: Token;
	/** Labels (or revisions) that `reset` and `merge` refer to. */
	targets: Token[];
	/** The name that `label` or `update-ref` defines. */
	name?: Token;
	/** The commit subject shown after the commit. */
	subject: string;
	problems: Problem[];
}

/** Commands whose argument is a commit. `merge` only takes one after `-C` or `-c`. */
export const commitCommands: ReadonlySet<CommandName> = new Set<CommandName>(["pick", "reword", "edit", "squash", "fixup", "drop", "revert"]);

/**
 * The comment prefix (core.commentString) as used by the help text git appends to the todo list.
 * Falls back to `#`, git's default.
 */
export function detectCommentPrefix(lines: readonly string[]): string {
	for (const line of lines) {
		const match = /^(\S{1,8}?) p, pick /.exec(line);
		if (match) {
			return match[1];
		}
	}
	return "#";
}

export function parse(lines: readonly string[], commentPrefix = detectCommentPrefix(lines)): TodoLine[] {
	return lines.map((text, index) => parseLine(text, index, commentPrefix));
}

/** Whether two ways of writing a commit hash can mean the same commit. */
export function sameHash(a: string, b: string): boolean {
	return a.startsWith(b) || b.startsWith(a);
}

/** The rules of `git check-ref-format`, for a name containing at least one slash. */
export function isValidRef(name: string): boolean {
	return !/[\x00-\x20\x7f~^:?*[\\]|\.\.|@\{|\/\/|^\/|\/$|\.$/.test(name)
		&& name.split("/").every(part => !part.startsWith(".") && !part.endsWith(".lock"));
}

export function isValidLabel(name: string): boolean {
	return name !== "#" && isValidRef(`refs/rewritten/${name}`);
}

function tokens(text: string): Token[] {
	return Array.from(text.matchAll(/\S+/g), match => ({ text: match[0], start: match.index!, end: match.index! + match[0].length }));
}

function parseLine(text: string, index: number, commentPrefix: string): TodoLine {
	const line: TodoLine = { index, text, kind: "command", targets: [], subject: "", problems: [] };
	const [word, ...args] = tokens(text);
	if (!word) {
		line.kind = "blank";
		return line;
	}
	if (word.text.startsWith(commentPrefix)) {
		line.kind = "comment";
		return line;
	}
	line.word = word;
	const command = commandNamed(word.text);
	if (!command) {
		line.kind = "unknown";
		line.problems.push({ code: "unknown-command", message: `Unknown command '${word.text}'`, start: word.start, end: word.end });
		return line;
	}
	line.command = command.name;

	const end = text.trimEnd().length;
	const problem = (code: Problem["code"], message: string, start = word.start) =>
		line.problems.push({ code, message, start, end });
	const missing = (what: string) => problem("missing-argument", `'${command.name}' needs ${what}`);

	if (command.name === "break" || command.name === "noop") {
		if (args.length) {
			problem("unexpected-argument", `'${command.name}' does not accept arguments`, args[0].start);
		}
		return line;
	}

	/** Takes `-C` or `-c`, which git also accepts joined to the argument. */
	const takeFlag = () => {
		const first = args[0];
		if (first && /^-[Cc]/.test(first.text)) {
			line.flag = { text: first.text.slice(0, 2), start: first.start, end: first.start + 2 };
			if (first.text.length > 2) {
				args[0] = { text: first.text.slice(2), start: first.start + 2, end: first.end };
			} else {
				args.shift();
			}
		}
	};

	switch (command.name) {
		case "exec":
			if (!args.length) {
				missing("a command to run");
			}
			break;
		case "label":
		case "update-ref": {
			if (!args.length) {
				missing(command.name === "label" ? "a label" : "a ref");
				break;
			}
			const start = args[0].start;
			const name = { text: text.slice(start, end), start, end };
			line.name = name;
			if (command.name === "label" && !isValidLabel(name.text)) {
				problem("invalid-name", `'${name.text}' is not a valid label`, start);
			} else if (command.name === "update-ref" && !(name.text.startsWith("refs/") && isValidRef(name.text))) {
				problem("invalid-name", `'update-ref' needs a full ref name such as refs/heads/${name.text.replace(/\s+/g, "-")}`, start);
			}
			break;
		}
		case "reset":
			if (!args.length) {
				missing("a label");
			} else if (!text.slice(args[0].start).startsWith("[new root]")) {
				line.targets = [args[0]];
			}
			break;
		case "merge": {
			takeFlag();
			if (line.flag) {
				line.commit = args.shift();
				if (!line.commit) {
					missing("a commit");
					break;
				}
			}
			const oneline = args.findIndex(arg => arg.text === "#");
			line.targets = oneline === -1 ? args : args.slice(0, oneline);
			line.subject = oneline === -1 ? "" : text.slice(args[oneline].end).trim();
			if (!line.targets.length) {
				missing("a label to merge");
			}
			break;
		}
		default: {
			if (command.name === "fixup") {
				takeFlag();
			}
			line.commit = args[0];
			if (!line.commit) {
				missing("a commit");
				break;
			}
			// Newer git writes `pick <commit> # <subject>`, older git omits the `#`.
			line.subject = text.slice(line.commit.end).trim().replace(/^#(\s+|$)/, "");
		}
	}
	return line;
}
