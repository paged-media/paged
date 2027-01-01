/*
 * This file is part of paged (https://paged.media), the commercial editor
 * for the paged IDML engine.
 *
 * paged is free software: you may redistribute it and/or modify it under the
 * terms of the GNU Affero General Public License, version 3, as published by
 * the Free Software Foundation, OR under the Paged Media Enterprise License
 * (PMEL), a commercial license available from And The Next GmbH. Full
 * copyright and license information is available in LICENSE.md, distributed
 * with this source code.
 *
 * paged is distributed in the hope that it will be useful, but WITHOUT ANY
 * WARRANTY; without even the implied warranty of MERCHANTABILITY or FITNESS
 * FOR A PARTICULAR PURPOSE. See the licenses for details.
 *
 *  @copyright  Copyright (c) And The Next GmbH
 *  @license    AGPL-3.0-only OR Paged Media Enterprise License (PMEL)
 */

// E2E — `paged.object.*`, the structural object command layer, against
// the REAL engine and through the REAL command registry.
//
// This is where paged.draw's Group / Ungroup / Select parent group
// coverage moved to. Those three commands were a plugin's, which meant
// a user without the vector plugin loaded could not group — although
// `createGroup` / `dissolveGroup` have been wire ops the whole time.
// Every assertion below invokes a HOST command id (`paged.object.*`);
// nothing here needs a bundle. Arrange is new: the editor had no
// Arrange at all before this.
//
// The pure ordering algebra (relative-order preservation for every verb
// and both boundaries) is proven exhaustively in `../object-commands.spec.ts`
// — this tier proves it against the engine that actually holds the list.
//
// DELETE and NUDGE follow the same split. The plan (which op for which
// kind, what is refused before the wire, how presses queue) is proven
// for every shape of selection in the Node tier; here each verb is
// proven against the real engine — and so are the engine behaviours the
// verbs are built around, as `test.fail` anchors that turn red the day
// core fixes them (docs/reference/engine-findings.md §15–§16). The four
// that engine 0.65 fixed (§10–§12, §14) flipped on the 0.66 pin and now
// assert the fixed behaviour as plain pins.
//
// MAKE / RELEASE CLIPPING MASK ride B-18's `pasteInto` / `releaseFrom`.
// Their pixel tests read four probe points at one pixel per point: what
// was painted outside the clipping path must be paper once clipped, what
// is inside must still be painted, in the same stacking order.

import { expect, test, type Page } from "@playwright/test";
import { covers } from "@paged-media/test-kit";
import { PNG } from "pngjs";

import { menus } from "../drivers";
import { openCanvas, openPanel } from "../fidelity/canvas-driver";
import { pagePng } from "./harness/gesture";
import { screenPoint } from "./harness/viewport";
import { clickMenuRow } from "./harness/shell-surface";
import { diffPngPixels } from "./harness/pixel-diff";

const BRING_TO_FRONT = "paged.object.bringToFront";
const BRING_FORWARD = "paged.object.bringForward";
const SEND_BACKWARD = "paged.object.sendBackward";
const SEND_TO_BACK = "paged.object.sendToBack";
const GROUP = "paged.object.group";
const UNGROUP = "paged.object.ungroup";
const SELECT_PARENT_GROUP = "paged.object.selectParentGroup";
const DELETE = "paged.object.delete";
const NUDGE_LEFT = "paged.object.nudgeLeft";
const NUDGE_RIGHT = "paged.object.nudgeRight";
const NUDGE_UP = "paged.object.nudgeUp";
const NUDGE_DOWN = "paged.object.nudgeDown";
const NUDGE_LEFT_LARGE = "paged.object.nudgeLeftLarge";
const NUDGE_RIGHT_LARGE = "paged.object.nudgeRightLarge";
const NUDGE_UP_LARGE = "paged.object.nudgeUpLarge";
const NUDGE_DOWN_LARGE = "paged.object.nudgeDownLarge";
const MAKE_CLIP = "paged.object.makeClippingMask";
const RELEASE_CLIP = "paged.object.releaseClippingMask";
const EDIT_CLIP = "paged.object.editClippingContents";
// Lock and Hide (F-41), with their spread-wide inverses.
const LOCK = "paged.object.lock";
const UNLOCK_ALL_ON_SPREAD = "paged.object.unlockAllOnSpread";
const HIDE = "paged.object.hide";
const SHOW_ALL_ON_SPREAD = "paged.object.showAllOnSpread";

interface ElementRef {
  kind: string;
  id: string;
}

interface MutationReply {
  kind: string;
  payload: { createdId?: ElementRef | null; error?: unknown };
}

async function mutate(page: Page, m: unknown): Promise<MutationReply> {
  return page.evaluate(async (mm) => {
    const c = (
      globalThis as unknown as {
        __canvas: { client: { mutate: (x: unknown) => Promise<unknown> } };
      }
    ).__canvas;
    return (await c.client.mutate(mm)) as never;
  }, m);
}

/** Invoke a command exactly the way the menu and the keybinding do. */
async function invokeCommand(page: Page, id: string): Promise<void> {
  await page.evaluate(async (commandId) => {
    const c = (
      globalThis as unknown as {
        __canvas: {
          registries: {
            commands: { invoke: (id: string) => Promise<unknown> };
          };
        };
      }
    ).__canvas;
    await c.registries.commands.invoke(commandId);
  }, id);
}

/** Every id-bearing scene node, in PAINT order (back to front) —
 *  `paged.tree()` walks the same order `frames_in_order` records. */
async function paintOrder(page: Page): Promise<string[]> {
  return page.evaluate(async () => {
    const c = (
      globalThis as unknown as {
        __canvas: {
          client: {
            executeScript: (
              s: string,
            ) => Promise<{ output: string[]; error: string | null }>;
          };
        };
      }
    ).__canvas;
    const r = await c.client.executeScript("paged.tree()");
    const roots = JSON.parse(r.output[0] ?? "[]") as Array<{
      id?: { kind: string; id: string } | null;
      children?: unknown[];
    }>;
    const out: string[] = [];
    const visit = (n: (typeof roots)[number]) => {
      if (n.id) out.push(`${n.id.kind}:${n.id.id}`);
      for (const ch of (n.children ?? []) as typeof roots) visit(ch);
    };
    for (const root of roots) visit(root);
    return out;
  });
}

/** The paint order restricted to `ids`, so a fixture's own furniture
 *  never makes the assertion brittle. */
async function orderOf(page: Page, ids: string[]): Promise<string[]> {
  const all = await paintOrder(page);
  const wanted = new Set(ids);
  return all.filter((k) => wanted.has(k));
}

/** Select through the worker AND the React mirror the commands read,
 *  then wait for the mirror to settle (the commands close over a ref,
 *  so an un-flushed render would hand them the previous selection). */
async function select(page: Page, refs: ElementRef[]): Promise<void> {
  const applied = await page.evaluate(async (ids) => {
    const c = (
      globalThis as unknown as {
        __canvas: {
          client: {
            setElementSelection: (
              ids: unknown[],
              mode: string,
            ) => Promise<unknown[]>;
            elementGeometry: (ids: unknown[]) => Promise<unknown[]>;
          };
          setElementSelection?: (ids: unknown[]) => void;
          setElementGeometry?: (items: unknown[]) => void;
          setContentSelection?: (s: unknown | null) => void;
        };
      }
    ).__canvas;
    c.setContentSelection?.(null);
    const applied = await c.client.setElementSelection(ids, "replace");
    c.setElementSelection?.(applied);
    try {
      c.setElementGeometry?.(await c.client.elementGeometry(applied));
    } catch {
      /* geometry is chrome only */
    }
    return applied as ElementRef[];
  }, refs);
  expect(applied).toHaveLength(refs.length);
  await settled(page, applied);
}

/** The mirror shows exactly `refs`. Their number alone is not enough: one
 *  object after another one has the same number. */
async function settled(page: Page, refs: ElementRef[]): Promise<void> {
  await expect
    .poll(async () => (await selection(page)).map(key))
    .toEqual(refs.map(key));
}

/** The selection the commands actually read (the React mirror). */
async function selection(page: Page): Promise<ElementRef[]> {
  return page.evaluate(
    () =>
      (
        globalThis as unknown as {
          __canvas: { elementSelection: ElementRef[] };
        }
      ).__canvas.elementSelection,
  );
}

/** Force the React mirror WITHOUT telling the worker — the only way to
 *  hand a command an id the engine will refuse. */
async function forceSelection(page: Page, refs: ElementRef[]): Promise<void> {
  await page.evaluate((ids) => {
    (
      globalThis as unknown as {
        __canvas: { setElementSelection?: (ids: unknown[]) => void };
      }
    ).__canvas.setElementSelection?.(ids);
  }, refs);
  await settled(page, refs);
}

async function undo(page: Page): Promise<void> {
  await page.evaluate(async () => {
    await (
      globalThis as unknown as {
        __canvas: { client: { undo: () => Promise<unknown> } };
      }
    ).__canvas.client.undo();
  });
}

async function firstPageId(page: Page): Promise<string> {
  return page.evaluate(
    () =>
      (globalThis as unknown as { __canvas: { handle: { pageIds: string[] } } })
        .__canvas.handle.pageIds[0],
  );
}

/** Insert `n` rectangles; each lands at the FRONT of the spread's
 *  stacking list, so the returned refs are back-to-front. */
async function insertStack(page: Page, n: number): Promise<ElementRef[]> {
  const pageId = await firstPageId(page);
  const out: ElementRef[] = [];
  for (let i = 0; i < n; i += 1) {
    const at = 40 + i * 12;
    const reply = await mutate(page, {
      op: "insertFrame",
      args: { pageId, bounds: [at, at, at + 60, at + 60] },
    });
    expect(reply.kind, "insertFrame should apply").toBe("mutationApplied");
    out.push(reply.payload.createdId!);
  }
  return out;
}

const key = (r: ElementRef) => `${r.kind}:${r.id}`;

async function redo(page: Page): Promise<{ kind: string }> {
  return page.evaluate(async () => {
    return (await (
      globalThis as unknown as {
        __canvas: { client: { redo: () => Promise<{ kind: string }> } };
      }
    ).__canvas.client.redo()) as { kind: string };
  });
}

/** The scene tree as ONE string that keeps the nesting —
 *  `rectangle:u1,group:u5[rectangle:u2,rectangle:u3]`. `paintOrder`
 *  flattens, and a flattened list cannot tell a group that lost a
 *  member from one that never had it. */
async function structure(page: Page): Promise<string> {
  return page.evaluate(async () => {
    interface N {
      id?: { kind: string; id: string } | null;
      children?: N[];
    }
    const c = (
      globalThis as unknown as {
        __canvas: { client: { sceneTree: () => Promise<N[]> } };
      }
    ).__canvas;
    const walk = (n: N): string => {
      const kids = (n.children ?? []).map(walk).filter(Boolean).join(",");
      if (!n.id) return kids; // Spread / Page rows carry no id.
      return `${n.id.kind}:${n.id.id}${kids ? `[${kids}]` : ""}`;
    };
    return (await c.client.sceneTree()).map(walk).filter(Boolean).join(",");
  });
}

interface Geometry {
  key: string;
  /** Raw `GeometricBounds`, `[top, left, bottom, right]` (inner space). */
  bounds: number[];
  /** The item's own `ItemTransform`; `null` is identity. */
  transform: number[] | null;
  hasImage: boolean;
}

/** What the engine holds for each element, in the order asked. */
async function geometry(page: Page, refs: ElementRef[]): Promise<Geometry[]> {
  return page.evaluate(async (ids) => {
    const c = (
      globalThis as unknown as {
        __canvas: {
          client: {
            elementGeometry: (ids: unknown[]) => Promise<
              Array<{
                id: { kind: string; id: string };
                bounds: number[];
                itemTransform?: number[] | null;
                hasImage?: boolean;
              }>
            >;
          };
        };
      }
    ).__canvas;
    return (await c.client.elementGeometry(ids)).map((g) => ({
      key: `${g.id.kind}:${g.id.id}`,
      bounds: g.bounds,
      transform: g.itemTransform ?? null,
      hasImage: g.hasImage ?? false,
    }));
  }, refs);
}

/** The four corners of an element where they actually sit on the
 *  spread: the bounds corners through the item transform. This — not
 *  `bounds`, not the transform — is "where the object is". */
