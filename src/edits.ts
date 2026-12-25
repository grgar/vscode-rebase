import { commitCommands, CommandName, TodoLine } from "./parser";

export interface Selection {
	anchor: { line: number; character: number };
	active: { line: number; character: number };
}

export interface Replacement {
	line: number;
	start: number;
	end: number;
	newText: string;
}

/** Lines a selection covers. Like VS Code, a selection ending at the start of a line leaves that line out. */
export function selectedLines({ anchor, active }: Selection): number[] {
	const [start, end] = anchor.line < active.line || (anchor.line === active.line && anchor.character <= active.character)
		? [anchor, active]
		: [active, anchor];
	const last = end.line > start.line && end.character === 0 ? end.line - 1 : end.line;
	return Array.from({ length: last - start.line + 1 }, (_, index) => start.line + index);
}

/** A line whose command can be swapped for another that takes a commit. */
export function takesCommit(line: TodoLine): boolean {
	return !!line.command && !!line.commit && line.command !== "merge" && commitCommands.has(line.command);
}

/** A complete command line, which a `break` can sensibly follow. */
export function isComplete(line: TodoLine): boolean {
	return line.kind === "command" && (line.command === "break" || !!line.commit || !!line.name || line.targets.length > 0
		|| (line.command === "exec" && line.text.trim().includes(" ")));
}

/**
 * Whether a key pressed without Vim is a shortcut rather than text being typed: the cursor is on the command of
 * a line the shortcut applies to, or whole lines are selected.
 */
export function isShortcut(lines: TodoLine[], selections: readonly Selection[], applies: (line: TodoLine) => boolean): boolean {
	return selections.every(selection => {
		// A selection can briefly lag behind an edit that removed lines.
		const covered = selectedLines(selection).map(index => lines[index]).filter(line => line);
		if (selection.anchor.line !== selection.active.line) {
			return covered.some(applies);
		}
		const [line] = covered;
		return !!line && applies(line) && Math.max(selection.anchor.character, selection.active.character) <= line.word!.end;
	});
}

/** Changes the command of each line that takes a commit. */
export function setCommand(lines: TodoLine[], indexes: number[], command: CommandName): Replacement[] {
	return [...new Set(indexes)].map(index => lines[index]).filter(takesCommit).map(line => {
		// `-C` and `-c` only mean something to `fixup`, so other commands drop them.
		const flag = command === "fixup" ? undefined : line.flag;
		return flag
			? { line: line.index, start: line.word!.start, end: line.commit!.start, newText: `${command} ` }
			: { line: line.index, start: line.word!.start, end: line.word!.end, newText: command };
	});
}
