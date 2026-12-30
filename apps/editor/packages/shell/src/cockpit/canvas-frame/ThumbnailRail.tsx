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

// Cockpit — the bottom page-thumbnail filmstrip (kit canvas.jsx
// ThumbnailRail). REAL: live page snapshots grouped into spreads,
// labels are page ranges, click navigates (the app supplies the
// camera-fit via `onNavigate` — the layout math lives app-side).
//
// The selection ring is one shared element (ADR 240): picking another
// spread is a view transition in which the ring moves from the spread it
// was on to the new one, in the direction of the move. Spreads show their
// thumbnails as they come near the strip's view (one observer on a
// Fragment ref).
//
// Direct Layout PN-2: the strip is a view of the Pages module, not a
// surface of its own. Its ring marks the spread in view (the module's
// eye), and a click picks the spread's pages into the editor's page
// selection, the one the module's verbs name.
//
// A thumbnail has its page's shape. The arrows are there while the strip
// scrolls, and each only works while there is more that way. A document of
// one page has no strip (CanvasColumn).

import { useStrings } from "@paged-media/strings";
import { COCKPIT, PAGES } from "../messages";
import {
  Fragment,
  useEffect,
  useId,
  useState,
  ViewTransition,
  type ReactNode,
} from "react";

import { Icon } from "../../icons";
import { useDocument } from "../../state/document-context";
import { useCollection } from "../../catalog/use-collection";
import type { SpreadSummary } from "@paged-media/client";
import { groupSpreads } from "../spread-grouping";
import { useDeclaredPageNoun } from "../../state/page-noun";
import { usePageNavigation } from "../cockpit-navigation";
import { IconButton } from "@paged-media/panel-kit";
import { useNearViewport } from "../../state/live";
import {
  SHARE_MOVE,
  directionOf,
  transitionWith,
} from "../../view-transitions";
import { setPageSelection } from "../../state/page-selection";
import { useCurrentPage } from "../../state/use-current-page";
import { useEditorScope } from "../../state/editor-scope";

/** The box a page's thumbnail fits in, CSS px. */
const THUMB_W = 72;
const THUMB_H = 48;

/** A page's thumbnail in the strip: its own shape, in the box. */
export function thumbnailSize([w, h]: readonly [number, number]): {
  width: number;
  height: number;
} {
  if (!(w > 0 && h > 0)) return { width: 33, height: THUMB_H };
  const scale = Math.min(THUMB_W / w, THUMB_H / h);
  return {
    width: Math.max(4, Math.round(w * scale)),
    height: Math.max(4, Math.round(h * scale)),
  };
}

/** Where a scrolling strip can still go; null while everything fits. */
interface Overflow {
  left: boolean;
  right: boolean;
}

function useOverflow(el: HTMLElement | null, content: number) {
  const [overflow, setOverflow] = useState<Overflow | null>(null);
  useEffect(() => {
    if (!el) return;
    const read = () => {
      const room = el.scrollWidth - el.clientWidth;
      const at = el.scrollLeft;
      setOverflow((was) => {
        if (room <= 1) return null;
        const now = { left: at > 1, right: at < room - 1 };
        return was?.left === now.left && was.right === now.right ? was : now;
      });
    };
    read();
    el.addEventListener("scroll", read, { passive: true });
    const size =
      typeof ResizeObserver === "undefined" ? null : new ResizeObserver(read);
    size?.observe(el);
    return () => {
      el.removeEventListener("scroll", read);
      size?.disconnect();
    };
  }, [el, content]);
  return overflow;
}

