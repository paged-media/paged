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

// The style list of the Styles browser (the brief's 16.02 and 16.05): one
// row a style, a glyph, its name set the way the style sets text (a face and
// a size the panel gives), the "+" of local differences right after it and
// its use count at the end. The list IS the applied style, marked in place;
// a mixed selection says so in a line and marks no row (PN-153). What acts
// on a style is the panel's (its footer and its menu).
// Raw IDML names display through `displayName` ("$ID/…" stripped).

import {
  useLayoutEffect,
  useRef,
  type CSSProperties,
  type ReactNode,
} from "react";

import { useStrings } from "@paged-media/strings";

import { displayName } from "../../catalog/leaves";
import { APPLY_LIST as M } from "../messages";

export interface ApplyStyleItem {
  /** IDML `Self` id — the apply payload + react key. */
  selfId: string;
  name: string;
  /** Local overrides on top of the applied style ("+" marker). */
  override?: boolean;
  /** A short detail at the row's end (its use count). */
  detail?: string;
  /** The detail in words. */
  detailWords?: string;
  /** How the name is set; absent: as the interface's text. */
  look?: CSSProperties;
}

export function ApplyList({
  appliedId,
  mixed = false,
  items,
  glyph,
  next,
  collection,
  label,
  onApply,
  testId,
}: {
  /** Currently applied style's selfId ("" = [None] / unresolved). */
  appliedId: string;
  /** The selection carries more than one style (PN-153): a line says so,
   *  and no row is marked applied. */
  mixed?: boolean;
  items: readonly ApplyStyleItem[];
  /** The mark every row begins with. */
  glyph: ReactNode;
  /** Next-style display line ("Next: Body") — paragraph styles. */
  next?: string;
  /** Source collection name — stamped as `data-collection` on the list
   *  (the stable spec hook). */
  collection?: string;
  /** What the list is, for a reader that stops at it. */
  label?: string;
  /** Absent: nothing is selected that takes a style. */
  onApply?: (selfId: string) => void;
  testId?: string;
}) {
  const strings = useStrings();
  const list = useRef<HTMLDivElement>(null);
  const marked = mixed ? "" : appliedId;
  // The applied style is in view when the selection names another, and when
  // the list comes: the list alone scrolls, never what it stands in. A list
  // that gets lower (the dock, or what stands under it) shows it again,
  // unless the user has scrolled since.
  const known = items.some((it) => it.selfId === marked);
  useLayoutEffect(() => {
    const row = list.current?.querySelector<HTMLElement>("[data-applied]");
    const box = list.current?.parentElement;
    if (!known || !row || !box) return;
    const reveal = () => {
      const at = row.getBoundingClientRect();
      const view = box.getBoundingClientRect();
      if (at.top < view.top || at.bottom > view.bottom)
        box.scrollTop += at.top - view.top;
      return box.scrollTop;
    };
    let shownAt = reveal();
    if (typeof ResizeObserver === "undefined") return;
    const lower = new ResizeObserver(() => {
      if (box.scrollTop === shownAt) shownAt = reveal();
    });
    lower.observe(box);
    return () => lower.disconnect();
  }, [marked, known]);
  return (
    <div
      ref={list}
      className="pg-style-list"
      // Without a row to press the list itself takes the focus, so that the
      // keyboard still scrolls it.
      {...(onApply || items.length === 0
        ? {}
        : { role: "group", "aria-label": label, tabIndex: 0 })}
      data-apply-list={testId}
      data-collection={collection}
    >
      {mixed && (
        <div className="pg-panel-note pg-style-mixed" data-apply-mixed="">
          {strings.t(M.mixed)}
        </div>
      )}
      {items.map((it) => {
        const on = marked !== "" && it.selfId === marked;
        const name = displayName(it.name);
        const follows = on && next ? strings.t(M.next, { next }) : null;
        return (
          <button
            key={it.selfId}
            type="button"
            disabled={!onApply}
            data-apply-item={it.selfId}
            data-applied={on ? "true" : undefined}
            data-override={it.override ? "true" : undefined}
            aria-current={on ? "true" : undefined}
            title={follows ? `${name} · ${follows}` : name}
            onClick={() => onApply?.(it.selfId)}
            className="pg-panel-row pg-style-row"
          >
            <span
              aria-hidden="true"
              className="pg-style-glyph"
              data-look-content=""
            >
              {glyph}
            </span>
            <span
              className="pg-style-name"
              data-apply-name=""
              data-look-content=""
              style={it.look}
            >
              {name}
            </span>
            {it.override && (
              <span
                role="img"
                aria-label={strings.t(M.overrides)}
                title={strings.t(M.overrides)}
                className="pg-style-plus"
              >
                +
              </span>
            )}
            {it.detail && (
              <span
                className="pg-style-detail"
                data-apply-detail=""
                title={it.detailWords}
              >
                {it.detail}
              </span>
            )}
          </button>
        );
      })}
    </div>
  );
}
