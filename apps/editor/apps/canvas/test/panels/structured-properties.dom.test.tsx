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

// Structured properties (Direct Layout 11.31, the editor's part) over the
// real engine: an object's effect stack as a list field. A moved item
// keeps its row, an edit of one member leaves the item's other members
// and the other items as they were, and over two objects whose stacks
// differ only inside an item each member says whether they agree.
//
// Not the study's acceptance, which moves a drop shadow below an inner
// glow: the engine keeps those InDesign effects' settings on their own
// paths (`frameDropShadow…`), not in the stack's entries, and keeps no
// imported member it does not know. Here a tweak (its horizontal and
// vertical amounts in the entry) moves below a hidden Gaussian blur.

import { afterEach, describe, expect, test } from "bun:test";
import { PropertyField } from "@paged-media/shell";
import { covers } from "@paged-media/test-kit";

import { shapesScene, type ShapesScene } from "./fixtures";
import { mountPanel, unmountAll, type PanelHarness } from "./harness";

afterEach(unmountAll);

const PATH = "frameEffectStack";

function Field() {
  return (
    <PropertyField
      path={PATH}
      label="Effect stack"
      items={{
        fields: ["amountH", "amountV", "radiusPt", "enabled"],
        itemLabel: "kind",
      }}
    />
  );
}

type H = PanelHarness<ShapesScene>;

const tweak = { kind: "tweak", enabled: true, amountH: 2, amountV: 3 };
const blur = { kind: "gaussianBlur", enabled: false, radiusPt: 2 };

async function stack(h: H, id: ShapesScene["rect"], value: unknown[]) {
  const r = await h.objects.model.objects.set(
    h.objects.addressOfElement(id),
    PATH,
    value,
  );
  expect(r.applied).toBe(true);
}

const read = async (h: H, id: ShapesScene["rect"]) => {
  const v = await h.objects.model.objects.get(
    h.objects.addressOfElement(id),
    PATH,
  );
  return v.kind === "value" ? (v.value as Array<Record<string, unknown>>) : [];
};

const rows = (h: H) => [
  ...h.root.querySelectorAll<HTMLElement>("[data-list-item]"),
];

describe("Structured properties", () => {
  test("a moved item keeps its row; one member's edit leaves the rest", async () => {
    covers("panel:paged.properties");
    const h = await mountPanel(Field, { scene: shapesScene });
    await stack(h, h.scene.rect, [tweak, blur]);
    await h.select([h.scene.rect]);
    expect(rows(h)).toHaveLength(2);
    const tweakKey = rows(h)[0]!.getAttribute("data-list-item-key");

    // Move the tweak below the blur.
    await h.click(rows(h)[0]!.querySelector("[data-list-move-down]")!);
    expect((await read(h, h.scene.rect)).map((e) => e.kind)).toEqual([
      "gaussianBlur",
      "tweak",
    ]);
    // Its row went with it.
    expect(rows(h)[1]!.getAttribute("data-list-item-key")).toBe(tweakKey);

    // Its horizontal amount changes; nothing else does.
    await h.typeInto(
      rows(h)[1]!.querySelector<HTMLElement>(
        "[data-struct-field='amountH'] input",
      )!,
      "5",
    );
    const after = await read(h, h.scene.rect);
    expect(after[1]).toMatchObject({ ...tweak, amountH: 5 });
    expect(after[0]).toMatchObject(blur);
    expect(rows(h)[1]!.getAttribute("data-list-item-key")).toBe(tweakKey);
  });

  test("a long list shows its beginning, and more when asked", async () => {
    covers("panel:paged.properties");
    const h = await mountPanel(Field, { scene: shapesScene });
    await stack(h, h.scene.rect, Array<unknown>(120).fill(tweak));
    await h.select([h.scene.rect]);
    const more = () => h.root.querySelector("[data-list-more]");
    expect(rows(h)).toHaveLength(50);
    expect(more()!.textContent).toBe("Show more (70 not shown)");
    await h.click(more()!);
    await h.click(more()!);
    expect(rows(h)).toHaveLength(120);
    expect(more()).toBeNull();
  });

  test("over two objects, each member of an item says whether they agree", async () => {
    covers("panel:paged.properties");
    const h = await mountPanel(Field, { scene: shapesScene });
    await stack(h, h.scene.rect, [tweak]);
    await stack(h, h.scene.groupA, [{ ...tweak, amountH: 8 }]);
    await h.select([h.scene.rect, h.scene.groupA]);
    expect(rows(h)).toHaveLength(1);
    const member = (name: string) =>
      rows(h)[0]!.querySelector<HTMLElement>(`[data-struct-field='${name}']`)!;
    const shown = (name: string) => {
      const el = member(name);
      return [
        el.querySelector("input")?.value,
        el.querySelector("[aria-valuetext]")?.getAttribute("aria-valuetext"),
      ].join(" ");
    };
    expect(member("amountH").hasAttribute("data-mixed")).toBe(true);
    expect(shown("amountH")).toContain("Mixed");
    expect(member("amountV").hasAttribute("data-mixed")).toBe(false);
    expect(shown("amountV")).toContain("3");
    expect(shown("amountV")).not.toContain("Mixed");
  });
});
