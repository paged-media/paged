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

// Effects (paged.effects): opacity and blend mode per transparency target
// (Object, Stroke, Fill, and the content: Text or Graphic), the eight
// effect families (each an enable pill that opens its fields), and a
// group's Isolate blending / Knockout group.

import { afterEach, describe, expect, test } from "bun:test";
import { covers } from "@paged-media/test-kit";
import { fireEvent } from "@testing-library/react";

import { EffectsPanel } from "../../src/panels/appearance/effects-panel";
import { richScene, type RichScene } from "./fixtures";
import { mountPanel, unmountAll, type PanelHarness } from "./harness";
import { addr, batch, bool, len, set, text } from "./support/frames";

afterEach(unmountAll);

type H = PanelHarness<RichScene>;

const mount = () =>
  mountPanel(EffectsPanel, { id: "paged.effects", scene: richScene });

const opacity = (h: H) =>
  h.root.querySelector<HTMLInputElement>('input[aria-label="opacity"]')!;
const blend = (h: H) =>
  h.root.querySelector<HTMLSelectElement>("select[data-blend-mode]")!;
const targets = (h: H) =>
  [...h.root.querySelectorAll("[data-effects-target]")].map(
    (t) => t.textContent,
  );
const target = (h: H, id: string) =>
  h.root.querySelector<HTMLButtonElement>(`[data-effects-target="${id}"]`)!;
const summary = (h: H, id: string) =>
  h.root.querySelector(`[data-effects-target-summary="${id}"]`)?.textContent;
const pill = (h: H, name: string) =>
  h.root.querySelector<HTMLButtonElement>(`[data-toggle-switch="${name}"]`)!;

const FAMILIES: ReadonlyArray<[string, string]> = [
  ["Drop shadow", "frameDropShadow"],
  ["Inner shadow", "frameInnerShadowEnabled"],
  ["Outer glow", "frameOuterGlowEnabled"],
  ["Inner glow", "frameInnerGlowEnabled"],
  ["Bevel and emboss", "frameBevelEnabled"],
  ["Satin", "frameSatinEnabled"],
  ["Feather", "frameFeatherEnabled"],
  ["Directional feather", "frameDirectionalFeatherEnabled"],
];

describe("Effects panel: states", () => {
  test("nothing selected: opacity, blend and every pill disabled", async () => {
    covers("panel:paged.effects");
    const h = await mount();
    expect(opacity(h).disabled).toBe(true);
    expect(blend(h).disabled).toBe(true);
    for (const [name] of FAMILIES) expect(pill(h, name).disabled).toBe(true);
  });

  test("a rectangle: 100 % Normal, four targets with its content as Graphic", async () => {
    covers("panel:paged.effects");
    const h = await mount();
    await h.select([h.scene.rect]);
    expect(opacity(h).value).toBe("100 %");
    expect(blend(h).value).toBe("Normal");
    expect(targets(h).map((t) => t?.replace(/Normal 100%$/, ""))).toEqual([
      "Object",
      "Stroke",
      "Fill",
      "Graphic",
    ]);
    expect(summary(h, "object")).toBe("Normal 100%");
    for (const [name] of FAMILIES) {
      expect(pill(h, name).getAttribute("aria-checked")).toBe("false");
    }
  });

  test("a text frame: the content target is Text", async () => {
    covers("panel:paged.effects");
    const h = await mount();
    await h.select([h.scene.textFrame]);
    expect(target(h, "content").textContent).toContain("Text");
  });

  test("a group: only the Object target, and the group options live", async () => {
    covers("panel:paged.effects");
    const h = await mount();
    await h.select([h.scene.group]);
    expect(targets(h).map((t) => t?.replace(/Normal 100%$/, ""))).toEqual([
      "Object",
    ]);
    expect(pill(h, "Isolate blending").disabled).toBe(false);
    expect(pill(h, "Knockout group").disabled).toBe(false);
  });

  test("a frame: the group options are disabled", async () => {
    covers("panel:paged.effects");
    const h = await mount();
    await h.select([h.scene.rect]);
    expect(pill(h, "Isolate blending").disabled).toBe(true);
    expect(pill(h, "Knockout group").disabled).toBe(true);
  });
});

