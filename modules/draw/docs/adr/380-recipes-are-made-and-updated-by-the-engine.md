# ADR 380 — Recipes are made and updated by the engine

- **Status:** Accepted 2026-12-30.
- **Scope:** `packages/draw-bundle/src/commands/recipes.ts`, `repeat.ts`, `pattern.ts`, `blend.ts`,
  `objects-on-path.ts`, `recipe-update.ts`, `recipe-auto-update.ts`, `handlers/repeat.ts`,
  `object-model/recipe-kinds.ts`. Uses engine ADR 1551; applies ADR 379. Replaces the copying of ADR 376
  (`complete-copy.ts` is gone) and the TypeScript blend matching of ADR 362.

## Context

A repeat, a pattern, a blend and objects on a path each had their own code to find their items, place
copies, write links and settings, and to do all of that again after a change. Every command walked the
document to find the items of one recipe.

## Decision

1. **`commands/recipes.ts` is the one way** to find, make, update, select and release a recipe. It sends
   the engine's operation and reads the lookup `recipes`. A kind's file holds its command ids, its
   settings with their defaults, and the shape of its answers.
2. **The module decides when, the engine does it.** Automatic updating compares the `state` of the
   recipes an edit touched and calls `updateRecipes` in the same undo step.
3. **The object model writes with `updateRecipe`.** A setting and the artwork made with it are one
   operation, and are refused together.
4. **A preview is the operation's `outlines`.** The Repeat tool shows the copies themselves while
   dragging, not a guide.
5. **A refusal reaches the user as a notice** with the engine's sentence, and stays in the log.

Live paint keeps its own code until it moves.

## Changes a user can see

- Moved, turned or scaled artwork is measured where it lies.
- A blend mixes the colours of every swatch, process colours included. A step's swatch is named by
  its value in capitals, `#BF0040`, and an existing swatch of that name is used again.
- Sources in different groups are no longer refused. The copies are made and not grouped.
- An update never takes a group apart that holds other artwork.
- A clipped repeat is refused for artwork inside a group.
- A step of a blend between compound shapes is one compound path.
- Objects of which none has room on the page are refused with the reason. Before, the settings were
  kept and nothing moved.
- Selecting the group of a recipe counts as selecting its sources for Update Linked Recipes.
- The numbers of the on-path preview sit in the middle of each object.
