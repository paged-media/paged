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

// Direct Layout 26.05 — the Content control panel over the real engine: a
// Word document with three drop-down lists (one whose value is in its
// list, one imported with a value the list does not hold, one locked),
// visited with the arrow keys from the panel. The unmatched value is shown
// as itself and survives being dismissed; the locked control takes no
// change.

import { afterEach, describe, expect, it } from "bun:test";

import { cleanup, fireEvent, waitFor } from "@testing-library/react";
import { covers } from "@paged-media/test-kit";

import { docxPresent, requireDocx } from "../conformance/harness";
import { docHost, drive, mount, type DocHarness } from "./harness";

const PANEL = "media.paged.doc.panel.contentControl";
let d: DocHarness | null = null;

afterEach(() => {
  cleanup();
  d?.dispose();
  d = null;
});

requireDocx("doc component — the Content control panel (26.05)");

type Run = { text: string; control?: { id: string; value?: string | null } };

/** The control's shown text and value, as the engine holds them. */
async function controlInDocument(id: string) {
  const c = (await d!.host.document.storyContent("docx_s0")) as {
    paragraphs: Array<{ runs: Run[] }>;
  };
  const runs = c.paragraphs
    .flatMap((p) => p.runs)
    .filter((r) => r.control?.id === id);
  return {
    text: runs.map((r) => r.text).join(""),
    value: runs[0]?.control?.value ?? null,
  };
}

describe.skipIf(!docxPresent)(
  "the Content control panel (unavailable without bin/docx_js_bg.wasm)",
  () => {
    it("DL-26.05 — a matched, an unmatched and a locked control visited by keyboard: the unmatched value survives dismissal and the locked control never accepts a change", async () => {
      covers("panel:media.paged.doc.panel.contentControl");
      d = await docHost({ editor: true });
      await drive(() => d!.open("controls-choice.docx"));
      const view = mount(d.panel(PANEL));
      const root = () =>
        view.container.querySelector<HTMLElement>(
          '[data-doc-panel="control"]',
        )!;
      const q = <T extends HTMLElement>(sel: string) =>
        view.container.querySelector<T>(sel);
      const showing = (id: string) =>
        waitFor(() =>
          expect(q(`[data-doc-control-id="${id}"]`)).not.toBeNull(),
        );
      const apply = () =>
        q<HTMLButtonElement>('[data-doc-control-action="apply"]')!;
      const choose = () =>
        q<HTMLSelectElement>('[data-doc-control-input="choose"]')!;

      // A matched control: its value chosen, nothing to apply, no warning.
      await drive(() =>
        d!.editor!.setSelection({ storyId: "docx_s0", start: 8, end: 8 }),
      );
      await showing("w21");
      expect(choose().value).toBe("1");
      expect(apply().disabled).toBe(true);
      expect(q("[data-doc-control-missing]")).toBeNull();
      expect(q("[data-doc-control-lock]")!.textContent).toBe("Unlocked");

      // The arrow key visits the next control: one imported with a value
      // its list does not hold.
      await drive(() => fireEvent.keyDown(root(), { key: "ArrowDown" }));
      await showing("w22");
      expect(q("[data-doc-control-imported]")!.textContent).toBe("Soft touch");
      expect(q("[data-doc-control-missing]")!.textContent).toBe(
        "Soft touch is missing from this list. The original value stays until you choose a replacement.",
      );
      expect(choose().value).toBe("");
      expect(choose().selectedOptions[0]!.textContent).toBe("Choose a value");
      expect(apply().disabled).toBe(true);
      // Pick a replacement, then dismiss it: nothing is written.
      await drive(() => fireEvent.change(choose(), { target: { value: "2" } }));
      expect(apply().disabled).toBe(false);
      await drive(() =>
        fireEvent.click(q('[data-doc-control-action="keep"]')!),
      );
      expect(choose().value).toBe("");
      expect(await controlInDocument("w22")).toEqual({
        text: "Soft touch",
        value: "soft",
      });

      // The locked control: said so, and it takes no change.
      await drive(() => fireEvent.keyDown(root(), { key: "ArrowDown" }));
      await showing("w23");
      expect(q("[data-doc-control-lock]")!.textContent).toBe("Locked");
      expect(q("[data-doc-control-locked]")!.textContent).toBe(
        "This control's content is locked.",
      );
      expect(choose().disabled).toBe(true);
      expect(apply().disabled).toBe(true);
      await drive(() => fireEvent.change(choose(), { target: { value: "1" } }));
      await drive(() => fireEvent.click(apply()));
      expect(await controlInDocument("w23")).toEqual({
        text: "A",
        value: "a",
      });

      // Back to the unmatched control: its value survived the visit.
      await drive(() => fireEvent.keyDown(root(), { key: "ArrowUp" }));
      await showing("w22");
      expect(q("[data-doc-control-missing]")).not.toBeNull();
      expect(choose().value).toBe("");
      expect(await controlInDocument("w22")).toEqual({
        text: "Soft touch",
        value: "soft",
      });
      // Every visit was a jump the editor showed, from control to control.
      expect(d.editor!.reveals.map((r) => r.start)).toEqual([19, 36, 19]);
    }, 60000);
  },
);
