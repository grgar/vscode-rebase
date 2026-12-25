import { sameHash, TodoLine } from "./parser";

interface Entry {
	line: TodoLine;
	/** Commits melded into this one. */
	melded: TodoLine[];
}

/** A description of the history a todo list would produce, oldest commit first. */
export function preview(lines: TodoLine[], done: TodoLine[] = [], backup: TodoLine[] = []): string {
	const output: (string | Entry)[] = [];
	const dropped: string[] = [];
	let last: Entry | undefined;
	const describe = (line: TodoLine) => `${line.commit!.text}  ${line.subject}`.trimEnd();

	for (const line of lines) {
		const rest = line.name?.text ?? line.targets.map(target => target.text).join(" ");
		switch (line.command) {
			case "pick":
			case "reword":
			case "edit":
			case "revert":
				if (line.commit) {
					output.push(last = { line, melded: [] });
				}
				break;
			case "squash":
			case "fixup":
				if (line.commit) {
					// With nothing listed before it, it melds into a commit git has already made.
					last ? last.melded.push(line) : output.push(`${line.command} into the previous commit: ${describe(line)}`);
				}
				break;
			case "drop":
				if (line.commit) {
					dropped.push(describe(line));
				}
				break;
			case "merge":
				output.push(`merge ${rest}${line.subject ? `  ${line.subject}` : ""}`);
				last = undefined;
				break;
			case "reset":
				output.push("", `starting again from ${rest || "[new root]"}`);
				last = undefined;
				break;
			case "label":
				output.push(`label ${rest}`);
				break;
			case "update-ref":
				output.push(`move ${rest} here`);
				break;
			case "exec":
				output.push(`run ${line.text.trim().slice(line.word!.text.length).trim()}`);
				break;
			case "break":
				output.push("stop");
				break;
		}
	}

	const listed = [...lines, ...done].flatMap(line => line.commit ? [line.commit.text] : []);
	const removed = lines.some(line => line.command)
		? backup.filter(line => line.commit && !listed.some(hash => sameHash(hash, line.commit!.text))).map(describe)
		: [];

	let number = 0;
	const body = output.flatMap(item => {
		if (typeof item === "string") {
			return [item && `      ${item}`];
		}
		const { line, melded } = item;
		// `fixup -C` and `-c` take over the message; the last one wins.
		const message = [...melded].reverse().find(other => other.flag) ?? line;
		const notes = [
			line.command === "reword" || melded.some(other => other.command === "squash" || other.flag?.text === "-c") ? "message to edit" : "",
			line.command === "edit" ? "stops to amend" : "",
			line.command === "revert" ? "reverted" : "",
		].filter(note => note).join(", ");
		return [
			`${String(++number).padStart(4)}. ${line.commit!.text}  ${message.subject}${notes ? `  (${notes})` : ""}`,
			...melded.map(other => `        + ${other.command}  ${describe(other)}`),
		];
	});

	const section = (title: string, entries: string[]) => entries.length ? ["", title, ...entries.map(entry => `      ${entry}`)] : [];
	return [
		number === 1 ? "1 commit, oldest first" : `${number} commits, oldest first`,
		"",
		...body,
		...section("Dropped", dropped),
		...section("Removed without 'drop'", removed),
	].join("\n") + "\n";
}
