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

// The web frame's control bar (Direct Layout 09.69, web ADR 417), RENDERED
// (happy-dom) against the real engine and the real Blitz renderer: the
// controls the bundle contributes for its frame context, drawn as the host
// draws a custom control, beside the Web source panel. A heading changed in
// the draft shows as an unsaved draft on the bar; Back to frame leaves
// without saving (the document and the canvas keep the saved heading), and
// opening the frame again brings the draft back. Save to document on the
// bar is the panel's own save.

import { afterEach, describe, expect, it } from "bun:test";
import { fileURLToPath } from "node:url";

import type {
  BundleHost,
  ControlContribution,
  EditContextContribution,
  ElementId,
} from "@paged-media/plugin-api";
import {
  createHeadlessHost,
  mapBacking,
  silentConsole,
  type HeadlessHost,
  type ShellBackend,
} from "@paged-media/plugin-sdk";
import {
  act,
  cleanup,
  fireEvent,
  render,
  waitFor,
} from "@testing-library/react";
import { DEFAULT_SOURCE, type WebFrameSource } from "@paged-media/web-model";

import { webBundle } from "../../src";
import { autoRendererFor } from "../../src/auto-render";
import { loadWebSource, writeWebSource } from "../../src/source-part";
import {
  blitzPresent,
  layerText,
  primeBlitz,
  recordScene,
  requireBlitz,
  type SceneRecord,
} from "../conformance/blitz";
import { W1_EMPTY_PAGE, W2_FONTS, type WebFixture } from "../fixtures/corpus";
import { drive, mount } from "./harness";

requireBlitz("web frame bar");

const PANEL = "media.paged.web.panel.source";
const NS = "media.paged.web.bar";
const SAVED = "<h1>Spring catalogue</h1><p>Twelve titles.</p>";
const DRAFT = "<h1>Summer catalogue</h1><p>Twelve titles.</p>";
const ENGINE_ANCHOR = fileURLToPath(
  new URL("../conformance/", import.meta.url),
);

let h: HeadlessHost;
let host: BundleHost;
let scene: SceneRecord;
/** Every exit the bar asked of the shell. */
let exits: { type: string; commit: boolean }[];
/** Document changes, by kind. */
let changes: string[];

/** The shell leaves the active context as the editor does: the context's
 *  own commit, then its exit hook. */
function shellBackend(): ShellBackend {
  return {
    openPanel: () => {},
    closePanel: () => {},
    pickFile: async () => [],
    exitEditContext: async (type: string, o: { commit: boolean }) => {
      if (type !== "webFrame" || !entered) return false;
      exits.push({ type, commit: o.commit });
      const ctx = webFrameContext();
      if (o.commit) ctx.onCommit?.();
      ctx.onExit?.(entered);
      entered = null;
      return true;
    },
  } as unknown as ShellBackend;
}

let entered: { type: string; id: ElementId } | null = null;

const webFrameContext = () =>
  h
    .editContextsContributed()
    .find((c: EditContextContribution) => c.type === "webFrame")!;

/** Double-click the frame, as far as the bundle sees it. */
function enter(id: ElementId) {
  entered = { type: "webFrame", id };
  expect(h.enterEditContext(entered)).toBe(true);
}

/** The bar's control `id`, rendered as the host draws a custom control. */
function control(id: string) {
  const c = h
    .controlsContributed()
    .find((x: ControlContribution) => x.id === `${NS}.${id}`);
  if (!c?.render) throw new Error(`no control ${id}`);
  const Render = c.render;
  return render(<Render context="webFrame" placement="bar" compact={false} />);
}

