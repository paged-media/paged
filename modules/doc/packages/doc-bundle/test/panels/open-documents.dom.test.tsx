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

// What the Word module shows, and what is typed in it and not in the
// document yet, when the user goes to another open document (extensions ADR
// 1117), RENDERED (happy-dom) on the real engine. The second document is a
// copy of the first unless it says otherwise: its stories carry the same ids.

import { afterEach, beforeEach, describe, expect, it } from "bun:test";

import { cleanup, fireEvent, render, waitFor } from "@testing-library/react";
import type {
  BundleHost,
  CommandContribution,
  PanelContribution,
  ViewContribution,
} from "@paged-media/plugin-api";
import {
  createHeadlessHost,
  type HeadlessHost,
  silentConsole as silent,
} from "@paged-media/plugin-sdk";

import { docBundle } from "../../src";
import { STORY_VIEW_ID } from "../../src/story/contribute";
import { WORD_COMMAND } from "../../src/word/commands";
import { REVIEW_PANEL } from "../../src/word/review";
import { REFERENCES_PANEL } from "../../src/word/structure";
import {
  docxPresent,
  ENGINE_ANCHOR,
  fixture,
  requireDocx,
  storyTexts,
} from "../conformance/harness";
import { DOCX_MIME, drive, mount } from "./harness";

requireDocx("doc component — two open documents");

const STORY = "docx_s0";
const LETTER = "template-letter.docx";

describe.skipIf(!docxPresent)(
  "going to another open document (unavailable without bin/docx_js_bg.wasm)",
  () => {
    let h: HeadlessHost;
    let host: BundleHost;
    let a: string;
    let b: string;

    beforeEach(async () => {
      h = await createHeadlessHost({
        resolveFrom: ENGINE_ANCHOR,
        console: silent,
        shell: {
          openPanel: () => {},
          closePanel: () => {},
          pickFile: async () => [],
        },
      });
      h.loadBundle({
        manifest: docBundle.manifest,
        activate(x) {
          host = x;
          return docBundle.activate(x);
        },
      });
      await h.newBlank(300, 300);
      const importer = h
        .importersContributed()
        .find((c) => c.id === "media.paged.doc.importer.docx")!;
      await importer.import({
        name: LETTER,
        bytes: fixture(LETTER),
        mimeType: DOCX_MIME,
      });
      a = host.document.activeId()!;
      const { bytes } = await h.exportDocument("paged");
      b = await h.documents.openBeside(bytes);
      await h.documents.show(a);
    }, 60_000);
    afterEach(() => {
      cleanup();
      h.dispose();
    });

    const contributed = <T,>(kind: string, id: string) =>
      h.contributions.find((c) => c.kind === kind && c.id === id)!.value as T;
    const panel = (id: string) =>
      mount(contributed<PanelContribution>("panel", id)).container;
    /** The turn the editor gives before it shows another document. */
    const leave = () =>
      drive(() => h.willSave.fire({ format: "paged", switching: true }));

    it("typing in the Story view is written into its own document before the switch", async () => {
      const first = async (id: string) =>
        (await storyTexts(host.forDocument(id)!, STORY))[0]!;
      const before = await first(b);
      const View = contributed<ViewContribution>("view", STORY_VIEW_ID).render;
      const shown = render(<View id={STORY_VIEW_ID} close={() => {}} />);
      const field = () =>
        shown.container.querySelector<HTMLTextAreaElement>(
          '[data-story-paragraph="0"]',
        )!;
      await waitFor(() => expect(field()).not.toBeNull());
      // Typing has the field's focus: a change of the document that lands
      // meanwhile then leaves the words being typed alone.
      await drive(() => field().focus());
      await drive(() =>
        fireEvent.input(field(), { target: { value: "Yearly letter" } }),
      );
      expect(await first(a)).toBe(before);
      await leave();
      expect(await first(a)).toBe("Yearly letter");
      await drive(() => h.documents.show(b));
      expect(await first(b)).toBe(before);
    }, 60_000);

    it("the outline says what was imported into the document on screen", async () => {
      const root = panel("media.paged.doc.panel.outline");
      expect(root.textContent).toContain(LETTER);
      await drive(() => h.documents.show(b));
      expect(root.textContent).not.toContain(LETTER);
      await drive(() => h.documents.show(a));
      expect(root.textContent).toContain(LETTER);
    }, 60_000);

    it("a note's insertion point is not carried into the other document", async () => {
      h.setTextSelection({ storyId: STORY, start: 16, end: 16 });
      const root = panel(REFERENCES_PANEL);
      await drive(() =>
        contributed<CommandContribution>(
          "command",
          WORD_COMMAND.footnote,
        ).handler(null),
      );
      const pin = () => root.querySelector("[data-ref-pin]")!.textContent;
      await waitFor(() => expect(pin()).toContain("letter"));
      await drive(() => h.documents.show(b));
      expect(pin()).not.toContain("letter");
    }, 60_000);
  },
);