export function ThumbnailRail({
  end,
}: {
  /** What stands at the strip's end (the zoom buttons of a touch screen). */
  end?: ReactNode;
}) {
  // The document names view transitions, so each editor on it has its own.
  const ringName = `filmstrip-selection${useId()}`;
  const navigateToPages = usePageNavigation();
  const strings = useStrings();
  const { handle, snapshots } = useDocument();
  const spreads = useCollection<SpreadSummary>("spreads");
  const scope = useEditorScope();
  const current = useCurrentPage();
  const { observe: observeNear, has: isNear } = useNearViewport();

  const noun = useDeclaredPageNoun();
  const entries = handle ? groupSpreads(handle.pageIds, spreads, noun) : [];
  const selected =
    entries.find((e) => e.pageIndices.includes(current.index))?.key ?? null;

  const [strip, setStrip] = useState<HTMLDivElement | null>(null);
  const overflow = useOverflow(strip, entries.length);
  const scrollBy = (dir: -1 | 1) => {
    strip?.scrollBy({ left: dir * 260, behavior: "smooth" });
  };

  return (
    <div
      data-thumbnail-rail
      style={{
        display: "flex",
        alignItems: "center",
        gap: 12,
        height: 104,
        padding: "0 14px",
        background: "var(--chrome-panel-bg)",
        borderTop: "1px solid var(--chrome-border)",
        flexShrink: 0,
      }}
    >
      {overflow && (
        <RailArrow
          name="ui-chevron-left"
          label={strings.t(COCKPIT.scrollPagesLeft)}
          disabled={!overflow.left}
          onClick={() => scrollBy(-1)}
        />
      )}
      <div
        ref={setStrip}
        data-thumbnail-strip
        style={{
          flex: 1,
          minWidth: 0,
          display: "flex",
          alignItems: "center",
          gap: 14,
          overflowX: "auto",
          height: "100%",
          // Room for the ring around the first and the last thumbnail.
          padding: "0 4px",
          scrollbarWidth: "none",
        }}
      >
        {entries.length > 0 && (
          <Fragment ref={observeNear}>
            {entries.map((e, index) => {
              const sel = selected === e.key;
              return (
                <button
                  key={e.key}
                  type="button"
                  data-near={e.key}
                  data-thumbnail-spread={e.key}
                  data-selected={sel || undefined}
                  aria-label={
                    noun
                      ? e.name
                      : strings.t(
                          e.pageIndices.length > 1 ? PAGES.pages : PAGES.page,
                          { range: e.range },
                        )
                  }
                  aria-current={sel ? "page" : undefined}
                  onClick={() => {
                    const from = entries.findIndex((x) => x.key === selected);
                    const order = handle!.pageIds.map(String);
                    transitionWith(directionOf(from, index), () =>
                      setPageSelection(
                        scope,
                        e.pageIndices.map((i) => order[i]!),
                        order,
                      ),
                    );
                    navigateToPages(e.pageIndices);
                  }}
                  style={{
                    display: "flex",
                    flexDirection: "column",
                    alignItems: "center",
                    gap: 6,
                    border: "none",
                    background: "transparent",
                    cursor: "pointer",
                    flexShrink: 0,
                    padding: 0,
                  }}
                >
                  <span
                    style={{
                      position: "relative",
                      display: "flex",
                      gap: 1,
                      border: "1px solid var(--pg-border)",
                      borderRadius: 2,
                      background: "var(--pg-bg)",
                    }}
                  >
                    {sel && (
                      <ViewTransition
                        name={ringName}
                        share={SHARE_MOVE}
                        default="none"
                      >
                        <span
                          aria-hidden
                          data-thumbnail-selection
                          style={{
                            position: "absolute",
                            inset: -3,
                            border: "2px solid var(--pg-primary)",
                            borderRadius: 3,
                            pointerEvents: "none",
                          }}
                        />
                      </ViewTransition>
                    )}
                    {e.pageIndices.slice(0, 2).map((i) => {
                      const size = thumbnailSize(
                        handle?.pageSizesPt[i] ?? [0, 0],
                      );
                      const url =
                        handle && isNear(e.key, index)
                          ? snapshots.get(handle.pageIds[i])
                          : undefined;
                      return url ? (
                        <img
                          key={i}
                          src={url}
                          alt=""
                          draggable={false}
                          style={{ ...size, display: "block" }}
                        />
                      ) : (
                        <span
                          key={i}
                          style={{
                            ...size,
                            background: "var(--pg-muted)",
                            display: "block",
                          }}
                        />
                      );
                    })}
                  </span>
                  <span
                    style={{
                      fontFamily: "var(--font-sans)",
                      fontSize: "var(--dock-text-2)",
                      color: sel ? "var(--pg-primary)" : "var(--pg-muted-fg)",
                      fontWeight: sel ? 600 : 500,
                      whiteSpace: "nowrap",
                    }}
                  >
                    {e.range}
                  </span>
                </button>
              );
            })}
          </Fragment>
        )}
      </div>
      {overflow && (
        <RailArrow
          name="ui-chevron-right"
          label={strings.t(COCKPIT.scrollPagesRight)}
          disabled={!overflow.right}
          onClick={() => scrollBy(1)}
        />
      )}
      {end}
    </div>
  );
}

/** 44 px on a touch screen (styles/theme.css `--target`). */
const ARROW = "var(--target, 28px)";

function RailArrow({
  name,
  label,
  disabled,
  onClick,
}: {
  name: string;
  label: string;
  disabled: boolean;
  onClick: () => void;
}) {
  return (
    <IconButton
      label={label}
      disabled={disabled}
      onClick={onClick}
      data-thumbnail-arrow
      style={{
        width: ARROW,
        height: ARROW,
        borderRadius: "50%",
        border: "1px solid var(--pg-border)",
        background: "var(--pg-bg)",
        color: "var(--chrome-icon)",
        cursor: disabled ? "default" : "pointer",
        opacity: disabled ? 0.45 : 1,
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        flexShrink: 0,
      }}
    >
      <Icon name={name} size={15} />
    </IconButton>
  );
}
