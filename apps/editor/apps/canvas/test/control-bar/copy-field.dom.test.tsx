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

// The copy editor's bar (Direct Layout 09.76; engine ADR 1399), over the
// real engine: a filler's caret in a template field's text shows what the
// field allows (its style as a readout, the limit, what is used, the fit
// with the approved route to make it fit, the next field), and neither a
// Transform control pinned before nor a shortcut resizes the field's frame.

import { afterEach, describe, expect, test } from "bun:test";
import type { ElementId } from "@paged-media/client";
import { covers } from "@paged-media/test-kit";
import {
  createValueStore,
  useObjectModel,
  useRegistries,
} from "@paged-media/shell";
import {
  BAR_CONTEXT,
  ControlBar,
  pinControl,
} from "@paged-media/shell/control-bar-ui";
import { useEffect, useSyncExternalStore } from "react";

import { registerHostControls } from "../../src/control-bar/contributions";
import { mountPanel, unmountAll, type PanelHarness } from "../panels/harness";
import { CARD, NAME_FIELD, cardIdml } from "../panels/support/card";
import { withInter } from "../panels/support/checks";

afterEach(unmountAll);

type H = PanelHarness<unknown>;

const width = createValueStore(1680);
const RESIZE = "test.copyField.resizeFrame";

function Bar() {
  const registries = useRegistries();
  const model = useObjectModel();
  useEffect(() => registerHostControls(registries), [registries]);
  // A shortcut that resizes the selected frame, as any door may ask.
  useEffect(() => {
    if (!model) return;
    const command = registries.commands.register({
      id: RESIZE,
      title: "Make the frame wider",
      handler: () =>
        void model.objects
          .set(`textFrame:${CARD.back.id}`, "frameBounds", {
            type: "bounds",
            value: [300, 40, 318, 400],
          })
          .catch(() => {}),
    });
    const key = registries.keybindings.register({
      key: "cmd+alt+]",
      command: RESIZE,
    });
    return () => {
      key.dispose();
      command.dispose();
    };
  }, [registries, model]);
  const w = useSyncExternalStore(width.subscribe, width.get, width.get);
  return <ControlBar width={w} />;
}

const bar = (h: H) =>
  h.root.querySelector<HTMLElement>("[data-paged-control-bar]")!;
const contexts = (h: H) => bar(h).getAttribute("data-bar-contexts")!.split(" ");
const field = (h: H, id: string) =>
  bar(h).querySelector<HTMLElement>(`[data-control-field="${id}"]`);

async function untilField(h: H, id: string, text?: string) {
  for (let i = 0; i < 60; i++) {
    const el = field(h, id);
    if (el && (text === undefined || el.textContent === text)) return el;
    await h.settle();
  }
  throw new Error(`no ${id}${text ? ` reading ${text}` : ""}`);
}

const backBounds = async (h: H) =>
  (await h.client.elementGeometry([CARD.back as unknown as ElementId]))[0]!
    .bounds;

describe("DL-09.76 — Embedded copy editor: the field's limits on the bar, and the host's grant at every door", () => {
  test("DL-09.76 — in a copy-only embed a pinned Transform control and a shortcut both leave the locked frame's size; the bar shows the field, its style, limit, use, fit and the next field", async () => {
    covers("setting:paged.barPins.v1");
    localStorage.clear();
    width.set(1680);
    const h = await mountPanel(Bar, {
      id: "paged.test.copyFieldBar",
      document: cardIdml({ front: NAME_FIELD }),
      role: "filler",
    });
    await withInter(h);
    // Pinned in an earlier session: W on the object bar and the locked one.
    pinControl(h.scope, BAR_CONTEXT.object, "paged.layout.w");
    pinControl(h.scope, BAR_CONTEXT.locked, "paged.layout.w");

    // A caret in the name: the copy editor's bar.
    await h.client.setTemplateFields([
      { name: "name", value: { kind: "text", text: "Alexandra Winter" } },
    ]);
    await h.caret(CARD.frontStory, 3);
    for (let i = 0; i < 60 && !contexts(h).includes(BAR_CONTEXT.field); i++)
      await h.settle();
    expect(contexts(h).slice(0, 2)).toEqual([
      BAR_CONTEXT.text,
      BAR_CONTEXT.field,
    ]);
    expect((await untilField(h, "copy-field", "Full name")).textContent).toBe(
      "Full name",
    );
    expect(field(h, "copy-limit")!.textContent).toBe("40 characters");
    expect(field(h, "copy-used")!.textContent).toBe("16 of 40");
    // The style is a readout: the template keeps the type, so no style is
    // held for the next text either (typed with it, the text is refused).
    expect(contexts(h)).toContain(BAR_CONTEXT.caret);
    const more = () =>
      [...h.root.ownerDocument.querySelectorAll("[data-more-entry]")].map((e) =>
        e.getAttribute("data-more-entry"),
      );
    const moreButton = bar(h).querySelector<HTMLElement>("[data-bar-more]")!;
    await h.click(moreButton);
    for (let i = 0; i < 30 && more().length === 0; i++) await h.settle();
    expect(more()).toContain("paged.layout.trackingKerning");
    expect(more()).not.toContain("paged.layout.nextText");
    expect(field(h, "next-text")).toBeNull();
    await h.click(moreButton);
    expect(field(h, "copy-style")!.getAttribute("role")).toBe("status");
    expect(field(h, "copy-style")!.querySelector("select, input")).toBeNull();
    // On the back the name takes two lines: the approved route is offered.
    const fit = await untilField(h, "copy-fit");
    expect(
      fit.querySelector("[data-copy-fit]")!.getAttribute("data-copy-fit"),
    ).toBe("remedy");
    expect(fit.textContent).toBe("Use 2 lines");
    expect(field(h, "copy-next")!.textContent).toBe("Last field");
    const undoBefore = (await h.client.undoLog(0)).undoLen;
    await h.click(fit.querySelector("button") ?? fit);
    for (
      let i = 0;
      i < 60 &&
      field(h, "copy-fit")
        ?.querySelector("[data-copy-fit]")
        ?.getAttribute("data-copy-fit") !== "fits";
      i++
    )
      await h.settle();
    expect(field(h, "copy-fit")!.textContent).toBe("Fits");
    expect((await h.client.undoLog(0)).undoLen).toBe(undoBefore + 1);

    // The frame: locked for the filler, the pinned W shows and cannot
    // resize it, nor can the shortcut.
    const before = await backBounds(h);
    await h.leaveText();
    await h.select([CARD.back as unknown as ElementId]);
    for (let i = 0; i < 60 && !contexts(h).includes(BAR_CONTEXT.locked); i++)
      await h.settle();
    expect(contexts(h)).toContain(BAR_CONTEXT.locked);
    const w = bar(h).querySelector<HTMLInputElement>(
      '[data-control-field="w"] input',
    );
    expect(w).not.toBeNull();
    if (w && !w.readOnly) await h.typeInto(w, "300");
    await h.settle();
    let after = await backBounds(h);
    after.forEach((v, i) => expect(v).toBeCloseTo(before[i]!, 4));
    await h.act(async () => {
      bar(h).dispatchEvent(
        new KeyboardEvent("keydown", {
          key: "]",
          code: "BracketRight",
          metaKey: true,
          altKey: true,
          bubbles: true,
        }),
      );
    });
    await h.registries.commands.invoke(RESIZE);
    await h.settle();
    after = await backBounds(h);
    after.forEach((v, i) => expect(v).toBeCloseTo(before[i]!, 4));
    expect((await h.client.undoLog(0)).undoLen).toBe(undoBefore + 1);
  });
});
