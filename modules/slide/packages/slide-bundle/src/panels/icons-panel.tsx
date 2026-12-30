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

// The Icons panel (Insert ▸ Icons, slide ADR 723): the bundled icons
// (icons.ts) and an SVG from a file. A click puts the icon on the active
// slide, centred, as an SVG picture, and selects it.
//
// Direct Layout 28.08: a search finds an icon by its name or by what it
// means, and the gallery is one keyboard stop whose arrow keys move a
// cursor; the icon under the cursor is said by name (and by the word that
// found it), and Enter inserts it once. Place at chooses the target: the
// center of the slide or of the selection. A file picker that closes
// without a file leaves the query and the target as they were and gives
// the focus back to the icon the cursor was on.

import { documentStays, hostHere } from "@paged-media/helpers";
import type { BundleHost, PanelProps } from "@paged-media/plugin-api";
import { subscribeOf, useLive } from "@paged-media/react-live";
import { useStrings } from "@paged-media/strings";
import * as React from "react";

import { boxOf, union } from "../anim/shapes.js";
import { ICONS, iconBytes, iconMatch } from "../icons.js";
import { ICONS_MSG } from "../messages.js";
import { itemOf, pictureHead, type DeckModel } from "../model.js";
import type { SlidesStore } from "../slides-model.js";

type Target = "slide" | "selection";

/** Icons per gallery row, for Up and Down. */
const ROW = 6;