function corners(g: Geometry): Array<[number, number]> {
  const [top, left, bottom, right] = g.bounds;
  const [a, b, c, d, tx, ty] = g.transform ?? [1, 0, 0, 1, 0, 0];
  return (
    [
      [left, top],
      [right, top],
      [right, bottom],
      [left, bottom],
    ] as Array<[number, number]>
  ).map(([x, y]) => [a * x + c * y + tx, b * x + d * y + ty]);
}

/** `transform` with `(dx, dy)` added to its translation — what a nudge
 *  writes. `null` is identity. */
function translatedBy(
  transform: number[] | null,
  dx: number,
  dy: number,
): number[] {
  const [a, b, c, d, tx, ty] = transform ?? [1, 0, 0, 1, 0, 0];
  return [a, b, c, d, tx + dx, ty + dy];
}

/** Painted (non-paper) pixels per column — where the ink is, left to
 *  right. */
function inkCols(png: Buffer): number[] {
  const img = PNG.sync.read(png);
  const cols: number[] = [];
  for (let x = 0; x < img.width; x += 1) {
    let painted = 0;
    for (let y = 0; y < img.height; y += 1) {
      if (img.data[(y * img.width + x) * 4] < 230) painted += 1;
    }
    cols.push(painted);
  }
  return cols;
}

/** Assert `after` is `before` moved by exactly `(dx, dy)` — every
 *  corner, to f32 precision — and that NOTHING else about the element
 *  changed: same bounds, same linear part. That second half is what
 *  makes it a move and not a re-drawn shape in the right place. */
function expectMovedBy(
  before: Geometry,
  after: Geometry,
  dx: number,
  dy: number,
  label: string,
): void {
  const from = corners(before);
  const to = corners(after);
  for (let i = 0; i < 4; i += 1) {
    expect(to[i][0], `${label}: corner ${i} x`).toBeCloseTo(from[i][0] + dx, 3);
    expect(to[i][1], `${label}: corner ${i} y`).toBeCloseTo(from[i][1] + dy, 3);
  }
  expect(after.bounds, `${label}: bounds are untouched`).toEqual(before.bounds);
  const lin = (g: Geometry) => (g.transform ?? [1, 0, 0, 1, 0, 0]).slice(0, 4);
  expect(lin(after), `${label}: rotation/scale are untouched`).toEqual(
    lin(before),
  );
}

/** One property of one element, as the inspector reads it. */
async function property(
  page: Page,
  ref: ElementRef,
  path: string,
): Promise<unknown> {
  return page.evaluate(
    async ({ id, p }) => {
      const c = (
        globalThis as unknown as {
          __canvas: {
            client: {
              elementProperties: (id: unknown) => Promise<{
                entries: Array<{
                  path: string;
                  value?: { value: unknown } | null;
                }>;
              } | null>;
            };
          };
        }
      ).__canvas;
      const props = await c.client.elementProperties(id);
      const entry = props?.entries.find((e) => e.path === p);
      return entry?.value?.value ?? null;
    },
    { id: ref, p: path },
  );
}

/** The object layer's line in the Problems panel. */
const objectProblem = (page: Page) =>
  page.locator('[data-problem][data-problem-bundle="paged.object"]');

/** Insert a text frame holding `text`; returns the frame and its story. */
async function insertTextFrameWith(
  page: Page,
  text: string,
): Promise<{ frame: ElementRef; storyId: string }> {
  const pageId = await firstPageId(page);
  const storyIds = () =>
    page.evaluate(async () => {
      const c = (
        globalThis as unknown as {
          __canvas: {
            client: {
              collection: (n: string) => Promise<Array<{ selfId: string }>>;
            };
          };
        }
      ).__canvas;
      return (await c.client.collection("stories")).map((s) => s.selfId);
    });
  const before = new Set(await storyIds());
  const reply = await mutate(page, {
    op: "insertTextFrame",
    args: { pageId, bounds: [300, 60, 380, 300] },
  });
  expect(reply.kind, "insertTextFrame should apply").toBe("mutationApplied");
  const storyId = (await storyIds()).find((id) => !before.has(id));
  expect(storyId, "the new frame minted a story").toBeTruthy();
  const typed = await mutate(page, {
    op: "insertText",
    args: { storyId, offset: 0, text },
  });
  expect(typed.kind, "insertText should apply").toBe("mutationApplied");
  return { frame: reply.payload.createdId!, storyId: storyId! };
}

async function characterCount(page: Page, storyId: string): Promise<number> {
  return page.evaluate(async (id) => {
    const c = (
      globalThis as unknown as {
        __canvas: {
          client: {
            collection: (
              n: string,
            ) => Promise<Array<{ selfId: string; characterCount: number }>>;
          };
        };
      }
    ).__canvas;
    const stories = await c.client.collection("stories");
    return stories.find((s) => s.selfId === id)?.characterCount ?? -1;
  }, storyId);
}

/** Put (or clear) a text caret the way a click in a story does. */
async function setCaret(
  page: Page,
  caret: { storyId: string; start: number; end: number } | null,
): Promise<void> {
  await page.evaluate((sel) => {
    (
      globalThis as unknown as {
        __canvas: { setContentSelection: (s: unknown | null) => void };
      }
    ).__canvas.setContentSelection(sel);
  }, caret);
  await expect
    .poll(() =>
      page.evaluate(
        () =>
          (globalThis as unknown as { __canvas: { contentSelection: unknown } })
            .__canvas.contentSelection != null,
      ),
    )
    .toBe(caret != null);
}

/** A fresh blank document through the real File ▸ New. */
async function newBlankDocument(page: Page): Promise<void> {
  await openCanvas(page);
  await page.evaluate(async () => {
    const c = (
      globalThis as unknown as {
        __canvas: {
          registries: {
            commands: { invoke: (id: string) => Promise<unknown> };
          };
        };
      }
    ).__canvas;
    await c.registries.commands.invoke("paged.file.new");
  });
  await page.waitForFunction(
    () =>
      (globalThis as unknown as { __canvas?: { ready?: boolean } }).__canvas
        ?.ready === true,
    null,
    { timeout: 15_000 },
  );
}

