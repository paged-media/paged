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

// The No target state (Direct Layout ch32), over the real engine: with
// nothing selected, Properties says in one sentence what it needs, and the
// rail's fill and stroke say it too and write nothing: not to the object
// selected last, not to the document's defaults. The defaults are written
// only once New object default is chosen, and that choice lapses when
// something is selected again, where the wells colour the selection.

import { afterEach, describe, expect, test } from "bun:test";

import { FillStrokeCluster } from "@paged-media/shell";
import { covers } from "@paged-media/test-kit";

import { PropertiesPanel } from "../../src/panels/inspector/properties-panel";
import { richScene, type RichScene } from "../panels/fixtures";
import { mountPanel, unmountAll, type PanelHarness } from "../panels/harness";
import { addr, set } from "../panels/support/frames";

afterEach(unmountAll);

type H = PanelHarness<RichScene>;

function PropertiesAndRail() {
  return (
    <div>
      <PropertiesPanel />
      <FillStrokeCluster />
    </div>
  );
}

const q = (h: H, sel: string) => h.root.querySelector<HTMLElement>(sel);
const undoLen = async (h: H) => (await h.client.undoLog(0)).undoLen;
const colorRef = (value: string | null) => ({ type: "colorRef", value });

describe("The No target state", () => {
  test("DL-S-no-target — with nothing selected Properties and the rail say what they need and write nothing to the frame selected before or the defaults; New object default is an explicit choice that lapses on a new selection", async () => {
    covers("panel:paged.properties", "command:paged.fillStroke.swap");
    const h = await mountPanel(PropertiesAndRail, {
      id: "paged.properties",
      scene: richScene,
    });
    const rect = h.scene.rect;
    await h.mutate(
      set(addr(rect), "frameFillColor", colorRef(h.scene.red)) as never,
    );
    // The frame is selected, then nothing is.
    await h.select([rect]);
    await h.settle();
    expect(q(h, "[data-properties-empty]")).toBeNull();
    await h.select([]);
    await h.settle();
    const meta = () => h.client.documentMeta();
    const defaults = await meta();

    // Enter: one short instruction, in Properties and on the rail.
    expect(q(h, "[data-properties-empty]")!.textContent).toBe(
      "Select a frame or place a text caret to see its properties.",
    );
    expect(q(h, "[data-page-bounds]")).toBeNull();
    const note = q(h, "[data-fs-no-target]")!;
    expect(note.getAttribute("role")).toBe("note");
    expect(note.textContent).toContain(
      "Nothing is selected. Choose New object default",
    );
    const toggle = q(h, "[data-fs-defaults]")!;
    expect(toggle.getAttribute("aria-pressed")).toBe("false");

    // Nothing is written: not the frame selected before, not the defaults.
    const start = await undoLen(h);
    const from = h.mark();
    expect((q(h, "[data-fs-apply-none]") as HTMLButtonElement).disabled).toBe(
      true,
    );
    await h.act(() => h.registries.commands.invoke("paged.fillStroke.swap"));
    await h.act(() => h.registries.commands.invoke("paged.fillStroke.default"));
    await h.settle();
    expect(h.mutations(from)).toEqual([]);
    expect(await h.get(addr(rect), "frameFillColor")).toEqual(
      colorRef(h.scene.red),
    );
    expect(await meta()).toEqual(defaults);
    expect(await undoLen(h)).toBe(start);

    // Act: the defaults, chosen explicitly, take the edit; the frame does
    // not.
    await h.click(toggle);
    expect(toggle.getAttribute("aria-pressed")).toBe("true");
    expect(q(h, "[data-fs-no-target]")).toBeNull();
    await h.click(q(h, "[data-fs-apply-none]")!);
    await h.settle();
    const written = h.mutations(from);
    expect(written).toHaveLength(1);
    expect(written[0]!.op).toBe("setDocumentDefaults");
    // None, chosen: not "no default", which falls back to the stroke or
    // fill a new object gets (editor ADR 261, amendment).
    expect((await meta()).defaultFillColor).toBe("Swatch/None");
    expect(await h.get(addr(rect), "frameFillColor")).toEqual(
      colorRef(h.scene.red),
    );

    // Return: a selection again. The choice lapses, and the rail colours
    // the selection, one undo step.
    await h.select([rect]);
    await h.settle();
    expect(q(h, "[data-fs-defaults]")).toBeNull();
    expect(q(h, "[data-properties-empty]")).toBeNull();
    const before = await undoLen(h);
    await h.click(q(h, "[data-fs-apply-none]")!);
    await h.settle();
    expect(await h.get(addr(rect), "frameFillColor")).toEqual(colorRef(null));
    expect(await undoLen(h)).toBe(before + 1);
    await h.select([]);
    await h.settle();
    expect(q(h, "[data-fs-defaults]")!.getAttribute("aria-pressed")).toBe(
      "false",
    );
  });
});
