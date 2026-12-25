# Git Rebase

Completion, checking and shortcuts for the todo list of `git rebase -i`.

## Editing

- **Completion** of commands, commit hashes (commits you removed come first), `fixup` and `merge` flags, labels and, for `update-ref`, branches.
- **Highlighting** of every command, including `label`, `reset`, `merge` and `update-ref`.
- **Commit details** on hover. <kbd>Ctrl</kbd>/<kbd>Cmd</kbd>+click a hash to open its diff.
- **Problems** as you type: unknown commands and commits, `squash` or `fixup` with nothing before it, labels used before they are defined, picking a merge commit, repeated commits, and commits removed without `drop` (following `rebase.missingCommitsCheck`). Most have a quick fix.
- **Labels**: go to definition, find references and rename.

Commit details and checks against the repository run `git`, so they need a trusted workspace.

### GitLens

GitLens opens the todo list in its own visual editor, where none of this applies. To use the text editor, add to your settings:

```json
"workbench.editorAssociations": { "git-rebase-todo": "default" }
```

## Shortcuts

Make quick changes to the command on each line.

Each line of an interactive Git rebase starts with the command to perform on that commit. Type the character for the command to replace the command on the line or insert a new command.

Select multiple lines (e.g. using vim visual line mode) then tap a key to apply that command to all selected lines.

### vim

This extension was designed primarily to be used when a vim extension is also installed. If a vim extension is active, these keybinds are only active in Normal mode, otherwise the character is handled as usual (e.g. typed in insert mode). This is necessary to be able to type on an exec line for example.

If a vim extension is not installed, some keybindings may not be available and some functionality may be lost in the editor (for example, being unable to normally type in an exec line).

### Keys

These keys set the current line to this command:

| key          | command |
| ------------ | ------- |
| <kbd>p</kbd> | pick    |
| <kbd>r</kbd> | reword  |
| <kbd>e</kbd> | edit    |
| <kbd>s</kbd> | squash  |
| <kbd>f</kbd> | fixup   |

These keys insert a new line below set to the command:

| key          | command |
| ------------ | ------- |
| <kbd>b</kbd> | break   |
| <kbd>x</kbd> | exec    |

*<kbd>x</kbd> (exec) is only available in vim and switches to insert mode.*