test.describe("E2E paged.object — the structural command layer", () => {
  // File ▸ New through the real command path. A BLANK document is the
  // point: its stacking list holds exactly the frames this spec
  // inserts, so "bring forward" means "swap with the next one of MINE"
  // and every assertion is exact. Load a fixture instead and its own
  // page items sit in the same list — a step verb then walks past
  // furniture the assertion cannot see, which reads as "nothing moved"
  // and would pass a broken blocking rule.
  test.beforeEach(async ({ page }) => {
    await newBlankDocument(page);
  });

  test("AC-OBJ-1 — every object verb is a HOST command under paged.object.* @feat:editor-shell.menus @feat:frames-paths.groups @feat:layers.z-ordering @feat:editor-tools.object-commands @level:smoke", async ({
    page,
  }) => {
    const registered = await page.evaluate(() => {
      const r = (
        globalThis as unknown as {
          __canvas: {
            registries: {
              commands: {
                list: () => Array<{
                  id: string;
                  title: string;
                  category?: string;
                }>;
              };
              menus: { list: () => Array<{ path: string; command: string }> };
              keybindings: {
                list: () => Array<{ key: string; command: string }>;
              };
            };
          };
        }
      ).__canvas.registries;
      return {
        commands: r.commands
          .list()
          .filter((c) => c.id.startsWith("paged.object."))
          .map((c) => ({ id: c.id, title: c.title, category: c.category })),
        menus: r.menus
          .list()
          .filter((m) => m.command.startsWith("paged.object."))
          .map((m) => m.path),
        keys: r.keybindings
          .list()
          .filter((k) => k.command.startsWith("paged.object."))
          .map((k) => k.key),
      };
    });

    expect(registered.commands.map((c) => c.id).sort()).toEqual(
      [
        BRING_FORWARD,
        BRING_TO_FRONT,
        GROUP,
        SELECT_PARENT_GROUP,
        SEND_BACKWARD,
        SEND_TO_BACK,
        UNGROUP,
        DELETE,
        NUDGE_LEFT,
        NUDGE_RIGHT,
        NUDGE_UP,
        NUDGE_DOWN,
        NUDGE_LEFT_LARGE,
        NUDGE_RIGHT_LARGE,
        NUDGE_UP_LARGE,
        NUDGE_DOWN_LARGE,
        MAKE_CLIP,
        RELEASE_CLIP,
        EDIT_CLIP,
        LOCK,
        UNLOCK_ALL_ON_SPREAD,
        HIDE,
        SHOW_ALL_ON_SPREAD,
        // WP4.4's Transform each (its own spec covers it).
        "paged.object.transformEach",
        "paged.object.transformEachDialog",
        // A recorded canvas gesture's replay (editor ADR 1240, amendment
        // 1) and Object ▸ Add constraint… (editor ADR 1233); their own
        // specs cover them.
        "paged.object.transformSelection",
        "paged.object.addConstraint",
        // The target-typed verbs the menus and the context menus name
        // (editor ADR 1218, amended for chapter 33): Edit frame path and
        // Explain selection.
        "paged.object.editFramePath",
        "paged.object.explainSelection",
      ].sort(),
    );
    // ONE category, and it is the editor's — not a plugin namespace.
    expect([...new Set(registered.commands.map((c) => c.category))]).toEqual([
      "Object",
    ]);
    expect(registered.menus.sort()).toEqual(
      [
        // Where the menus of chapter 33 put them (editor ADR 1218, amended).
        "Object/Arrange/Bring to front",
        "Object/Arrange/Bring forward",
        "Object/Arrange/Send backward",
        "Object/Arrange/Send to back",
        "Object/Group",
        "Object/Ungroup",
        "Object/Select/Select parent group",
        "Object/Transform/Nudge left",
        "Object/Transform/Nudge right",
        "Object/Transform/Nudge up",
        "Object/Transform/Nudge down",
        "Object/Delete",
        "Object/Masks/Clipping mask/Make",
        "Object/Masks/Clipping mask/Release",
        "Object/Masks/Clipping mask/Edit contents",
        "Object/Lock",
        "Object/Unlock all on spread",
        "Object/Hide",
        "Object/Show all on spread",
        "Object/Transform/Transform each…",
        "Object/Constraints/Add constraint…",
      ].sort(),
    );
    // Both platform variants, plus the shifted-glyph alternates the
    // bracket pair needs (`event.key` for Shift+] is `}`).
    expect(registered.keys).toContain("cmd+g");
    expect(registered.keys).toContain("ctrl+g");
    expect(registered.keys).toContain("cmd+shift+g");
    expect(registered.keys).toContain("cmd+]");
    expect(registered.keys).toContain("cmd+[");
    expect(registered.keys).toContain("cmd+shift+]");
    expect(registered.keys).toContain("cmd+shift+}");
    expect(registered.keys).toContain("cmd+shift+[");
    expect(registered.keys).toContain("cmd+shift+{");
    expect(registered.keys).toContain("cmd+l");
    expect(registered.keys).toContain("ctrl+l");
    // Delete on both of its keys, and the arrows with their ×10 twins.
    for (const k of [
      "backspace",
      "delete",
      "arrowleft",
      "arrowright",
      "arrowup",
      "arrowdown",
      "shift+arrowleft",
      "shift+arrowright",
      "shift+arrowup",
      "shift+arrowdown",
    ]) {
      expect(registered.keys, k).toContain(k);
    }
  });

  // ───────────────────────────────────────────────────────── group

  test("AC-OBJ-2 — Group wraps the selection and selects the minted group @feat:frames-paths.groups @level:happy", async ({
    page,
  }) => {
    const [a, b] = await insertStack(page, 2);
    await select(page, [a, b]);
    await invokeCommand(page, GROUP);

    const sel = await selection(page);
    expect(sel).toHaveLength(1);
    expect(sel[0].kind).toBe("group");

    // The tree holds a group wrapping exactly the two members.
    const members = await page.evaluate(async (groupId) => {
      const c = (
        globalThis as unknown as {
          __canvas: {
            client: {
              executeScript: (
                s: string,
              ) => Promise<{ output: string[]; error: string | null }>;
            };
          };
        }
      ).__canvas;
      const r = await c.client.executeScript("paged.tree()");
      const roots = JSON.parse(r.output[0] ?? "[]") as Array<{
        id?: { kind: string; id: string } | null;
        children?: unknown[];
      }>;
      let found: string[] | null = null;
      const visit = (n: (typeof roots)[number]) => {
        if (n.id && n.id.kind === "group" && n.id.id === groupId) {
          found = ((n.children ?? []) as typeof roots)
            .map((c2) => (c2.id ? `${c2.id.kind}:${c2.id.id}` : ""))
            .filter(Boolean);
        }
        for (const ch of (n.children ?? []) as typeof roots) visit(ch);
      };
      for (const root of roots) visit(root);
      return found;
    }, sel[0].id);
    expect(members).not.toBeNull();
    expect([...(members ?? [])].sort()).toEqual([key(a), key(b)].sort());
  });

  test("AC-OBJ-3 — Ungroup dissolves and re-selects the members; undo ×2 is pristine @feat:frames-paths.groups @feat:round-tripping.undo-redo @level:happy", async ({
    page,
  }) => {
    const [a, b] = await insertStack(page, 2);
    const groupsBefore = (await paintOrder(page)).filter((k) =>
      k.startsWith("group:"),
    ).length;

    await select(page, [a, b]);
    await invokeCommand(page, GROUP);
    await expect
      .poll(
        async () =>
          (await paintOrder(page)).filter((k) => k.startsWith("group:")).length,
      )
      .toBe(groupsBefore + 1);

    await invokeCommand(page, UNGROUP);
    await expect
      .poll(
        async () =>
          (await paintOrder(page)).filter((k) => k.startsWith("group:")).length,
      )
      .toBe(groupsBefore);
    // The members come back as the selection.
    expect((await selection(page)).map(key).sort()).toEqual(
      [key(a), key(b)].sort(),
    );

    // UNDO the dissolve → the group is back. UNDO the create →
    // pristine. Each command is exactly one undo step.
    await undo(page);
    await expect
      .poll(
        async () =>
          (await paintOrder(page)).filter((k) => k.startsWith("group:")).length,
      )
      .toBe(groupsBefore + 1);
    await undo(page);
    await expect
      .poll(
        async () =>
          (await paintOrder(page)).filter((k) => k.startsWith("group:")).length,
      )
      .toBe(groupsBefore);
  });

  test("AC-OBJ-4 — Group under two, and Ungroup without a group, are honest no-ops @feat:frames-paths.groups @level:edge", async ({
    page,
  }) => {
    const [a, b] = await insertStack(page, 2);
    const before = await paintOrder(page);

    await select(page, [a]);
    await invokeCommand(page, GROUP); // one element — the InDesign floor.
    expect(await paintOrder(page)).toEqual(before);
    expect((await selection(page)).map(key)).toEqual([key(a)]);

    await select(page, [a, b]);
    await invokeCommand(page, UNGROUP); // no group in the selection.
    expect(await paintOrder(page)).toEqual(before);
    expect((await selection(page)).map(key).sort()).toEqual(
      [key(a), key(b)].sort(),
    );
  });

  test("AC-OBJ-5 — Select parent group climbs one level, then stops @feat:frames-paths.groups @feat:editor-tools.select.group-descent @level:happy", async ({
    page,
  }) => {
    const [a, b] = await insertStack(page, 2);
    await select(page, [a, b]);
    await invokeCommand(page, GROUP);
    const groupRef = (await selection(page))[0];

    // A member climbs to its group.
    await select(page, [a]);
    await invokeCommand(page, SELECT_PARENT_GROUP);
    expect((await selection(page)).map(key)).toEqual([key(groupRef)]);

    // At the top of the chain: an honest no-op, selection unchanged.
    await invokeCommand(page, SELECT_PARENT_GROUP);
    expect((await selection(page)).map(key)).toEqual([key(groupRef)]);

    // Nothing selected: no-op, no throw.
    await select(page, []);
    await invokeCommand(page, SELECT_PARENT_GROUP);
    expect(await selection(page)).toEqual([]);
  });

  // ─────────────────────────────────────────────────────── arrange

  test("AC-OBJ-6 — Arrange moves one element through the engine's stacking list @feat:layers.z-ordering @level:happy", async ({
    page,
  }) => {
    const refs = await insertStack(page, 4);
    const keys = refs.map(key);
    // Inserts append, so the stack is back-to-front in creation order.
    expect(await orderOf(page, keys)).toEqual(keys);

    await select(page, [refs[1]]);
    // The two step verbs first, and back again — a swap with the next
    // neighbour either way.
    await invokeCommand(page, BRING_FORWARD);
    await expect
      .poll(() => orderOf(page, keys))
      .toEqual([keys[0], keys[2], keys[1], keys[3]]);

    await invokeCommand(page, SEND_BACKWARD);
    await expect.poll(() => orderOf(page, keys)).toEqual(keys);

    await invokeCommand(page, BRING_TO_FRONT);
    await expect
      .poll(() => orderOf(page, keys))
      .toEqual([keys[0], keys[2], keys[3], keys[1]]);

    await invokeCommand(page, SEND_TO_BACK);
    await expect
      .poll(() => orderOf(page, keys))
      .toEqual([keys[1], keys[0], keys[2], keys[3]]);
  });

  test("AC-OBJ-7 — a multi-selection Arrange keeps its relative order, in ONE undo step @feat:layers.z-ordering @feat:round-tripping.undo-redo @level:happy", async ({
    page,
  }) => {
    const refs = await insertStack(page, 5);
    const keys = refs.map(key);
    expect(await orderOf(page, keys)).toEqual(keys);

    // Select the middle pair in REVERSE stacking order: the plan reads
    // the engine's order, not the click order, so the result is the
    // same either way.
    await select(page, [refs[2], refs[1]]);
    await invokeCommand(page, BRING_TO_FRONT);
    await expect
      .poll(() => orderOf(page, keys))
      .toEqual([keys[0], keys[3], keys[4], keys[1], keys[2]]);

    // ONE undo for the whole multi-selection move (the ops ride a
    // single engine `batch`), not one per element.
    await undo(page);
    await expect.poll(() => orderOf(page, keys)).toEqual(keys);

    await select(page, [refs[3], refs[2]]);
    await invokeCommand(page, SEND_TO_BACK);
    await expect
      .poll(() => orderOf(page, keys))
      .toEqual([keys[2], keys[3], keys[0], keys[1], keys[4]]);
    await undo(page);
    await expect.poll(() => orderOf(page, keys)).toEqual(keys);
  });

  test("AC-OBJ-8 — a step verb moves the run by one, and the run at the end does not move @feat:layers.z-ordering @level:edge", async ({
    page,
  }) => {
    const refs = await insertStack(page, 5);
    const keys = refs.map(key);
    expect(await orderOf(page, keys)).toEqual(keys);

    await select(page, [refs[1], refs[2]]);
    await invokeCommand(page, BRING_FORWARD);
    await expect
      .poll(() => orderOf(page, keys))
      .toEqual([keys[0], keys[3], keys[1], keys[2], keys[4]]);
    await undo(page);
    await expect.poll(() => orderOf(page, keys)).toEqual(keys);

    // The two frontmost, brought forward: blocked. Without the
    // blocking rule this would swap them and reverse the pair.
    await select(page, [refs[3], refs[4]]);
    await invokeCommand(page, BRING_FORWARD);
    expect(await orderOf(page, keys)).toEqual(keys);

    // The two backmost, sent backward: blocked the same way.
    await select(page, [refs[0], refs[1]]);
    await invokeCommand(page, SEND_BACKWARD);
    expect(await orderOf(page, keys)).toEqual(keys);
  });

  test("AC-OBJ-9 — Arrange cannot lift a member OUT of its group @feat:layers.z-ordering @feat:frames-paths.groups @level:edge", async ({
    page,
  }) => {
    const refs = await insertStack(page, 3);
    const keys = refs.map(key);
    await select(page, [refs[0], refs[1]]);
    await invokeCommand(page, GROUP);
    const groupKey = key((await selection(page))[0]);

    // `reorderElement` derives the sibling list from where the node
    // already is, so bring-to-front on a MEMBER moves it inside the
    // group — the group's own slot never changes.
    const before = await orderOf(page, [...keys, groupKey]);
    await select(page, [refs[0]]);
    await invokeCommand(page, BRING_TO_FRONT);
    const after = await orderOf(page, [...keys, groupKey]);
    expect(after).not.toEqual(before);
    // The group is still where it was relative to the ungrouped third
    // frame, and both members are still INSIDE it (the tree nests them
    // after the group node, contiguously).
    expect(after.indexOf(groupKey)).toBe(before.indexOf(groupKey));
    expect(
      after
        .slice(after.indexOf(groupKey) + 1, after.indexOf(groupKey) + 3)
        .sort(),
    ).toEqual([keys[0], keys[1]].sort());
  });

  test("AC-OBJ-11 — the real keyboard chords fire, brackets included @feat:layers.z-ordering @feat:editor-shell.keyboard-shortcuts @feat:frames-paths.groups @level:gesture", async ({
    page,
  }) => {
    // The chords, pressed for real. The bracket pair is the reason this
    // test exists: `eventMatches` compares `event.key`, and Shift+] on a
    // US layout produces `}` — so a lone `cmd+shift+]` binding would
    // parse a combo no keystroke can make, and only the alternate entry
    // catches this press.
    const refs = await insertStack(page, 3);
    const keys = refs.map(key);
    await select(page, [refs[0]]);

    await page.keyboard.press("ControlOrMeta+Shift+BracketRight"); // to front
    await expect
      .poll(() => orderOf(page, keys))
      .toEqual([keys[1], keys[2], keys[0]]);

    await page.keyboard.press("ControlOrMeta+BracketLeft"); // backward
    await expect
      .poll(() => orderOf(page, keys))
      .toEqual([keys[1], keys[0], keys[2]]);

    await page.keyboard.press("ControlOrMeta+BracketRight"); // forward
    await expect
      .poll(() => orderOf(page, keys))
      .toEqual([keys[1], keys[2], keys[0]]);

    await page.keyboard.press("ControlOrMeta+Shift+BracketLeft"); // to back
    await expect
      .poll(() => orderOf(page, keys))
      .toEqual([keys[0], keys[1], keys[2]]);

    // Cmd+G / Cmd+Shift+G, the pair every DTP app ships.
    await select(page, [refs[0], refs[1]]);
    await page.keyboard.press("ControlOrMeta+g");
    await expect
      .poll(
        async () =>
          (await paintOrder(page)).filter((k) => k.startsWith("group:")).length,
      )
      .toBe(1);
    await page.keyboard.press("ControlOrMeta+Shift+g");
    await expect
      .poll(
        async () =>
          (await paintOrder(page)).filter((k) => k.startsWith("group:")).length,
      )
      .toBe(0);
  });

  test("AC-OBJ-10 — a refused Arrange surfaces the engine's own sentence @feat:layers.z-ordering @feat:editor-shell.panels.problems @level:edge", async ({
    page,
  }) => {
    await openPanel(page, "paged.problems");
    // Hand the command an id the engine cannot resolve, WITHOUT telling
    // the worker. `client.mutate` resolves on a refusal — a bare
    // `.catch` would swallow it, and the user would see nothing.
    await forceSelection(page, [{ kind: "rectangle", id: "u-does-not-exist" }]);
    await invokeCommand(page, BRING_TO_FRONT);

    const problem = page.locator(
      '[data-problem][data-problem-bundle="paged.object"]',
    );
    await expect(problem).toHaveCount(1);
    await expect(problem.locator("[data-problem-message]")).toContainText(
      "Arrange refused",
    );
    await expect(problem).toHaveAttribute("data-problem-severity", "error");

    // The next verb starts from a clean slate, so the panel shows the
    // LAST outcome and never a stale one.
    const refs = await insertStack(page, 2);
    await select(page, [refs[0]]);
    await invokeCommand(page, BRING_TO_FRONT);
    await expect(problem).toHaveCount(0);
  });
});

// ───────────────────────────────────────────────────────────── delete

