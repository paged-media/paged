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

// Direct Layout 28.02 — the Speaker notes panel keeps a draft on its slide,
// RENDERED (happy-dom) against the real engine with a PowerPoint deck open:
// typing on slide 4 and moving straight to slide 5 while writes fail leaves
// slide 5's own notes alone and keeps the draft on slide 4, named; a retry
// there writes it, and the panel opened again shows it from the document.

import { afterEach, beforeEach, describe, expect, it } from "bun:test";

import { cleanup, fireEvent, waitFor } from "@testing-library/react";
import type { BundleHost } from "@paged-media/plugin-api";
import { covers } from "@paged-media/test-kit";

import { NOTES_PANEL_ID } from "../../src/activate";
import { parseState } from "../../src/slides-model";
import { drive, mount, openDeck, type DeckHarness } from "./harness";

let d: DeckHarness;

beforeEach(async () => {
  d = await openDeck();
}, 60_000);

afterEach(() => {
  cleanup();
  d.dispose();
});

type Page = {
  selfId: string;
  pluginMetadata?: { key: string; value: string }[];
};

const stateOf = async (pageId: string) =>
  parseState(
    (await d.h.host.document.collection<Page>("pages")).find(
      (p) => p.selfId === pageId,
    )?.pluginMetadata,
  );

type Mutate = BundleHost["document"]["mutate"];

/** Answer every write of the document on screen with `mutate`, until the
 *  result is called. */
function answerWrites(mutate: Mutate): () => void {
  const host = d.host as { forDocument?: BundleHost["forDocument"] };
  const own = host.forDocument!;
  host.forDocument = (id) => {
    const here = own.call(d.host, id);
    if (!here) return here;
    const document = Object.create(here.document, {
      mutate: { value: mutate },
    });
    return Object.create(here, { document: { value: document } });
  };
  return () => void (host.forDocument = own);
}

describe("the Speaker notes panel's drafts (Direct Layout 28.02)", () => {
  it("DL-28.02 — a draft typed on slide 4 survives a failed write on the way to slide 5, and a retry on slide 4 saves it", async () => {
    covers("panel:media.paged.slide.panel.notes");
    const ids = await d.pageIds();
    const [four, five] = [ids[3]!, ids[4]!];
    // Slide 5 has notes of its own; slide 4 has none.
    const fiveNotes = "Slide five keeps these.";
    await d.model.write([{ slide: five, path: "notes", value: fiveNotes }]);
    expect((await stateOf(four)).notes).toBeUndefined();
    d.setActivePage(four);
    expect(d.panel(NOTES_PANEL_ID).title).toBe("Speaker notes");
    expect(d.panel(NOTES_PANEL_ID).aliases).toContain("Notes");

    const view = mount(d.panel(NOTES_PANEL_ID));
    const field = () =>
      view.container.querySelector<HTMLTextAreaElement>("[data-notes-text]")!;
    await waitFor(() =>
      expect(view.container.textContent).toContain("Slide 4"),
    );
    const draft = "Pass the folded sample around.";
    await drive(() => fireEvent.change(field(), { target: { value: draft } }));

    // Every write fails now; the canvas moves to slide 5 at once.
    let refused = 0;
    const answerAgain = answerWrites(async () => {
      refused++;
      throw new Error("the disk is full");
    });
    await drive(() => d.setActivePage(five));
    await waitFor(() =>
      expect(view.container.textContent).toContain("Slide 5"),
    );
    await waitFor(() => expect(refused).toBe(1));
    // Slide 5 shows its own notes, and says slide 4's are not saved.
    expect(field().value).toBe(fiveNotes);
    await waitFor(() =>
      expect(
        view.container.querySelector("[data-notes-other-failed]")!.textContent,
      ).toContain("The notes of slide 4 are not saved yet."),
    );
    expect((await stateOf(four)).notes).toBeUndefined();
    expect((await stateOf(five)).notes).toBe(fiveNotes);

    // Back on slide 4 the draft is there, with the failure and Retry save.
    answerAgain();
    await drive(() => d.setActivePage(four));
    await waitFor(() =>
      expect(view.container.textContent).toContain("Slide 4"),
    );
    expect(field().value).toBe(draft);
    const failed = view.container.querySelector<HTMLElement>(
      "[data-notes-failed]",
    )!;
    expect(failed.textContent).toContain(
      "Couldn’t save these notes. Your draft is still attached to slide 4.",
    );
    await drive(() =>
      fireEvent.click(
        view.container.querySelector<HTMLElement>("[data-notes-retry]")!,
      ),
    );
    await waitFor(async () => expect((await stateOf(four)).notes).toBe(draft));
    await waitFor(() =>
      expect(view.container.querySelector("[data-notes-failed]")).toBeNull(),
    );
    expect(
      view.container.querySelector("[data-notes-saved]")!.textContent,
    ).toBe("Saved");
    expect((await stateOf(five)).notes).toBe(fiveNotes);

    // Reopened, the panel reads the recovered notes from the document.
    cleanup();
    const again = mount(d.panel(NOTES_PANEL_ID));
    await waitFor(() =>
      expect(
        again.container.querySelector<HTMLTextAreaElement>("[data-notes-text]")!
          .value,
      ).toBe(draft),
    );
  });

  it("Revert drops a failed draft and shows the slide's notes again", async () => {
    covers("panel:media.paged.slide.panel.notes");
    const [first] = await d.pageIds();
    const before = (await stateOf(first!)).notes ?? "";
    const view = mount(d.panel(NOTES_PANEL_ID));
    const field = () =>
      view.container.querySelector<HTMLTextAreaElement>("[data-notes-text]")!;
    await waitFor(() => expect(field()).not.toBeNull());
    // The engine refuses the write (an outcome, not a throw).
    const answerAgain = answerWrites(
      async () =>
        ({ applied: false, error: { kind: "refused" } }) as unknown as Awaited<
          ReturnType<Mutate>
        >,
    );
    await drive(() =>
      fireEvent.change(field(), { target: { value: "Lost words" } }),
    );
    await drive(() => fireEvent.blur(field()));
    await waitFor(() =>
      expect(
        view.container.querySelector("[data-notes-failed]"),
      ).not.toBeNull(),
    );
    answerAgain();
    await drive(() =>
      fireEvent.click(
        view.container.querySelector<HTMLElement>("[data-notes-revert]")!,
      ),
    );
    expect(field().value).toBe(before);
    expect(view.container.querySelector("[data-notes-failed]")).toBeNull();
  });
});
