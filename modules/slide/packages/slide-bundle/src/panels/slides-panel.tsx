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

// The Slides panel: the deck's slides in order as thumbnails. Click goes to
// a slide, dragging reorders (movePage), and each slide can be duplicated,
// deleted (its buttons, or Delete on the focused thumbnail) or hidden from
// the slideshow — its buttons show on the slide in view and on the slide the
// pointer or the keyboard is on, not under every thumbnail (slide ADR 725;
// UX audit F-47). Their place is kept under every thumbnail, shown or not,
// so the pointer passing over a slide never moves a drop target (Direct
// Layout 28.01). Move to… is the keyboard's reorder: a destination picker
// (slide-move.tsx) that says where the slide went and keeps it the active
// slide. Every action is one engine mutation, so one undo step. Display
// glue only: what a slide is comes from SlidesStore.

import { documentStays, hostHere } from "@paged-media/helpers";
import type { BundleHost, PanelProps } from "@paged-media/plugin-api";
import { subscribeOf, useLive, useNearViewport } from "@paged-media/react-live";
import { useStrings } from "@paged-media/strings";
import * as React from "react";

import { color, FieldSelect } from "@paged-media/panel-kit";

import { edit } from "../edit.js";
import { goToSlide } from "../go-to-slide.js";
import { MASTERS, SLIDES } from "../messages.js";
import { pageOfSlide, type DeckModel } from "../model.js";
import type { Slide, SlidesStore } from "../slides-model.js";
import { MovePicker } from "./slide-move.js";

/** A slide master or a layout, as the `layouts` command lists them. */
interface Layout {
  layout: string;
  name: string;
  kind: "master" | "layout";
}

const list: React.CSSProperties = {
  display: "flex",
  flexDirection: "column",
  gap: 10,
  padding: 10,
};
// The actions' row has one height whether it shows or not (28.01): showing
// them on hover changes what is drawn, never where a drop lands.
const tools: React.CSSProperties = {
  display: "flex",
  gap: 4,
  marginTop: 4,
  height: 28,
  alignItems: "center",
};
/** The actions' drawings, in a box of 16 by 16. */
const ACTION_PATHS = {
  duplicate: "M5.5 5.5h8v8h-8zM10.5 5.5v-3h-8v8h3",
  delete: "M2.5 4.5h11M6.5 4.5v-2h3v2M4 4.5l.7 9h6.6l.7-9",
  hide: "M2 8s2.2-4 6-4 6 4 6 4-2.2 4-6 4-6-4-6-4zM3 13.5 13 2.5",
  show: "M2 8s2.2-4 6-4 6 4 6 4-2.2 4-6 4-6-4-6-4zM8 6.5a1.5 1.5 0 1 0 0 3 1.5 1.5 0 1 0 0-3",
  move: "M8 2v12M5 5l3-3 3 3M5 11l3 3 3-3",
};
/** A slide's action: a square button with its name read and in the tooltip. */
const Action: React.FC<
  React.ButtonHTMLAttributes<HTMLButtonElement> & {
    draw: keyof typeof ACTION_PATHS;
    label: string;
  } & { [data: `data-${string}`]: unknown }
> = ({ draw, label, ...rest }) => (
  <button
    type="button"
    className="pg-text-button"
    aria-label={label}
    {...rest}
    style={{ width: 28, justifyContent: "center", padding: 0 }}
  >
    <svg
      aria-hidden="true"
      width={16}
      height={16}
      viewBox="0 0 16 16"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.25}
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d={ACTION_PATHS[draw]} />
    </svg>
  </button>
);