test.describe("E2E paged.object.delete — against the real engine", () => {
  test.beforeEach(async ({ page }) => {
    await newBlankDocument(page);
  });

  test("AC-OBJ-12 — Delete removes exactly the selection; the rest keep id, geometry and order @feat:frames-paths.frame.delete @feat:editor-tools.object-commands @level:happy", async ({
    page,
  }) => {
    await openPanel(page, "paged.problems");
    const refs = await insertStack(page, 5);
    const keys = refs.map(key);
    // Give a survivor something to lose besides its place: a rotation.
    const rotated = await mutate(page, {
      op: "setElementProperty",
      args: {
        elementId: refs[2],
        path: "frameRotationAngle",
        value: { type: "length", value: 30 },
      },
    });
    expect(rotated.kind).toBe("mutationApplied");
    const survivors = [refs[0], refs[2], refs[4]];
    const before = await geometry(page, survivors);
    expect(before[1].transform, "the rotation landed").not.toBeNull();

    // Two NON-adjacent items, selected front-first.
    await select(page, [refs[3], refs[1]]);
    await invokeCommand(page, DELETE);

    // Exactly the two are gone — by id, and in the same stacking order.
    await expect
      .poll(() => structure(page))
      .toBe([keys[0], keys[2], keys[4]].join(","));
    expect(await geometry(page, [refs[1], refs[3]])).toEqual([]);
    // The survivors are byte-for-byte where they were.
    expect(await geometry(page, survivors)).toEqual(before);
    // Afterwards nothing is selected, and nothing was reported.
    expect(await selection(page)).toEqual([]);
    await expect(objectProblem(page)).toHaveCount(0);
  });

  test("AC-OBJ-13 — ONE undo restores every deleted item at its own z slot; redo deletes them again @feat:frames-paths.frame.delete @feat:round-tripping.undo-redo @feat:layers.z-ordering @level:happy", async ({
    page,
  }) => {
    const refs = await insertStack(page, 5);
    const keys = refs.map(key);
    // A transformed item among the deleted: its matrix must come back.
    await mutate(page, {
      op: "setElementProperty",
      args: {
        elementId: refs[1],
        path: "frameRotationAngle",
        value: { type: "length", value: 30 },
      },
    });
    const before = await geometry(page, refs);
    const structureBefore = await structure(page);
    expect(structureBefore).toBe(keys.join(","));

    await select(page, [refs[1], refs[3], refs[4]]);
    await invokeCommand(page, DELETE);
    await expect.poll(() => structure(page)).toBe([keys[0], keys[2]].join(","));

    // ONE undo — the three deletes rode a single engine batch.
    await undo(page);
    await expect.poll(() => structure(page)).toBe(structureBefore);
    expect(await geometry(page, refs)).toEqual(before);

    const again = await redo(page);
    expect(again.kind).not.toBe("mutationFailed");
    await expect.poll(() => structure(page)).toBe([keys[0], keys[2]].join(","));
    await undo(page);
    await expect.poll(() => structure(page)).toBe(structureBefore);
  });

  test("AC-OBJ-14 — a GROUP is deleted whole, nested groups included, and one undo brings it back under its own id @feat:frames-paths.frame.delete @feat:frames-paths.groups @feat:round-tripping.undo-redo @level:happy", async ({
    page,
  }) => {
    const [a, b, c, d] = await insertStack(page, 4);
    await select(page, [a, b]);
    await invokeCommand(page, GROUP);
    const inner = (await selection(page))[0];
    await select(page, [inner, c]);
    await invokeCommand(page, GROUP);
    const outer = (await selection(page))[0];
    expect(outer.kind).toBe("group");

    const structureBefore = await structure(page);
    expect(structureBefore).toBe(
      `${key(outer)}[${key(inner)}[${key(a)},${key(b)}],${key(c)}],${key(d)}`,
    );
    const before = await geometry(page, [a, b, c, d]);

    // `deleteFrame` refuses a group id outright, so the verb has to take
    // the group apart and remove its leaves — in one batch.
    await select(page, [outer]);
    await invokeCommand(page, DELETE);
    await expect.poll(() => structure(page)).toBe(key(d));
    expect(await selection(page)).toEqual([]);
    expect(await geometry(page, [d])).toEqual([before[3]]);

    // One undo: both groups are back, same ids, same members, same order.
    await undo(page);
    await expect.poll(() => structure(page)).toBe(structureBefore);
    expect(await geometry(page, [a, b, c, d])).toEqual(before);
  });

  test("AC-OBJ-15 — Backspace and Delete, pressed for real @feat:frames-paths.frame.delete @feat:editor-shell.keyboard-shortcuts @level:gesture", async ({
    page,
  }) => {
    const refs = await insertStack(page, 3);
    const keys = refs.map(key);

    await select(page, [refs[0]]);
    await page.keyboard.press("Backspace");
    await expect.poll(() => structure(page)).toBe([keys[1], keys[2]].join(","));

    await select(page, [refs[2]]);
    await page.keyboard.press("Delete");
    await expect.poll(() => structure(page)).toBe(keys[1]);

    // Nothing selected: the key is an honest no-op, not a stray delete.
    await expect.poll(() => selection(page)).toEqual([]);
    await page.keyboard.press("Backspace");
    await page.waitForTimeout(150);
    expect(await structure(page)).toBe(keys[1]);

    // Each press was its own undo step.
    await undo(page);
    await expect.poll(() => structure(page)).toBe([keys[1], keys[2]].join(","));
    await undo(page);
    await expect.poll(() => structure(page)).toBe(keys.join(","));
  });

  test("AC-OBJ-16 — an engine refusal is surfaced in the engine's words, and nothing is half-deleted @feat:frames-paths.frame.delete @feat:frames-paths.nested-content @feat:editor-shell.panels.problems @level:edge", async ({
    page,
  }) => {
    await openPanel(page, "paged.problems");
    const [container, child, other] = await insertStack(page, 3);
    const pasted = await mutate(page, {
      op: "pasteInto",
      args: { containerId: container, childId: child },
    });
    expect(pasted.kind, "pasteInto should apply").toBe("mutationApplied");
    const structureBefore = await structure(page);

    // The pasted child AND a free item: the batch is atomic, so the
    // free one must survive the child's refusal.
    await forceSelection(page, [other, child]);
    await invokeCommand(page, DELETE);

    const problem = objectProblem(page);
    await expect(problem).toHaveCount(1);
    await expect(problem).toHaveAttribute("data-problem-severity", "error");
    await expect(problem.locator("[data-problem-message]")).toContainText(
      "Delete refused",
    );
    // The engine's own sentence, not a paraphrase.
    await expect(problem.locator("[data-problem-message]")).toContainText(
      "release it before removing",
    );
    expect(await structure(page)).toBe(structureBefore);
    expect(await geometry(page, [other])).toHaveLength(1);

    // An id the engine cannot resolve: refused the same way.
    await forceSelection(page, [{ kind: "rectangle", id: "u-does-not-exist" }]);
    await invokeCommand(page, DELETE);
    await expect(problem.locator("[data-problem-message]")).toContainText(
      "Delete refused",
    );
    expect(await structure(page)).toBe(structureBefore);

    // The next clean delete starts from a clean slate.
    await select(page, [other]);
    await invokeCommand(page, DELETE);
    await expect(problem).toHaveCount(0);
    await expect.poll(() => geometry(page, [other])).toEqual([]);
  });

  test("AC-OBJ-17 — one member of a group is deleted on its own; deleting EVERY member leaves no empty group; undo restores both @feat:frames-paths.frame.delete @feat:frames-paths.groups @feat:round-tripping.undo-redo @level:edge", async ({
    page,
  }) => {
    await openPanel(page, "paged.problems");
    const [a, b, c, free] = await insertStack(page, 4);
    await select(page, [a, b, c]);
    await invokeCommand(page, GROUP);
    const groupRef = (await selection(page))[0];
    const structureBefore = await structure(page);
    expect(structureBefore).toBe(
      `${key(groupRef)}[${key(a)},${key(b)},${key(c)}],${key(free)}`,
    );
    const before = await geometry(page, [a, b, c, free]);

    // One member: it goes, the group keeps the other two where they were.
    await select(page, [b]);
    await invokeCommand(page, DELETE);
    const oneGone = `${key(groupRef)}[${key(a)},${key(c)}],${key(free)}`;
    await expect.poll(() => structure(page)).toBe(oneGone);
    expect(await geometry(page, [b])).toEqual([]);
    expect(await geometry(page, [a, c, free])).toEqual([
      before[0],
      before[2],
      before[3],
    ]);
    await expect(objectProblem(page)).toHaveCount(0);

    await undo(page);
    expect(await structure(page)).toBe(structureBefore);
    expect(await geometry(page, [a, b, c, free])).toEqual(before);
    const again = await redo(page);
    expect(again.kind).toBe("redoApplied");
    expect(await structure(page)).toBe(oneGone);
    await undo(page);
    expect(await structure(page)).toBe(structureBefore);

    // Every member, the group itself NOT selected: nothing empty is left
    // behind — the group is dissolved in the same batch — and ONE undo
    // brings the group back under its own id with its members in order.
    await select(page, [c, a, b]);
    await invokeCommand(page, DELETE);
    await expect.poll(() => structure(page)).toBe(key(free));
    expect(await geometry(page, [a, b, c])).toEqual([]);
    await expect(objectProblem(page)).toHaveCount(0);

    await undo(page);
    expect(await structure(page)).toBe(structureBefore);
    expect(await geometry(page, [a, b, c, free])).toEqual(before);
  });

  test("AC-OBJ-18 — deleting an item BELOW a group leaves that group's members alone; one undo restores, redo re-deletes @feat:frames-paths.frame.delete @feat:frames-paths.groups @feat:round-tripping.undo-redo @feat:editor-shell.panels.problems @level:edge", async ({
    page,
  }) => {
    await openPanel(page, "paged.problems");
    // `older` is created BEFORE the group's members, so removing it
    // shifts their slots in the spread's rectangle list. Up to engine
    // 0.64 the group's member table was not renumbered for that
    // (engine-findings §10) and the editor undid the delete and said so;
    // 0.65 renumbers it (core 4fa48f1), so this is an ordinary delete.
    const [older, a, b, newer] = await insertStack(page, 4);
    await select(page, [a, b]);
    await invokeCommand(page, GROUP);
    const groupRef = (await selection(page))[0];
    const structureBefore = await structure(page);
    expect(structureBefore).toBe(
      `${key(older)},${key(groupRef)}[${key(a)},${key(b)}],${key(newer)}`,
    );
    const before = await geometry(page, [older, a, b, newer]);

    await select(page, [older]);
    await invokeCommand(page, DELETE);

    // Gone — and the group still holds exactly its own two members.
    const deleted = `${key(groupRef)}[${key(a)},${key(b)}],${key(newer)}`;
    await expect.poll(() => structure(page)).toBe(deleted);
    expect(await geometry(page, [a, b, newer])).toEqual(before.slice(1));
    expect(await geometry(page, [older])).toEqual([]);
    await expect(objectProblem(page)).toHaveCount(0);
    expect(await selection(page)).toEqual([]);

    // One undo puts `older` back in its slot, the group untouched …
    await undo(page);
    expect(await structure(page)).toBe(structureBefore);
    expect(await geometry(page, [older, a, b, newer])).toEqual(before);
    // … and Redo deletes it again, just as cleanly.
    const again = await redo(page);
    expect(again.kind).toBe("redoApplied");
    expect(await structure(page)).toBe(deleted);
  });

  test("AC-OBJ-19 — deleting an image frame is silent, and undo brings the image back @feat:frames-paths.frame.delete @feat:round-tripping.undo-redo @feat:editor-shell.panels.problems @level:edge", async ({
    page,
  }) => {
    await openPanel(page, "paged.problems");
    const [frame] = await insertStack(page, 1);
    // A 1×1 PNG, inline — no fixture, no network.
    const placed = await mutate(page, {
      op: "placeImage",
      args: {
        elementId: frame.id,
        uri: "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFBQIAX8jx0gAAAABJRU5ErkJggg==",
      },
    });
    expect(placed.kind, "placeImage should apply").toBe("mutationApplied");
    expect((await geometry(page, [frame]))[0].hasImage).toBe(true);

    await select(page, [frame]);
    await invokeCommand(page, DELETE);
    await expect.poll(() => geometry(page, [frame])).toEqual([]);

    // Up to engine 0.64 undo brought the frame back EMPTY
    // (engine-findings §11), so the delete posted an `info` line saying
    // so. 0.65 captures the whole node (core e9b80a5): there is nothing
    // to warn about, and nothing is posted.
    await expect(objectProblem(page)).toHaveCount(0);
    await undo(page);
    await expect
      .poll(async () => (await geometry(page, [frame]))[0]?.hasImage)
      .toBe(true);
  });
});

// ────────────────────────────────────────────────────────────── nudge

/** One nudgeable thing: what to select, and the leaves whose corners
 *  prove where it is. */
interface Subject {
  select: ElementRef[];
  leaves: ElementRef[];
}

