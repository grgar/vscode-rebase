import type { Ref, Resolution } from "./git";
import { commandNamed, commands, commitCommands, sameHash, TodoLine } from "./parser";
import { groupEnd } from "./refs";

export interface Edit {
	title: string;
	start: { line: number; character: number };
	end: { line: number; character: number };
	newText: string;
}

export interface Diagnosis {
	code: string;
	severity: "error" | "warning";
	message: string;
	line: number;
	start: number;
	end: number;
	fixes: Edit[];
}

export interface Facts {
	lines: TodoLine[];
	done: TodoLine[];
	backup?: TodoLine[];
	/** `rebase.missingCommitsCheck` */
	missingCommits?: string;
	/** Labels a rebase in progress has already made. */
	rewrittenLabels?: string[];
	/** What git says each commit and label target is. Undefined when git can't be asked. */
	resolved?: Map<string, Resolution>;
	/** The files each commit changes, by full hash. */
	files?: Map<string, string[]>;
	/** Local branches and tags. */
	refs?: Ref[];
	/** The branch being rebased. */
	head?: string;
	/** Commits outside the list that moving a ref away from would not lose, being part of the new base. */
	kept?: Set<string>;
}

/** Revisions that `check` needs git to resolve. */
export function revisions({ lines, done, backup }: Facts): string[] {
	return [
		...[...lines, ...done, ...backup ?? []].flatMap(line => line.commit ? [line.commit.text] : []),
		...lines.flatMap(line => line.targets.map(target => target.text)),
	];
}

export function check(facts: Facts): Diagnosis[] {
	const { lines, done, resolved } = facts;
	const diagnoses: Diagnosis[] = [];

	const report = (line: TodoLine, code: string, message: string, at: { start: number; end: number } = line.word!, fixes: Edit[] = [], severity: Diagnosis["severity"] = "error") =>
		diagnoses.push({ code, severity, message, line: line.index, start: at.start, end: at.end, fixes });
	const replace = (title: string, line: TodoLine, at: { start: number; end: number }, newText: string): Edit =>
		({ title, start: { line: line.index, character: at.start }, end: { line: line.index, character: at.end }, newText });

	const key = (hash: string) => {
		const resolution = resolved?.get(hash);
		return typeof resolution === "object" ? resolution.oid : hash;
	};

	const labels = new Set([...facts.rewrittenLabels ?? [], ...done.flatMap(line => line.command === "label" && line.name ? [line.name.text] : [])]);
	const later = new Set(lines.flatMap(line => line.command === "label" && line.name ? [line.name.text] : []));
	// Once git has run a command, `squash` and `fixup` have something to meld into.
	let previous = done.some(line => line.command);
	const seen: string[] = [];
	// Files changed by the commit that the next `squash` or `fixup` melds into, when known.
	let group: Set<string> | undefined;
	const changed = (line: TodoLine) => facts.files?.get(key(line.commit!.text));

	for (const line of lines) {
		for (const problem of line.problems) {
			const fixes: Edit[] = [];
			if (problem.code === "unknown-command") {
				const closest = closestCommand(line.word!.text);
				if (closest) {
					fixes.push(replace(`Change to '${closest}'`, line, line.word!, closest));
				}
			} else if (line.command === "update-ref" && line.name && /^(?!refs\/)\S+$/.test(line.name.text)) {
				const ref = `refs/heads/${line.name.text}`;
				fixes.push(replace(`Change to '${ref}'`, line, line.name, ref));
			}
			report(line, problem.code, problem.message, problem, fixes);
		}
		const command = line.command;
		if (!command) {
			continue;
		}

		if (!previous && (command === "squash" || command === "fixup")) {
			report(line, "no-previous-commit", `There is no earlier commit to ${command} into`, line.word, [replace("Change to 'pick'", line, {
				start: line.word!.start,
				// `-C` may be joined to the hash, so keep the space by replacing up to the commit.
				end: line.flag && line.commit ? line.commit.start : line.flag?.end ?? line.word!.end,
			}, line.flag && line.commit ? "pick " : "pick")]);
		} else if (command !== "noop" && command !== "drop") {
			previous = true;
		}

		if (line.commit) {
			const resolution = resolved?.get(line.commit.text);
			if (resolution === "missing") {
				report(line, "missing-object", `No commit '${line.commit.text}' in this repository`, line.commit);
			} else if (resolution === "ambiguous") {
				report(line, "ambiguous", `'${line.commit.text}' could be more than one commit; type more of the hash`, line.commit);
			} else if (resolution && resolution.parents.length > 1 && ["pick", "reword", "edit", "squash", "fixup"].includes(command)) {
				report(line, "merge-commit", `'${command}' can't take a merge commit; use 'merge -C' to replay it`, line.commit);
			}
			if (command !== "merge" && commitCommands.has(command)) {
				const hash = key(line.commit.text);
				if (seen.some(other => sameHash(other, hash))) {
					report(line, "duplicate", `'${line.commit.text}' is already in the list`, line.commit, [{
						title: "Delete this line",
						start: { line: line.index, character: 0 },
						end: { line: line.index + 1, character: 0 },
						newText: "",
					}], "warning");
				}
				seen.push(hash);
			}
		}

		if (command === "pick" || command === "reword" || command === "edit" || command === "revert") {
			const files = line.commit && changed(line);
			group = files && new Set(files);
		} else if ((command === "squash" || command === "fixup") && line.commit) {
			const files = changed(line);
			// Squashing unrelated changes together is often meant; a fixup of something else rarely is.
			if (command === "fixup" && files?.length && group && !files.some(file => group!.has(file))) {
				report(line, "unrelated-fixup", "This fixup changes none of the files in the commit it melds into", line.commit, [], "warning");
			}
			files?.forEach(file => group?.add(file));
		} else if (command === "label" || command === "reset" || command === "merge") {
			group = undefined;
		}

		for (const target of line.targets) {
			if (labels.has(target.text) || typeof resolved?.get(target.text) === "object") {
				continue;
			}
			if (later.has(target.text)) {
				report(line, "label-order", `Label '${target.text}' is only defined further down`, target);
			} else if (resolved) {
				report(line, "unknown-label", `No label or commit called '${target.text}'`, target);
			}
		}
		if (command === "label" && line.name) {
			labels.add(line.name.text);
		}
	}

	diagnoses.push(...removedCommits(facts, key), ...updateRefs(facts, key), ...removedRefs(facts, key));
	return diagnoses;
}

