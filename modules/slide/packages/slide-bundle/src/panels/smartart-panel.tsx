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

// The SmartArt text pane (slide W4): the selected diagram's points as an
// outline, one field each, indented by level, as PowerPoint's Text Pane
// lists them. A field's text is written when it loses focus or on Enter
// (Shift+Enter breaks the line within the point: PowerPoint's line break,
// U+2028 in the story and `a:br` in the file), one undo step each;
// Escape puts back what the document holds. A point no shape of the
// drawing shows is listed, read-only: there is no layout engine to give it
// a shape.
//
// Direct Layout 28.11: the panel is "SmartArt text". Points are numbered as
// an outline (1, 1.1, 1.2); the point being edited has its keys beside it
// with Save point and Cancel, and the shape of the diagram that shows it is
// outlined on the slide while its field has the focus. A hidden point says
// why it is read-only.

import { documentStays } from "@paged-media/helpers";
import type {
  BundleHost,
  OverlayLayer,
  PanelProps,
} from "@paged-media/plugin-api";
import { FieldTextarea } from "@paged-media/panel-kit";
import { useStrings } from "@paged-media/strings";
import * as React from "react";

import { boxOf } from "../anim/shapes.js";
import { SMARTART } from "../messages.js";
import type { SmartArt, SmartArtPoint, SmartArtStore } from "../smartart.js";

/** The overlay layer of the focused point's shape. */
export const POINT_LAYER_ID = "media.paged.slide.overlay.smartartPoint";

interface FieldProps {
  point: SmartArtPoint;
  store: SmartArtStore;
  number: string;
  onFocus(): void;
  onBlur(): void;
  onSaved(): void;
}

/** One point's field, with its keys and buttons while it is edited. */
function PointField({
  point,
  store,
  number,
  onFocus,
  onBlur,
  onSaved,
}: FieldProps) {
  const { t } = useStrings();
  // The field is keyed by the point's text, so a change underneath (undo, a
  // canvas edit) mounts it again with the new text.
  const [draft, setDraft] = React.useState(point.text);
  const [active, setActive] = React.useState(false);
  const hintId = React.useId();
  const field = React.useRef<HTMLTextAreaElement | null>(null);
  // Where the caret goes once a typed line break is in the draft.
  const caret = React.useRef<number | null>(null);
  React.useLayoutEffect(() => {
    if (caret.current === null || !field.current) return;
    field.current.setSelectionRange(caret.current, caret.current);
    caret.current = null;
  });
  const commit = () => {
    if (draft !== point.text)
      void store.setText(point.id, draft).then((ok) => ok && onSaved());
  };
  const cancel = () => setDraft(point.text);
  const rows = Math.max(1, draft.split(/[\n\u2028]/).length);
  const label = t(SMARTART.point, { number });
  return (
    <div
      data-smartart-row={number}
      style={{ marginLeft: point.depth * 16, display: "grid", gap: 2 }}
      onFocus={() => {
        setActive(true);
        onFocus();
      }}
      onBlur={(e) => {
        if (e.currentTarget.contains(e.relatedTarget as Node | null)) return;
        setActive(false);
        commit();
        onBlur();
      }}
    >
      <FieldTextarea
        ref={field}
        data-smartart-point={point.id}
        aria-label={label}
        aria-describedby={hintId}
        value={draft}
        rows={rows}
        readOnly={!point.shown}
        onChange={(e) => setDraft(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter" && e.shiftKey && point.shown) {
            // A line break within the point, not a new paragraph.
            e.preventDefault();
            const el = e.currentTarget;
            const from = el.selectionStart ?? draft.length;
            const to = el.selectionEnd ?? from;
            caret.current = from + 1;
            setDraft(draft.slice(0, from) + "\u2028" + draft.slice(to));
          } else if (e.key === "Enter" && !e.shiftKey) {
            e.preventDefault();
            commit();
          } else if (e.key === "Escape") {
            e.preventDefault();
            e.stopPropagation();
            cancel();
          }
        }}
        style={{
          resize: "none",
          font: "inherit",
          fontSize: 13,
          opacity: point.shown ? 1 : 0.6,
        }}
      />
      {!point.shown ? (
        <div
          id={hintId}
          data-smartart-hidden=""
          style={{ fontSize: 11, opacity: 0.7 }}
        >
          {t(SMARTART.hidden)}
        </div>
      ) : active ? (
        <div
          id={hintId}
          data-smartart-editing=""
          style={{
            display: "flex",
            gap: 6,
            alignItems: "center",
            fontSize: 11,
          }}
        >
          <span style={{ flex: 1, opacity: 0.7 }}>{t(SMARTART.editing)}</span>
          <button
            type="button"
            data-smartart-cancel=""
            onMouseDown={(e) => e.preventDefault()}
            onClick={cancel}
          >
            {t(SMARTART.cancel)}
          </button>
          <button
            type="button"
            data-smartart-save=""
            onMouseDown={(e) => e.preventDefault()}
            onClick={commit}
          >
            {t(SMARTART.savePoint)}
          </button>
        </div>
      ) : null}
    </div>
  );
}

