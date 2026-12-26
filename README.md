# Git Rebase

Completion, checking and shortcuts for the todo list of `git rebase -i`.

## Editing

- **Completion** of commands, commit hashes (commits you removed come first), `fixup` and `merge` flags, labels, branches and tags.
- **Highlighting** of every command, including `label`, `reset`, `merge` and `update-ref`, and of the shell written on `exec` lines.
- **Commit details** on hover. <kbd>Ctrl</kbd>/<kbd>Cmd</kbd>+click a hash to open its diff.
- **Problems** as you type: unknown commands and commits, `squash` or `fixup` with nothing before it, labels used before they are defined, picking a merge commit, repeated commits, and commits removed without `drop` (following `rebase.missingCommitsCheck`). Most have a quick fix.
- **Labels**: go to definition, find references and rename.
- **Branches and tags** pointing at each commit, at the end of its line. A branch marked *(stays)* has no `update-ref` line, so would be left behind.
- **Changed files** at the end of each line, and a warning for a `fixup` that changes none of its target's files.
- **Conflict warnings** on the first line likely to stop with a conflict (needs git 2.40).
- **Autosquash** a list you have already opened, from the code lens or the command palette.
- **Preview** the resulting commits beside the list, from the button above the editor.
- **exec**: completes your package scripts and Makefile targets, and **Rebase: Run a Command After Every Commit** adds one throughout.
- **Outline and folding** for the branches of `--rebase-merges`.
- **Branches**: **Rebase: Create a Branch Here** adds an `update-ref` line after a commit, and a code lens adds the lines `--update-refs` would have for branches on these commits. Warns before a branch is left behind, moved off commits outside the rebase, or checked out in another worktree.

Turn off the branches and tags with `rebase.showRefs`, the changed files with `rebase.showChangedFiles` and the conflict warnings with `rebase.conflictWarnings`.

## Progress

While a rebase is stopped, a **Rebase** view in Source Control lists the commands already run, the one git stopped on and those still to come. Click a commit to see its diff.

Commit details, the view and checks against the repository run `git`, so they need a trusted workspace.

### GitLens

GitLens opens the todo list in its own visual editor, where none of this applies. To use the text editor, add to your settings:

```json
"workbench.editorAssociations": { "git-rebase-todo": "default" }
```

## Shortcuts

Press a key with the cursor on a line's command to change it. Select several lines to change them all.

| key          | command |
| ------------ | ------- |
| <kbd>p</kbd> | pick    |
| <kbd>r</kbd> | reword  |
| <kbd>e</kbd> | edit    |
| <kbd>s</kbd> | squash  |
| <kbd>f</kbd> | fixup   |
| <kbd>d</kbd> | drop    |

Only lines that name a commit change; `merge`, `label`, `exec` and comment lines are left alone.

These keys insert a new line below:

| key          | command |
| ------------ | ------- |
| <kbd>b</kbd> | break   |
| <kbd>x</kbd> | exec    |

### Without Vim

A key is a shortcut only with the cursor on the command of a line it applies to, or with several lines selected. Anywhere else it types as usual.

### With Vim

The keys are shortcuts in Normal and Visual Line mode, wherever the cursor is on the line, and type as usual in other modes. <kbd>d</kbd> keeps its Vim meaning. <kbd>x</kbd> (exec) is only available with Vim, and switches to Insert mode.
