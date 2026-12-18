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

// The Read only state (Direct Layout ch32), over the real engine: text in a
// frame on the locked Artwork layer. The Character panel's leading and the
// control bar's view of it show the value as selectable text with the
// lock's owner; it can be selected (and so copied), nothing scrubs, steps
// or types into it. The shortcut meets the same rule: an arrow-key nudge
// of the frame is refused and moves nothing. Unlocked, the field edits
// again.

import { fireEvent } from "@testing-library/react";
import { afterEach, describe, expect, test } from "bun:test";

import type { Mutation } from "@paged-media/client";
import { PropertyField } from "@paged-media/shell";
import { covers } from "@paged-media/test-kit";

import {
  buildObjectCommands,
  nudgeSelection,
  OBJECT_KEYBINDINGS,
  PAGED_OBJECT_NUDGE_RIGHT,
  type ObjectCommandDeps,
} from "../../src/commands/object";
import { CharacterPanel } from "../../src/panels/type/character-panel";
import { richScene, type RichScene } from "../panels/fixtures";
import { mountPanel, unmountAll, type PanelHarness } from "../panels/harness";
import { addr, bool, len, set } from "../panels/support/frames";

afterEach(unmountAll);

type H = PanelHarness<RichScene>;

/** The Character panel and the bar's view of its leading. */
function CharacterAndBar() {
  return (
    <div>
      <div data-test-view="bar">
        <PropertyField
          path="characterLeading"
          scope="content"
          label="Leading"
          chrome={{ variant: "bar" }}
          provenance
        />
      </div>
      <div data-test-view="panel">
        <CharacterPanel />
      </div>
    </div>
  );
}

const leading = (h: H, view: "bar" | "panel") =>
  h.root.querySelector<HTMLElement>(
    `[data-test-view="${view}"] [data-property-field="characterLeading"]`,
  )!;
const input = (h: H, view: "bar" | "panel") =>
  leading(h, view).querySelector<HTMLInputElement>("input")!;
const description = (el: HTMLElement) =>
  (el.getAttribute("aria-describedby") ?? "")
    .split(" ")
    .filter(Boolean)
    .map((id) => document.getElementById(id)?.textContent ?? "")
    .join(" | ");
const undoLen = async (h: H) => (await h.client.undoLog(0)).undoLen;

describe("The Read only state", () => {
  test("DL-S-read-only — leading of text on the locked Artwork layer is selectable text with its owner in the panel and the bar; no scrub, step or typing writes, an arrow-key nudge of its frame is refused the same way, and unlocked the field edits again", async () => {
    covers("panel:paged.character");
    const reports: string[] = [];
    const h: H = await mountPanel(CharacterAndBar, {
      id: "paged.character",
      scene: richScene,
      registries: (r) => {
        // The app's object commands and their keys (register-commands.ts).
        const deps: ObjectCommandDeps = {
          client: {
            mutate: (...x) => h.client.mutate(...x),
            sceneTree: () => h.client.sceneTree(),
            setElementSelection: (...x) => h.client.setElementSelection(...x),
            elementGeometry: (...x) => h.client.elementGeometry(...x),
            layers: () => h.client.layers(),
            elementProperties: (...x) => h.client.elementProperties(...x),
          },
          getSelection: () => h.paged.selection.elementSelection,
          setSelection: (ids) => h.select(ids),
          refreshSelectionGeometry: async () => {},
          activeEditContext: () => null,
          report: (_s, m) => void reports.push(m),
        };
        const never = async () => {};
        for (const c of buildObjectCommands({
          bringToFront: never,
          bringForward: never,
          sendBackward: never,
          sendToBack: never,
          group: never,
          nudge: (d, large) => nudgeSelection(deps, d, large),
          ungroup: never,
          selectParentGroup: never,
          delete: never,
          makeClippingMask: never,
          releaseClippingMask: never,
          editClippingContents: never,
          lock: never,
          unlockAllOnSpread: never,
          hide: never,
          showAllOnSpread: never,
        }))
          r.commands.register(c);
        for (const k of OBJECT_KEYBINDINGS) r.keybindings.register(k);
      },
    });
    const s = h.scene;
    const range = `storyRange:${s.storyId}@0..11`;
    const frame = addr(s.textFrame);
    await h.mutate(
      set(frame, "itemLayer", { type: "text", value: s.layer }) as never,
    );
    await h.mutate(set(range, "characterLeading", len(30)) as never);
    await h.mutate(set(`layer:${s.layer}`, "layerLocked", bool(true)) as never);
    await h.selectText(s.storyId, 0, 11);
    await h.settle();
    const start = await undoLen(h);
    const from = h.mark();

    for (const view of ["bar", "panel"] as const) {
      const field = input(h, view);
      // The value as text, with who holds it.
      expect(field.value).toMatch(/^30/);
      expect(field.readOnly).toBe(true);
      expect(field.disabled).toBe(false);
      expect(field.getAttribute("aria-readonly")).toBe("true");
      expect(description(field)).toContain("Locked: Layer Artwork");
      expect(leading(h, view).querySelector("[data-badge=locked]")).not.toBe(
        null,
      );
      // Selectable, so it can be copied.
      field.focus();
      field.setSelectionRange(0, field.value.length);
      expect(
        field.value.slice(field.selectionStart!, field.selectionEnd!),
      ).toBe(field.value);
      // No step, no typing.
      await h.user.keyboard("{ArrowUp}");
      await h.user.type(field, "99{Enter}");
      expect(field.value).toMatch(/^30/);
      // No scrub: the handle carries no drag, and a drag changes nothing.
      const handle = leading(h, view).querySelector<HTMLElement>(
        "[data-scrub-handle]",
      );
      if (handle) {
        expect(handle.style.cursor).not.toBe("ew-resize");
        fireEvent.pointerDown(handle, {
          button: 0,
          pointerId: 1,
          clientX: 300,
        });
        fireEvent.pointerMove(handle, { pointerId: 1, clientX: 340 });
        fireEvent.pointerUp(handle, { pointerId: 1, clientX: 340 });
        await h.settle();
      }
    }
    expect(h.mutations(from)).toEqual([]);
    expect(await h.get(range, "characterLeading")).toEqual(len(30));
    expect(await undoLen(h)).toBe(start);

    // The shortcut follows the same rule: the frame's nudge is refused and
    // nothing moves.
    expect(
      OBJECT_KEYBINDINGS.find((k) => k.command === PAGED_OBJECT_NUDGE_RIGHT)
        ?.key,
    ).toBe("arrowright");
    await h.leaveText();
    await h.select([s.textFrame]);
    const where = JSON.stringify(await h.client.elementGeometry([s.textFrame]));
    await h.act(() => h.registries.commands.invoke(PAGED_OBJECT_NUDGE_RIGHT));
    await h.settle();
    expect(JSON.stringify(await h.client.elementGeometry([s.textFrame]))).toBe(
      where,
    );
    expect(reports.at(-1)).toMatch(/locked/i);
    expect(await undoLen(h)).toBe(start);

    // Return: unlocked, the field edits again.
    await h.mutate(
      set(`layer:${s.layer}`, "layerLocked", bool(false)) as never,
    );
    await h.selectText(s.storyId, 0, 11);
    await h.settle();
    expect(input(h, "panel").readOnly).toBe(false);
    expect(description(input(h, "panel"))).not.toContain("Locked");
    await h.typeInto(input(h, "panel"), "32");
    expect(await h.get(range, "characterLeading")).toEqual(len(32));
  });
});
