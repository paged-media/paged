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

// The field semantics of Direct Layout §3 against the engine: one draft of
// a property over its targets across the views that show it
// (catalog/field-draft.ts), and the value's standing beside it, read from
// the engine's explanation (catalog/property-provenance.ts): inherited from
// a style, a local override of it, locked by an owner.

import { afterEach, describe, expect, test } from "bun:test";

import {
  createEditorScope,
  PropertyField,
  setApplication,
} from "@paged-media/shell";

import { richScene, type RichScene } from "./fixtures";
import { mountPanel, unmountAll, type PanelHarness } from "./harness";
import { addr, len, set } from "./support/frames";

afterEach(unmountAll);

type H = PanelHarness<RichScene>;

const fields = (h: H, path: string) => [
  ...h.root.querySelectorAll<HTMLElement>(
    `[data-property-field="${CSS.escape(path)}"]`,
  ),
];
const inputOf = (f: HTMLElement) => f.querySelector("input")!;

describe("one draft across the views of a property", () => {
  function TwoViews() {
    return (
      <div>
        <PropertyField
          path="characterFontSize"
          scope="content"
          label="Size"
          chrome={{ variant: "bar" }}
        />
        <PropertyField path="characterFontSize" scope="content" label="Size" />
      </div>
    );
  }

  test("text typed in the bar shows in the inspector; Escape restores both; Enter commits once", async () => {
    const h = await mountPanel(TwoViews, {
      id: "test.two-views",
      scene: richScene,
    });
    await h.selectText(h.scene.storyId, 0, 5);
    await h.settle();
    const [bar, inspector] = fields(h, "characterFontSize") as [
      HTMLElement,
      HTMLElement,
    ];
    const from = h.mark();

    await h.user.click(inputOf(bar));
    await h.user.keyboard("30");
    expect(inputOf(inspector).value).toBe("30");
    expect(inspector.querySelector("[data-draft-elsewhere]")).not.toBeNull();
    await h.user.keyboard("{Escape}");
    await h.settle();
    expect(inputOf(inspector).value).toBe("12 pt");
    expect(inputOf(bar).value).toBe("12");
    expect(h.mutations(from)).toEqual([]);

    await h.user.click(inputOf(bar));
    await h.user.keyboard("30{Enter}");
    await h.settle();
    expect(h.mutations(from)).toHaveLength(1);
    expect(inputOf(inspector).value).toBe("30 pt");
    expect(inspector.querySelector("[data-draft-elsewhere]")).toBeNull();
  });
});

describe("the value's standing beside it", () => {
  function Sized() {
    return (
      <div>
        <PropertyField
          path="characterFontSize"
          scope="content"
          label="Size"
          provenance
        />
        <PropertyField path="frameStrokeWeight" label="Weight" provenance />
      </div>
    );
  }

  test("a size nothing sets is inherited from the document's default; set on the run it is a local override", async () => {
    const h = await mountPanel(Sized, { id: "test.sized", scene: richScene });
    await h.selectText(h.scene.storyId, 0, 5);
    await h.settle();
    const size = () => h.field("characterFontSize");
    const numeric = () => size().querySelector("[data-numeric-field]")!;
    expect(numeric().getAttribute("data-field-state")).toBe("inherited");
    expect(size().querySelector("[data-field-state-text]")!.textContent).toBe(
      "From Document default",
    );

    await h.mutate(
      set(
        `storyRange:${h.scene.storyId}@0..5`,
        "characterFontSize",
        len(30),
      ) as never,
    );
    await h.settle();
    expect(numeric().getAttribute("data-field-state")).toBe("local");
    expect(size().querySelector("[data-badge=local]")).not.toBeNull();
    // The engine's explanation lists no level under the run's own here
    // (the default is not a level it shadows), so the override names no
    // inherited value.
    expect(size().querySelector("[data-field-state-text]")!.textContent).toBe(
      "Local override",
    );
  });

  test("an object's own weight is local to its style, and just its weight in an application, which has no object styles", async () => {
    const standingIn = async (application: boolean) => {
      const scope = createEditorScope();
      if (application) setApplication(scope, { id: "test" });
      const h = await mountPanel(Sized, {
        id: "test.sized",
        scene: richScene,
        scope,
      });
      await h.mutate(
        set(addr(h.scene.rect), "frameStrokeWeight", len(3)) as never,
      );
      await h.select([h.scene.rect]);
      await h.settle();
      const field = h.field("frameStrokeWeight");
      expect(inputOf(field).value).toBe("3 pt");
      const state = field
        .querySelector("[data-numeric-field]")!
        .getAttribute("data-field-state");
      unmountAll();
      return state;
    };
    expect(await standingIn(false)).toBe("local");
    expect(await standingIn(true)).not.toBe("local");
  });

  test("a locked object's weight is read-only and says who holds it", async () => {
    const h = await mountPanel(Sized, { id: "test.sized", scene: richScene });
    await h.select([h.scene.locked]);
    await h.settle();
    const weight = h.field("frameStrokeWeight");
    expect(
      weight
        .querySelector("[data-numeric-field]")!
        .getAttribute("data-field-state"),
    ).toBe("locked");
    expect(inputOf(weight).readOnly).toBe(true);
    expect(weight.querySelector("[data-field-state-text]")!.textContent).toBe(
      "Locked: This object",
    );
    const from = h.mark();
    await h.user.click(inputOf(weight));
    await h.user.keyboard("{ArrowUp}");
    await h.settle();
    expect(h.mutations(from)).toEqual([]);
    expect(await h.get(addr(h.scene.locked), "elementLocked")).toEqual({
      type: "bool",
      value: true,
    });
  });
});
