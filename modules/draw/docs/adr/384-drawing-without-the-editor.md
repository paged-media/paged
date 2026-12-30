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
4. **A refusal is a refusal on both sides.** A command that the engine refuses throws `failed` with the
   engine's sentence for a script in the editor too. Before, several logged it and answered null.
5. **`savePatternSwatch` answers the swatch,** as the manifest said. The editor answered null.