const SUBJECTS: Array<{
  name: string;
  feat: string;
  make: (page: Page) => Promise<Subject>;
}> = [
  {
    name: "a rectangle",
    feat: "@feat:frames-paths.frame.move-op",
    make: async (page) => {
      const [r] = await insertStack(page, 1);
      return { select: [r], leaves: [r] };
    },
  },
  {
    name: "a ROTATED rectangle",
    feat: "@feat:frames-paths.frame.move-op @feat:editor-tools.rotate",
    make: async (page) => {
      const [r] = await insertStack(page, 1);
      const reply = await mutate(page, {
        op: "setElementProperty",
        args: {
          elementId: r,
          path: "frameRotationAngle",
          value: { type: "length", value: 30 },
        },
      });
      expect(reply.kind).toBe("mutationApplied");
      return { select: [r], leaves: [r] };
    },
  },
  {
    name: "a text frame",
    feat: "@feat:frames-paths.frame.move-op",
    make: async (page) => {
      const { frame } = await insertTextFrameWith(page, "Nudge me");
      return { select: [frame], leaves: [frame] };
    },
  },
  {
    name: "a line",
    feat: "@feat:frames-paths.frame.move-op @feat:frames-paths.line.insert",
    make: async (page) => {
      const reply = await mutate(page, {
        op: "insertLine",
        args: {
          pageId: await firstPageId(page),
          start: [60, 80],
          end: [180, 130],
        },
      });
      expect(reply.kind).toBe("mutationApplied");
      const line = reply.payload.createdId!;
      expect(line.kind).toBe("graphicLine");
      return { select: [line], leaves: [line] };
    },
  },
  {
    name: "a pen path",
    feat: "@feat:frames-paths.frame.move-op @feat:frames-paths.path.insert",
    make: async (page) => {
      const at = (x: number, y: number) => ({
        anchor: [x, y],
        left: [x, y],
        right: [x, y],
      });
      const reply = await mutate(page, {
        op: "insertPath",
        args: {
          pageId: await firstPageId(page),
          open: false,
          anchors: [at(200, 200), at(260, 200), at(230, 260)],
        },
      });
      expect(reply.kind).toBe("mutationApplied");
      const path = reply.payload.createdId!;
      expect(path.kind).toBe("polygon");
      return { select: [path], leaves: [path] };
    },
  },
  {
    name: "a group",
    feat: "@feat:frames-paths.frame.move-op @feat:frames-paths.groups",
    make: async (page) => {
      const [a, b] = await insertStack(page, 2);
      await select(page, [a, b]);
      await invokeCommand(page, GROUP);
      const groupRef = (await selection(page))[0];
      expect(groupRef.kind).toBe("group");
      return { select: [groupRef], leaves: [a, b] };
    },
  },
];

test.describe("E2E paged.object.nudge — against the real engine", () => {
  test.beforeEach(async ({ page }) => {
    await newBlankDocument(page);
  });

  for (const subject of SUBJECTS) {
    test(`AC-OBJ-20 — nudge moves ${subject.name} by exactly the step, Shift is ×10, and each step undoes @feat:editor-tools.move.translate ${subject.feat} @feat:round-tripping.undo-redo @level:happy`, async ({
      page,
    }) => {
      await openPanel(page, "paged.problems");
      const made = await subject.make(page);
      await select(page, made.select);
      const start = await geometry(page, made.leaves);
      expect(start).toHaveLength(made.leaves.length);

      // Four commands, and where the object must be after each: the
      // running sum, in spread points. (Up is NEGATIVE y.)
      const steps: Array<[string, number, number]> = [
        [NUDGE_RIGHT, 1, 0],
        [NUDGE_DOWN, 1, 1],
        [NUDGE_LEFT_LARGE, -9, 1],
        [NUDGE_UP_LARGE, -9, -9],
      ];
      for (const [command, dx, dy] of steps) {
        await invokeCommand(page, command);
        const now = await geometry(page, made.leaves);
        now.forEach((g, i) =>
          expectMovedBy(start[i], g, dx, dy, `${command} ${g.key}`),
        );
      }
      // Nothing was refused along the way, and the selection is intact.
      await expect(objectProblem(page)).toHaveCount(0);
      expect((await selection(page)).map(key)).toEqual(made.select.map(key));

      // Each command was ONE undo step: walk them back one at a time.
      const back: Array<[number, number]> = [
        [-9, 1],
        [1, 1],
        [1, 0],
        [0, 0],
      ];
      for (const [dx, dy] of back) {
        await undo(page);
        const now = await geometry(page, made.leaves);
        now.forEach((g, i) =>
          expectMovedBy(start[i], g, dx, dy, `undo to (${dx},${dy}) ${g.key}`),
        );
      }
      // The four undos took nothing else with them.
      expect(await geometry(page, made.leaves)).toHaveLength(
        made.leaves.length,
      );
    });
  }

  test("AC-OBJ-21 — a group moves through its OWN transform, and its union box follows @feat:editor-tools.move.translate @feat:frames-paths.groups @level:happy", async ({
    page,
  }) => {
    const [a, b] = await insertStack(page, 2);
    await select(page, [a, b]);
    await invokeCommand(page, GROUP);
    const groupRef = (await selection(page))[0];

    const boxBefore = (await property(
      page,
      groupRef,
      "frameBounds",
    )) as number[];
    expect(await property(page, groupRef, "frameTransform")).toBeNull();

    await invokeCommand(page, NUDGE_RIGHT_LARGE);
    await invokeCommand(page, NUDGE_DOWN);

    // The group's stored matrix carries the move (what IDML export
    // writes), and the union box — `[top, left, bottom, right]` in
    // spread space — is exactly 10 right and 1 down.
    expect(await property(page, groupRef, "frameTransform")).toEqual([
      1, 0, 0, 1, 10, 1,
    ]);
    const boxAfter = (await property(
      page,
      groupRef,
      "frameBounds",
    )) as number[];
    expect(boxAfter[0]).toBeCloseTo(boxBefore[0] + 1, 3);
    expect(boxAfter[1]).toBeCloseTo(boxBefore[1] + 10, 3);
    expect(boxAfter[2]).toBeCloseTo(boxBefore[2] + 1, 3);
    expect(boxAfter[3]).toBeCloseTo(boxBefore[3] + 10, 3);
  });

  test("AC-OBJ-37 — a group nested in a ROTATED group moves along the page's axes @feat:editor-tools.move.translate @feat:frames-paths.groups @level:edge", async ({
    page,
  }) => {
    // inner = {a, b}; outer = {inner, c}, turned 90°.
    const [a, b, c] = await insertStack(page, 3);
    await select(page, [a, b]);
    await invokeCommand(page, GROUP);
    const inner = (await selection(page))[0];
    await select(page, [inner, c]);
    await invokeCommand(page, GROUP);
    const outer = (await selection(page))[0];
    const turned = await mutate(page, {
      op: "setGroupTransform",
      args: { groupId: outer.id, transform: [0, 1, -1, 0, 300, 0] },
    });
    expect(turned.kind).toBe("mutationApplied");

    // A nested group's stored transform is relative to its parent, so the
    // step has to be expressed in the parent's frame — which takes the
    // group's composed transform. An engine that answers no geometry for
    // a group cannot say; the nudge then steps along the page as before,
    // and this case has nothing to check.
    test.skip(
      (await geometry(page, [inner])).length === 0,
      "this engine answers no geometry for a group (it arrives with the composed group transform)",
    );

    await select(page, [inner]);
    const start = await geometry(page, [a, b, c]);
    await invokeCommand(page, NUDGE_RIGHT_LARGE);
    const moved = await geometry(page, [a, b, c]);
    // The inner group's members move 10 pt right ON THE PAGE, not 10 pt
    // along the turned parent's x axis (which would be down).
    const minX = (g: Geometry) => Math.min(...corners(g).map((p) => p[0]));
    const minY = (g: Geometry) => Math.min(...corners(g).map((p) => p[1]));
    for (const [i, label] of [
      [0, "a"],
      [1, "b"],
    ] as const) {
      expect(minX(moved[i]) - minX(start[i]), `${label} x`).toBeCloseTo(10, 3);
      expect(minY(moved[i]) - minY(start[i]), `${label} y`).toBeCloseTo(0, 3);
    }
    // The outer group's other member stays.
    expect(minX(moved[2])).toBeCloseTo(minX(start[2]), 3);
    expect(minY(moved[2])).toBeCloseTo(minY(start[2]), 3);
  });

  test("AC-OBJ-22 — a mixed selection moves each thing ONCE, in one undo step @feat:editor-tools.move.translate @feat:frames-paths.groups @feat:round-tripping.undo-redo @level:edge", async ({
    page,
  }) => {
    const [a, b, free, still] = await insertStack(page, 4);
    await select(page, [a, b]);
    await invokeCommand(page, GROUP);
    const groupRef = (await selection(page))[0];
    const all = [a, b, free, still];
    const start = await geometry(page, all);

    // The group, one of its OWN members, and a free item. The member
    // is carried by the group's move — moving it as well would put it
    // 20 pt away instead of 10.
    await select(page, [groupRef, a, free]);
    await invokeCommand(page, NUDGE_RIGHT_LARGE);
    const moved = await geometry(page, all);
    expectMovedBy(start[0], moved[0], 10, 0, "member a");
    expectMovedBy(start[1], moved[1], 10, 0, "member b");
    expectMovedBy(start[2], moved[2], 10, 0, "free");
    // …and what was not selected did not move.
    expect(moved[3]).toEqual(start[3]);

    await undo(page);
    expect(await geometry(page, all)).toEqual(start);
  });

  test("AC-OBJ-23 — the arrow keys, pressed for real, with Shift for ×10 @feat:editor-tools.move.translate @feat:editor-shell.keyboard-shortcuts @level:gesture", async ({
    page,
  }) => {
    const [r, other] = await insertStack(page, 2);
    await select(page, [r]);
    const [start] = await geometry(page, [r]);
    const [otherStart] = await geometry(page, [other]);
    const at = async () => (await geometry(page, [r]))[0];
    const offset = async () => {
      const now = corners(await at());
      const from = corners(start);
      return [
        Math.round((now[0][0] - from[0][0]) * 1000) / 1000,
        Math.round((now[0][1] - from[0][1]) * 1000) / 1000,
      ];
    };

    await page.keyboard.press("ArrowRight");
    await expect.poll(offset).toEqual([1, 0]);
    await page.keyboard.press("ArrowDown");
    await expect.poll(offset).toEqual([1, 1]);
    await page.keyboard.press("Shift+ArrowLeft");
    await expect.poll(offset).toEqual([-9, 1]);
    await page.keyboard.press("Shift+ArrowUp");
    await expect.poll(offset).toEqual([-9, -9]);
    await page.keyboard.press("ArrowLeft");
    await expect.poll(offset).toEqual([-10, -9]);
    await page.keyboard.press("ArrowUp");
    await expect.poll(offset).toEqual([-10, -10]);
    await page.keyboard.press("Shift+ArrowRight");
    await page.keyboard.press("Shift+ArrowDown");
    await expect.poll(offset).toEqual([0, 0]);
    expectMovedBy(start, await at(), 0, 0, "back where it started");

    // The neighbour never moved, and the selection chrome was re-read
    // from the engine — the handles sit on the object, not where it was.
    expect((await geometry(page, [other]))[0]).toEqual(otherStart);
    await page.keyboard.press("ArrowRight");
    await expect.poll(offset).toEqual([1, 0]);
    await expect
      .poll(() =>
        page.evaluate(
          () =>
            (
              globalThis as unknown as {
                __canvas: {
                  elementGeometry: Array<{ itemTransform?: number[] | null }>;
                };
              }
            ).__canvas.elementGeometry[0]?.itemTransform ?? null,
        ),
      )
      .toEqual((await at()).transform);
  });
});

// ─────────────────────────────────────────────────────── on canvas
//
// The model moving is half the claim. These verbs ride plain mutations
// (not a gesture, whose preview repaints as it goes), so the page has
// to repaint off the mutation alone — and undo has to put back exactly
// the pixels that were there.