function removedCommits({ lines, done, backup, missingCommits }: Facts, key: (hash: string) => string): Diagnosis[] {
	const first = lines.find(line => line.command || line.kind === "unknown");
	// An empty list aborts the rebase, which loses nothing.
	if (!backup || !first || missingCommits === "ignore") {
		return [];
	}
	const find = (where: TodoLine[], hash: string) => where.find(line => line.commit && sameHash(key(line.commit.text), key(hash)));

	return backup.flatMap((removed, index): Diagnosis[] => {
		const hash = removed.commit?.text;
		if (!hash || find(lines, hash) || find(done, hash)) {
			return [];
		}
		// Put it back after the closest commit that preceded it and is still listed.
		const before = backup.slice(0, index).reverse()
			.map(line => line.commit && find(lines, line.commit.text))
			.find(line => line);
		const restore = (title: string, text: string): Edit => before
			? { title, start: { line: before.index, character: before.text.length }, end: { line: before.index, character: before.text.length }, newText: `\n${text}` }
			: { title, start: { line: first.index, character: 0 }, end: { line: first.index, character: 0 }, newText: `${text}\n` };

		const fixes = [restore(`Restore '${removed.text}'`, removed.text)];
		if (removed.command !== "merge") {
			fixes.push(restore(`Add back as 'drop ${hash}'`, `drop ${removed.text.slice(removed.commit!.start)}`));
		}
		return [{
			code: "removed-commit",
			severity: missingCommits === "error" ? "error" : "warning",
			message: `Commit ${hash} was removed${removed.subject ? ` (${removed.subject})` : ""}. Use 'drop' to remove it on purpose.`,
			line: first.index,
			start: first.word!.start,
			end: first.word!.end,
			fixes,
		}];
	});
}

