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

// The Web source panel keeps one draft per frame and saves it on its own
// (Direct Layout 27.01), RENDERED (happy-dom) against the real engine and
// the real Blitz renderer: a draft of frame A survives looking at frame B
// and a refused save, while the canvas keeps drawing A's saved text; a save
// that goes through offers the publication result in Check.

import { afterEach, beforeEach, describe, expect, it } from "bun:test";

import type { BundleHost, ElementId } from "@paged-media/plugin-api";
import type { HeadlessHost } from "@paged-media/plugin-sdk";
import { cleanup, fireEvent, waitFor } from "@testing-library/react";
import {
  DEFAULT_SOURCE,
  type SceneLayer,
  type WebFrameSource,
} from "@paged-media/web-model";

import { webBundle } from "../../src";
import { autoRendererFor } from "../../src/auto-render";
import { loadWebSource, writeWebSource } from "../../src/source-part";
import {
  blitzPresent,
  layerText,
  primeBlitz,
  requireBlitz,
} from "../conformance/blitz";
import { openBehind, openHost } from "../conformance/host";
import { W1_EMPTY_PAGE } from "../fixtures/corpus";
import { drive, mount } from "./harness";

requireBlitz("web source panel — drafts");

const PANEL = "media.paged.web.panel.source";
const A_SAVED = "<h1>Spring catalogue</h1><p>Twelve titles.</p>";
const A_DRAFT = "<h1>Summer catalogue</h1><p>Twelve titles.</p>";
const B_SAVED = "<h1>Price list</h1>";

type Reply = { kind: string; payload?: { fontFallbacks?: string[] } };
interface Wire {
  send(m: unknown): Promise<Reply>;
  mutate(m: { op?: string }): Promise<unknown>;
}

let h: HeadlessHost;
let host: BundleHost;
/** The layer the canvas draws per frame id, from the engine's scene lane. */
let layers: Map<string, SceneLayer>;
/** While set, the engine refuses the source write (a full disk, say). */
let refuseSave: string | null;

/** The canvas's scene channel, wired to the engine (its reply names the
 *  faces drawn in the default font), recording what each frame shows. */
function wireScene(): void {
  const editor = h.host.editor as unknown as {
    client: Wire;
    sceneLayers?: unknown;
  };
  const client = editor.client;
  editor.sceneLayers = {
    async submit(elementId: string, layer: SceneLayer, caller?: string) {
      const reply = await client.send({
        kind: "submitSceneLayer",
        payload: caller ? { elementId, layer, caller } : { elementId, layer },
      });
      layers.set(elementId, layer);
      return { fontFallbacks: reply.payload?.fontFallbacks ?? [] };
    },
    async clear(elementId: string) {
      await client.send({ kind: "clearSceneLayer", payload: { elementId } });
      layers.delete(elementId);
    },
  };
  const mutate = client.mutate.bind(client);
  client.mutate = async (m) => {
    if (refuseSave !== null && m.op === "setPluginMetadata")
      throw new Error(refuseSave);
    return mutate(m);
  };
}

async function webFrame(html: string, top: number): Promise<ElementId> {
  const out = await host.document.mutate({
    op: "insertFrame",
    args: { pageId: W1_EMPTY_PAGE.pageId, bounds: [top, 60, top + 140, 320] },
  } as never);
  if (!out.applied || !out.createdId) throw new Error("no frame created");
  const id = out.createdId as ElementId;
  const source: WebFrameSource = { ...DEFAULT_SOURCE, html };
  const w = await writeWebSource(host, id, source);
  if (!w.applied) throw new Error(`not written: ${w.reason}`);
  return id;
}

const idOf = (id: ElementId) => (id as { id: string }).id;
const idle = () => autoRendererFor(host)!.idle();
const q = <T extends HTMLElement = HTMLElement>(
  root: HTMLElement,
  sel: string,
) => root.querySelector<T>(sel);

beforeEach(async () => {
  layers = new Map();
  refuseSave = null;
  h = await openHost();
  await h.load(W1_EMPTY_PAGE.bytes());
  wireScene();
  await primeBlitz(h.host as unknown as BundleHost);
  h.loadBundle(webBundle);
  host = h.host as unknown as BundleHost;
  await idle();
}, 60_000);

afterEach(() => {
  cleanup();
  h.dispose();
});