describe("Effects panel: every control writes the selection", () => {
  test("Opacity on the Object target writes frameOpacity", async () => {
    covers("panel:paged.effects");
    const h = await mount();
    await h.select([h.scene.rect]);
    const from = h.mark();
    await h.typeInto(opacity(h), "60");
    expect(h.mutations(from)).toEqual([
      set(addr(h.scene.rect), "frameOpacity", len(60)),
    ] as never);
    expect(await h.get(addr(h.scene.rect), "frameOpacity")).toEqual(len(60));
    expect(summary(h, "object")).toBe("Normal 60%");
  });

  test("Blend on the Object target writes frameBlendMode", async () => {
    covers("panel:paged.effects");
    const h = await mount();
    await h.select([h.scene.rect]);
    const from = h.mark();
    await h.choose(blend(h), "Multiply");
    expect(h.mutations(from)).toEqual([
      set(addr(h.scene.rect), "frameBlendMode", text("Multiply")),
    ] as never);
    expect(await h.get(addr(h.scene.rect), "frameBlendMode")).toEqual(
      text("Multiply"),
    );
    expect(summary(h, "object")).toBe("Multiply 100%");
  });

  for (const [id, opacityPath, blendPath] of [
    ["stroke", "frameStrokeOpacity", "frameStrokeBlendMode"],
    ["fill", "frameFillOpacity", "frameFillBlendMode"],
    ["content", "frameContentOpacity", "frameContentBlendMode"],
  ] as const) {
    test(`the ${id} target: opacity and blend write ${opacityPath} / ${blendPath}`, async () => {
      covers("panel:paged.effects");
      const h = await mount();
      await h.select([h.scene.rect]);
      await h.click(target(h, id));
      expect(target(h, id).getAttribute("aria-checked")).toBe("true");
      expect(
        h.root
          .querySelector("[data-effects-target-active]")
          ?.getAttribute("data-effects-target-active"),
      ).toBe(id);
      let from = h.mark();
      await h.typeInto(opacity(h), "50");
      expect(h.mutations(from)).toEqual([
        set(addr(h.scene.rect), opacityPath, len(50)),
      ] as never);
      from = h.mark();
      await h.choose(blend(h), "Screen");
      expect(h.mutations(from)).toEqual([
        set(addr(h.scene.rect), blendPath, text("Screen")),
      ] as never);
      expect(summary(h, id)).toBe("Screen 50%");
      expect(summary(h, "object")).toBe("Normal 100%");
    });
  }

  for (const [name, path] of FAMILIES) {
    test(`${name}: the pill writes ${path} and opens its fields`, async () => {
      covers("panel:paged.effects");
      const h = await mount();
      await h.select([h.scene.rect]);
      expect(h.root.querySelector(`[data-effect-fields="${name}"]`)).toBeNull();
      const from = h.mark();
      await h.click(pill(h, name));
      expect(h.mutations(from)).toEqual([
        set(addr(h.scene.rect), path, bool(true)),
      ] as never);
      expect(await h.get(addr(h.scene.rect), path)).toEqual(bool(true));
      expect(pill(h, name).getAttribute("aria-checked")).toBe("true");
      expect(
        h.root.querySelector(`[data-effect-fields="${name}"]`),
      ).not.toBeNull();
    });
  }

  test("an open effect's field writes its path (drop shadow X offset)", async () => {
    covers("panel:paged.effects");
    const h = await mount();
    await h.select([h.scene.rect]);
    await h.click(pill(h, "Drop shadow"));
    const from = h.mark();
    await h.typeInto("frameDropShadowXOffset", "5");
    expect(h.mutations(from)).toEqual([
      set(addr(h.scene.rect), "frameDropShadowXOffset", len(5)),
    ] as never);
    expect(await h.get(addr(h.scene.rect), "frameDropShadowXOffset")).toEqual(
      len(5),
    );
  });

  for (const [label, path] of [
    ["Isolate blending", "groupIsolateBlending"],
    ["Knockout group", "groupKnockout"],
  ] as const) {
    test(`a group's ${label} writes ${path}`, async () => {
      covers("panel:paged.effects");
      const h = await mount();
      await h.select([h.scene.group]);
      const from = h.mark();
      await h.click(pill(h, label));
      expect(h.mutations(from)).toEqual([
        set(addr(h.scene.group), path, bool(true)),
      ] as never);
      expect(await h.get(addr(h.scene.group), path)).toEqual(bool(true));
    });
  }

  test("two frames: one batch, one undo restores both", async () => {
    covers("panel:paged.effects");
    const h = await mount();
    await h.select([h.scene.rect, h.scene.groupA]);
    const before = await h.get(addr(h.scene.rect), "frameBlendMode");
    const from = h.mark();
    await h.choose(blend(h), "Darken");
    expect(h.mutations(from)).toEqual([
      batch(
        set(addr(h.scene.rect), "frameBlendMode", text("Darken")),
        set(addr(h.scene.groupA), "frameBlendMode", text("Darken")),
      ),
    ] as never);
    await h.act(() => h.client.undo());
    expect(await h.get(addr(h.scene.rect), "frameBlendMode")).toEqual(before);
    expect(await h.get(addr(h.scene.groupA), "frameBlendMode")).toEqual(before);
  });
});