/** What git would do with each `update-ref` line. It checks none of this when the list is saved. */
function updateRefs({ lines, done, backup, resolved, refs, head, kept }: Facts, key: (hash: string) => string): Diagnosis[] {
	const rebased = new Set([...lines, ...done, ...backup ?? []].flatMap(line => line.commit ? [key(line.commit.text)] : []));
	const seen = new Set(done.flatMap(line => line.command === "update-ref" && line.name ? [line.name.text] : []));

	return lines.flatMap((line): Diagnosis[] => {
		const name = line.command === "update-ref" && !line.problems.length ? line.name : undefined;
		if (!name) {
			return [];
		}
		const found = (code: string, severity: Diagnosis["severity"], message: string): Diagnosis[] => [{
			code, severity, message, line: line.index, start: name.start, end: name.end,
			fixes: [{ title: "Delete this line", start: { line: line.index, character: 0 }, end: { line: line.index + 1, character: 0 }, newText: "" }],
		}];
		const short = name.text.replace(/^refs\/(heads|tags)\//, "");
		const duplicate = seen.has(name.text);
		seen.add(name.text);

		if (name.text === head) {
			return found("update-head", "error", `'${short}' is the branch being rebased, and would be left here without the commits below`);
		}
		if (duplicate) {
			return found("duplicate-ref", "warning", `'${short}' is updated more than once; only the last one counts`);
		}
		const clash = refs?.find(ref => ref.name.startsWith(`${name.text}/`) || name.text.startsWith(`${ref.name}/`));
		if (clash) {
			return found("ref-clash", "error", `'${short}' can't be created because '${clash.name}' exists`);
		}
		const existing = refs?.find(ref => ref.name === name.text);
		if (existing?.worktree) {
			return found("ref-checked-out", "warning", `'${short}' is checked out at ${existing.worktree}, which would be left out of date`);
		}
		if (existing && resolved && !rebased.has(existing.commit) && !kept?.has(existing.commit)) {
			return found("ref-moved", "warning", `'${short}' points at ${existing.commit.slice(0, 7)}, which isn't being rebased; moving it here leaves that behind`);
		}
		return [];
	});
}

/** Branches whose `update-ref` line was deleted, which git then leaves on the old commits. */
function removedRefs({ lines, done, backup }: Facts, key: (hash: string) => string): Diagnosis[] {
	const first = lines.find(line => line.command || line.kind === "unknown");
	if (!backup || !first) {
		return [];
	}
	const listed = new Set([...lines, ...done].flatMap(line => line.command === "update-ref" && line.name ? [line.name.text] : []));

	return backup.flatMap((removed, index): Diagnosis[] => {
		const name = removed.command === "update-ref" ? removed.name?.text : undefined;
		if (!name || listed.has(name)) {
			return [];
		}
		// Put it back after the commit it followed, wherever that is now.
		const commit = backup.slice(0, index).reverse().find(line => line.commit)?.commit?.text;
		const followed = commit ? lines.find(line => line.commit && sameHash(key(line.commit.text), key(commit))) : undefined;
		const after = followed ? lines[groupEnd(lines, followed.index)] : undefined;
		const at = after ? { line: after.index, character: after.text.length } : { line: first.index, character: 0 };
		return [{
			code: "removed-ref",
			severity: "warning",
			message: `'${name.replace(/^refs\/(heads|tags)\//, "")}' will stay on the old commits: its update-ref line was removed`,
			line: first.index,
			start: first.word!.start,
			end: first.word!.end,
			fixes: [{ title: `Restore '${removed.text}'`, start: at, end: at, newText: after ? `\n${removed.text}` : `${removed.text}\n` }],
		}];
	});
}

/** The command a mistyped word most likely meant. */
function closestCommand(word: string): string | undefined {
	if (commandNamed(word.toLowerCase())) {
		return commandNamed(word.toLowerCase())!.name;
	}
	const [best] = commands.map(command => ({ name: command.name, distance: distance(word.toLowerCase(), command.name) }))
		.sort((a, b) => a.distance - b.distance);
	return best.distance <= 2 && best.distance < word.length ? best.name : undefined;
}

/** Levenshtein distance. */
function distance(a: string, b: string): number {
	let row = Array.from({ length: b.length + 1 }, (_, j) => j);
	for (let i = 1; i <= a.length; i++) {
		const next = [i];
		for (let j = 1; j <= b.length; j++) {
			next[j] = Math.min(row[j] + 1, next[j - 1] + 1, row[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
		}
		row = next;
	}
	return row[b.length];
}
