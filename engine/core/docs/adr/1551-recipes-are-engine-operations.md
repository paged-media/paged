# ADR 1551 — Recipes are engine operations

- **Status:** Accepted 2026-12-30.
- **Scope:** `paged_wire::recipe_ops`, `paged-canvas` `model/vector_ops/recipes*`, `paged-vector-ops`
  (`along`, `blend`, `placing`), the lookup `recipes`, `paged-script` `vector_ops.rs`, and paged.draw's
  repeats, patterns, blends and objects on a path. Applies PM-0026; extends ADR 1550.

## Context

A recipe is artwork made from other artwork: the copies of a repeat, the tiles of a pattern, the
steps of a blend, objects set along a path. The document keeps what each was made from and its
settings, so a changed source can bring its copies up to date. paged.draw did all of it: it read
the sources, placed the copies, wrote the links on the items and the settings in its document parts.
A document edited by the command line, a script or a job kept copies of artwork that had changed,
and nothing there could rebuild them.

## Decision

1. **Eight mutations**, each with the script function of its name: `makeRepeat`, `makePattern`,
   `makeBlend`, `putObjectsOnPath`, `updateRecipe`, `updateRecipes`, `releaseRecipe` and
   `savePatternSwatch`. Update and release are one operation for every kind. Each lowers when it
   applies, so it is one undo step and is refused as a whole.
2. **The stored form is unchanged.** The links stay in the items' metadata of `media.paged.draw`,
   the settings in its parts `repeat.json`, `pattern.json`, `blend.json` and
   `objects-on-path.json`. Keys the engine does not know are kept. A document saved before opens and
   updates as before.
3. **The parts are written in the step that draws.** The write belongs to the mutation: undo and
   redo carry both, and a refused operation leaves neither.
4. **The lookup `recipes`** answers every recipe, or those that some items belong to: its kind, name,
   settings, sources, the items it made, and `state`, a number that changes when a source or a
   setting changes. A caller compares it to know whether a recipe is out of date.
5. **When to update is the caller's decision.** `updateRecipes` rebuilds the recipes named, or those
   made of the items named. The editor calls it in the step of the edit when automatic updating is
   on; a script or a job calls it when it is done.
6. **Copies are the engine's duplicates**, so a copy keeps the whole look. A step of a blend is a
   path of its own with the look between its two ends.
7. **A pattern can become a swatch** with `savePatternSwatch`: the same tile, spacing and overlap as
   a paint. A source with a look that a tile cannot hold is named in the refusal.

## Consequences

- The command line, scripts, MCP, jobs and `/run` make, update and release recipes with the editor's
  results, and see from `state` what is out of date.
- Sources may sit in different groups. The copies are then made beside them and not grouped.
- An update never takes a group apart that holds artwork from outside the recipe.
- Limits: a repeat, a blend and objects on a path hold 200 copies, a pattern 400.