async function webFrame(html: string, css = ""): Promise<ElementId> {
  const out = await host.document.mutate({
    op: "insertFrame",
    args: { pageId: W1_EMPTY_PAGE.pageId, bounds: [40, 60, 180, 320] },
  } as never);
  if (!out.applied || !out.createdId) throw new Error("no frame created");
  const id = out.createdId as ElementId;
  const source: WebFrameSource = { ...DEFAULT_SOURCE, html, css };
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

/** The bundle on a headless host with a shell, `fixture` open. */
async function start(fixture: WebFixture = W1_EMPTY_PAGE): Promise<void> {
  exits = [];
  changes = [];
  entered = null;
  h = await createHeadlessHost({
    resolveFrom: ENGINE_ANCHOR,
    console: silentConsole,
    storage: mapBacking(),
    shell: shellBackend(),
  });
  await h.load(fixture.bytes());
  scene = recordScene(h);
  await primeBlitz(h.host as unknown as BundleHost);
  h.loadBundle(webBundle);
  host = h.host as unknown as BundleHost;
  host.document.onDidChange((e) => void changes.push(e.kind));
  await idle();
}

afterEach(() => {
  cleanup();
  h?.dispose();
});

describe.skipIf(!blitzPresent)("the web frame's control bar (09.69)", () => {
  it("is contributed for the web frame's context, in its groups", async () => {
    await start();
    expect(h.controlGroupsContributed().map((g) => g.id)).toEqual([
      `${NS}.draft`,
      `${NS}.fonts`,
      `${NS}.frame`,
    ]);
    expect(h.controlsContributed().map((c) => c.id)).toEqual([
      `${NS}.draft.state`,
      `${NS}.draft.save`,
      `${NS}.fonts.missing`,
      `${NS}.frame.back`,
    ]);
    for (const c of h.controlsContributed())
      expect(c.contexts).toEqual(["webFrame"]);
  });

  it("DL-09.69 — change the heading in the draft and go back to the frame without saving: the publication keeps its rendering and reopening restores the draft", async () => {
    await start();
    const a = await webFrame(SAVED);
    await drive(idle);
    expect(layerText(scene.layers.get(idOf(a)))).toContain("Spring catalogue");

    // Double-click the frame: it is selected, its context entered, the
    // Web source panel shows its source.
    await drive(() => host.selection.set([a]));
    await drive(() => enter(a));
    const panel = mount(h.panelsContributed().find((p) => p.id === PANEL)!);
    const html = () =>
      q<HTMLTextAreaElement>(
        panel.container,
        '[data-web-editor-fallback="html"]',
      );
    await waitFor(() => expect(html()?.value).toBe(SAVED));
    const state = control("draft.state");
    const back = control("frame.back");
    const stateOf = () =>
      q(state.container, "[data-web-bar-state]")!.dataset.webBarState;
    await waitFor(() => expect(stateOf()).toBe("saved"));
    expect(q(back.container, "[data-web-bar-draft-kept]")).toBeNull();

    // Change the heading in the draft: the bar says it is unsaved, and Back
    // to frame says the draft is kept.
    await drive(() => fireEvent.change(html()!, { target: { value: DRAFT } }));
    await waitFor(() => expect(stateOf()).toBe("draft"));
    expect(q(state.container, "[data-web-bar-state]")!.textContent).toBe(
      "Unsaved draft",
    );
    expect(q(back.container, "[data-web-bar-draft-kept]")!.textContent).toBe(
      "Draft kept",
    );
    const button = q<HTMLButtonElement>(back.container, "[data-web-bar-back]")!;
    expect(button.title).toContain("without saving");

    // Back to frame: the context is left, nothing is written.
    changes.length = 0;
    await drive(() => fireEvent.click(button));
    await drive(idle);
    expect(exits).toEqual([{ type: "webFrame", commit: true }]);
    expect(changes).toEqual([]);
    expect((await loadWebSource(host, a))?.html).toBe(SAVED);
    expect(layerText(scene.layers.get(idOf(a)))).toContain("Spring catalogue");
    expect(layerText(scene.layers.get(idOf(a)))).not.toContain("Summer");

    // Reopen the frame: the draft is back, still unsaved, in the panel and
    // on the bar.
    panel.unmount();
    await drive(() => host.selection.set([]));
    await drive(() => host.selection.set([a]));
    await drive(() => enter(a));
    const again = mount(h.panelsContributed().find((p) => p.id === PANEL)!);
    await waitFor(() =>
      expect(
        q<HTMLTextAreaElement>(
          again.container,
          '[data-web-editor-fallback="html"]',
        )?.value,
      ).toBe(DRAFT),
    );
    expect(q(again.container, "[data-web-dirty]")!.dataset.webDirty).toBe(
      "true",
    );
    await waitFor(() => expect(stateOf()).toBe("draft"));
    expect((await loadWebSource(host, a))?.html).toBe(SAVED);
  });

  it("Save to document on the bar is the panel's save: one write, the draft is the saved source", async () => {
    await start();
    const a = await webFrame(SAVED);
    await drive(idle);
    await drive(() => host.selection.set([a]));
    await drive(() => enter(a));
    const panel = mount(h.panelsContributed().find((p) => p.id === PANEL)!);
    const html = () =>
      q<HTMLTextAreaElement>(
        panel.container,
        '[data-web-editor-fallback="html"]',
      );
    await waitFor(() => expect(html()?.value).toBe(SAVED));
    const state = control("draft.state");
    const save = control("draft.save");
    const saveButton = () =>
      q<HTMLButtonElement>(save.container, "[data-web-bar-save]")!;
    await waitFor(() =>
      expect(
        q(state.container, "[data-web-bar-state]")!.dataset.webBarState,
      ).toBe("saved"),
    );
    expect(saveButton().disabled).toBe(true);

    await drive(() => fireEvent.change(html()!, { target: { value: DRAFT } }));
    await waitFor(() => expect(saveButton().disabled).toBe(false));
    changes.length = 0;
    await drive(() => fireEvent.click(saveButton()));
    await waitFor(() =>
      expect(q(panel.container, "[data-web-dirty]")!.dataset.webDirty).toBe(
        "false",
      ),
    );
    await drive(idle);
    expect(changes.filter((k) => k === "mutationApplied")).toHaveLength(1);
    expect((await loadWebSource(host, a))?.html).toBe(DRAFT);
    await waitFor(() =>
      expect(
        q(state.container, "[data-web-bar-state]")!.dataset.webBarState,
      ).toBe("saved"),
    );
    expect(layerText(scene.layers.get(idOf(a)))).toContain("Summer catalogue");
    // The panel offers the publication rendering, as after its own save.
    expect(q(panel.container, "[data-web-show-rendering]")).not.toBeNull();
  });

  it("warns when the previewed source uses a font the document does not have", async () => {
    await start(W2_FONTS);
    const fonts = await host.document.collection<{ family?: string }>("fonts");
    const known = fonts.map((f) => f.family).find((f) => !!f);
    expect(known).toBeDefined();
    const a = await webFrame(
      SAVED,
      `h1 { font-family: "${known}"; } p { font-family: "Nowhere Grotesk"; }`,
    );
    await drive(idle);
    await drive(() => host.selection.set([a]));
    await drive(() => enter(a));
    const fontsControl = control("fonts.missing");
    await waitFor(() =>
      expect(
        q(fontsControl.container, "[data-web-bar-fonts]")!.dataset.webBarFonts,
      ).toBe("missing"),
    );
    const warning = q(fontsControl.container, "[data-web-bar-fonts]")!;
    expect(warning.dataset.webBarMissing).toBe("Nowhere Grotesk");
    expect(warning.textContent).toBe("⚠ 1 font missing");
    expect(warning.title).toContain("Nowhere Grotesk");
    // Leaving the frame clears it.
    await act(async () => {
      await host.shell.exitEditContext({ commit: true });
    });
    await waitFor(() =>
      expect(
        q(fontsControl.container, "[data-web-bar-fonts]")!.dataset.webBarFonts,
      ).toBe("ok"),
    );
  });
});
