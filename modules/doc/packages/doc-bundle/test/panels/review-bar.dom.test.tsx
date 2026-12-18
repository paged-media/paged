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

// Direct Layout 09.61 — Word's Review on the host's control bar, over the
// real engine: a Word document with five tracked changes by three
// reviewers. The bar is filtered to Mina Cole; the change it shows is her
// insertion, and Accept decides that change and only it: her deletion and
// every other reviewer's change stay undecided, one Undo restores the
// insertion. A decision over several changes first names the reviewer and
// the count. (The brief's pages 6 and 7 are this fixture's one page: the
// insertion and the deletion are Mina's two changes.)

import { afterEach, describe, expect, it } from "bun:test";

import type { ControlContribution } from "@paged-media/plugin-api";
import { cleanup, fireEvent, render, waitFor } from "@testing-library/react";
import { covers } from "@paged-media/test-kit";

import { docxPresent, requireDocx } from "../conformance/harness";
import { docHost, drive, type DocHarness } from "./harness";

let d: DocHarness | null = null;

afterEach(() => {
  cleanup();
  d?.dispose();
  d = null;
});

requireDocx("doc component — the Review bar (09.61)");

const GROUP = "media.paged.doc.bar.review";

type Change = {
  id?: string | null;
  kind?: string | null;
  userName?: string | null;
  text?: string;
  offset: number;
  end?: number | null;
};

/** The document's tracked changes, as the engine lists them. */
async function changes() {
  const all = await d!.host.document.collection<Change>("trackedChanges");
  return all.map((c) => ({
    id: c.id,
    kind: c.kind,
    author: c.userName,
    text: c.text,
    offset: c.offset,
    end: c.end,
  }));
}

type Run = { text: string };
async function storyText() {
  const c = (await d!.host.document.storyContent("docx_s0")) as {
    paragraphs: Array<{ runs: Run[] }>;
  };
  return c.paragraphs.map((p) => p.runs.map((r) => r.text).join(""));
}

/** The bar's controls of a group, drawn as the host's bar draws them. */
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
  "the Review bar (unavailable without bin/docx_js_bg.wasm)",
  () => {
    it("DL-09.61 — under Mina Cole's filter Accept decides her insertion only: her deletion and every other reviewer's change stay undecided, one Undo restores it, and a bulk decision names the reviewer and the count first", async () => {
      covers("panel:media.paged.doc.panel.review");
      d = await docHost({ editor: true });
      await drive(() => d!.open("review-five.docx"));

      // The group and its controls, in the Word document's context.
      const group = d.h.controlGroupsContributed().find((g) => g.id === GROUP)!;
      expect(group.contexts).toEqual(["wordDocument"]);
      const controls = d.h
        .controlsContributed()
        .filter((c) => c.group === GROUP);
      expect(controls.map((c) => c.label)).toEqual([
        "Track Changes",
        "Markup",
        "Author",
        "Change",
        "Navigate",
        "Decision",
        "Alternative",
        "By author",
      ]);
      const view = render(<Bar controls={controls} />);
      const q = <T extends HTMLElement>(name: string) =>
        view.container.querySelector<T>(`[data-word-bar="${name}"]`)!;
      const author = () => q<HTMLSelectElement>("author");
      await waitFor(() => expect(author().options.length).toBe(4), {
        timeout: 5000,
      });
      const before = await changes();
      const textBefore = await storyText();
      expect(before).toHaveLength(5);
      expect(q("change").textContent).toBe("1 of 5");

      // Filter to Mina: her two changes, the first shown, her insertion.
      expect(
        [...author().options].find((o) => o.value === "Mina Cole")!.textContent,
      ).toBe("Mina Cole · 2 of 5");
      await drive(() =>
        fireEvent.change(author(), { target: { value: "Mina Cole" } }),
      );
      expect(q("change").textContent).toBe("1 of 2");
      const insertion = q("change").getAttribute("data-change-key")!;
      expect(q("change").getAttribute("data-change-kind")).toBe("insert");
      const mine = before.filter((c) => c.author === "Mina Cole");
      expect(mine.map((c) => c.kind)).toEqual(["insert", "delete"]);
      expect(insertion).toBe(mine[0]!.id!);

      // › shows her deletion in the text, ‹ comes back to the insertion.
      await drive(() => fireEvent.click(q("next")));
      expect(q("change").textContent).toBe("2 of 2");
      expect(q("change").getAttribute("data-change-kind")).toBe("delete");
      expect(d.editor!.reveals.length).toBeGreaterThan(0);
      await drive(() => fireEvent.click(q("previous")));
      expect(q("change").getAttribute("data-change-key")).toBe(insertion);
      const reveal = d.editor!.reveals.at(-1)!;
      expect(reveal.storyId).toBe("docx_s0");

      // A bulk decision shows its scope and count first, and writes
      // nothing until it is chosen; Cancel leaves everything as it was.
      await drive(() => fireEvent.click(q("bulk")));
      const scope = view.container.querySelector("[data-word-bar-bulk]")!;
      expect(scope.getAttribute("data-word-bar-bulk")).toBe("author");
      expect(
        view.container.querySelector("[data-word-bar-scope]")!.textContent,
      ).toBe("Decide by author · 2 changes");
      expect(
        view.container.querySelector('[data-word-bar-bulk-action="accept"]')!
          .textContent,
      ).toBe("Accept 2 changes by Mina Cole");
      expect(await changes()).toEqual(before);
      await drive(() =>
        fireEvent.click(
          view.container.querySelector('[data-word-bar-bulk-action="cancel"]')!,
        ),
      );
      expect(view.container.querySelector("[data-word-bar-bulk]")).toBeNull();
      expect(await changes()).toEqual(before);

      // Accept the change shown: that insertion, and nothing else.
      const accept = q<HTMLButtonElement>("accept");
      accept.focus();
      await drive(() => fireEvent.click(accept));
      await waitFor(async () =>
        expect((await changes()).map((c) => c.id)).toEqual(
          before.filter((c) => c.id !== insertion).map((c) => c.id),
        ),
      );
      // Her deletion and the other reviewers' changes are undecided, as
      // they were; the inserted text stays in the text.
      expect(await changes()).toEqual(before.filter((c) => c.id !== insertion));
      expect(await storyText()).toEqual(textBefore);
      // The bar moves on to her deletion, and keeps the focus on Accept.
      await waitFor(() => expect(q("change").textContent).toBe("1 of 1"));
      expect(q("change").getAttribute("data-change-kind")).toBe("delete");
      expect(document.activeElement).toBe(q("accept"));

      // One Undo restores exactly that change.
      await drive(() => d!.host.document.undo());
      await waitFor(async () => expect(await changes()).toEqual(before));
      expect(await storyText()).toEqual(textBefore);
      // The insertion is back in her list; the bar stays on the change it
      // shows.
      await waitFor(() => expect(q("change").textContent).toBe("2 of 2"));
      expect(q("change").getAttribute("data-change-kind")).toBe("delete");
    }, 60000);
  },
);
