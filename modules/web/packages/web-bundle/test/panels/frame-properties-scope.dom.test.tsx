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

// Direct Layout 27.02 — the Web frame properties panel names how far each
// edit reaches, and a stale source draft is reconciled before it is saved:
// the Properties panel (schema, through the test renderer) and the Web
// source panel (React) on one host, RENDERED (happy-dom) against the real
// engine and the real Blitz renderer. Two frames carry the same fold guide,
// "issue {{doc.issue}}" and a local `--fold-gap`.

import { afterEach, beforeEach, describe, expect, it } from "bun:test";

import type { BundleHost, ElementId } from "@paged-media/plugin-api";
import type { HeadlessHost } from "@paged-media/plugin-sdk";
import { cleanup, fireEvent, waitFor } from "@testing-library/react";
import { covers } from "@paged-media/test-kit";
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
import { openHost } from "../conformance/host";
import { W1_EMPTY_PAGE } from "../fixtures/corpus";
import { drive, mount, mountSchema, type WebHarness } from "./harness";

requireBlitz("web frame properties — scopes and a stale draft");

const PROPERTIES = "media.paged.web.panel.properties";
const SOURCE = "media.paged.web.panel.source";
const ISSUE = "plugin:media.paged.web/templateVar/doc.issue";
const HTML = "<h1>Fold guide · issue {{doc.issue}}</h1><p>Crease once.</p>";
const CSS = ":root { --fold-gap: 8px; }\nh1 { margin: 0 0 var(--fold-gap); }";

let h: HeadlessHost;
let host: BundleHost;
let w: WebHarness;
/** The layer the canvas draws per frame id, from the engine's scene lane. */
let layers: Map<string, SceneLayer>;

/** The canvas's scene channel, wired to the engine, recording what each
 *  frame shows. */
function wireScene(): void {
  const editor = h.host.editor as unknown as {
    client: {
      send(m: unknown): Promise<{ payload?: { fontFallbacks?: string[] } }>;
    };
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
}

async function webFrame(top: number): Promise<ElementId> {
  const out = await host.document.mutate({
    op: "insertFrame",
    args: { pageId: W1_EMPTY_PAGE.pageId, bounds: [top, 60, top + 140, 320] },
  } as never);
  if (!out.applied || !out.createdId) throw new Error("no frame created");
  const id = out.createdId as ElementId;
  const source: WebFrameSource = { ...DEFAULT_SOURCE, html: HTML, css: CSS };
  const r = await writeWebSource(host, id, source);
  if (!r.applied) throw new Error(`not written: ${r.reason}`);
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
  h = await openHost();
  await h.load(W1_EMPTY_PAGE.bytes());
  wireScene();
  await primeBlitz(h.host as unknown as BundleHost);
  h.loadBundle(webBundle);
  host = h.host as unknown as BundleHost;
  w = {
    h,
    host,
    panel: (id) => h.panelsContributed().find((p) => p.id === id)!,
    schemaPanel: (id) => h.schemaPanelsContributed().find((p) => p.id === id)!,
  };
  await idle();
}, 60_000);

afterEach(() => {
  cleanup();
  h.dispose();
});