test.describe("E2E paged.object — delete and nudge land on the canvas", () => {
  test.beforeEach(async ({ page }) => {
    await newBlankDocument(page);
  });

  /** The page at ONE PIXEL PER POINT, so a step in points is the same
   *  number of pixels and the assertions below can be exact. */
  async function shot(page: Page): Promise<Buffer> {
    const { pageId, widthPt } = await page.evaluate(() => {
      const h = (
        globalThis as unknown as {
          __canvas: { handle: { pageIds: string[]; pageSizesPt: number[][] } };
        }
      ).__canvas.handle;
      return { pageId: h.pageIds[0], widthPt: h.pageSizesPt[0][0] };
    });
    expect(Number.isInteger(widthPt), "a whole-point page width").toBe(true);
    return pagePng(page, pageId, widthPt, widthPt);
  }

  test("AC-OBJ-29 — a nudge repaints the object one step along, and undo is pixel-identical @feat:editor-tools.move.translate @feat:frames-paths.frame.move-op @feat:round-tripping.undo-redo @level:happy", async ({
    page,
  }) => {
    // A solid black rectangle: every pixel that changes is its edge.
    const pageId = await firstPageId(page);
    const made = await mutate(page, {
      op: "insertFrame",
      args: { pageId, bounds: [100, 100, 200, 300] },
    });
    const rectRef = made.payload.createdId!;
    const filled = await mutate(page, {
      op: "setElementProperty",
      args: {
        elementId: rectRef,
        path: "frameFillColor",
        value: { type: "colorRef", value: "Color/Black" },
      },
    });
    expect(filled.kind, "the fill should apply").toBe("mutationApplied");
    const base = await shot(page);

    await select(page, [rectRef]);
    await invokeCommand(page, NUDGE_RIGHT_LARGE);
    const moved = await shot(page);
    const diff = diffPngPixels(base, moved);
    expect(diff.changed, "the page repainted").toBeGreaterThan(0);
    // A 10 pt move to the right changes two vertical strips and nothing
    // else: the 10 pt the rectangle left behind (x 100→110) and the
    // 10 pt it moved into (x 300→310), over its full height (y 100→200).
    expect(diff.bbox).not.toBeNull();
    const bbox = diff.bbox!;
    expect(bbox.x0).toBeGreaterThanOrEqual(99);
    expect(bbox.x0).toBeLessThanOrEqual(101);
    expect(bbox.x1).toBeGreaterThanOrEqual(309);
    expect(bbox.x1).toBeLessThanOrEqual(311);
    expect(bbox.y0).toBeGreaterThanOrEqual(99);
    expect(bbox.y1).toBeLessThanOrEqual(201);
    // Two 10 × 100 pt strips, give or take the anti-aliased edges —
    // the same rectangle 10 pt along, not a different rectangle.
    const strips = 2 * 10 * 100;
    expect(diff.changed).toBeGreaterThan(strips * 0.9);
    expect(diff.changed).toBeLessThan(strips * 1.1);

    await undo(page);
    expect(diffPngPixels(base, await shot(page)).changed).toBe(0);
  });

  /** Dark pixels per row — where the ink is, top to bottom. */
  function inkRows(png: Buffer): number[] {
    const img = PNG.sync.read(png);
    const rows: number[] = [];
    for (let y = 0; y < img.height; y += 1) {
      let dark = 0;
      for (let x = 0; x < img.width; x += 1) {
        if (img.data[(y * img.width + x) * 4] < 128) dark += 1;
      }
      rows.push(dark);
    }
    return rows;
  }

  // Three things drawn from something OTHER than their box: a text
  // frame (no fill, no stroke — the only ink is its text), a line and a
  // pen path (drawn from their anchors). A move that shifted the box
  // and left the content behind would change nothing on the page — and
  // for the line and the path that is precisely what the engine's own
  // drag does (AC-OBJ-ENGINE-4).
  const INKED: Array<{
    name: string;
    feat: string;
    make: (page: Page) => Promise<ElementRef>;
  }> = [
    {
      name: "a text frame takes its TEXT",
      feat: "@feat:editor-tools.text.caret-typing",
      make: async (page) => (await insertTextFrameWith(page, "Nudge me")).frame,
    },
    {
      name: "a line takes its STROKE",
      feat: "@feat:frames-paths.line.insert",
      make: async (page) =>
        (
          await mutate(page, {
            op: "insertLine",
            args: {
              pageId: await firstPageId(page),
              start: [100, 400],
              end: [300, 460],
            },
          })
        ).payload.createdId!,
    },
    {
      name: "a pen path takes its OUTLINE",
      feat: "@feat:frames-paths.path.insert",
      make: async (page) => {
        const at = (x: number, y: number) => ({
          anchor: [x, y],
          left: [x, y],
          right: [x, y],
        });
        return (
          await mutate(page, {
            op: "insertPath",
            args: {
              pageId: await firstPageId(page),
              open: false,
              anchors: [at(350, 400), at(450, 400), at(400, 480)],
            },
          })
        ).payload.createdId!;
      },
    },
  ];

  for (const inked of INKED) {
    test(`AC-OBJ-30 — nudged, ${inked.name} with it @feat:editor-tools.move.translate @feat:frames-paths.frame.move-op ${inked.feat} @level:happy`, async ({
      page,
    }) => {
      const ref = await inked.make(page);
      const base = await shot(page);
      const before = inkRows(base);
      expect(
        before.some((n) => n > 0),
        "there is ink on the page",
      ).toBe(true);

      await select(page, [ref]);
      await invokeCommand(page, NUDGE_DOWN_LARGE);
      await invokeCommand(page, NUDGE_DOWN_LARGE);
      const moved = await shot(page);
      expect(diffPngPixels(base, moved).changed).toBeGreaterThan(0);

      // Same ink, 20 pt lower: the moved page's row profile is the
      // baseline's, shifted down exactly 20 pixels.
      const after = inkRows(moved);
      expect(after.slice(20)).toEqual(before.slice(0, before.length - 20));

      await undo(page);
      await undo(page);
      expect(diffPngPixels(base, await shot(page)).changed).toBe(0);
    });
  }

  test("AC-OBJ-31 — a deleted object leaves the page as it was before it existed, and undo repaints it @feat:frames-paths.frame.delete @feat:round-tripping.undo-redo @level:happy", async ({
    page,
  }) => {
    const empty = await shot(page);
    const pageId = await firstPageId(page);
    const made = await mutate(page, {
      op: "insertFrame",
      args: { pageId, bounds: [100, 100, 200, 300] },
    });
    const rectRef = made.payload.createdId!;
    await mutate(page, {
      op: "setElementProperty",
      args: {
        elementId: rectRef,
        path: "frameFillColor",
        value: { type: "colorRef", value: "Color/Black" },
      },
    });
    const withRect = await shot(page);
    expect(diffPngPixels(empty, withRect).changed).toBeGreaterThan(0);

    await select(page, [rectRef]);
    await invokeCommand(page, DELETE);
    expect(diffPngPixels(empty, await shot(page)).changed).toBe(0);

    // The fill is one of the things the engine's undo record keeps.
    await undo(page);
    expect(diffPngPixels(withRect, await shot(page)).changed).toBe(0);
  });
});

// ───────────────────────────────────────────────── who owns the key

test.describe("E2E paged.object — the keys belong to whoever is being edited", () => {
  test.beforeEach(async ({ page }) => {
    await newBlankDocument(page);
  });

  test("AC-OBJ-24 — with a text caret, Backspace takes a CHARACTER and the arrows move the CARET; the frame stays @feat:editor-tools.text.caret-typing @feat:frames-paths.frame.delete @feat:editor-shell.keyboard-shortcuts @level:edge", async ({
    page,
  }) => {
    const { frame, storyId } = await insertTextFrameWith(page, "Hello");
    await select(page, [frame]);
    const [start] = await geometry(page, [frame]);
    expect(await characterCount(page, storyId)).toBe(5);

    // The frame is the element selection AND a caret sits in its text —
    // exactly the state after clicking into a frame with the Type tool.
    await setCaret(page, { storyId, start: 5, end: 5 });

    await page.keyboard.press("Backspace");
    await expect.poll(() => characterCount(page, storyId)).toBe(4);
    await page.keyboard.press("ArrowLeft");
    await page.keyboard.press("Shift+ArrowLeft");
    await page.keyboard.press("ArrowUp");
    await page.keyboard.press("Delete");
    await expect.poll(() => characterCount(page, storyId)).toBe(3);
    // The frame is still there, and it has not moved a point.
    expect(await geometry(page, [frame])).toEqual([start]);

    // The COMMAND is gated too — the palette and the menu run through
    // the same `when`, so "Delete" cannot be aimed at the frame while
    // the user is looking at its text.
    await invokeCommand(page, DELETE);
    await invokeCommand(page, NUDGE_RIGHT);
    expect(await geometry(page, [frame])).toEqual([start]);
    expect(await characterCount(page, storyId)).toBe(3);

    // Leave the text: the same keys act on the frame again.
    await setCaret(page, null);
    await page.keyboard.press("ArrowRight");
    await expect
      .poll(async () => (await geometry(page, [frame]))[0]?.transform ?? null)
      .toEqual([1, 0, 0, 1, 1, 0]);
    await page.keyboard.press("Backspace");
    await expect.poll(() => geometry(page, [frame])).toEqual([]);
  });

  test("AC-OBJ-25 — in a focused field, Backspace and the arrows edit the FIELD @feat:editor-shell.keyboard-shortcuts @feat:frames-paths.frame.delete @level:edge", async ({
    page,
  }) => {
    const [r] = await insertStack(page, 1);
    await select(page, [r]);
    const [start] = await geometry(page, [r]);

    // A plain text field with focus — what every panel input is.
    await page.evaluate(() => {
      const input = document.createElement("input");
      input.id = "object-keys-probe";
      input.value = "abc";
      document.body.appendChild(input);
      input.focus();
      input.setSelectionRange(3, 3);
    });
    const field = page.locator("#object-keys-probe");
    await expect(field).toBeFocused();

    await page.keyboard.press("Backspace");
    await expect(field).toHaveValue("ab");
    await page.keyboard.press("ArrowLeft");
    await page.keyboard.press("Shift+ArrowRight");
    await page.keyboard.press("Delete");
    await expect(field).toHaveValue("a");
    await page.keyboard.press("ArrowUp");
    await page.keyboard.press("ArrowDown");
    // The selected frame was neither deleted nor moved.
    expect(await geometry(page, [r])).toEqual([start]);

    // Focus back on the document: the keys are the object's again.
    await page.evaluate(() => {
      document.getElementById("object-keys-probe")?.remove();
    });
    await page.keyboard.press("ArrowDown");
    await expect
      .poll(async () => (await geometry(page, [r]))[0]?.transform ?? null)
      .toEqual([1, 0, 0, 1, 0, 1]);
  });

  test("AC-OBJ-26 — the Object menu lists the verbs with their keys, and the arrows that walk it do not nudge @feat:editor-shell.menus @feat:editor-shell.keyboard-shortcuts @feat:editor-tools.move.translate @level:gesture", async ({
    page,
  }) => {
    const [r] = await insertStack(page, 1);
    await select(page, [r]);
    const [start] = await geometry(page, [r]);

    await page.locator('[data-menu-trigger="Object"]').click();
    const menu = page.locator('[role="menu"]');
    await expect(menu).toBeVisible();
    // Discoverable where the other object verbs are, keys and all.
    await expect(
      menu.locator('[data-menu-accelerator="paged.object.delete"]'),
    ).toHaveText("⌫");
    await expect(menu.getByRole("menuitem", { name: /^Delete/ })).toBeEnabled();

    // Walking the open menu is the menu's business.
    await page.keyboard.press("ArrowDown");
    await page.keyboard.press("ArrowDown");
    await page.keyboard.press("ArrowUp");
    expect(await geometry(page, [r])).toEqual([start]);
    await menus.close(page);

    // The nudges are Object ▸ Transform's since the menus of chapter 33
    // (editor ADR 1218, amended), keys and all.
    const nudgeLeft = await menus.reveal(page, [
      "Object",
      "Transform",
      "Nudge left",
    ]);
    await expect(
      nudgeLeft.locator('[data-menu-accelerator="paged.object.nudgeLeft"]'),
    ).toHaveText("←");
    await menus.close(page);

    // Choosing the row runs the verb.
    await menus.run(page, ["Object", "Transform", "Nudge right"]);
    await expect
      .poll(async () => (await geometry(page, [r]))[0]?.transform ?? null)
      .toEqual([1, 0, 0, 1, 1, 0]);
    await expect(menu).toHaveCount(0);

    // With a caret in text the rows grey: the verb is aimed at the
    // object, and the user is not looking at the object.
    const { storyId } = await insertTextFrameWith(page, "x");
    await setCaret(page, { storyId, start: 0, end: 0 });
    expect(await menus.isEnabled(page, ["Object", "Delete"])).toBe(false);
    expect(
      await menus.isEnabled(page, ["Object", "Transform", "Nudge left"]),
    ).toBe(false);
  });

  test("AC-OBJ-27 — in path-edit mode the keys are the path's until an anchor is chosen, then the anchor's @feat:editor-tools.path.direct-edit @feat:frames-paths.frame.delete @feat:editor-shell.keyboard-shortcuts @level:edge", async ({
    page,
  }) => {
    const pageId = await firstPageId(page);
    const at = (x: number, y: number) => ({
      anchor: [x, y],
      left: [x, y],
      right: [x, y],
    });
    const reply = await mutate(page, {
      op: "insertPath",
      args: {
        pageId,
        anchors: [at(200, 200), at(320, 200), at(320, 300), at(200, 300)],
        open: false,
      },
    });
    const path = reply.payload.createdId!;
    await select(page, [path]);
    const transform = async () =>
      (await geometry(page, [path]))[0]?.transform ?? null;
    /** The path's points, in its own space. */
    const points = () =>
      page.evaluate(async (id) => {
        const { client } = (
          globalThis as unknown as {
            __canvas: {
              client: {
                pathAnchors: (id: unknown) => Promise<{
                  anchors: Array<{ anchor: [number, number] }>;
                } | null>;
              };
            };
          }
        ).__canvas;
        const table = await client.pathAnchors(id);
        return table?.anchors.map((a) => a.anchor) ?? [];
      }, path);
    const drawn = await points();
    expect(drawn).toHaveLength(4);

    // Enter on a single path-bearing selection enters path-edit mode
    // (`usePathEditMode`). With no anchor chosen the arrows and Delete are
    // still the path's (editor ADR 1260; before, they did nothing).
    await page.keyboard.press("Enter");
    await page.keyboard.press("ArrowRight");
    await expect.poll(transform).toEqual([1, 0, 0, 1, 1, 0]);
    expect(await points()).toEqual(drawn);

    // A chosen anchor takes them: the path stays, the point moves and goes.
    const corner = await screenPoint(page, 201, 200);
    await page.mouse.click(corner.x, corner.y);
    await expect(
      page.locator('[data-path-anchor][data-selected="true"]'),
    ).toHaveCount(1);
    await page.keyboard.press("ArrowRight");
    await expect.poll(async () => (await points())[0]).toEqual([201, 200]);
    expect(await transform()).toEqual([1, 0, 0, 1, 1, 0]);
    await page.keyboard.press("Backspace");
    await expect.poll(points).toHaveLength(3);
    expect(await transform()).toEqual([1, 0, 0, 1, 1, 0]);

    // No point is chosen any more; out of the mode the path goes.
    await page.keyboard.press("Escape");
    await page.keyboard.press("Backspace");
    await expect.poll(() => geometry(page, [path])).toEqual([]);
  });

  test("AC-OBJ-28 — with the Page tool in hand, Backspace is the page's key @feat:editor-tools.page-tool @feat:frames-paths.frame.delete @feat:editor-shell.keyboard-shortcuts @level:edge", async ({
    page,
  }) => {
    const [r] = await insertStack(page, 1);
    await select(page, [r]);
    const [start] = await geometry(page, [r]);

    await invokeCommand(page, "paged.tool.activate.paged.tool.page");
    await page.keyboard.press("Backspace");
    await page.waitForTimeout(200);
    expect(await geometry(page, [r])).toEqual([start]);

    await invokeCommand(page, "paged.tool.activate.paged.tool.select");
    // Switching tools must not have dropped the selection under test.
    await select(page, [r]);
    await page.keyboard.press("Backspace");
    await expect.poll(() => geometry(page, [r])).toEqual([]);
  });
});

