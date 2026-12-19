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

// Presentations ▸ Custom Shows… (slide ADR 720): the deck's custom shows,
// PowerPoint's Define Custom Show dialog as a panel. Each change is one
// undoable write of the deck's label.
//
// Direct Layout 28.09: choosing a show (the Show list, by keyboard too) is
// apart from playing it (Play show, at the foot). The playback order names
// each slide by its title and thumbnail beside its deck number, and a slide
// that plays twice is two occurrences, first and second visit, each moved
// or removed on its own (Remove from show takes one occurrence out; Delete
// show, outside the list, removes the show). A rename to a name another show
// has is refused in words, and Escape puts the saved name back.

import type { BundleHost, PanelProps } from "@paged-media/plugin-api";
import { color, FieldSelect } from "@paged-media/panel-kit";
import { subscribeOf, useLive } from "@paged-media/react-live";
import { useStrings } from "@paged-media/strings";
import * as React from "react";

import { liveShows, nextShowId, type CustomShow } from "../custom-shows.js";
import { OUTPUT } from "../messages.js";
import type { Output } from "../output/output.js";
import { slideTitles } from "../slide-titles.js";
import type { SlidesStore } from "../slides-model.js";

const row: React.CSSProperties = {
  display: "flex",
  gap: 6,
  alignItems: "center",
  fontSize: 12,
};

const small: React.CSSProperties = { fontSize: 11, padding: "1px 6px" };

/** "New show N" with the first N no show in `shows` is named (outside the
 *  component: the React Compiler does not lower a counter a lambda
 *  updates). */
function freeShowName(base: string, shows: readonly CustomShow[]): string {
  let n = shows.length + 1;
  while (shows.some((s) => s.name === `${base} ${n}`)) n++;
  return `${base} ${n}`;
}

/** Which visit of its slide each occurrence of `pages` is (1-based), for
 *  the slides that play more than once; 0 for a slide that plays once. */
export function visitsOf(pages: readonly string[]): number[] {
  const total = new Map<string, number>();
  for (const p of pages) total.set(p, (total.get(p) ?? 0) + 1);
  const seen = new Map<string, number>();
  return pages.map((p) => {
    const n = (seen.get(p) ?? 0) + 1;
    seen.set(p, n);
    return (total.get(p) ?? 0) > 1 ? n : 0;
  });
}

