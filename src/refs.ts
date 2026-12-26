import type { Ref } from "./git";
import { TodoLine } from "./parser";

/** The last line of the commit at `index` together with everything melded into it. */
export function groupEnd(lines: TodoLine[], index: number): number {
	let end = index;
	for (let next = index + 1; next < lines.length; next++) {
		const { command } = lines[next];
		if (command === "squash" || command === "fixup") {
			end = next;
		} else if (command && command !== "drop") {
			break;
		}
	}
	return end;
}

export interface Insertion {
	/** The line of the commit the ref should follow. */
	line: number;
	ref: string;
}

/** The lines of the list with an `update-ref` after each given commit and whatever melds into it. */
export function addUpdateRefs(lines: TodoLine[], insertions: Insertion[]): string[] {
	const after = new Map<number, string[]>();
	for (const { line, ref } of insertions) {
		const end = groupEnd(lines, line);
		after.set(end, [...after.get(end) ?? [], `update-ref ${ref}`]);
	}
	return lines.flatMap(line => [line.text, ...after.get(line.index) ?? []]);
}

export function updatedRefs(lines: TodoLine[]): Set<string> {
	return new Set(lines.flatMap(line => line.command === "update-ref" && line.name ? [line.name.text] : []));
}

/**
 * Local branches that point at a commit being rebased but have no `update-ref` line, so would be left on the old
 * commits: what `git rebase --update-refs` adds.
 */
export function missingBranches(lines: TodoLine[], done: TodoLine[], refs: Ref[], oid: (hash: string) => string, head?: string): (Insertion & { worktree?: string })[] {
	const listed = updatedRefs([...done, ...lines]);
	return lines.flatMap(line => !line.commit || line.command === "drop" ? [] : refs
		.filter(ref => ref.name.startsWith("refs/heads/") && ref.name !== head && !listed.has(ref.name) && ref.commit === oid(line.commit!.text))
		.map(ref => ({ line: line.index, ref: ref.name, worktree: ref.worktree })));
}

/** Where a ref sorts: local branches first, then tags, then remote branches. */
function rank(ref: Ref): number {
	return ref.name.startsWith("refs/heads/") ? 0 : ref.name.startsWith("refs/tags/") ? 1 : 2;
}

export interface Decoration {
	ref: Ref;
	label: string;
	/** A local branch the rebase would leave on the commit, having no `update-ref` line. */
	stays: boolean;
}

/** The refs pointing at a commit, as `git log --decorate` lists them. */
export function decorations(refs: Ref[], commit: string, updated: Set<string>, head?: string): Decoration[] {
	return refs.filter(ref => ref.commit === commit).sort((a, b) => rank(a) - rank(b)).map(ref => {
		const stays = rank(ref) === 0 && ref.name !== head && !updated.has(ref.name);
		return { ref, stays, label: `${rank(ref) === 1 ? "tag: " : ""}${ref.short}${stays ? " (stays)" : ""}` };
	});
}
