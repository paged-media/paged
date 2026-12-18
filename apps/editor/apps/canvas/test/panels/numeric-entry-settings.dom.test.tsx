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

// Settings ▸ Numeric entry (Direct Layout ST, the brief's 12.14) in an
// Austrian German session over the real engine: the practice field and
// the Object/Transform panel's X are the one numeric field. Numbers are
// written with the decimal comma and no grouping, an arrow step starts
// from the stored measurement, a pasted number that a German reader could
// take as thousands offers both readings, and the step is one undo step.

import { afterEach, describe, expect, test } from "bun:test";

import {
  BUILT_IN_LOCALES,
  createStrings,
  setActiveStrings,
} from "@paged-media/strings";
import { DeferredSettingsDirectory, openSettings } from "@paged-media/shell";

import { ObjectTransformPanel } from "../../src/panels/geometry/object-transform-panel";
import { richScene, type RichScene } from "./fixtures";
import { mountPanel, unmountAll, type PanelHarness } from "./harness";
import { settleTimers } from "./support/styles";

afterEach(() => {
  unmountAll();
  setActiveStrings(createStrings());
  // The unit chosen here is this browser's preference: the next mount
  // starts from points again.
  localStorage.removeItem("paged.units");
});

type H = PanelHarness<RichScene>;

function Editor() {
  return (
    <>
      <ObjectTransformPanel />
      <DeferredSettingsDirectory />
    </>
  );
}

const q = <T extends Element = HTMLElement>(sel: string) =>
  document.querySelector<T & HTMLElement>(sel);

const x = (h: H) =>
  h.root.querySelector<HTMLInputElement>('input[aria-label="x"]')!;

/** The rectangle's footprint left edge, in points, as the engine has it. */
async function footprintX(h: H): Promise<number> {
  const props = await h.props(h.scene.rect);
  const b = (props.frameBounds as { value: number[] }).value;
  const t = (props.frameTransform as { value: number[] | null }).value;
  return b[1]! + (t?.[4] ?? 0);
}

const shown = (id: string) =>
  q(`[data-numeric-entry-value="${id}"]`)!.textContent;
const practice = () => q<HTMLInputElement>("[data-numeric-practice] input")!;

async function waitFor<T>(find: () => T | null): Promise<T> {
  for (let i = 0; i < 100; i++) {
    const found = find();
    if (found) return found;
    await new Promise((r) => setTimeout(r, 20));
  }
  throw new Error("not found in time");
}

describe("Settings ▸ Numeric entry", () => {
  test("DL-12.14 — in an Austrian German session X set to 9 pt, switched to inches and stepped Up once at 1 in reads 1,125 in (81 pt); one Undo returns exactly 9 pt", async () => {
    setActiveStrings(createStrings("de-AT", BUILT_IN_LOCALES.de));
    const h = await mountPanel(Editor, {
      id: "paged.object-transform",
      scene: richScene,
    });
    await h.select([h.scene.rect]);

    // X set to 9 pt.
    await h.typeInto(x(h), "9");
    expect(await footprintX(h)).toBe(9);
    expect(x(h).value).toBe("9 pt");

    // Inches, chosen in Settings ▸ Units and measurement.
    await h.act(() => openSettings(h.scope, { page: "units" }));
    await settleTimers(h);
    const inches = await waitFor(() =>
      q('[data-setting-row="paged.units"] [data-choice="in"]'),
    );
    await h.act(() => inches.click());
    await h.act(() => q('[data-settings-page-tab="numeric"]')!.click());
    await waitFor(() => q("[data-numeric-entry-page]"));

    // Numeric entry: the practice field and what each key does, in
    // inches with the decimal comma.
    expect(shown("unit")).toBe("Zoll (in)");
    expect(practice().value).toBe("0,125 in");
    expect(practice().getAttribute("aria-label")).toBe("Position X");
    expect(shown("interpreted")).toBe("9 pt");
    expect(shown("step")).toBe("1,125 in");
    expect(shown("fine")).toBe("0,1 in");
    expect(shown("large")).toBe("10 in");
    expect(q("[data-numeric-entry-note]")!.textContent).toBe(
      "Hier markiert ein Komma die Dezimalstelle. Prüfen Sie einen mehrdeutigen eingefügten Wert, bevor Sie ihn anwenden.",
    );
    // A pasted "1.250" reads two ways; Enter takes the decimal one.
    await h.user.click(practice());
    await h.user.clear(practice());
    await h.user.paste("1.250");
    const reading = (kind: string) =>
      q(`[data-numeric-paste-reading="${kind}"]`)!.textContent;
    expect([reading("decimal"), reading("grouped")]).toEqual([
      "1,25 in",
      "1250 in",
    ]);
    await h.user.keyboard("{Enter}");
    expect(practice().value).toBe("1,25 in");
    expect(shown("interpreted")).toBe("90 pt");
    await h.act(() => q("[data-numeric-entry-reset]")!.click());
    expect(practice().value).toBe("0,125 in");
    // The sample's step, from the stored measurement.
    await h.act(() => q("[data-numeric-entry-step]")!.click());
    expect(practice().value).toBe("1,125 in");
    expect(shown("interpreted")).toBe("81 pt");
    await h.act(() => q("[data-numeric-entry-reset]")!.click());
    await h.act(() => q("[data-settings-done]")!.click());
    await h.settle();

    // X: 0,125 in; Up once at a step of 1 in is 1,125 in, 81 pt.
    expect(x(h).value).toBe("0,125 in");
    const from = h.mark();
    await h.user.click(x(h));
    await h.user.keyboard("{ArrowUp}");
    await h.settle();
    expect(h.mutations(from)).toHaveLength(1);
    expect(x(h).value).toBe("1,125");
    expect(await footprintX(h)).toBe(81);
    await h.user.keyboard("{Enter}");
    await h.settle();
    expect(x(h).value).toBe("1,125 in");
    expect(h.mutations(from)).toHaveLength(1);

    // One Undo: exactly 9 pt.
    await h.act(() => h.client.undo());
    await h.settle();
    expect(await footprintX(h)).toBe(9);
    expect(x(h).value).toBe("0,125 in");
  }, 60_000);
});
