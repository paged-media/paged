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

// Direct Layout 09.60 — the Word bar over the real engine. Save names the
// route for edited Word content and writes the .docx through the save-back;
// Return, in a Word document opened as the whole document, says there is no
// layout to return to instead of leaving. Show hidden text is the session's
// view (engine ADR 1397): no undo step and nothing saved, apart from Hide
// text, the content edit (doc ADR 613's amendments).

import { afterEach, describe, expect, it } from "bun:test";

import type {
  CommandContribution,
  ControlContribution,
} from "@paged-media/plugin-api";
import { covers } from "@paged-media/test-kit";
import { cleanup, fireEvent, render, waitFor } from "@testing-library/react";

import { WORD_COMMAND } from "../../src/word/commands";
import { readShowHidden } from "../../src/word/word-state";
import { docxPresent, requireDocx } from "../conformance/harness";
import { docHost, drive, type DocHarness } from "./harness";

let d: DocHarness | null = null;

afterEach(() => {
  cleanup();
  d?.dispose();
  d = null;
});

requireDocx("doc component — the Word bar's Save and Return (09.60)");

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
  "the Word bar's Save and Return (unavailable without bin/docx_js_bg.wasm)",
  () => {
    it("Save says where edited Word content goes and writes the .docx; Return in a whole Word document says there is no layout", async () => {
      d = await docHost({ editor: true, doors: true });
      await drive(() => d!.open("review-five.docx"));
      // Opened as the document: the Word context is the document's.
      await waitFor(() => expect(d!.documentContext).toBe("wordDocument"));

      const groups = d.h.controlGroupsContributed();
      const save = groups.find((g) => g.id === "media.paged.doc.bar.save")!;
      const back = groups.find((g) => g.id === "media.paged.doc.bar.return")!;
      expect(save.contexts).toEqual(["wordDocument"]);
      expect(back.collapse).toBe("never");
      const controls = d.h
        .controlsContributed()
        .filter((c) => c.group === save.id || c.group === back.id);
      const view = render(<Bar controls={controls} />);
      const q = (name: string) =>
        view.container.querySelector<HTMLButtonElement>(
          `[data-word-bar="${name}"]`,
        )!;

      // Return: disabled, with the reason.
      expect(q("return").disabled).toBe(true);
      expect(q("return").title).toBe(
        "This Word document is the whole document: there is no layout to return to.",
      );

      // Save: the route in words, then the Word file written.
      expect(q("save").title).toContain("original .docx");
      const changesBefore = await d.host.document.collection("trackedChanges");
      await drive(() => fireEvent.click(q("save")));
      await waitFor(() => expect(d!.saved).toHaveLength(1), {
        timeout: 10000,
      });
      const file = d.saved[0]!;
      expect(file.suggestedName).toMatch(/\.docx$/);
      // A .docx is a zip package.
      expect([...file.bytes.slice(0, 2)]).toEqual([0x50, 0x4b]);
      // Writing the file changed nothing in the document.
      expect(await d.host.document.collection("trackedChanges")).toEqual(
        changesBefore,
      );
      expect(d.exits).toHaveLength(0);
    }, 60000);

    it("DL-09.60 — Show hidden text toggled twice leaves the undo history and the saved document as they were; Hide text on the selection is one undoable content edit", async () => {
      covers(
        "command:media.paged.doc.command.word.showHidden",
        "command:media.paged.doc.command.word.hidden",
      );
      d = await docHost({ editor: true, doors: true });
      await drive(() => d!.open("review-five.docx"));
      await waitFor(() => expect(d!.documentContext).toBe("wordDocument"));
      const client = d.h.host.editor.client;
      const history = async () =>
        (
          (await client.send({
            kind: "requestUndoLog",
            payload: {},
          } as never)) as { payload?: { undo?: unknown[] } }
        ).payload;
      const command = (id: string) =>
        (
          d!.h.contributions.find((c) => c.kind === "command" && c.id === id)!
            .value as CommandContribution
        ).handler(null);
      const saved = async () =>
        d!.host.objects.get("doc", "documentShowHiddenText");

      const before = await history();
      const preference = await saved();
      const shown = await readShowHidden(d.host);
      await drive(() => command(WORD_COMMAND.showHidden));
      expect(await readShowHidden(d.host)).toBe(!shown);
      await drive(() => command(WORD_COMMAND.showHidden));
      expect(await readShowHidden(d.host)).toBe(shown);
      // No step in the history, and the document's own setting, which a
      // save writes, as it was.
      expect(await history()).toEqual(before);
      expect(await saved()).toEqual(preference);

      // Hide text: a content edit of the selected text, one undo step.
      const stories = (await d.host.document.collection("stories")) as Array<{
        selfId: string;
      }>;
      const storyId = stories[0]!.selfId;
      d.editor!.setSelection({ storyId, start: 0, end: 4 });
      const hidden = async () => {
        const props = await d!.host.text.properties(["characterHidden"]);
        const r = props?.characterHidden;
        return r === "mixed" ? "mixed" : (r?.value ?? null);
      };
      expect(await hidden()).not.toBe(true);
      await drive(() => command(WORD_COMMAND.hidden));
      expect(await hidden()).toBe(true);
      const after = await history();
      expect(after?.undo?.length).toBe((before?.undo?.length ?? 0) + 1);
      await drive(() => client.undo());
      expect(await hidden()).not.toBe(true);
      expect((await history())?.undo).toEqual(before?.undo);
    }, 60000);

    it("Return in a placed Word document leaves its context, keeping the edits", async () => {
      d = await docHost({ doors: true });
      // No Word document opened as the document: a placed one's context.
      expect(d.documentContext).toBeNull();
      const controls = d.h
        .controlsContributed()
        .filter((c) => c.group === "media.paged.doc.bar.return");
      const view = render(<Bar controls={controls} />);
      const back = view.container.querySelector<HTMLButtonElement>(
        '[data-word-bar="return"]',
      )!;
      expect(back.disabled).toBe(false);
      expect(back.textContent).toBe("Layout");
      await drive(() => fireEvent.click(back));
      expect(d.exits).toEqual([{ type: "wordDocument", commit: true }]);
    }, 60000);
  },
);