export function makeSlidesPanel(
  host: BundleHost,
  store: SlidesStore,
  model: DeckModel,
): React.ComponentType<PanelProps> {
  const logged = (done: Promise<unknown>) =>
    void done.catch((e: unknown) => host.log.warn(`paged.slide: ${String(e)}`));
  const deleteSlide = (slide: Slide) =>
    logged(
      edit(hostHere(host), {
        op: "deleteSlides",
        args: { slides: [slide.pageId] },
      }),
    );

  const Thumb: React.FC<{ slide: Slide; near: boolean }> = ({
    slide,
    near,
  }) => {
    // Its own view of the store: a thumbnail landing re-renders this
    // thumbnail, not the list (react-live, editor ADR 229). Asked for only
    // once the slide comes near the panel's view: a long deck renders the
    // slides a user scrolls to, not all of them at once (editor ADR 240).
    const thumbs = useLive(store, subscribeOf);
    const url = near ? thumbs.thumbnail(slide.pageId) : null;
    const [w, h] = slide.sizePt;
    return (
      <div
        style={{
          aspectRatio: w > 0 && h > 0 ? `${w} / ${h}` : "16 / 9",
          background: color.muted,
          borderRadius: 2,
          overflow: "hidden",
          opacity: slide.state.hidden ? 0.4 : 1,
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
      </div>
    );
  };

  /** New slide: a layout picker and the button, above the list. */
  const NewSlide: React.FC<{ slides: readonly Slide[] }> = ({ slides }) => {
    const { t } = useStrings();
    const [options, setOptions] = React.useState<Layout[]>([]);
    const [chosen, setChosen] = React.useState<string>("");
    const [busy, setBusy] = React.useState(false);
    const key = slides
      .map((s) => `${s.pageId}:${s.state.layout ?? ""}`)
      .join(",");
    // The layouts are read again when the slides or their layouts change,
    // not when the list is handed again with the same ones.
    React.useEffect(() => {
      let live = true;
      void model
        .run<{ layouts: Layout[] }>("layouts", {}, host)
        .then((read) => {
          if (!live) return;
          const ls = read.layouts.filter((l) => l.kind === "layout");
          setOptions(ls);
          setChosen((c) =>
            ls.some((l) => l.layout === c) ? c : (ls[0]?.layout ?? ""),
          );
        })
        .catch(() => {}); // no deck
      return () => {
        live = false;
      };
    }, [key]);
    if (options.length === 0) return null;
    const { layout } = options.find((l) => l.layout === chosen) ?? options[0];
    /** Run a command on the active slide, the buttons off until it is done. */
    const run = async (command: string, args: object) => {
      setBusy(true);
      const out = await model.attempt<{ slide?: string }>(command, args);
      setBusy(false);
      return out;
    };
    return (
      <div
        style={{
          display: "flex",
          flexWrap: "wrap",
          gap: 6,
          alignItems: "center",
        }}
        data-new-slide
      >
        <FieldSelect
          aria-label={t(SLIDES.layout)}
          value={layout}
          onChange={(e) => setChosen(e.target.value)}
          // A line of its own: beside three buttons it had no width left.
          className="pg-select"
          style={{ flex: "1 1 100%", minWidth: 0 }}
        >
          {options.map((l) => (
            <option key={l.layout} value={l.layout}>
              {l.name}
            </option>
          ))}
        </FieldSelect>
        <button
          type="button"
          disabled={busy}
          onClick={() => {
            const stays = documentStays(host);
            const after = store.activePage() ?? undefined;
            void run("newSlide", { after, layout }).then((made) => {
              if (made?.slide && stays())
                void goToSlide(host, pageOfSlide(made.slide));
            });
          }}
        >
          {t(SLIDES.newSlide)}
        </button>
        <button
          type="button"
          data-change-layout
          disabled={busy || !store.activePage()}
          title={t(MASTERS.changeLayout)}
          onClick={() => void run("changeLayout", { layout })}
        >
          {t(MASTERS.changeLayout)}
        </button>
        <button
          type="button"
          data-reset-slide
          disabled={busy || !store.activePage()}
          title={t(MASTERS.resetSlide)}
          onClick={() => void run("resetSlide", {})}
        >
          ↺
        </button>
      </div>
    );
  };

  const Component: React.FC<PanelProps> = () => {
    // The store as a render value (react-live, editor ADR 229): a new view
    // after every change, so the list and the active slide are read again.
    const { t } = useStrings();
    const live = useLive(store, subscribeOf);
    const { observe: observeNear, has: isNear } = useNearViewport();
    const [dragging, setDragging] = React.useState<string | null>(null);
    const [over, setOver] = React.useState<number | null>(null);
    // The slide the pointer is over, and the one holding keyboard focus:
    // they show their actions (with the slide in view).
    const [hovered, setHovered] = React.useState<string | null>(null);
    const [focused, setFocused] = React.useState<string | null>(null);
    // The slide whose Move to… picker is open, what the last move did,
    // and the thumbnail to focus once the moved slide is drawn again.
    const [moving, setMoving] = React.useState<string | null>(null);
    const [said, setSaid] = React.useState("");
    const [refocus, setRefocus] = React.useState<{ pageId: string } | null>(
      null,
    );
    const refocused = React.useRef<{ pageId: string } | null>(null);
    const listRef = React.useRef<HTMLDivElement | null>(null);
    const slides = live.list();
    const active = live.activePage();
    const order = slides.map((s) => s.pageId);
    const at = refocus ? order.indexOf(refocus.pageId) : -1;
    React.useEffect(() => {
      // Once for each move: a later change of the order takes no focus.
      if (!refocus || at < 0 || refocused.current === refocus) return;
      refocused.current = refocus;
      const thumb = listRef.current?.querySelector<HTMLElement>(
        `[data-slide-thumb="${refocus.pageId}"]`,
      );
      thumb?.focus();
      thumb?.scrollIntoView?.({ block: "nearest" });
    }, [refocus, at]);
    const moveTo = (slide: Slide, position: number) => {
      setMoving(null);
      if (position === slide.number) return;
      const stays = documentStays(host);
      void model
        .write([{ slide: slide.pageId, path: "index", value: position }])
        .then(() => {
          if (!stays()) return;
          setSaid(
            t(SLIDES.moved, {
              from: slide.number,
              to: position,
              count: order.length,
            }),
          );
          // The moved slide stays the one the user is on.
          void host.viewport.goToPage(slide.pageId);
          setRefocus({ pageId: slide.pageId });
        })
        .catch((e) => {
          setSaid(t(SLIDES.moveRefused));
          host.log.warn(`paged.slide: ${String(e)}`);
        });
    };

    const shownActions = (pageId: string) =>
      pageId === active ||
      pageId === hovered ||
      pageId === focused ||
      pageId === moving;

    if (slides.length === 0) {
      return (
        <div
          style={{
            padding: 12,
            fontSize: "var(--dock-text-2, 13px)",
            opacity: 0.7,
          }}
          data-slides-panel="empty"
        >
          {t(SLIDES.empty)}
        </div>
      );
    }

    return (
      <div style={list} data-slides-panel="ready" ref={listRef}>
        <NewSlide slides={slides} />
        <div
          role="status"
          aria-live="polite"
          data-slides-status
          style={{ fontSize: "var(--dock-text-2, 13px)", opacity: 0.7 }}
        >
          {said}
        </div>
        <React.Fragment ref={observeNear}>
          {slides.map((slide, i) => (
            <div
              key={slide.pageId}
              data-near={slide.pageId}
              data-slide={slide.pageId}
              data-active={slide.pageId === active || undefined}
              onPointerEnter={() => setHovered(slide.pageId)}
              onPointerLeave={() =>
                setHovered((h) => (h === slide.pageId ? null : h))
              }
              onFocus={() => setFocused(slide.pageId)}
              onBlur={(e) => {
                if (e.currentTarget.contains(e.relatedTarget as Node | null))
                  return;
                setFocused((f) => (f === slide.pageId ? null : f));
              }}
              draggable
              onDragStart={(e) => {
                setDragging(slide.pageId);
                e.dataTransfer.effectAllowed = "move";
              }}
              onDragOver={(e) => {
                if (dragging) {
                  e.preventDefault();
                  setOver(i);
                }
              }}
              onDragEnd={() => {
                setDragging(null);
                setOver(null);
              }}
              onDrop={(e) => {
                e.preventDefault();
                if (dragging)
                  logged(
                    model.write([
                      { slide: dragging, path: "index", value: i + 1 },
                    ]),
                  );
                setDragging(null);
                setOver(null);
              }}
              style={{
                display: "flex",
                gap: 8,
                alignItems: "flex-start",
                borderTop:
                  over === i && dragging
                    ? "2px solid var(--pg-primary, #2149d8)"
                    : "2px solid transparent",
              }}
            >
              <div
                style={{
                  width: 18,
                  fontSize: "var(--dock-text-2, 13px)",
                  opacity: 0.7,
                  textAlign: "right",
                  paddingTop: 2,
                }}
              >
                {slide.number}
              </div>
              <div style={{ flex: 1, minWidth: 0 }}>
                <button
                  type="button"
                  title={t(SLIDES.goTo, { number: slide.number })}
                  data-slide-thumb={slide.pageId}
                  onClick={() => void goToSlide(host, slide.pageId)}
                  // Delete or Backspace on the focused thumbnail deletes
                  // its slide, as in PowerPoint's thumbnail pane; the
                  // canvas's Delete (the selected object) never sees it.
                  onKeyDown={(e) => {
                    if (e.key !== "Delete" && e.key !== "Backspace") return;
                    if (e.metaKey || e.ctrlKey || e.altKey) return;
                    e.preventDefault();
                    e.stopPropagation();
                    if (slides.length < 2) return;
                    const next = slides[i + 1] ?? slides[i - 1];
                    deleteSlide(slide);
                    if (next) void goToSlide(host, next.pageId);
                  }}
                  style={{
                    display: "block",
                    width: "100%",
                    // A page as white as the panel still has an edge.
                    padding: slide.pageId === active ? 0 : 1,
                    border:
                      slide.pageId === active
                        ? "2px solid var(--pg-primary, #2149d8)"
                        : "1px solid var(--dock-rule, var(--pg-border))",
                    background: "none",
                    cursor: "pointer",
                  }}
                >
                  <Thumb slide={slide} near={isNear(slide.pageId, i)} />
                </button>
                <div
                  data-slide-actions={slide.pageId}
                  data-shown={shownActions(slide.pageId)}
                  aria-hidden={!shownActions(slide.pageId) || undefined}
                  inert={!shownActions(slide.pageId) || undefined}
                  style={{
                    ...tools,
                    visibility: shownActions(slide.pageId)
                      ? "visible"
                      : "hidden",
                  }}
                >
                  <Action
                    draw="duplicate"
                    label={t(SLIDES.duplicate)}
                    title={t(SLIDES.duplicateTitle)}
                    onClick={() =>
                      void model.attempt("duplicateSlide", {
                        slide: slide.pageId,
                      })
                    }
                  />
                  <Action
                    draw="delete"
                    label={t(SLIDES.delete)}
                    title={t(SLIDES.deleteTitle)}
                    disabled={slides.length < 2}
                    onClick={() => deleteSlide(slide)}
                  />
                  <Action
                    draw={slide.state.hidden ? "show" : "hide"}
                    label={t(
                      slide.state.hidden
                        ? SLIDES.unhideButton
                        : SLIDES.hideButton,
                    )}
                    aria-pressed={!!slide.state.hidden}
                    title={t(slide.state.hidden ? SLIDES.show : SLIDES.hide)}
                    onClick={() =>
                      logged(
                        model.write([
                          {
                            slide: slide.pageId,
                            path: "hidden",
                            value: !slide.state.hidden,
                          },
                        ]),
                      )
                    }
                  />
                  <Action
                    draw="move"
                    label={t(SLIDES.moveTo)}
                    data-slide-move-to={slide.pageId}
                    title={t(SLIDES.moveToTitle, { number: slide.number })}
                    disabled={slides.length < 2}
                    aria-expanded={moving === slide.pageId}
                    onClick={() =>
                      setMoving((m) =>
                        m === slide.pageId ? null : slide.pageId,
                      )
                    }
                  />
                </div>
                {moving === slide.pageId && (
                  <MovePicker
                    host={host}
                    number={slide.number}
                    count={slides.length}
                    onMove={(position) => moveTo(slide, position)}
                    onCancel={() => {
                      setMoving(null);
                      listRef.current
                        ?.querySelector<HTMLElement>(
                          `[data-slide-move-to="${slide.pageId}"]`,
                        )
                        ?.focus();
                    }}
                  />
                )}
              </div>
            </div>
          ))}
        </React.Fragment>
      </div>
    );
  };
  return Component;
}