// Engine ADR 1008 — the stack: the picked target's effects in order, an
// Add menu, and per entry a switch, move up / down, remove and (for a
// stack-only effect) its parameters. Each gesture is one whole-stack
// write.
describe("Effects panel: the effect stack [effects-transparency.effect-stack]", () => {
  const stackRoot = (h: H, t = "object") =>
    h.root.querySelector(`[data-effect-stack="${t}"]`)!;
  const addMenu = (h: H, t = "object") =>
    stackRoot(h, t).querySelector<HTMLSelectElement>(
      "select[data-effect-stack-add]",
    )!;
  const rows = (h: H, t = "object") =>
    [...stackRoot(h, t).querySelectorAll("[data-effect-stack-row]")].map((r) =>
      r.getAttribute("data-effect-stack-row"),
    );
  const action = (h: H, kind: string, a: string) =>
    stackRoot(h).querySelector<HTMLButtonElement>(
      `[data-effect-stack-row="${kind}"] [data-effect-stack-action="${a}"]`,
    )!;
  const kinds = (v: unknown) =>
    (
      (v as { value?: { entries?: Array<{ kind: string; enabled: boolean }> } })
        .value?.entries ?? []
    ).map((e) => `${e.kind}${e.enabled ? "" : " (off)"}`);

  test("add, move, switch off and remove: one stack write each", async () => {
    covers("panel:paged.effects");
    const h = await mount();
    await h.select([h.scene.rect]);
    expect(rows(h)).toEqual([]);
    expect([...addMenu(h).options].map((o) => o.value)).toContain(
      "gaussianBlur",
    );
    let from = h.mark();
    await h.choose(addMenu(h), "gaussianBlur");
    const writes = h.mutations(from) as Array<{
      args: { path: string; value: unknown };
    }>;
    expect(writes).toHaveLength(1);
    expect(writes[0]!.args.path).toBe("frameEffectStack");
    await h.choose(addMenu(h), "outlineStroke");
    expect(kinds(await h.get(addr(h.scene.rect), "frameEffectStack"))).toEqual([
      "gaussianBlur",
      "outlineStroke",
    ]);
    expect(rows(h)).toEqual(["gaussianBlur", "outlineStroke"]);

    await h.click(action(h, "outlineStroke", "up"));
    expect(rows(h)).toEqual(["outlineStroke", "gaussianBlur"]);
    from = h.mark();
    await h.click(pill(h, "stack:gaussianBlur"));
    expect(h.mutations(from)).toHaveLength(1);
    expect(kinds(await h.get(addr(h.scene.rect), "frameEffectStack"))).toEqual([
      "outlineStroke",
      "gaussianBlur (off)",
    ]);
    await h.click(action(h, "gaussianBlur", "remove"));
    expect(rows(h)).toEqual(["outlineStroke"]);
    await h.act(() => h.client.undo());
    expect(rows(h)).toEqual(["outlineStroke", "gaussianBlur"]);
  });

  test("gestures one right after the other all count, read back in between or not", async () => {
    covers("panel:paged.effects");
    const h = await mount();
    const rect = addr(h.scene.rect);
    await h.select([h.scene.rect]);
    fireEvent.change(addMenu(h), { target: { value: "gaussianBlur" } });
    fireEvent.change(addMenu(h), { target: { value: "outlineStroke" } });
    expect(rows(h)).toEqual(["gaussianBlur", "outlineStroke"]);
    fireEvent.click(action(h, "outlineStroke", "up"));
    fireEvent.click(pill(h, "stack:gaussianBlur"));
    await h.settle();
    expect(kinds(await h.get(rect, "frameEffectStack"))).toEqual([
      "outlineStroke",
      "gaussianBlur (off)",
    ]);
    expect(rows(h)).toEqual(["outlineStroke", "gaussianBlur"]);

    // What was written on one item is not shown on the next one.
    fireEvent.click(action(h, "outlineStroke", "remove"));
    await h.select([h.scene.oval]);
    expect(rows(h)).toEqual([]);
    await h.select([h.scene.rect]);
    expect(rows(h)).toEqual(["gaussianBlur"]);
  });

  test("DL-11.31 — Drop shadow moved below Inner glow and its horizontal offset changed: the vertical offset and the glow's switch stay, and the row keeps its identity", async () => {
    covers("panel:paged.effects");
    const h = await mount();
    const rect = addr(h.scene.rect);
    await h.select([h.scene.rect]);
    await h.click(pill(h, "Drop shadow"));
    await h.click(pill(h, "Inner glow"));
    await h.mutate(set(rect, "frameDropShadowYOffset", len(7)) as never);
    await h.click(pill(h, "stack:innerGlow"));
    expect(rows(h)).toEqual(["dropShadow", "innerGlow"]);
    expect(kinds(await h.get(rect, "frameEffectStack"))).toEqual([
      "dropShadow",
      "innerGlow (off)",
    ]);
    const row = () =>
      stackRoot(h).querySelector('[data-effect-stack-row="dropShadow"]');
    const node = row();

    // Move Drop shadow below Inner glow: one stack write.
    let from = h.mark();
    await h.click(action(h, "dropShadow", "down"));
    expect(h.mutations(from)).toHaveLength(1);
    expect(rows(h)).toEqual(["innerGlow", "dropShadow"]);
    expect(row()).toBe(node);

    // Its horizontal offset: its own path, nothing else.
    from = h.mark();
    await h.typeInto("frameDropShadowXOffset", "5");
    expect(h.mutations(from)).toEqual([
      set(rect, "frameDropShadowXOffset", len(5)),
    ] as never);
    expect(await h.get(rect, "frameDropShadowXOffset")).toEqual(len(5));
    expect(await h.get(rect, "frameDropShadowYOffset")).toEqual(len(7));
    expect(kinds(await h.get(rect, "frameEffectStack"))).toEqual([
      "innerGlow (off)",
      "dropShadow",
    ]);
  });

  test("a stack-only effect's parameter writes the stack", async () => {
    covers("panel:paged.effects");
    const h = await mount();
    await h.select([h.scene.rect]);
    await h.choose(addMenu(h), "gaussianBlur");
    await h.click(
      stackRoot(h).querySelector<HTMLButtonElement>(
        '[data-effect-stack-row="gaussianBlur"] [data-effect-stack-open]',
      )!,
    );
    const radius = stackRoot(h).querySelector<HTMLInputElement>(
      '[data-effect-param="radiusPt"] input',
    )!;
    await h.typeInto(radius, "7");
    const v = (await h.get(addr(h.scene.rect), "frameEffectStack")) as {
      value: { entries: Array<{ radiusPt?: number }> };
    };
    expect(v.value.entries[0]!.radiusPt).toBe(7);
  });

  test("the blend menu lists the engine's schema modes", async () => {
    covers("panel:paged.effects");
    const h = await mount();
    await h.select([h.scene.rect]);
    const modes = [...blend(h).options].map((o) => o.value);
    expect(modes).toContain("Multiply");
    expect(modes).toContain("Luminosity");
  });

  test("a fill target offers InDesign's effects only", async () => {
    covers("panel:paged.effects");
    const h = await mount();
    await h.select([h.scene.rect]);
    await h.click(target(h, "fill"));
    const offered = [...addMenu(h, "fill").options].map((o) => o.value);
    expect(offered).toContain("innerGlow");
    expect(offered).not.toContain("gaussianBlur");
  });
});

