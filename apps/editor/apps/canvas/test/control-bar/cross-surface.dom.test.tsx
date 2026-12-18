/*
 * This file is part of paged (https://paged.media).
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

// The brief's slice 2 (chapter 06, "Establish common controls"; the plan's
// FC gate): one number field in the control bar, the inspector, a dialog
// and an embedded editor reaches the same document operation, with the
// same precision, the same states and one undo step. The property is a
// frame's stroke weight, typed in another unit so the one parser and the
// full precision until display are part of what is compared:
//
//   · the bar: the Direct Layout control bar's Stroke control (editor ADR
//     1254, a property control the shell's bar field draws);
//   · the inspector: the Properties inspector's Stroke section (the
//     composition the Stroke panel and the inspector share);
//   · a dialog: the shell's ModalDialog holding the inspector's
//     PropertyField, as the Global light dialog holds its fields;
//   · an embed: the same PropertyField inside an editor mounted the way an
//     embedding host mounts it (its own element, not owning the page,
//     memory storage; test/embed/shell-fixture.tsx).
//
// Each edit is one `set` of the same path and value, the typed value at
// full precision on the wire (the engine keeps lengths to six decimals,
// the same for every surface), one undo step, and one undo puts the
// weight back; a selection whose weights differ reads "Mixed" in every
// surface.

import { act, cleanup } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, test } from "bun:test";
import type { DocumentHandle, ElementId } from "@paged-media/client";
import { activeStrings } from "@paged-media/strings";
import {
  CatalogRegistryProvider,
  CompositionRenderer,
  createValueStore,
  ModalDialog,
  PropertyField,
  useRegistries,
  usePaged,
} from "@paged-media/shell";
import { ControlBar } from "@paged-media/shell/control-bar-ui";
import { useEffect, useLayoutEffect, useSyncExternalStore } from "react";

import { registerHostControls } from "../../src/control-bar/contributions";
import { editorObjectsOf } from "../../src/document/object-model";
import { strokeComposition } from "../../src/panels/appearance/stroke.composition";
import { appCatalogRegistry } from "../../src/panels/catalog-registry";
import { mountShell, settle } from "../embed/shell-fixture";
import { disposeClients } from "../embed/template-fixture";
import {
  apply,
  richScene,
  shapesScene,
  type RichScene,
} from "../panels/fixtures";
import { mountPanel, unmountAll, type PanelHarness } from "../panels/harness";

afterEach(() => {
  unmountAll();
  cleanup();
  disposeClients();
});

type H = PanelHarness<RichScene>;

const PATH = "frameStrokeWeight";
/** "0.35 mm" in points, at full precision. */
const TYPED = "0.35 mm";
const WEIGHT = (0.35 * 72) / 25.4;

/** Whether the dialog is open: it is modal, so it opens for its own edit
 *  and closes again, as a user opens and closes it. */
const dialogOpen = createValueStore(false);

/** The weight field in the bar, the inspector and a dialog. */
function Surfaces() {
  const registries = useRegistries();
  useEffect(() => registerHostControls(registries), [registries]);
  const open = useSyncExternalStore(
    dialogOpen.subscribe,
    dialogOpen.get,
    dialogOpen.get,
  );
  return (
    <>
      <div data-test-surface="bar">
        <ControlBar width={1680} />
      </div>
      <CatalogRegistryProvider registry={appCatalogRegistry()}>
        <div data-test-surface="inspector">
          <CompositionRenderer
            composition={strokeComposition(activeStrings())}
          />
        </div>
      </CatalogRegistryProvider>
      {open ? (
        <ModalDialog onClose={() => dialogOpen.set(false)} aria-label="Stroke">
          <div data-test-surface="dialog">
            <PropertyField path={PATH} label="Weight" />
          </div>
        </ModalDialog>
      ) : null}
    </>
  );
}

type Surface = "bar" | "inspector" | "dialog";

/** A surface's weight input (the dialog's is portalled into the body). */
function weightIn(surface: Surface): HTMLInputElement {
  const root = document.querySelector(`[data-test-surface="${surface}"]`)!;
  const input =
    surface === "bar"
      ? root.querySelector<HTMLInputElement>(
          '[data-control-field="paged.layout.stroke"] input',
        )
      : root.querySelector<HTMLInputElement>(
          `[data-property-field="${PATH}"] input`,
        );
  expect(input).not.toBeNull();
  return input!;
}

interface Edit {
  op: string;
  path: string | undefined;
  value: unknown;
}

/** What an edit sent, and what the document then holds. */
interface Landed {
  edit: Edit;
  stored: unknown;
}

const editOf = (m: unknown): Edit => {
  const { op, args } = m as {
    op: string;
    args: { path?: string; value?: unknown };
  };
  return { op, path: args.path, value: args.value };
};

const weightOf = (v: unknown) =>
  typeof v === "number" ? v : (v as { value: number }).value;

const undoDepth = async (client: {
  undoLog(n: number): Promise<{ undoLen: number }>;
}) => (await client.undoLog(0)).undoLen;

/** The edit one surface sends for the typed weight: one mutation, one
 *  undo step; one undo puts the weight back. */
