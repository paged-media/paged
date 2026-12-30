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

// The Shapes panel (Insert ▸ Shapes, slide ADR 717): every DrawingML preset
// by PowerPoint's categories, each drawn by the slide engine. A click (or
// Enter on the focused shape) puts the preset on the active slide, centred,
// as a live preset, and selects it; the typed command
// `media.paged.slide.insertShape` does the same for scripts and the CLI.
//
// Direct Layout 28.07: each preset has one plain-language name
// (shape-names.ts) for search, its tooltip and its accessible name, and the
// shape the keyboard is on is said below the gallery. Insert again and the
// next shape steps down and to the right of the last one on that slide, so
// both stay selectable; while a shape is focused or hovered, an outline on
// the slide previews where the next one lands. Width and height are typed
// in the host's numeric field.

import { documentStays } from "@paged-media/helpers";
import type {
  BundleHost,
  OverlayLayer,
  PanelProps,
} from "@paged-media/plugin-api";
import { subscribeOf, useLive } from "@paged-media/react-live";
import { useStrings } from "@paged-media/strings";
import * as React from "react";

import type { GalleryItem, SlideEngine } from "../engine.js";
import { SHAPES } from "../messages.js";
import { itemOf, type DeckModel } from "../model.js";
import {
  shapeFamily,
  shapeLooks,
  shapeMatches,
  shapeName,
  shortShapeName,
} from "../shape-names.js";
import { DEFAULT_SIZE } from "../shapes.js";
import type { SlidesStore } from "../slides-model.js";

/** The category headings, in PowerPoint's order. */
const CATEGORIES: readonly (keyof typeof SHAPES)[] = [
  "lines",
  "rectangles",
  "basicShapes",
  "blockArrows",
  "equation",
  "flowchart",
  "starsAndBanners",
  "callouts",
  "actionButtons",
];

/** How far each further insert steps from the last, pt (PowerPoint's
 *  quarter inch), and after how many it starts at the center again. */
export const CASCADE_STEP = 18;
const CASCADE_WRAP = 8;

/** Shapes per gallery row, for Up and Down. */
const ROW = 8;

/** The overlay layer of the placement preview. */
export const PLACEMENT_LAYER_ID = "media.paged.slide.overlay.shapePlacement";