export function makeCustomShowsPanel(
  host: BundleHost,
  store: SlidesStore,
  output: Output,
): React.ComponentType<PanelProps> {
  /** A slide's thumbnail, small. */
  const Thumb: React.FC<{ pageId: string }> = ({ pageId }) => {
    const thumbs = useLive(store, subscribeOf);
    const url = thumbs.thumbnail(pageId);
    return (
      <span
        aria-hidden="true"
        style={{
          width: 32,
          height: 18,
          flex: "none",
          background: color.muted,
          borderRadius: 2,
          overflow: "hidden",
        }}
      >
        {url && (
          <img
            src={url}
            alt=""
            draggable={false}
            style={{ width: "100%", height: "100%", display: "block" }}
          />
        )}
      </span>
    );
  };

  const Panel: React.FC<PanelProps> = () => {
    const { t } = useStrings();
    const live = useLive(store, subscribeOf);
    const slides = live.list();
    const [shows, setShows] = React.useState<CustomShow[]>([]);
    const [picked, setPicked] = React.useState<number | null>(null);
    const [adding, setAdding] = React.useState("");
    const [titles, setTitles] = React.useState<Map<string, string>>(
      () => new Map(),
    );
    // The name being typed, and why it was refused.
    const [name, setName] = React.useState<string | null>(null);
    const [nameError, setNameError] = React.useState<string | null>(null);

    const reload = () =>
      void output.shows.list().then(setShows, () => setShows([]));
    React.useEffect(() => {
      reload();
      const d = host.document.onDidChange(() => reload());
      return () => d.dispose();
    }, []);
    const pageKey = slides.map((s) => s.pageId).join(",");
    const titlesOf = React.useEffectEvent(() =>
      slideTitles(
        host,
        slides.map((s) => s.pageId),
      ),
    );
    React.useEffect(() => {
      let on = true;
      void titlesOf().then((m) => on && setTitles(m));
      return () => {
        on = false;
      };
    }, [pageKey]);

    const pageIds = slides.map((s) => s.pageId);
    const visible = liveShows(shows, pageIds);
    const show = visible.find((s) => s.id === picked) ?? null;
    const numberOf = new Map(slides.map((s) => [s.pageId, s.number]));
    const titleOf = (p: string) =>
      titles.get(p) ??
      t(OUTPUT.untitledSlide, { number: numberOf.get(p) ?? 0 });
    const write = (next: CustomShow[]) => {
      setShows(next);
      void output.shows.write(next).then(reload);
    };
    const edit = (pages: string[]) =>
      show &&
      write(visible.map((s) => (s.id === show.id ? { ...s, pages } : s)));
    const pick = (id: number | null) => {
      setPicked(id);
      setName(null);
      setNameError(null);
    };
    const rename = (typed: string) => {
      if (!show) return;
      const next = typed.trim();
      if (next === show.name) {
        setName(null);
        setNameError(null);
        return;
      }
      if (next === "") {
        setNameError(t(OUTPUT.nameEmpty));
        return;
      }
      if (visible.some((s) => s.id !== show.id && s.name === next)) {
        setNameError(t(OUTPUT.nameTaken, { name: next }));
        return;
      }
      setName(null);
      setNameError(null);
      write(visible.map((s) => (s.id === show.id ? { ...s, name: next } : s)));
    };
    const restoreName = () => {
      setName(null);
      setNameError(null);
    };
    const visits = show ? visitsOf(show.pages) : [];
    const occurrence = (p: string, i: number) => {
      const v = visits[i] ?? 0;
      const visit =
        v === 0
          ? ""
          : v === 1
            ? t(OUTPUT.firstVisit)
            : v === 2
              ? t(OUTPUT.secondVisit)
              : t(OUTPUT.nthVisit, { n: v });
      const deck = t(OUTPUT.deckSlide, { number: numberOf.get(p) ?? 0 });
      return visit ? `${deck} · ${visit}` : deck;
    };
    const swap = (i: number, j: number) => {
      if (!show) return;
      const next = [...show.pages];
      [next[i], next[j]] = [next[j]!, next[i]!];
      edit(next);
    };

    return (
      <div
        data-custom-shows="ready"
        style={{ padding: 8, display: "grid", gap: 8 }}
      >
        {visible.length === 0 && (
          <div style={{ fontSize: 12, opacity: 0.7 }}>
            {t(OUTPUT.showsEmpty)}
          </div>
        )}
        <div style={row}>
          {visible.length > 0 && (
            <label style={{ ...row, flex: 1 }}>
              {t(OUTPUT.show)}
              <FieldSelect
                data-custom-show-pick
                value={show ? String(show.id) : ""}
                onChange={(e) =>
                  pick(e.target.value === "" ? null : Number(e.target.value))
                }
                style={{ flex: 1, minWidth: 0 }}
              >
                <option value="">—</option>
                {visible.map((s) => (
                  <option key={s.id} value={s.id} data-custom-show={s.name}>
                    {s.name}
                  </option>
                ))}
              </FieldSelect>
            </label>
          )}
          <button
            type="button"
            data-custom-show-new
            onClick={() => {
              const id = nextShowId(visible);
              const fresh = freeShowName(t(OUTPUT.newShow), visible);
              write([...visible, { id, name: fresh, pages: [] }]);
              pick(id);
            }}
          >
            {t(OUTPUT.newShow)}
          </button>
        </div>
        {show && (
          <div data-custom-show-editor style={{ display: "grid", gap: 6 }}>
            <label style={row}>
              {t(OUTPUT.showName)}
              <input
                value={name ?? show.name}
                data-custom-show-name
                aria-invalid={nameError ? true : undefined}
                onChange={(e) => {
                  setName(e.target.value);
                  setNameError(null);
                }}
                onBlur={(e) => rename(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") {
                    e.preventDefault();
                    rename(e.currentTarget.value);
                  } else if (e.key === "Escape") {
                    e.preventDefault();
                    e.stopPropagation();
                    restoreName();
                  }
                }}
                style={{ flex: 1, minWidth: 0 }}
              />
            </label>
            {nameError && (
              <div
                role="alert"
                data-custom-show-name-error
                style={{ ...row, color: "var(--pg-warning-fg, inherit)" }}
              >
                <span style={{ flex: 1 }}>{nameError}</span>
                <button
                  type="button"
                  style={small}
                  data-custom-show-name-cancel
                  onClick={restoreName}
                >
                  {t(OUTPUT.cancel)}
                </button>
              </div>
            )}
            <div style={{ fontSize: 12, opacity: 0.7 }}>
              {t(OUTPUT.playbackOrder)}
            </div>
            <ol
              aria-label={t(OUTPUT.playbackOrder)}
              style={{
                listStyle: "none",
                margin: 0,
                padding: 0,
                display: "grid",
                gap: 2,
              }}
            >
              {show.pages.map((p, i) => (
                <li
                  key={`${p}-${i}`}
                  style={row}
                  data-custom-show-slide={numberOf.get(p)}
                  data-custom-show-visit={visits[i] || undefined}
                >
                  <Thumb pageId={p} />
                  <span style={{ flex: 1, minWidth: 0 }}>
                    <span data-custom-show-title>
                      {i + 1} · {titleOf(p)}
                    </span>
                    <span style={{ display: "block", opacity: 0.6 }}>
                      {occurrence(p, i)}
                    </span>
                  </span>
                  <button
                    type="button"
                    style={small}
                    title={t(OUTPUT.moveUp)}
                    aria-label={`${t(OUTPUT.moveUp)} · ${occurrence(p, i)}`}
                    disabled={i === 0}
                    onClick={() => swap(i - 1, i)}
                  >
                    ↑
                  </button>
                  <button
                    type="button"
                    style={small}
                    title={t(OUTPUT.moveDown)}
                    aria-label={`${t(OUTPUT.moveDown)} · ${occurrence(p, i)}`}
                    disabled={i === show.pages.length - 1}
                    onClick={() => swap(i, i + 1)}
                  >
                    ↓
                  </button>
                  <button
                    type="button"
                    style={small}
                    data-custom-show-remove={i}
                    title={t(OUTPUT.removeFromShow)}
                    aria-label={`${t(OUTPUT.removeFromShow)} · ${occurrence(p, i)}`}
                    onClick={() => edit(show.pages.filter((_, k) => k !== i))}
                  >
                    −
                  </button>
                </li>
              ))}
            </ol>
            <div style={{ fontSize: 11, opacity: 0.7 }}>
              {t(OUTPUT.deckIntact, { count: slides.length })}
            </div>
            <div style={row}>
              <FieldSelect
                data-custom-show-add
                aria-label={t(OUTPUT.slideToAdd)}
                value={adding}
                onChange={(e) => setAdding(e.target.value)}
                style={{ flex: 1, minWidth: 0 }}
              >
                <option value="">—</option>
                {slides.map((s) => (
                  <option key={s.pageId} value={s.pageId}>
                    {s.number} · {titleOf(s.pageId)}
                  </option>
                ))}
              </FieldSelect>
              <button
                type="button"
                data-custom-show-add-commit
                disabled={!adding}
                onClick={() => {
                  edit([...show.pages, adding]);
                  setAdding("");
                }}
              >
                {t(OUTPUT.addSlides)}
              </button>
            </div>
            <div style={{ ...row, justifyContent: "space-between" }}>
              <button
                type="button"
                data-custom-show-delete
                onClick={() => {
                  write(visible.filter((s) => s.id !== show.id));
                  pick(null);
                }}
              >
                {t(OUTPUT.deleteShow)}
              </button>
              <button
                type="button"
                data-custom-show-play={show.name}
                disabled={show.pages.length === 0}
                onClick={() =>
                  void output.playCustomShow(show.name).catch(() => {})
                }
              >
                {t(OUTPUT.playShow)}
              </button>
            </div>
          </div>
        )}
      </div>
    );
  };
  return Panel;
}