async function editThrough(
  h: H,
  surface: Surface,
  address: string,
): Promise<Landed> {
  const before = await h.get(address, PATH);
  const depth = await undoDepth(h.client);
  if (surface === "dialog") await h.act(() => dialogOpen.set(true));
  const from = h.mark();
  await h.typeInto(weightIn(surface), TYPED);
  const sent = h.mutations(from);
  if (surface === "dialog") await h.act(() => dialogOpen.set(false));
  expect(sent).toHaveLength(1);
  expect(await undoDepth(h.client)).toBe(depth + 1);
  const stored = await h.get(address, PATH);
  expect(weightOf(stored)).toBeCloseTo(WEIGHT, 6);
  await h.act(() => h.client.undo());
  expect(await undoDepth(h.client)).toBe(depth);
  expect(await h.get(address, PATH)).toEqual(before);
  return { edit: editOf(sent[0]), stored };
}

const addressOf = (id: ElementId) => {
  const { kind, id: own } = id as unknown as { kind: string; id: unknown };
  return `${kind}:${own}`;
};

let reference: Edit | null = null;

describe("slice 2 — one number field in the bar, the inspector, a dialog and an embed", () => {
  test("bar, inspector and dialog: the same set, the same full-precision weight, one undo step each; Mixed in all three", async () => {
    const h = (await mountPanel(Surfaces, {
      id: "paged.test.crossSurface",
      scene: richScene,
    })) as H;
    const { rect, oval } = h.scene;
    await h.select([rect]);
    const address = addressOf(rect);
    const landed: Landed[] = [];
    for (const surface of ["bar", "inspector", "dialog"] as const)
      landed.push(await editThrough(h, surface, address));
    for (const { edit } of landed) {
      expect(edit.op).toBe("set");
      expect(edit.path).toBe(PATH);
      // The typed value at full precision, never rounded to what a field
      // shows.
      expect(weightOf(edit.value)).toBe(WEIGHT);
    }
    expect(landed[1]).toEqual(landed[0]!);
    expect(landed[2]).toEqual(landed[0]!);
    reference = landed[0]!.edit;
    // What one surface commits, every other one reads.
    await h.typeInto(weightIn("bar"), TYPED);
    await h.act(() => dialogOpen.set(true));
    const shown = (["bar", "inspector", "dialog"] as const).map((s) =>
      weightIn(s).getAttribute("aria-valuenow"),
    );
    for (const v of shown) expect(Number(v)).toBeCloseTo(WEIGHT, 6);
    // Two frames whose weights differ read "Mixed" everywhere.
    await apply(h.client, {
      op: "setElementProperty",
      args: {
        elementId: oval,
        path: PATH,
        value: { type: "length", value: 3 },
      },
    } as never);
    await h.select([rect, oval]);
    // Mixed says how many (DL-S-mixed), the same words on every surface.
    for (const s of ["bar", "inspector", "dialog"] as const)
      expect(weightIn(s).getAttribute("aria-valuetext")).toBe(
        "Mixed: 2 different values",
      );
    await h.act(() => dialogOpen.set(false));
  });

  test("an embedded editor: the same field sends the same set, one undo step", async () => {
    function Weight() {
      const paged = usePaged();
      // The app hands the object model its editor on every render
      // (`app/plugin-bundles.tsx`), before any field reads.
      useLayoutEffect(() => {
        editorObjectsOf(paged.scope).setEditor(paged as never);
      });
      return paged ? (
        <div data-test-surface="embed">
          <PropertyField path={PATH} label="Weight" />
        </div>
      ) : null;
    }
    const m = await mountShell([], {
      children: <Weight />,
      objectModel: (scope) => editorObjectsOf(scope).model,
    });
    const pages = (await m.client.collection("pages")) as Array<{
      selfId: string;
    }>;
    const shapes = await shapesScene({
      client: m.client,
      handle: { pageIds: pages.map((p) => p.selfId) } as DocumentHandle,
    });
    await act(async () => {
      const applied = await m.client.setElementSelection(
        [shapes.rect],
        "replace",
      );
      m.paged.selection.setElementSelection(applied);
      m.paged.selection.setElementGeometry(
        await m.client.elementGeometry(applied),
      );
    });
    await settle();
    const input = m.root.querySelector<HTMLInputElement>(
      `[data-test-surface="embed"] [data-property-field="${PATH}"] input`,
    )!;
    expect(input).not.toBeNull();
    const depth = await undoDepth(m.client);
    const from = m.engine.sent.length;
    const user = userEvent.setup();
    await act(async () => {
      await user.clear(input);
      await user.type(input, `${TYPED}{Enter}`);
    });
    await settle();
    const sent = m.engine.sent
      .slice(from)
      .filter((w) => w.kind === "mutate")
      .map((w) => w.payload);
    expect(sent).toHaveLength(1);
    const edit = editOf(sent[0]);
    expect(edit.op).toBe("set");
    expect(edit.path).toBe(PATH);
    expect(weightOf(edit.value)).toBe(WEIGHT);
    if (reference) expect(edit).toEqual(reference);
    expect(await undoDepth(m.client)).toBe(depth + 1);
    await act(async () => {
      await m.client.undo();
    });
    expect(await undoDepth(m.client)).toBe(depth);
    m.unmount();
  });
});
