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

// The structure options panels of object-options-panels.tsx: Guides (Text
// Variables and Text Fields: text-variables.dom.test.tsx and
// text-fields.dom.test.tsx; Condition
// Options: condition-options.dom.test.tsx;
// Master Options and Numbering & Section Options are the Pages module's:
// pages-module tests). Each is a picker over the document's
// objects of one kind and schema-driven fields on the picked address;
// some carry typed core-command buttons (New…, Delete, Rename…). Each
// control: the exact message sent, the model reading it back, the panel
// showing it. (Swatch, gradient, colour group and numbering list options
// from the same file: object-options-colour.dom.test.tsx.)

import { afterEach, describe, expect, test } from "bun:test";
import { covers } from "@paged-media/test-kit";

import { GuidesPanel } from "../../src/panels/options/object-options-panels";
import { richScene } from "./fixtures";
import { mountPanel, unmountAll, type PanelHarness } from "./harness";

afterEach(unmountAll);

const set = (address: string, path: string, value: unknown) => ({
  op: "set",
  args: { address, path, value },
});

/** The value a field shows: a switch's state, its input's text or its
 *  select's value. */
function shown(h: PanelHarness<unknown>, path: string): string | null {
  const f = h.field(path);
  const sw = f.querySelector('[role="switch"]');
  if (sw) return sw.getAttribute("aria-checked");
  const input = f.querySelector("input");
  if (input) return input.value;
  const select = f.querySelector("select");
  return select ? select.value : null;
}

const picker = (h: PanelHarness<unknown>, kind: string) =>
  h.root.querySelector<HTMLSelectElement>(`[data-options-picker="${kind}"]`);

const pickerLabels = (h: PanelHarness<unknown>, kind: string) =>
  [...(picker(h, kind)?.options ?? [])].map((o) => o.textContent ?? "");

const empty = (h: PanelHarness<unknown>) =>
  h.root.querySelector("[data-options-empty]")?.textContent ?? null;

// ----------------------------------------------------------------- guides

describe("Guides (paged.guides)", () => {
  const mount = () =>
    mountPanel(GuidesPanel, { id: "paged.guides", scene: richScene });
  const guide = "guide:Guide/us/0";

  test("a document without guides: says so", async () => {
    covers("panel:paged.guides");
    const h = await mountPanel(GuidesPanel, {
      id: "paged.guides",
      document: "blank",
    });
    expect(empty(h)).toContain("No ruler guides");
  });

  test("Position: the guide's place read, and typing 150 moves it", async () => {
    covers("panel:paged.guides");
    const h = await mount();
    expect(picker(h, "guide")!.value).toBe(guide);
    expect(shown(h, "position")).toBe("100 pt");
    const from = h.mark();
    await h.typeInto("position", "150");
    expect(h.mutations(from)).toEqual([
      set(guide, "position", { type: "length", value: 150 }),
    ] as never);
    const spreads = (await h.client.collection("spreads")) as Array<{
      guides: Array<{ position: number }>;
    }>;
    expect(spreads[0].guides[0].position).toBe(150);
    expect(shown(h, "position")).toBe("150 pt");
  });

  test("PN-207 (UX F-22): the guide picker describes the guide, not its id", async () => {
    covers("panel:paged.guides");
    const h = await mount();
    expect(pickerLabels(h, "guide").join()).not.toContain("Guide/");
  });
});