// ───────────────────────────────────────────────── engine anchors
//
// Four things the ENGINE did that `paged.object.delete` and `.nudge*`
// were built around. Each test asserts the behaviour a user would expect
// and WAS marked `test.fail`, green while the defect stood. Engine 0.65
// fixed all four (core 4fa48f1, e9b80a5, 65ee6a1, 91bafcc); on the 0.66
// pin they turned red, the marks came off, and the workarounds they
// guarded went with them (docs/reference/engine-findings.md §10–§12,
// §14). They now pin the fixed behaviour. They drive the wire directly.

// ──────────────────────────────────────────────────── clipping masks

test.describe("E2E paged.object — clipping masks against the real engine", () => {
  test.beforeEach(async ({ page }) => {
    await newBlankDocument(page);
  });

  /** The page at one pixel per point, so page coordinates ARE pixels. */
  async function pageShot(page: Page): Promise<Buffer> {
    const { pageId, widthPt } = await page.evaluate(() => {
      const h = (
        globalThis as unknown as {
          __canvas: { handle: { pageIds: string[]; pageSizesPt: number[][] } };
        }
      ).__canvas.handle;
      return { pageId: h.pageIds[0], widthPt: h.pageSizesPt[0][0] };
    });
    expect(Number.isInteger(widthPt), "a whole-point page width").toBe(true);
    return pagePng(page, pageId, widthPt, widthPt);
  }

  /** What is painted at page point (x, y): ink, grey tint, or paper. */
  function paintAt(
    png: Buffer,
    x: number,
    y: number,
  ): "ink" | "tint" | "paper" {
    const img = PNG.sync.read(png);
    const v = img.data[(y * img.width + x) * 4];
    return v < 80 ? "ink" : v > 230 ? "paper" : "tint";
  }

  async function fill(
    page: Page,
    ref: ElementRef,
    tint?: number,
  ): Promise<void> {
    const reply = await mutate(page, {
      op: "setElementProperty",
      args: {
        elementId: ref,
        path: "frameFillColor",
        value: { type: "colorRef", value: "Color/Black" },
      },
    });
    expect(reply.kind, "the fill should apply").toBe("mutationApplied");
    if (tint === undefined) return;
    const tinted = await mutate(page, {
      op: "setElementProperty",
      args: {
        elementId: ref,
        path: "frameFillTint",
        value: { type: "length", value: tint },
      },
    });
    expect(tinted.kind, "the tint should apply").toBe("mutationApplied");
  }

  /**
   * Back to front: a black rectangle A, a 40 % tint rectangle B
   * overlapping its right end, and an unfilled ellipse K over both — K
   * is the topmost, so K is the clipping path. Four probe points:
   *
   *   aOutside  (110,110)  in A, outside K   ink  → paper once clipped
   *   aInside   (180,150)  in A, inside K    ink  → stays ink
   *   overlap   (270,170)  in A AND B, in K  tint → stays tint (B stays
   *                                               above A INSIDE the mask)
   *   bOutside  (330,230)  in B, outside K   tint → paper once clipped
   */
  async function stage(page: Page) {
    const pageId = await firstPageId(page);
    const make = async (m: unknown) => {
      const reply = await mutate(page, m);
      expect(reply.kind).toBe("mutationApplied");
      return reply.payload.createdId!;
    };
    const a = await make({
      op: "insertFrame",
      args: { pageId, bounds: [100, 100, 200, 300] },
    });
    await fill(page, a);
    const b = await make({
      op: "insertFrame",
      args: { pageId, bounds: [140, 240, 240, 340] },
    });
    await fill(page, b, 40);
    const k = await make({
      op: "insertOval",
      args: { pageId, bounds: [120, 120, 220, 320] },
    });
    return { a, b, k };
  }

  const PROBES = {
    aOutside: [110, 110],
    aInside: [180, 150],
    overlap: [270, 170],
    bOutside: [330, 230],
  } as const;

  function probe(png: Buffer): Record<keyof typeof PROBES, string> {
    const out = {} as Record<keyof typeof PROBES, string>;
    for (const [name, [x, y]] of Object.entries(PROBES)) {
      out[name as keyof typeof PROBES] = paintAt(png, x, y);
    }
    return out;
  }

  const UNCLIPPED = {
    aOutside: "ink",
    aInside: "ink",
    overlap: "tint",
    bOutside: "tint",
  };
  const CLIPPED = {
    aOutside: "paper",
    aInside: "ink",
    overlap: "tint",
    bOutside: "paper",
  };

  /** The clip group the selection holds after Make (engine ADR 1010). */
  async function clipGroupOf(page: Page): Promise<ElementRef> {
    const [group] = await selection(page);
    expect(group?.kind, "Make selects the clip group").toBe("group");
    return group!;
  }

  test("AC-OBJ-32 — Object ▸ Masks ▸ Clipping mask ▸ Make, from three objects, really clips as ONE clip group; ONE undo restores the page @feat:frames-paths.clip-groups @feat:frames-paths.path-clipping @feat:editor-shell.menus @feat:round-tripping.undo-redo @level:happy", async ({
    page,
  }) => {
    covers("menu:Object/Masks/Clipping mask/Make");
    const { a, b, k } = await stage(page);
    const before = await pageShot(page);
    expect(probe(before)).toEqual(UNCLIPPED);

    await select(page, [b, k, a]);
    await clickMenuRow(page, "Object/Masks/Clipping mask/Make");

    // What was painted outside the ellipse is gone; what is inside it is
    // still there, B still above A; the ellipse paints nothing.
    await expect.poll(async () => probe(await pageShot(page))).toEqual(CLIPPED);
    const clipped = await pageShot(page);
    // One clip group of the three, the clipping path on top; the group
    // is what is selected.
    const group = await clipGroupOf(page);
    expect(await structure(page)).toBe(
      `${key(group)}[${[a, b, k].map(key).join(",")}]`,
    );

    await undo(page);
    await expect
      .poll(async () => diffPngPixels(before, await pageShot(page)).changed)
      .toBe(0);
    expect(await structure(page)).toBe([a, b, k].map(key).join(","));

    expect((await redo(page)).kind).toBe("redoApplied");
    await expect
      .poll(async () => diffPngPixels(clipped, await pageShot(page)).changed)
      .toBe(0);
  });

  test("AC-OBJ-33 — Object ▸ Masks ▸ Clipping mask ▸ Release dissolves the clip group: everything back in place and in order; one undo re-clips @feat:frames-paths.clip-groups @feat:layers.z-ordering @feat:round-tripping.undo-redo @level:happy", async ({
    page,
  }) => {
    covers("menu:Object/Masks/Clipping mask/Release");
    const { a, b, k } = await stage(page);
    // A bystander ABOVE the clipping path, so "in place" is a different
    // place from "the front of the spread".
    const [top] = await insertStack(page, 1);
    const before = await pageShot(page);
    await select(page, [a, b, k]);
    await invokeCommand(page, MAKE_CLIP);
    await expect.poll(async () => probe(await pageShot(page))).toEqual(CLIPPED);
    const clipped = await pageShot(page);

    // From the clipping path itself: it stands for its clip group.
    await select(page, [k]);
    await clickMenuRow(page, "Object/Masks/Clipping mask/Release");
    await expect
      .poll(async () => diffPngPixels(before, await pageShot(page)).changed)
      .toBe(0);
    expect(await structure(page)).toBe([a, b, k, top].map(key).join(","));
    await expect
      .poll(async () => (await selection(page)).map(key).sort())
      .toEqual([a, b, k].map(key).sort());

    await undo(page);
    await expect
      .poll(async () => diffPngPixels(clipped, await pageShot(page)).changed)
      .toBe(0);
    await undo(page);
    await expect
      .poll(async () => diffPngPixels(before, await pageShot(page)).changed)
      .toBe(0);
  });

  test("AC-OBJ-34 — a nudged clip group moves whole, and undo is pixel-identical @feat:frames-paths.clip-groups @feat:editor-tools.move.translate @feat:round-tripping.undo-redo @level:happy", async ({
    page,
  }) => {
    const { a, b, k } = await stage(page);
    await select(page, [a, b, k]);
    await invokeCommand(page, MAKE_CLIP);
    await expect.poll(async () => probe(await pageShot(page))).toEqual(CLIPPED);
    const clipped = await pageShot(page);
    const start = await geometry(page, [a, b, k]);

    await invokeCommand(page, NUDGE_RIGHT_LARGE);
    await expect
      .poll(async () =>
        (await geometry(page, [a, b, k])).map((g) => g.transform),
      )
      .toEqual(start.map((g) => translatedBy(g.transform, 10, 0)));
    const moved = await pageShot(page);
    // The same picture, ten pixels along: column profiles shift.
    const cols = inkCols(moved);
    expect(cols.slice(10)).toEqual(inkCols(clipped).slice(0, cols.length - 10));

    await undo(page);
    await expect
      .poll(async () => diffPngPixels(clipped, await pageShot(page)).changed)
      .toBe(0);
  });

  test("AC-OBJ-35 — a deleted clip group takes everything; undo brings it back, still clipped @feat:frames-paths.clip-groups @feat:frames-paths.frame.delete @feat:round-tripping.undo-redo @level:happy", async ({
    page,
  }) => {
    const empty = await pageShot(page);
    const { a, b, k } = await stage(page);
    await select(page, [a, b, k]);
    await invokeCommand(page, MAKE_CLIP);
    await expect.poll(async () => probe(await pageShot(page))).toEqual(CLIPPED);
    const clipped = await pageShot(page);
    const group = await clipGroupOf(page);

    await invokeCommand(page, DELETE);
    await expect
      .poll(async () => diffPngPixels(empty, await pageShot(page)).changed)
      .toBe(0);
    expect(await structure(page)).toBe("");
    expect(await geometry(page, [a, b, k])).toEqual([]);

    await undo(page);
    await expect
      .poll(async () => diffPngPixels(clipped, await pageShot(page)).changed)
      .toBe(0);
    expect(await structure(page)).toBe(
      `${key(group)}[${[a, b, k].map(key).join(",")}]`,
    );
  });

  test("AC-OBJ-36 — every refusal reaches the Problems panel, and nothing changes; a group CAN be clipped @feat:frames-paths.clip-groups @feat:editor-shell.panels.problems @level:edge", async ({
    page,
  }) => {
    await openPanel(page, "paged.problems");
    const pageId = await firstPageId(page);
    const problem = objectProblem(page);
    const expectProblem = async (text: string) => {
      await expect(problem).toHaveCount(1);
      await expect(problem).toHaveAttribute("data-problem-severity", "error");
      await expect(problem.locator("[data-problem-message]")).toContainText(
        text,
      );
    };

    // A line on top cannot clip.
    const [r1, r2] = await insertStack(page, 2);
    const line = (
      await mutate(page, {
        op: "insertLine",
        args: { pageId, start: [40, 40], end: [140, 90] },
      })
    ).payload.createdId!;
    const shape = await structure(page);
    await select(page, [r1, line]);
    await invokeCommand(page, MAKE_CLIP);
    await expectProblem(
      `the topmost object, line ${line.id}, cannot be a clipping path`,
    );
    expect(await structure(page)).toBe(shape);

    // One object is not a mask.
    await select(page, [r1]);
    await invokeCommand(page, MAKE_CLIP);
    await expectProblem("a clipping mask needs two or more objects");

    // A frame that clips nothing has nothing to release.
    await select(page, [r2]);
    await invokeCommand(page, RELEASE_CLIP);
    await expectProblem(`rectangle ${r2.id} clips nothing`);
    expect(await structure(page)).toBe(shape);

    // A group is content like any other object (engine ADR 1010).
    await select(page, [r1, r2]);
    await invokeCommand(page, GROUP);
    const grouped = (await selection(page))[0];
    expect(grouped.kind).toBe("group");
    const [over] = await insertStack(page, 1);
    await select(page, [grouped, over]);
    await invokeCommand(page, MAKE_CLIP);
    const clipGroup = await clipGroupOf(page);
    await expect
      .poll(() => structure(page))
      .toContain(`${key(clipGroup)}[${key(grouped)}[`);

    // Content another tool pasted into a frame is found through the tree.
    const [host, guest] = await insertStack(page, 2);
    const nested = await mutate(page, {
      op: "pasteInto",
      args: { containerId: host, childId: guest },
    });
    expect(nested.kind).toBe("mutationApplied");
    await select(page, [host]);
    await invokeCommand(page, RELEASE_CLIP);
    await expect
      .poll(() => structure(page))
      .toContain([guest, host].map(key).join(","));
  });

  test("AC-OBJ-37 — Object ▸ Masks ▸ Clipping mask ▸ Edit contents selects what the mask clips, not its path; it writes nothing @feat:frames-paths.clip-groups @feat:editor-shell.menus @level:happy", async ({
    page,
  }) => {
    covers("menu:Object/Masks/Clipping mask/Edit contents");
    const { a, b, k } = await stage(page);
    await select(page, [a, b, k]);
    await invokeCommand(page, MAKE_CLIP);
    await expect.poll(async () => probe(await pageShot(page))).toEqual(CLIPPED);
    const shape = await structure(page);
    await clickMenuRow(page, "Object/Masks/Clipping mask/Edit contents");
    await expect
      .poll(async () => (await selection(page)).map(key).sort())
      .toEqual([a, b].map(key).sort());
    expect(await structure(page)).toBe(shape);
    // From the clipping path itself, the same.
    await select(page, [k]);
    await invokeCommand(page, EDIT_CLIP);
    await expect
      .poll(async () => (await selection(page)).map(key).sort())
      .toEqual([a, b].map(key).sort());
  });
});