describe("Effects panel: the 27 blend modes [effects-transparency.blend-modes-27]", () => {
  test("the menu lists the engine's 27 in Photoshop's six groups", async () => {
    covers("panel:paged.effects");
    const h = await mount();
    await h.select([h.scene.rect]);
    const options = [...blend(h).querySelectorAll("option")];
    expect(options.map((o) => o.value)).toEqual([
      "Normal",
      "Dissolve",
      "Darken",
      "Multiply",
      "ColorBurn",
      "LinearBurn",
      "DarkerColor",
      "Lighten",
      "Screen",
      "ColorDodge",
      "LinearDodge",
      "LighterColor",
      "Overlay",
      "SoftLight",
      "HardLight",
      "VividLight",
      "LinearLight",
      "PinLight",
      "HardMix",
      "Difference",
      "Exclusion",
      "Subtract",
      "Divide",
      "Hue",
      "Saturation",
      "Color",
      "Luminosity",
    ]);
    expect(blend(h).querySelectorAll("hr").length).toBe(5);
    // The eleven InDesign cannot store carry the marker; the sixteen not.
    const marked = options.filter((o) => o.hasAttribute("data-not-in-idml"));
    expect(marked.length).toBe(11);
    expect(marked.every((o) => o.textContent?.endsWith("\u2020"))).toBe(true);
    expect(
      options.find((o) => o.value === "LinearBurn")?.getAttribute("title"),
    ).toBe("InDesign can't store this mode: IDML gets Multiply");
    expect(h.root.querySelector("[data-blend-not-in-idml]")).toBeNull();
  });

  test("Linear Burn writes frameBlendMode and notes what IDML gets", async () => {
    covers("panel:paged.effects");
    const h = await mount();
    await h.select([h.scene.rect]);
    const from = h.mark();
    await h.choose(blend(h), "LinearBurn");
    expect(h.mutations(from)).toEqual([
      set(addr(h.scene.rect), "frameBlendMode", text("LinearBurn")),
    ] as never);
    expect(blend(h).value).toBe("LinearBurn");
    expect(summary(h, "object")).toBe("Linear burn 100%");
    expect(
      h.root.querySelector("[data-blend-not-in-idml]")?.textContent,
    ).toContain("IDML gets Multiply");
  });
});