export function makeIconsPanel(
  host: BundleHost,
  store: SlidesStore,
  model: DeckModel,
  fromFile: (at?: readonly [number, number]) => Promise<unknown>,
): React.ComponentType<PanelProps> {
  const Component: React.FC<PanelProps> = () => {
    const { t } = useStrings();
    const slides = useLive(store, subscribeOf);
    const [query, setQuery] = React.useState("");
    const [cursor, setCursor] = React.useState<string | null>(null);
    const [target, setTarget] = React.useState<Target>("slide");
    const [said, setSaid] = React.useState("");
    const gallery = React.useRef<HTMLDivElement | null>(null);
    const Select = host.widgets.Select;
    const slide = slides.activeSlide();
    if (!slide) {
      return (
        <div className="pg-panel-body pg-panel-note" data-icons-panel="empty">
          {t(ICONS_MSG.empty)}
        </div>
      );
    }
    const [w, h] = slide.sizePt ?? [960, 540];
    const shown = ICONS.flatMap((icon) => {
      const by = iconMatch(icon, query);
      return by === null ? [] : [{ icon, by }];
    });
    const current =
      shown.find((x) => x.icon.name === cursor) ?? shown[0] ?? null;
    /** Where the next icon is centred: the slide's center, or the
     *  selection's on this slide (the slide's when nothing is). */
    const placeAt = async (): Promise<[number, number]> => {
      const ids = target === "selection" ? host.selection.get() : [];
      if (ids.length > 0) {
        const rows = (await host.document.elementGeometry([...ids])).filter(
          (g) => g.pageId === slide.pageId,
        );
        if (rows.length > 0) {
          const b = union(rows.map((g) => boxOf(g)));
          return [b.x + b.w / 2, b.y + b.h / 2];
        }
      }
      if (target === "selection") setSaid(t(ICONS_MSG.noSelection));
      return [w / 2, h / 2];
    };
    const insert = async (name: string) => {
      const bytes = iconBytes(name);
      if (!bytes) return;
      const here = hostHere(host);
      const stays = documentStays(host);
      const center = await placeAt();
      const made = await model.attempt<{ picture: string }>(
        "insertIcon",
        {
          slide: slide.pageId,
          x: center[0],
          y: center[1],
          head: pictureHead(bytes),
        },
        here,
        bytes,
      );
      if (!made || !stays()) return;
      setSaid(t(ICONS_MSG.inserted, { name }));
      await host.selection.set([itemOf(made.picture)]);
    };
    const button = (name: string | undefined) =>
      [
        ...(gallery.current?.querySelectorAll<HTMLButtonElement>(
          "[data-icon]",
        ) ?? []),
      ].find((b) => b.dataset.icon === name) ?? null;
    const onKey = (e: React.KeyboardEvent) => {
      if (!current) return;
      if (e.key === "Enter" || e.key === " ") {
        // The key, not the click the browser would make of it: one insert.
        e.preventDefault();
        void insert(current.icon.name);
        return;
      }
      const at = shown.indexOf(current);
      const to =
        e.key === "ArrowRight"
          ? at + 1
          : e.key === "ArrowLeft"
            ? at - 1
            : e.key === "ArrowDown"
              ? at + ROW
              : e.key === "ArrowUp"
                ? at - ROW
                : e.key === "Home"
                  ? 0
                  : e.key === "End"
                    ? shown.length - 1
                    : null;
      if (to === null) return;
      e.preventDefault();
      const next = shown[Math.max(0, Math.min(shown.length - 1, to))]!;
      setCursor(next.icon.name);
      button(next.icon.name)?.focus();
    };
    const pickFile = async () => {
      const back = current?.icon.name;
      const placed = await fromFile(await placeAt());
      // Closed without a file: the cursor's icon has the focus again.
      if (!placed) button(back)?.focus();
    };
    return (
      <div data-icons-panel="" className="pg-panel-body">
        <input
          type="search"
          data-icons-search=""
          aria-label={t(ICONS_MSG.find)}
          placeholder={t(ICONS_MSG.find)}
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          className="pg-input"
          style={{ width: "100%", marginBottom: 6 }}
        />
        <div
          ref={gallery}
          role="group"
          aria-label={t(ICONS_MSG.title)}
          onKeyDown={onKey}
          style={{ display: "flex", flexWrap: "wrap", gap: 4 }}
        >
          {shown.map(({ icon }) => (
            <button
              key={icon.name}
              type="button"
              data-icon={icon.name}
              title={icon.name}
              aria-label={t(ICONS_MSG.insert, { name: icon.name })}
              tabIndex={icon === current?.icon ? 0 : -1}
              onFocus={() => setCursor(icon.name)}
              onClick={() => void insert(icon.name)}
              className="pg-outline-button pg-square-button"
            >
              {/* The icon's shape in the button's own colour. */}
              <span
                aria-hidden="true"
                style={{
                  width: 22,
                  height: 22,
                  background: "currentColor",
                  mask: `url("data:image/svg+xml,${encodeURIComponent(icon.svg)}") center / contain no-repeat`,
                }}
              />
            </button>
          ))}
        </div>
        {shown.length === 0 ? (
          <div
            data-icons-none=""
            style={{ fontSize: "var(--dock-text-2, 13px)", opacity: 0.7 }}
          >
            {t(ICONS_MSG.noMatch, { query: query.trim() })}
          </div>
        ) : null}
        <div
          data-icons-focused=""
          aria-live="polite"
          style={{
            fontSize: "var(--dock-text, 14px)",
            margin: "6px 0",
            minHeight: 16,
          }}
        >
          {current ? (
            <>
              <strong>{current.icon.name}</strong>
              {current.by
                ? ` · ${t(ICONS_MSG.foundBy, { word: current.by })}`
                : ""}
            </>
          ) : null}
        </div>
        <label className="pg-field">
          <span className="pg-field-name">{t(ICONS_MSG.placeAt)}</span>
          <span data-icons-target={target}>
            <Select
              value={target}
              ariaLabel={t(ICONS_MSG.placeAt)}
              options={[
                { value: "slide", label: t(ICONS_MSG.slideCenter) },
                { value: "selection", label: t(ICONS_MSG.selectionCenter) },
              ]}
              onChange={(v) => setTarget(v === "selection" ? v : "slide")}
            />
          </span>
        </label>
        <button
          type="button"
          data-icons-from-file=""
          onClick={() => void pickFile()}
          style={{ marginTop: 8 }}
        >
          {t(ICONS_MSG.fromFile)}
        </button>
        <div
          role="status"
          data-icons-status=""
          style={{ fontSize: "var(--dock-text-2, 13px)" }}
        >
          {said}
        </div>
        <p
          style={{
            fontSize: "var(--dock-text-2, 13px)",
            opacity: 0.6,
            margin: "6px 0 0",
          }}
        >
          {t(ICONS_MSG.licence)}
        </p>
      </div>
    );
  };
  return Component;
}
