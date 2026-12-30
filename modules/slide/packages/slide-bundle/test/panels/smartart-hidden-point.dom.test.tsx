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

// Direct Layout 28.11 — the SmartArt text panel, RENDERED (happy-dom)
// against the real engine, on a diagram whose data has a point its layout
// shows no shape for (`test/fixtures/smartart-hidden-point.pptx`, written by
// `smartart-hidden-point.gen.py`): "Prepare" with "Score the sheet" and
// "First fold" under it, drawn as one block, and "Finish", which nothing
// draws. Point 1.1 gets a line break and is saved; point 1.2 is edited and
// Escape puts it back; only the first changes, and "Finish" stays read-only
// with its reason, through the real import.

import { afterEach, beforeEach, describe, expect, it } from "bun:test";
import { readFileSync } from "node:fs";

import type { ElementId } from "@paged-media/plugin-api";
import { cleanup, fireEvent, waitFor } from "@testing-library/react";
import { covers } from "@paged-media/test-kit";

import { LABEL_KEY } from "../../src/object-model";
import { SMARTART_PANEL_ID, SmartArtStore } from "../../src/smartart";
import { drive, mount, openDeck, settle, type DeckHarness } from "./harness";

const FIXTURE = new URL(
  "../fixtures/smartart-hidden-point.pptx",
  import.meta.url,
);

let d: DeckHarness;

beforeEach(async () => {
  d = await openDeck("smartart-hidden-point", {
    bytes: new Uint8Array(readFileSync(FIXTURE)),
  });
}, 60_000);

afterEach(() => {
  cleanup();
  d.dispose();
});

interface Node {
  id?: ElementId | null;
  children?: Node[];
  pluginMetadata?: { key: string; value: string }[];
}

/** The diagram's group: the node the importer labelled a diagram. */
async function diagram(): Promise<ElementId> {
  const walk = (nodes: readonly Node[]): ElementId | null => {
    for (const n of nodes) {
      const raw = n.pluginMetadata?.find((m) => m.key === LABEL_KEY)?.value;
      if (raw && JSON.parse(raw).data?.frame === "diagram" && n.id) return n.id;
      const hit = walk(n.children ?? []);
      if (hit) return hit;
    }
    return null;
  };
  const id = walk((await d.host.document.tree()) as Node[]);
  if (!id) throw new Error("the deck holds no diagram");
  return id;
}

describe("the SmartArt text panel on a point its layout hides", () => {
  it("DL-28.11 — a line break saved in point 1.1, point 1.2 edited and cancelled with Escape: only the first point changes, and the hidden point stays read-only", async () => {
    covers("panel:media.paged.slide.panel.smartart");
    const group = await diagram();
    const view = mount(d.panel(SMARTART_PANEL_ID));
    await d.host.selection.set([group]);
    const row = (n: string) =>
      view.container.querySelector<HTMLElement>(`[data-smartart-row="${n}"]`);
    const field = (n: string) =>
      row(n)?.querySelector<HTMLTextAreaElement>("textarea") ?? null;
    await waitFor(() => expect(field("2")).not.toBeNull());
    expect(
      [...view.container.querySelectorAll("[data-smartart-row]")].map((r) =>
        r.getAttribute("data-smartart-row"),
      ),
    ).toEqual(["1", "1.1", "1.2", "2"]);
    const store = new SmartArtStore(d.host, d.model);
    await store.refresh([group]);
    expect(
      store.current()!.points.map((p) => [p.text, p.depth, p.shown]),
    ).toEqual([
      ["Prepare", 0, true],
      ["Score the sheet", 1, true],
      ["First fold", 1, true],
      ["Finish", 0, false],
    ]);

    // "Finish": listed, read-only, and why.
    const hidden = field("2")!;
    expect(hidden.value).toBe("Finish");
    expect(hidden.readOnly).toBe(true);
    const reason = row("2")!.querySelector("[data-smartart-hidden]")!;
    expect(reason.textContent).toBe(
      "Read-only · this layout shows no shape for it",
    );
    expect(hidden.getAttribute("aria-describedby")).toBe(reason.id);

    // Point 1.1: a line break at its end (PowerPoint's, within the point),
    // more text, Save point.
    const score = field("1.1")!;
    await drive(() => {
      score.focus();
      fireEvent.focus(score);
    });
    expect(score.getAttribute("aria-label")).toBe("Point 1.1");
    score.setSelectionRange(15, 15);
    await drive(() =>
      fireEvent.keyDown(score, { key: "Enter", shiftKey: true }),
    );
    expect(score.value).toBe("Score the sheet\u2028");
    await drive(() =>
      fireEvent.change(score, {
        target: { value: "Score the sheet\u2028along the grain" },
      }),
    );
    await drive(() =>
      fireEvent.click(view.container.querySelector("[data-smartart-save]")!),
    );
    await waitFor(async () => {
      await store.refresh([group]);
      expect(store.current()!.points[1]!.text).toBe(
        "Score the sheet\u2028along the grain",
      );
    });
    await settle();

    // Point 1.2: edited, then Escape.
    const fold = field("1.2")!;
    await drive(() => {
      fold.focus();
      fireEvent.focus(fold);
    });
    await drive(() =>
      fireEvent.change(fold, { target: { value: "Second fold" } }),
    );
    await drive(() => fireEvent.keyDown(fold, { key: "Escape" }));
    expect(fold.value).toBe("First fold");
    await drive(() => {
      fold.blur();
      fireEvent.blur(fold);
    });
    await settle();

    // Only the first point changed; "Finish" is still read-only.
    await store.refresh([group]);
    expect(store.current()!.points.map((p) => p.text)).toEqual([
      "Prepare",
      "Score the sheet\u2028along the grain",
      "First fold",
      "Finish",
    ]);
    expect(field("2")!.readOnly).toBe(true);
    expect(store.current()!.points[3]!.shown).toBe(false);
  }, 60_000);
});