describe.skipIf(!blitzPresent)("the Web source panel's drafts", () => {
  it("DL-27.01 — a heading edited in frame A survives a visit to frame B and a failed save; the canvas keeps A's saved text", async () => {
    const a = await webFrame(A_SAVED, 40);
    const b = await webFrame(B_SAVED, 220);
    await idle();
    expect(layerText(layers.get(idOf(a)))).toContain("Spring catalogue");

    await drive(() => host.selection.set([a]));
    const view = mount(h.panelsContributed().find((p) => p.id === PANEL)!);
    const html = () =>
      q<HTMLTextAreaElement>(
        view.container,
        '[data-web-editor-fallback="html"]',
      );
    await waitFor(() => expect(html()?.value).toBe(A_SAVED));
    // The header names the frame by its heading and its page.
    expect(q(view.container, "[data-web-frame-name]")!.textContent).toBe(
      "Spring catalogue",
    );
    await waitFor(() =>
      expect(q(view.container, "[data-web-frame-page]")).not.toBeNull(),
    );
    expect(
      q(view.container, "[data-web-draft-state]")!.dataset.webDraftState,
    ).toBe("saved");

    // 1. Change the heading in frame A: a draft, previewed as one.
    await drive(() =>
      fireEvent.change(html()!, { target: { value: A_DRAFT } }),
    );
    await waitFor(() =>
      expect(
        q(view.container, "[data-web-draft-state]")!.dataset.webDraftState,
      ).toBe("draft"),
    );
    expect(
      q(view.container, '[data-web-preview-kind="browser"]')!.textContent,
    ).toBe("Browser preview of draft");

    // 2. Inspect frame B: its own saved source, no draft.
    await drive(() => host.selection.set([b]));
    await waitFor(() => expect(html()?.value).toBe(B_SAVED));
    expect(q(view.container, "[data-web-dirty]")!.dataset.webDirty).toBe(
      "false",
    );
    expect(q(view.container, "[data-web-frame-name]")!.textContent).toBe(
      "Price list",
    );

    // 3. Return to frame A: the draft is still there.
    await drive(() => host.selection.set([a]));
    await waitFor(() => expect(html()?.value).toBe(A_DRAFT));
    expect(q(view.container, "[data-web-dirty]")!.dataset.webDirty).toBe(
      "true",
    );

    // 4. The save fails: the reason shows, the draft stays, and neither the
    //    document nor the canvas moves off the saved text.
    refuseSave = "the disk is full";
    await drive(() => fireEvent.click(q(view.container, "[data-web-commit]")!));
    await waitFor(() =>
      expect(q(view.container, "[data-web-save-error]")?.textContent).toContain(
        "the disk is full",
      ),
    );
    await drive(idle);
    expect(html()!.value).toBe(A_DRAFT);
    expect(
      q(view.container, "[data-web-draft-state]")!.dataset.webDraftState,
    ).toBe("draft");
    expect((await loadWebSource(host, a))?.html).toBe(A_SAVED);
    expect(layerText(layers.get(idOf(a)))).toContain("Spring catalogue");
    expect(layerText(layers.get(idOf(a)))).not.toContain("Summer");
    expect(q(view.container, "[data-web-show-rendering]")).toBeNull();
  });

  it("a draft is its document's: a copy with the same frame ids shows and saves its own", async () => {
    const a = h.documents.activeId()!;
    const b = await openBehind(h, W1_EMPTY_PAGE.bytes());
    const inB = host.forDocument(b)!;
    const frame = await webFrame(A_SAVED, 40);
    await h.documents.show(b);
    expect(await webFrame(B_SAVED, 40)).toEqual(frame);
    await h.documents.show(a);
    await drive(idle);

    await drive(() => host.selection.set([frame]));
    const view = mount(h.panelsContributed().find((p) => p.id === PANEL)!);
    const html = () =>
      q<HTMLTextAreaElement>(
        view.container,
        '[data-web-editor-fallback="html"]',
      );
    const state = () =>
      q(view.container, "[data-web-draft-state]")!.dataset.webDraftState;
    await waitFor(() => expect(html()?.value).toBe(A_SAVED));
    await drive(() =>
      fireEvent.change(html()!, { target: { value: A_DRAFT } }),
    );
    await waitFor(() => expect(state()).toBe("draft"));

    // The copy: the same frame, its own source, no draft.
    await drive(async () => {
      await h.documents.show(b);
      host.selection.set([frame]);
    });
    await waitFor(() => expect(html()?.value).toBe(B_SAVED));
    expect(state()).toBe("saved");

    // Back: the draft is kept. Its save lands here although the copy comes
    // on screen while it is on its way.
    await drive(async () => {
      await h.documents.show(a);
      host.selection.set([frame]);
    });
    await waitFor(() => expect(html()?.value).toBe(A_DRAFT));
    const inA = host.forDocument(a)!;
    await drive(async () => {
      fireEvent.click(q(view.container, "[data-web-commit]")!);
      await h.documents.show(b);
      host.selection.set([frame]);
    });
    await waitFor(async () =>
      expect((await loadWebSource(inA, frame))?.html).toBe(A_DRAFT),
    );
    expect((await loadWebSource(inB, frame))?.html).toBe(B_SAVED);
    await waitFor(() => expect(html()?.value).toBe(B_SAVED));
    expect(state()).toBe("saved");
  });

  it("a save that goes through offers the publication result in Check: its overflow and its fonts", async () => {
    const a = await webFrame(A_SAVED, 40);
    await drive(idle);
    await drive(() => host.selection.set([a]));
    const view = mount(h.panelsContributed().find((p) => p.id === PANEL)!);
    const html = () =>
      q<HTMLTextAreaElement>(
        view.container,
        '[data-web-editor-fallback="html"]',
      );
    await waitFor(() => expect(html()?.value).toBe(A_SAVED));
    await drive(() =>
      fireEvent.change(html()!, { target: { value: A_DRAFT } }),
    );
    await drive(() => fireEvent.click(q(view.container, "[data-web-commit]")!));
    await waitFor(() =>
      expect(q(view.container, "[data-web-dirty]")!.dataset.webDirty).toBe(
        "false",
      ),
    );
    await drive(idle);
    expect(layerText(layers.get(idOf(a)))).toContain("Summer catalogue");

    const check = q(view.container, '[data-web-tab-panel="check"]')!;
    expect(check.hidden).toBe(true);
    await drive(() =>
      fireEvent.click(q(view.container, "[data-web-show-rendering]")!),
    );
    expect(
      q(view.container, '[data-web-tab="check"]')!.getAttribute(
        "aria-selected",
      ),
    ).toBe("true");
    expect(check.hidden).toBe(false);
    await waitFor(() =>
      expect(
        q(check, "[data-web-publication-overflow]")?.dataset
          .webPublicationOverflow,
      ).toBe("fits"),
    );
    expect(
      q(check, "[data-web-publication-fonts]")!.dataset.webPublicationFonts,
    ).not.toBe("unreported");
    expect(q(check, '[data-web-preview-kind="browser"]')!.textContent).toBe(
      "Browser preview of saved version",
    );
  });
});
