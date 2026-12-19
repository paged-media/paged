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

// One reviewer filter per document session: the Review panel's Author list
// and the control bar's Review group (Direct Layout 09.61, 26.04) read and
// write the same one, over the real engine with five tracked changes by
// three reviewers. A filter chosen on the bar is the panel's, a filter
// chosen in the panel is the bar's, and either write changes both at once.

import { afterEach, describe, expect, it } from "bun:test";

import type { ControlContribution } from "@paged-media/plugin-api";
import { cleanup, fireEvent, render, waitFor } from "@testing-library/react";
import { covers } from "@paged-media/test-kit";

import { REVIEW_PANEL } from "../../src/word/review";
import { docxPresent, requireDocx } from "../conformance/harness";
import { docHost, drive, mount, type DocHarness } from "./harness";

let d: DocHarness | null = null;

afterEach(() => {
  cleanup();
  d?.dispose();
  d = null;
});

requireDocx("doc component — one review filter for the panel and the bar");

const GROUP = "media.paged.doc.bar.review";

/** The Review group's controls, drawn as the host's bar draws them. */
function Bar(props: { controls: readonly ControlContribution[] }) {
  return (
    <div>
      {props.controls.map((c) => {
        const Render = c.render!;
        return (
          <span key={c.id} data-bar-field={c.id}>
            <Render context="wordDocument" placement="bar" compact={false} />
          </span>
        );
      })}
    </div>
  );
}

describe.skipIf(!docxPresent)(
  "one reviewer filter (unavailable without bin/docx_js_bg.wasm)",
  () => {
    it("a reviewer chosen on the bar filters the panel, one chosen in the panel filters the bar, and every reviewer clears both", async () => {
      covers("panel:media.paged.doc.panel.review");
      d = await docHost({ editor: true });
      await drive(() => d!.open("review-five.docx"));
      const controls = d.h
        .controlsContributed()
        .filter((c) => c.group === GROUP);
      const bar = render(<Bar controls={controls} />);
      const panel = mount(d.panel(REVIEW_PANEL));
      const barFilter = () =>
        bar.container.querySelector<HTMLSelectElement>(
          '[data-word-bar="author"]',
        )!;
      const panelFilter = () =>
        panel.container.querySelector<HTMLSelectElement>(
          "[data-review-filter]",
        )!;
      const rows = () =>
        [...panel.container.querySelectorAll("[data-review-row]")].map((r) =>
          r.getAttribute("data-review-row"),
        );
      const shown = () =>
        bar.container.querySelector('[data-word-bar="change"]')!.textContent;
      await waitFor(() => expect(rows()).toHaveLength(5), { timeout: 5000 });
      await waitFor(() => expect(barFilter().options.length).toBe(4));
      expect(barFilter().value).toBe("");
      expect(panelFilter().value).toBe("");
      expect(shown()).toBe("1 of 5");
      const tracked = () => d!.host.document.collection("trackedChanges");
      const before = await tracked();

      // The bar's write is the panel's filter.
      await drive(() =>
        fireEvent.change(barFilter(), { target: { value: "Mina Cole" } }),
      );
      expect(barFilter().value).toBe("Mina Cole");
      expect(panelFilter().value).toBe("Mina Cole");
      expect(rows()).toEqual(["docx-r32", "docx-r34"]);
      expect(shown()).toBe("1 of 2");

      // The panel's write is the bar's filter.
      const other = [...panelFilter().options]
        .map((o) => o.value)
        .find((v) => v !== "" && v !== "Mina Cole")!;
      await drive(() =>
        fireEvent.change(panelFilter(), { target: { value: other } }),
      );
      expect(panelFilter().value).toBe(other);
      expect(barFilter().value).toBe(other);
      expect(rows().length).toBeGreaterThan(0);
      expect(rows()).not.toContain("docx-r32");
      expect(shown()).toBe(`1 of ${rows().length}`);

      // Every reviewer, chosen on the bar, clears both.
      await drive(() =>
        fireEvent.change(barFilter(), { target: { value: "" } }),
      );
      expect(panelFilter().value).toBe("");
      expect(rows()).toHaveLength(5);
      expect(shown()).toBe("1 of 5");
      // Filtering is a view: the document's changes are as they were.
      expect(await tracked()).toEqual(before);
    }, 60000);
  },
);