test.describe("E2E engine anchors — what paged.object.* works around", () => {
  test.beforeEach(async ({ page }) => {
    await newBlankDocument(page);
  });

  test("AC-OBJ-ENGINE-1 — deleteFrame of an OLDER same-kind item leaves a group's members alone @feat:frames-paths.frame.delete @feat:frames-paths.groups @level:edge", async ({
    page,
  }) => {
    // engine-findings §10, FIXED in 0.65 (core 4fa48f1).
    const [older, a, b, bystander] = await insertStack(page, 4);
    const grouped = await mutate(page, {
      op: "createGroup",
      args: { memberIds: [a, b] },
    });
    const groupRef = grouped.payload.createdId!;
    const reply = await mutate(page, {
      op: "deleteFrame",
      args: { frameId: older.id },
    });
    expect(reply.kind).toBe("mutationApplied");
    // On 0.64: `group[b, bystander], bystander` — a fell out, and an
    // unrelated frame was pulled in.
    expect(await structure(page)).toBe(
      `${key(groupRef)}[${key(a)},${key(b)}],${key(bystander)}`,
    );
  });

  test("AC-OBJ-ENGINE-2 — undo of a delete restores the frame's formatting and its image @feat:frames-paths.frame.delete @feat:round-tripping.undo-redo @level:edge", async ({
    page,
  }) => {
    // engine-findings §11, FIXED in 0.65 (core e9b80a5: the node is
    // captured whole).
    const [frame] = await insertStack(page, 1);
    const placed = await mutate(page, {
      op: "placeImage",
      args: {
        elementId: frame.id,
        uri: "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFBQIAX8jx0gAAAABJRU5ErkJggg==",
      },
    });
    expect(placed.kind, "placeImage should apply").toBe("mutationApplied");
    const set = (path: string, value: unknown) =>
      mutate(page, {
        op: "setElementProperty",
        args: { elementId: frame, path, value },
      });
    expect(
      (await set("frameOpacity", { type: "length", value: 40 })).kind,
    ).toBe("mutationApplied");
    expect(
      (await set("frameCornerRadiusTopLeft", { type: "length", value: 12 }))
        .kind,
    ).toBe("mutationApplied");
    expect(await property(page, frame, "frameOpacity")).toBe(40);

    await mutate(page, { op: "deleteFrame", args: { frameId: frame.id } });
    await undo(page);
    // On 0.64 all three were lost: the frame came back bare.
    expect(await property(page, frame, "frameOpacity")).toBe(40);
    expect(await property(page, frame, "frameCornerRadiusTopLeft")).toBe(12);
    expect((await geometry(page, [frame]))[0]?.hasImage).toBe(true);
  });

  test("AC-OBJ-ENGINE-4 — the engine's own translate gesture repaints a dragged LINE @feat:editor-tools.move.translate @feat:frames-paths.line.insert @level:edge", async ({
    page,
  }) => {
    // engine-findings §14, FIXED in 0.65 (core 91bafcc: a path-drawn
    // item's drag moves what is drawn).
    const pageId = await firstPageId(page);
    const line = (
      await mutate(page, {
        op: "insertLine",
        args: { pageId, start: [100, 400], end: [300, 460] },
      })
    ).payload.createdId!;
    const widthPt = await page.evaluate(
      () =>
        (
          globalThis as unknown as {
            __canvas: { handle: { pageSizesPt: number[][] } };
          }
        ).__canvas.handle.pageSizesPt[0][0],
    );
    const base = await pagePng(page, pageId, widthPt, widthPt);
    await page.evaluate(async (id) => {
      const c = (
        globalThis as unknown as {
          __canvas: {
            client: {
              beginGesture: (
                n: unknown[],
                g: unknown,
                a: null,
              ) => Promise<number>;
              updateGesture: (
                h: number,
                d: number[],
                m: unknown,
              ) => Promise<unknown>;
              commitGesture: (h: number) => Promise<unknown>;
            };
          };
        }
      ).__canvas.client;
      const handle = await c.beginGesture([id], { kind: "translate" }, null);
      await c.updateGesture(handle, [40, 20], {
        shift: false,
        alt: false,
        disableSnap: true,
      });
      await c.commitGesture(handle);
    }, line);
    // On 0.64: 0 — the committed drag painted the line where it started.
    // Nudge still writes the transform (fact 7 in commands/object/index.ts):
    // that write is rigid for a rotated item too.
    expect(
      diffPngPixels(base, await pagePng(page, pageId, widthPt, widthPt))
        .changed,
    ).toBeGreaterThan(0);
  });

  test("AC-OBJ-ENGINE-3 — deleting a container takes what was pasted into it @feat:frames-paths.frame.delete @feat:frames-paths.nested-content @level:edge", async ({
    page,
  }) => {
    // engine-findings §12, FIXED in 0.65 (core 65ee6a1).
    const [container, child] = await insertStack(page, 2);
    await mutate(page, {
      op: "pasteInto",
      args: { containerId: container, childId: child },
    });
    // Engine ADR 1010: the tree lists the child under its container.
    const nestedShape = `${key(container)}[${key(child)}]`;
    expect(await structure(page)).toBe(nestedShape);
    await mutate(page, { op: "deleteFrame", args: { frameId: container.id } });
    // On 0.64 the child reappeared as a free top-level item.
    expect(await structure(page)).toBe("");
    expect(await geometry(page, [child])).toEqual([]);
    // One undo re-nests it: the tree lists the child under the container
    // again (answers by id, released by releaseFrom).
    await undo(page);
    expect(await structure(page)).toBe(nestedShape);
    expect(await geometry(page, [child])).toHaveLength(1);
    const released = await mutate(page, {
      op: "releaseFrom",
      args: { childId: child },
    });
    expect(released.kind).toBe("mutationApplied");
    expect(await structure(page)).toBe([container, child].map(key).join(","));
  });

  test("AC-OBJ-ENGINE-5 — the scene tree lists what is pasted into a frame (engine ADR 1010) @feat:frames-paths.nested-content @feat:frames-paths.clip-groups @level:edge", async ({
    page,
  }) => {
    // engine-findings §15, FIXED by engine ADR 1010.
    const [container, child] = await insertStack(page, 2);
    await mutate(page, {
      op: "pasteInto",
      args: { containerId: container, childId: child },
    });
    // The container's tree node lists its content.
    expect(await structure(page)).toBe(`${key(container)}[${key(child)}]`);
  });

  test("AC-OBJ-ENGINE-6 — dragging a clipping path moves what it clips @feat:frames-paths.nested-content @feat:editor-tools.move.translate @level:edge", async ({
    page,
  }) => {
    test.fail(
      true,
      "engine-findings §16: the translate gesture moves the container and leaves its content",
    );
    const [child, container] = await insertStack(page, 2);
    await mutate(page, {
      op: "pasteInto",
      args: { containerId: container, childId: child },
    });
    const [start] = await geometry(page, [child]);
    await page.evaluate(async (id) => {
      const c = (
        globalThis as unknown as {
          __canvas: {
            client: {
              beginGesture: (
                ids: unknown[],
                spec: unknown,
                anchor: unknown,
              ) => Promise<number>;
              updateGesture: (
                h: number,
                d: [number, number],
                m: unknown,
              ) => Promise<unknown>;
              commitGesture: (h: number) => Promise<unknown>;
            };
          };
        }
      ).__canvas.client;
      const handle = await c.beginGesture([id], { kind: "translate" }, null);
      await c.updateGesture(handle, [40, 20], {
        shift: false,
        alt: false,
        disableSnap: true,
      });
      await c.commitGesture(handle);
    }, container);
    // WHERE the content is (its corners on the spread), whichever write
    // a fix uses to get it there.
    const [after] = await geometry(page, [child]);
    const [x0, y0] = corners(start)[0];
    const [x1, y1] = corners(after)[0];
    expect([x1 - x0, y1 - y0]).toEqual([40, 20]);
  });
});