// Direct Layout 18.06: each target's own effects (engine ADR 1398).
describe("Effects panel: effects per target", () => {
  test("DL-18.06 — reset the text shadow in a stroked frame: the stroke's and the fill's shadows keep their values and the global light does not change", async () => {
    covers("panel:paged.effects");
    const h = await mount();
    const frame = addr(h.scene.textFrame);
    await h.mutate(
      set(frame, "frameStrokeColor", {
        type: "colorRef",
        value: "Color/Black",
      }) as never,
    );
    await h.mutate(set(frame, "frameStrokeWeight", len(2)) as never);
    const light = await h.get("doc", "documentGlobalLightAngle");
    await h.select([h.scene.textFrame]);

    for (const [id, size] of [
      ["stroke", 3],
      ["fill", 4],
      ["content", 6],
    ] as const) {
      await h.click(target(h, id));
      const name = `frame${id[0]!.toUpperCase()}${id.slice(1)}`;
      const from = h.mark();
      await h.click(pill(h, "Drop shadow"));
      expect(h.mutations(from)).toEqual([
        set(frame, `${name}DropShadow`, bool(true)),
      ] as never);
      await h.typeInto(`${name}DropShadowSize`, String(size));
      expect(await h.get(frame, `${name}DropShadowSize`)).toEqual(len(size));
    }

    // Reset the text's shadow: off on the content target alone.
    await h.click(target(h, "content"));
    expect(pill(h, "Drop shadow").getAttribute("aria-checked")).toBe("true");
    await h.click(pill(h, "Drop shadow"));
    expect(await h.get(frame, "frameContentDropShadow")).toEqual(bool(false));
    expect(await h.get(frame, "frameStrokeDropShadow")).toEqual(bool(true));
    expect(await h.get(frame, "frameStrokeDropShadowSize")).toEqual(len(3));
    expect(await h.get(frame, "frameFillDropShadow")).toEqual(bool(true));
    expect(await h.get(frame, "frameFillDropShadowSize")).toEqual(len(4));
    expect(await h.get(frame, "frameDropShadow")).toEqual(bool(false));
    expect(await h.get("doc", "documentGlobalLightAngle")).toEqual(light);
    // The stroke target shows its own shadow, still on.
    await h.click(target(h, "stroke"));
    expect(pill(h, "Drop shadow").getAttribute("aria-checked")).toBe("true");
  });
});
