import { commitCommands, sameHash, TodoLine } from "./parser";

const prefix = /^(fixup|squash|amend)! /;

/**
 * The lines of the list with `fixup!`, `squash!` and `amend!` commits moved under the commits they amend, as
 * `git rebase --autosquash` would, or undefined when there is nothing to move.
 */
export function autosquash(lines: TodoLine[]): { text: string[]; moved: number } | undefined {
	const commits: TodoLine[] = [];
	const followers = new Map<TodoLine, { line: TodoLine; text: string }[]>();
	const moved = new Set<TodoLine>();

	for (const line of lines) {
		if (!line.commit || line.command === "merge" || !line.command || !commitCommands.has(line.command)) {
			continue;
		}
		const kind = prefix.exec(line.subject)?.[1];
		if (kind && line.command === "pick") {
			let wanted = line.subject;
			while (prefix.test(wanted)) {
				wanted = wanted.replace(prefix, "");
			}
			const target = commits.find(commit => commit.subject === wanted)
				?? (/^[0-9a-f]{4,}$/.test(wanted) ? commits.find(commit => sameHash(commit.commit!.text, wanted)) : undefined)
				?? commits.find(commit => commit.subject.startsWith(wanted));
			if (target) {
				const command = kind === "amend" ? "fixup -C" : kind;
				const text = line.text.slice(0, line.word!.start) + command + line.text.slice(line.word!.end);
				followers.set(target, [...followers.get(target) ?? [], { line, text }]);
				moved.add(line);
			}
		}
		// Like git, never move a fixup under a dropped commit.
		if (line.command !== "drop") {
			commits.push(line);
		}
	}
	if (!moved.size) {
		return undefined;
	}

	const emit = (line: TodoLine, text: string): string[] =>
		[text, ...(followers.get(line) ?? []).flatMap(follower => emit(follower.line, follower.text))];
	return { text: lines.filter(line => !moved.has(line)).flatMap(line => emit(line, line.text)), moved: moved.size };
}
