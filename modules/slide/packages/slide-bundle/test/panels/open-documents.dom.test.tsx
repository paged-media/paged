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

// What is typed in a panel and not in the document yet, when the
// user goes to another open document (extensions ADR 1117), RENDERED
// (happy-dom) on the real engine. The second document is a copy of the deck:
// its slides carry the same page ids.

import { afterEach, beforeEach, describe, expect, it } from "bun:test";

import { cleanup, fireEvent, waitFor } from "@testing-library/react";

import { NOTES_PANEL_ID } from "../../src/activate";
import { readSlides } from "../../src/slides-model";
import { drive, mount, openDeck, type DeckHarness } from "./harness";

let d: DeckHarness;
let a: string;
let b: string;

beforeEach(async () => {
  d = await openDeck();
  a = d.host.document.activeId()!;
  b = await d.h.documents.openBeside(await d.host.documents.exportPaged());
  await d.h.documents.show(a);
}, 60_000);

afterEach(() => {
  cleanup();
  d.dispose();
});

const notesIn = async (docId: string, pageId: string) =>
  (await readSlides(d.host.forDocument!(docId)!))!.find(
    (s) => s.pageId === pageId,
  )!.state.notes ?? "";

describe("typing on one deck, then going to another", () => {
  it("the Speaker notes are written into their own deck, and the other shows its own", async () => {
    const [first] = await d.pageIds();
    d.setActivePage(first!);
    const before = await notesIn(a, first!);
    const view = mount(d.panel(NOTES_PANEL_ID));
    const field = (root: HTMLElement) =>
      root.querySelector<HTMLTextAreaElement>("[data-notes-text]");
    await waitFor(() => expect(field(view.container)).not.toBeNull());
    const typed = "Only for the first deck.";
    await drive(() =>
      fireEvent.change(field(view.container)!, { target: { value: typed } }),
    );
    // No blur: the next document's tab by the keyboard.
    await drive(() => d.h.documents.show(b));
    expect(await notesIn(a, first!)).toBe(typed);
    expect(await notesIn(b, first!)).toBe(before);
    d.setActivePage(first!);
    await waitFor(() => expect(field(view.container)?.value).toBe(before));
    // Nor does leaving the field there write them.
    await drive(() => fireEvent.blur(field(view.container)!));
    expect(await notesIn(b, first!)).toBe(before);
  }, 60_000);
});
