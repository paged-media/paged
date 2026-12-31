# ADR 1538: A script says when it moved the selection

- Status: accepted (2026-12-30)
- Scope: `paged-script` (`ScriptResult.selection`), `paged-canvas` (`WorkerToMainKind::ScriptResult`),
  the editor's shell (`script-selection.ts`) and plugin-sdk (`host.selection.onDidChange`). Additive on
  wire protocol 93.

## Context

`paged.setElementSelection` moves the engine's selection inside the worker, and the reply of a script
run did not say so. The shell therefore asked after **every** run: an empty "add" to the selection, whose
reply names what is selected. That reply is the one a plug-in's `host.selection.onDidChange` listens to.

Some selections are the shell's only (a row of a panel selects without telling the engine). After any
script the question then answered an empty selection: the shell compared it with the engine's last answer
and kept its own, but every plug-in panel was told that nothing is selected any more. Since the live
check asks the engine's preflight through a script (ADR 1533), a script runs after every edit, so a
plug-in panel went empty about a second after the first change made in it.

## Decision

1. `ScriptResult` has `selection`: the items selected after the run, when the run left another selection
   than it found. It is absent when the selection is what it was, so a run that only reads says nothing.
   An undo a script makes counts when it takes a selected item away.
2. The shell follows it and asks nothing. `host.selection.onDidChange` hears it as it hears a click.
3. A script that waits for a module's command says it too, in `RequestHostObjects.selection`: the command
   may act on the selection the script has just made. After the wait the comparison starts anew from what
   is selected then (amended 2026-12-30; until then such a command found the selection of before the run).
4. A run on a host's documents (`run_on_host`) reports none: no window shows a selection there.

## Consequences

- One message less after every script, and no order between the question and the next click to get wrong.
- A selection only the shell holds stays for everyone until something is selected.
