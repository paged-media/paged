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

// Direct Layout 11.22, "Read-only and unavailable": a master's picture
// in an embed whose host withholds the masters. Its source facts are
// text, and a fact the engine does not report reads Unavailable, never a
// dash or a blank; its lock says it is the master's; and no door opens
// master editing: not the inspector's button, not a command (the one gate
// the shortcuts, the context menu and the palette ask, `commands.offered`;
// states-forbidden.dom.test.tsx proves each door asks it). The engine
// reads a master's pictures as it reads the pages' (engine ADR 1395: the
// links over the masters, the effective resolution worked out from the
// placed size), so the picture's resolution stays readable here.

import { afterEach, describe, expect, test } from "bun:test";
import type { Mutation } from "@paged-media/client";
import { covers } from "@paged-media/test-kit";

import { PropertiesPanel } from "../../src/panels/inspector/properties-panel";
import { SHOW_MASTERS } from "../../src/panels/inspector/source-facts-section";
import {
  apply,
  richScene,
  type RichScene,
  type SceneBuilder,
} from "./fixtures";
import { mountPanel, unmountAll, type PanelHarness } from "./harness";

afterEach(unmountAll);

// A 24 × 36 px RGB picture, embedded in the document as a data URI.
const PNG =
  "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAABgAAAAkCAIAAAAcrW15AAAAJklEQVR42mM4oaFBFcQwatCoQaMGjRo0atCoQaMGjRo0atBIMQgAxJ+xLn2WyvAAAAAASUVORK5CYII=";

const MASTER = "uM";
const MASTER_OPTIONS = "paged.panel.show.paged.master-options";

interface MasterRow {
  selfId: string;
  pages?: Array<{ selfId: string }>;
  items?: Array<{ id: { kind: string; id: string } }>;
}

type Scene = RichScene & { picture: { kind: string; id: string } };

const masters = async (client: { collection(n: string): Promise<unknown> }) =>
  (await client.collection("masterPages")) as MasterRow[];

/** A picture on master A's page. */
const masterPictureScene: SceneBuilder<Scene> = async (ctx) => {
  const scene = await richScene(ctx);
  await apply(ctx.client, {
    op: "createMaster",
    args: { master: MASTER, name: "A-Master", widthPt: 612, heightPt: 792 },
  } as Mutation);
  const page = (await masters(ctx.client)).find((m) => m.selfId === MASTER)!
    .pages![0]!.selfId;
  await apply(ctx.client, {
    op: "onMaster",
    args: {
      master: MASTER,
      mutation: {
        op: "insertFrame",
        args: { pageId: page, bounds: [36, 36, 108, 84] },
      },
    },
  } as Mutation);
  const items = (await masters(ctx.client)).find(
    (m) => m.selfId === MASTER,
  )!.items!;
  const picture = items[items.length - 1]!.id;
  await apply(ctx.client, {
    op: "onMaster",
    args: {
      master: MASTER,
      mutation: {
        op: "placeImage",
        args: { elementId: picture.id, uri: PNG },
      },
    },
  } as Mutation);
  return { ...scene, picture };
};

type H = PanelHarness<Scene>;

/** The Properties panel, the masters offered as a command, and the host's
 *  denial of the masters when `restricted`. */
async function mount(restricted: boolean, opened: string[]) {
  return (await mountPanel(PropertiesPanel, {
    id: "paged.properties",
    scene: masterPictureScene,
    registries: (r) => {
      for (const id of [SHOW_MASTERS, MASTER_OPTIONS])
        r.commands.register({
          id,
          title: id,
          handler: () => void opened.push(id),
        });
      if (restricted)
        r.features.deny?.([
          "panel:paged.master-pages",
          "panel:paged.master-options",
        ]);
    },
  })) as H;
}

const fact = (h: H, id: string) =>
  h.root.querySelector(`[data-source-facts] [data-source-fact="${id}"] dd`)
    ?.textContent ?? null;
const lock = (h: H) =>
  h.root.querySelector("[data-source-facts] [data-source-lock]");

describe("Read-only and unavailable (Direct Layout 11.22)", () => {
  test("DL-11.22 — a master's picture in an embed that withholds the masters: its size and resolution stay readable text, the lock names the master and stays, and no button or command opens master editing", async () => {
    covers("panel:paged.properties");
    // The editor that offers the masters: the route is there.
    const offeredOpen: string[] = [];
    const open = await mount(false, offeredOpen);
    await open.select([open.scene.picture as never]);
    await open.settle();
    expect(lock(open)?.getAttribute("data-source-lock")).toBe("master");
    expect(open.root.querySelector("[data-show-master]")).not.toBeNull();
    unmountAll();

    // The restricted embed.
    const opened: string[] = [];
    const h = await mount(true, opened);
    await h.select([h.scene.picture as never]);
    await h.settle();
    // Each fact is text, nothing to type into; one the engine does not
    // report says so.
    const facts = h.root.querySelector<HTMLElement>("[data-source-facts]")!;
    expect(facts.querySelectorAll("input, select, textarea")).toHaveLength(0);
    for (const id of ["size", "effective", "actual", "colorSpace"]) {
      const shown = facts.querySelector(
        `[data-source-fact="${id}"] [data-readout-state]`,
      );
      expect(["value", "unavailable"]).toContain(
        shown?.getAttribute("data-readout-state") ?? "",
      );
      expect(shown?.textContent).not.toMatch(/^(|—|-)$/);
    }
    // The resolution is readable: the engine works it out for a master's
    // picture as for a page's.
    expect(fact(h, "size")).toBe("24 × 36 px");
    expect(fact(h, "effective")).toMatch(/^\d+ ppi$/);
    expect(
      facts
        .querySelector('[data-source-fact="effective"] [data-readout-state]')
        ?.getAttribute("data-readout-state"),
    ).toBe("value");
    // The lock reason: the master's, by name, with the lock's mark.
    expect(lock(h)?.getAttribute("data-source-lock")).toBe("master");
    expect(lock(h)?.textContent).toBe(
      "Frame position locked · Inherited from A-Master",
    );
    expect(lock(h)?.querySelector("svg")).not.toBeNull();
    // No button opens the master.
    expect(h.root.querySelector("[data-show-master]")).toBeNull();
    // No command does: not offered, so no shortcut, context-menu row or
    // palette entry runs it, and invoking it refuses.
    for (const id of [SHOW_MASTERS, MASTER_OPTIONS]) {
      expect(h.registries.commands.offered?.(id)).toBe(false);
      expect(h.registries.commands.applicability?.(id).state).toBe("absent");
      await h.act(() =>
        h.registries.commands.invoke(id).catch(() => undefined),
      );
    }
    expect(opened).toEqual([]);
    // The reason persists: selecting elsewhere and back brings it again.
    await h.select([h.scene.rect]);
    await h.settle();
    await h.select([h.scene.picture as never]);
    await h.settle();
    expect(lock(h)?.textContent).toBe(
      "Frame position locked · Inherited from A-Master",
    );
  });
});