describe.skipIf(!blitzPresent)(
  "the Web frame properties panel's scopes",
  () => {
    it("DL-27.02 — two frames keep distinct local gaps, the shared issue number changes both, and a stale draft's conflicting overflow is asked about before it is saved", async () => {
      covers("panel:media.paged.web.panel.properties");
      covers("command:media.paged.web.command.openWebSource");
      const a = await webFrame(40);
      const b = await webFrame(220);
      expect((await host.objects.set(ISSUE, "value", "7")).applied).toBe(true);
      await drive(idle);
      expect(layerText(layers.get(idOf(a)))).toContain("issue 7");
      expect(layerText(layers.get(idOf(b)))).toContain("issue 7");

      const props = mountSchema(w, PROPERTIES).container;
      const section = (title: string) => q(props, `[data-section="${title}"]`)!;
      // Each section says how far its edits reach.
      expect(
        q(section("Rendering"), "[data-section-detail]")!.textContent,
      ).toBe("This frame");
      expect(
        q(section("CSS variables"), "[data-section-detail]")!.textContent,
      ).toBe("This frame");
      expect(
        q(section("Document values"), "[data-section-detail]")!.textContent,
      ).toBe("Entire document");
      // The media option is a class on the frame, not a browser media type.
      expect(section("Rendering").textContent).toContain(
        "This class styles the frame. Browser media queries still use screen.",
      );

      // The frame's local gap, through its CSS variables.
      const setGap = async (frame: ElementId, gap: string) => {
        await drive(() => host.selection.set([frame]));
        const item = await waitFor(() => {
          const el = q<HTMLButtonElement>(
            props,
            '[data-list="web.properties.cssVars"] [data-list-item]',
          );
          expect(el?.dataset.listItem).toBe(
            `plugin:media.paged.web/cssVar/${idOf(frame)}/--fold-gap`,
          );
          return el!;
        });
        await drive(() => fireEvent.click(item));
        const value = await waitFor(() => {
          const el = [
            ...props.querySelectorAll<HTMLInputElement>('[data-path="value"]'),
          ].find((e) => e.dataset.target === item.dataset.listItem);
          expect(el).toBeDefined();
          return el!;
        });
        await drive(() => fireEvent.change(value, { target: { value: gap } }));
        await drive(() => fireEvent.blur(value));
        // The write goes through the engine: on a loaded runner it takes
        // longer than the default second.
        await waitFor(
          async () =>
            expect((await loadWebSource(host, frame))?.css).toContain(
              `--fold-gap: ${gap}`,
            ),
          { timeout: 10_000 },
        );
      };

      // 1. Frame A has an unsaved draft in Web source: Shrink to fit.
      await drive(() => host.selection.set([a]));
      const source = mount(w.panel(SOURCE)).container;
      await waitFor(() =>
        expect(q(source, "[data-web-draft-state]")?.dataset.webDraftState).toBe(
          "saved",
        ),
      );
      await drive(() => fireEvent.click(q(source, '[data-web-tab="layout"]')!));
      await drive(() =>
        fireEvent.change(q(source, "[data-web-overflow]")!, {
          target: { value: "shrink" },
        }),
      );
      expect(q(source, "[data-web-draft-state]")!.dataset.webDraftState).toBe(
        "draft",
      );

      // 2. Distinct local gaps: 12px in A, 16px in B. Meanwhile A's overflow
      //    is set to Grow frame in Properties, and the panel warns.
      await setGap(a, "12px");
      const overflow = () =>
        [
          ...props.querySelectorAll<HTMLInputElement>('[data-path="overflow"]'),
        ][0]!;
      await waitFor(() => expect(overflow().value).toBe("clip"));
      await drive(() =>
        fireEvent.change(overflow(), { target: { value: "grow" } }),
      );
      await drive(() => fireEvent.blur(overflow()));
      await waitFor(async () =>
        expect((await loadWebSource(host, a))?.options.overflow).toBe("grow"),
      );
      const warning = () =>
        [...props.querySelectorAll("[data-widget]")].find((e) =>
          e.textContent?.startsWith("The source draft uses"),
        );
      await waitFor(() =>
        expect(warning()?.textContent).toBe(
          "The source draft uses a different overflow setting. Review it before saving.",
        ),
      );
      expect(
        q(props, '[data-command="media.paged.web.command.openWebSource"]')!
          .textContent,
      ).toBe("Review draft");
      await setGap(b, "16px");
      // Frame B has no draft: no warning.
      await waitFor(() => expect(warning()).toBeUndefined());

      // 3. The shared issue number, set once, changes both frames.
      const issue = await waitFor(() => {
        const el = q<HTMLButtonElement>(
          props,
          `[data-list="web.properties.templateVars"] [data-list-item="${ISSUE}"]`,
        );
        expect(el).not.toBeNull();
        return el!;
      });
      await drive(() => fireEvent.click(issue));
      const issueValue = await waitFor(() => {
        const el = [
          ...props.querySelectorAll<HTMLInputElement>('[data-path="value"]'),
        ].find((e) => e.dataset.target === ISSUE);
        expect(el?.value).toBe("7");
        return el!;
      });
      await drive(() =>
        fireEvent.change(issueValue, { target: { value: "8" } }),
      );
      await drive(() => fireEvent.blur(issueValue));
      await waitFor(async () => {
        await idle();
        expect(layerText(layers.get(idOf(a)))).toContain("issue 8");
        expect(layerText(layers.get(idOf(b)))).toContain("issue 8");
      });

      // 4. Back on frame A, Review draft opens Web source at Layout with
      //    the conflict asked about: the draft's Shrink to fit or the frame's
      //    Grow frame. Nothing is written until one is chosen.
      await drive(() => host.selection.set([a]));
      await waitFor(() => expect(warning()).toBeDefined());
      await drive(() => fireEvent.click(q(source, '[data-web-tab="code"]')!));
      await drive(() =>
        fireEvent.click(
          q(props, '[data-command="media.paged.web.command.openWebSource"]')!,
        ),
      );
      await waitFor(() =>
        expect(q(source, "[data-web-draft-review-lead]")?.textContent).toBe(
          "The source draft uses a different overflow setting. Review it before saving.",
        ),
      );
      expect(
        q(source, '[data-web-tab="layout"]')!.getAttribute("aria-selected"),
      ).toBe("true");
      const conflict = q(source, '[data-web-draft-conflict="overflow"]')!;
      expect(
        [...conflict.querySelectorAll("label")].map((l) => l.textContent),
      ).toEqual(["Draft · Shrink to fit", "Frame · Grow frame"]);
      expect(
        q<HTMLButtonElement>(source, "[data-web-draft-review-save]")!.disabled,
      ).toBe(true);
      // Cancel keeps the draft and writes nothing; Save to document asks
      // again.
      await drive(() =>
        fireEvent.click(q(source, "[data-web-draft-review-cancel]")!),
      );
      expect(q(source, "[data-web-draft-review]")).toBeNull();
      expect(q(source, "[data-web-draft-state]")!.dataset.webDraftState).toBe(
        "draft",
      );
      await drive(() => fireEvent.click(q(source, "[data-web-commit]")!));
      await waitFor(() =>
        expect(
          q(source, '[data-web-draft-conflict="overflow"]'),
        ).not.toBeNull(),
      );
      expect((await loadWebSource(host, a))?.options.overflow).toBe("grow");

      // 5. Keep the draft's Shrink to fit and save: both gaps survive.
      await drive(() =>
        fireEvent.click(
          q(
            source,
            '[data-web-draft-conflict="overflow"] [data-web-draft-choice="draft"]',
          )!,
        ),
      );
      await drive(() =>
        fireEvent.click(q(source, "[data-web-draft-review-save]")!),
      );
      await waitFor(() =>
        expect(q(source, "[data-web-draft-state]")!.dataset.webDraftState).toBe(
          "saved",
        ),
      );
      const savedA = (await loadWebSource(host, a))!;
      const savedB = (await loadWebSource(host, b))!;
      expect(savedA.options.overflow).toBe("shrink");
      expect(savedA.css).toContain("--fold-gap: 12px");
      expect(savedB.css).toContain("--fold-gap: 16px");
      expect(savedB.options.overflow).toBe("clip");
      await waitFor(() => expect(warning()).toBeUndefined());
      await drive(idle);
      expect(layerText(layers.get(idOf(a)))).toContain("issue 8");
    }, 60_000);
  },
);