export function makeShapesPanel(
  host: BundleHost,
  store: SlidesStore,
  engine: () => Promise<SlideEngine>,
  model: DeckModel,
): React.ComponentType<PanelProps> {
  let cached: GalleryItem[] | null = null;
  // Consecutive inserts by slide: each steps from the one before.
  const cascade = new Map<string, number>();
  host.document.onDidOpen(() => cascade.clear());
  // Where the next insert lands, on the slide (made on first use: a live
  // layer id may be asked for once).
  let preview: OverlayLayer | null = null;
  const placementLayer = () =>
    (preview ??= host.overlay.layer(PLACEMENT_LAYER_ID));
  /** The center of the next insert on `pageId`. */
  const nextCenter = (
    pageId: string,
    [w, h]: readonly [number, number],
  ): [number, number] => {
    const n = cascade.get(pageId) ?? 0;
    const step = (n % CASCADE_WRAP) * CASCADE_STEP;
    return [w / 2 + step, h / 2 + step];
  };
  const Component: React.FC<PanelProps> = () => {
    const { t } = useStrings();
    const slides = useLive(store, subscribeOf);
    const [items, setItems] = React.useState<GalleryItem[] | null>(cached);
    const [query, setQuery] = React.useState("");
    const [focused, setFocused] = React.useState<string | null>(null);
    const [size, setSize] = React.useState<[number, number]>([
      DEFAULT_SIZE[0],
      DEFAULT_SIZE[1],
    ]);
    const [said, setSaid] = React.useState("");
    const gallery = React.useRef<HTMLDivElement | null>(null);
    const NumericField = host.widgets.NumericField;
    React.useEffect(() => () => preview?.clear(), []);
    React.useEffect(() => {
      if (cached) return;
      let live = true;
      void engine().then((e) => {
        cached = e.gallery();
        if (live) setItems(cached);
      });
      return () => {
        live = false;
      };
    }, []);
    const slide = slides.activeSlide();
    if (!slide) {
      return (
        <div className="pg-panel-body pg-panel-note" data-shapes-panel="empty">
          {t(SHAPES.empty)}
        </div>
      );
    }
    const sizePt = slide.sizePt ?? [960, 540];
    const showPreview = () => {
      const [cx, cy] = nextCenter(slide.pageId, sizePt);
      const [w, h] = size;
      placementLayer().set([
        {
          pageId: slide.pageId,
          rect: [cy - h / 2, cx - w / 2, cy + h / 2, cx + w / 2],
        },
      ]);
    };
    const insert = async (prst: string) => {
      const stays = documentStays(host);
      const [x, y] = nextCenter(slide.pageId, sizePt);
      const [w, h] = size;
      const args = { prst, slide: slide.pageId, x, y, w, h };
      const made = await model.attempt<{ shape: string }>("insertShape", args);
      if (!made || !stays()) return;
      cascade.set(slide.pageId, (cascade.get(slide.pageId) ?? 0) + 1);
      setSaid(t(SHAPES.inserted, { name: shapeName(prst) }));
      showPreview();
      await host.selection.set([itemOf(made.shape)]);
    };
    const shown = (items ?? []).filter((i) => shapeMatches(i.prst, query));
    const buttons = () => [
      ...(gallery.current?.querySelectorAll<HTMLButtonElement>(
        "[data-shape]",
      ) ?? []),
    ];
    const onKey = (e: React.KeyboardEvent) => {
      const target = e.target as HTMLElement;
      const prst = target.dataset?.shape;
      if (!prst) return;
      if (e.key === "Enter" || e.key === " ") {
        // The key, not the click the browser would make of it: one insert.
        e.preventDefault();
        void insert(prst);
        return;
      }
      const delta =
        e.key === "ArrowRight"
          ? 1
          : e.key === "ArrowLeft"
            ? -1
            : e.key === "ArrowDown"
              ? ROW
              : e.key === "ArrowUp"
                ? -ROW
                : 0;
      if (delta === 0) return;
      e.preventDefault();
      const all = buttons();
      const at = all.indexOf(target as HTMLButtonElement);
      all[Math.max(0, Math.min(all.length - 1, at + delta))]?.focus();
    };
    const focusedFamily = focused ? shapeFamily(focused) : null;
    return (
      <div data-shapes-panel="" className="pg-panel-body">
        <input
          type="search"
          data-shapes-search=""
          aria-label={t(SHAPES.find)}
          placeholder={t(SHAPES.find)}
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          className="pg-input"
          style={{ width: "100%", marginBottom: 4 }}
        />
        <div
          ref={gallery}
          onKeyDown={onKey}
          onMouseLeave={() => {
            if (!gallery.current?.contains(document.activeElement))
              preview?.clear();
          }}
          onBlur={(e) => {
            if (!gallery.current?.contains(e.relatedTarget as Node | null))
              preview?.clear();
          }}
        >
          {CATEGORIES.map((c) => {
            const inCat = shown.filter((i) => i.category === c);
            if (inCat.length === 0) return null;
            return (
              <section key={c} data-shapes-category={c}>
                <h3
                  className="pg-panel-heading"
                  style={{ margin: "8px 0 4px" }}
                >
                  {t(SHAPES[c])}
                </h3>
                <div style={{ display: "flex", flexWrap: "wrap", gap: 2 }}>
                  {inCat.map((i) => (
                    <button
                      key={i.prst}
                      type="button"
                      data-shape={i.prst}
                      title={shapeName(i.prst)}
                      aria-label={shapeName(i.prst)}
                      onClick={() => void insert(i.prst)}
                      onFocus={() => {
                        setFocused(i.prst);
                        showPreview();
                      }}
                      onMouseEnter={showPreview}
                      className="pg-outline-button pg-square-button"
                    >
                      <svg
                        viewBox="-2 -2 44 34"
                        width="24"
                        height="20"
                        aria-hidden="true"
                      >
                        <path
                          d={i.path}
                          fill="none"
                          stroke="currentColor"
                          strokeWidth={1.5}
                          vectorEffect="non-scaling-stroke"
                        />
                      </svg>
                    </button>
                  ))}
                </div>
              </section>
            );
          })}
        </div>
        {items && shown.length === 0 ? (
          <div
            data-shapes-none=""
            style={{ fontSize: "var(--dock-text-2, 13px)", opacity: 0.7 }}
          >
            {t(SHAPES.noMatch, { query: query.trim() })}
          </div>
        ) : null}
        <div
          data-shapes-focused=""
          aria-live="polite"
          style={{
            fontSize: "var(--dock-text, 14px)",
            margin: "8px 0 0",
            minHeight: 16,
          }}
        >
          {focused ? (
            <>
              <strong>{shortShapeName(focused)}</strong>
              {[focusedFamily, ...shapeLooks(focused).slice(0, 1)]
                .filter((w) => w)
                .map((w) => ` · ${w}`)
                .join("")}
            </>
          ) : null}
        </div>
        <section data-shapes-placement="" style={{ marginTop: 8 }}>
          <h3 className="pg-panel-heading" style={{ margin: "8px 0 4px" }}>
            {t(SHAPES.placement)}
          </h3>
          <div style={{ fontSize: "var(--dock-text, 14px)" }}>
            {t(SHAPES.position)} · {t(SHAPES.center)}
          </div>
          <div style={{ display: "flex", gap: 8, margin: "4px 0" }}>
            <NumericField
              label={t(SHAPES.width)}
              ariaLabel={t(SHAPES.width)}
              value={size[0]}
              length
              min={1}
              onCommit={(v) => setSize(([, h]) => [v, h])}
            />
            <NumericField
              label={t(SHAPES.height)}
              ariaLabel={t(SHAPES.height)}
              value={size[1]}
              length
              min={1}
              onCommit={(v) => setSize(([w]) => [w, v])}
            />
          </div>
          <p
            style={{
              fontSize: "var(--dock-text-2, 13px)",
              opacity: 0.7,
              margin: 0,
            }}
          >
            {t(SHAPES.placementNote)}
          </p>
          <div
            role="status"
            data-shapes-status=""
            style={{ fontSize: "var(--dock-text-2, 13px)" }}
          >
            {said}
          </div>
        </section>
      </div>
    );
  };
  return Component;
}
