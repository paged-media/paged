# ADR 384 — The module's commands and objects without the editor

- **Status:** Accepted 2026-12-30.
- **Scope:** `engine/core/crates/paged-host/src/modules/{draw.rs, draw/objects.rs}`, `manifest.json`,
  `src/commands/drawing.ts`. Uses engine ADR 1539 (native modules); applies ADR 379.

## Context

Scripts name paged.draw's commands (`media.paged.draw.command.*`) and objects
(`plugin:media.paged.draw/<kind>/<id>`, ADR 323). Only an editor answered them.

## Decision

1. **The native host answers the same ids,** with the arguments and results the manifest declares: 103
   commands and all kinds. Each sends the engine's operations (engine ADRs 1550 to 1561) and has no
   geometry of its own.
2. **A call names what it is about.** In the editor empty `targets` mean the selection. Without one they are
   refused. A recipe may be left out when the document has one of its kind.
3. **What stays in the editor says why** in `docs/reference/module-commands.json` of the engine: commands
   that select, open a panel, pick a tool, ask a model, or read a shape drawn by hand.
4. **A refusal is a refusal on both sides, in the same words.** A command that cannot do what a script asks
   throws `<code>: <reason>` (`failed`, `invalidValue`, `unknownAddress`), and so does a write to an object.
   Before, several logged it in the editor and answered null. From a menu a command still says it in a notice.
   A command that takes `targets` refuses a call that names none while nothing is selected, except the three
   that work without (`knife`, `liquifyStroke`, `updateLinkedRecipes`) and the shaper's stroke.
5. **`savePatternSwatch` answers the swatch,** as the manifest said. The editor answered null.
6. **What a command can do without has a default.** A call used to name every argument, because the contract
   had no optional ones when the commands were typed. Targets, a page, a name and a switch may be left out
   now, and the settings of a trace, a brush, a liquify stroke and a warp mean what the engine says then.
7. **One script checks both sides.** `paged-host/tests/scripts/draw` holds the calls; the native test and the
   editor's `surface-commands.test.ts` run them, and the latter compares every answer and the document.
   `refusals.js` calls every command with nothing named, with an object that is not there and with one of
   another kind; `object-refusals.js` reads and writes every kind of object the same way.
8. **One page rule** (`pageMeant`, `target-page.ts`): the page a call names, else that of the first object, else
   the page in view, which without a window is the first.