/** The outline numbers of `points` by depth: 1, 1.1, 1.2, 2, … */
export function outlineNumbers(points: readonly SmartArtPoint[]): string[] {
  const counters: number[] = [];
  return points.map((p) => {
    counters.length = p.depth + 1;
    for (let i = 0; i < p.depth; i++) counters[i] ??= 1;
    counters[p.depth] = (counters[p.depth] ?? 0) + 1;
    return counters.join(".");
  });
}

export function makeSmartArtPanel(
  host: BundleHost,
  store: SmartArtStore,
): React.ComponentType<PanelProps> {
  const subscribe = (l: () => void) => store.subscribe(l);
  const snapshot = () => store.current();
  // Made on first use: a live layer id may be asked for once.
  let layer: OverlayLayer | null = null;
  /** Outline the shape of `art` that shows `pointId`. */
  const highlight = async (art: SmartArt, pointId: string) => {
    const stays = documentStays(host);
    const member = art.members.find((m) =>
      m.points.some(([id]) => id === pointId),
    );
    if (!member) return;
    const [g] = await host.document.elementGeometry([member.frame]);
    if (!g?.pageId || !stays()) return;
    const b = boxOf(g);
    (layer ??= host.overlay.layer(POINT_LAYER_ID)).set([
      { pageId: g.pageId, rect: [b.y, b.x, b.y + b.h, b.x + b.w] },
    ]);
  };
  const Component: React.FC<PanelProps> = () => {
    const { t } = useStrings();
    const art = React.useSyncExternalStore(subscribe, snapshot, snapshot);
    const [said, setSaid] = React.useState("");
    React.useEffect(() => () => layer?.clear(), []);
    if (!art) {
      return (
        <div
          style={{ padding: 12, fontSize: 13, opacity: 0.7 }}
          data-smartart-panel="empty"
        >
          {t(SMARTART.empty)}
        </div>
      );
    }
    const numbers = outlineNumbers(art.points);
    return (
      <div
        data-smartart-panel="ready"
        style={{
          padding: 10,
          display: "flex",
          flexDirection: "column",
          gap: 4,
        }}
      >
        <div style={{ fontSize: 11, opacity: 0.7 }}>{t(SMARTART.heading)}</div>
        {art.points.map((p, i) => (
          <PointField
            key={`${p.id}\u0000${p.text}`}
            point={p}
            store={store}
            number={numbers[i]!}
            onFocus={() => void highlight(art, p.id)}
            onBlur={() => layer?.clear()}
            onSaved={() => setSaid(t(SMARTART.saved, { number: numbers[i]! }))}
          />
        ))}
        <div role="status" data-smartart-status="" style={{ fontSize: 11 }}>
          {said}
        </div>
        <div style={{ fontSize: 11, opacity: 0.6 }}>{t(SMARTART.hint)}</div>
      </div>
    );
  };
  return Component;
}
