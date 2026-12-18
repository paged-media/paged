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

// The Paragraph section's parts beyond its fields (the Direct Layout
// brief's 17.11), shared by the Paragraph panel and the Properties
// inspector's Paragraph section:
//
//   · the paragraph style the text is in, leading the section, with
//     "Edit style…" (the shared definition's review, in Paragraph styles);
//   · the indent diagram: the left, right and first-line indents drawn on
//     a paragraph, with the line's start and end marked for its writing
//     direction (right to left puts the start on the right);
//   · "Check breaks": the Typography debugger on this paragraph's story,
//     its lines tinted on the canvas (editor ADR 1238).

import {
  CockpitBtn,
  cockpitActionsOf,
  displayName,
  setViewToggle,
  useCollection,
  useContentSelection,
  useEditorScope,
  useObjectProperty,
} from "@paged-media/shell";
import type { ParagraphStyleSummary } from "@paged-media/client";
import { defineMessages, useStrings } from "@paged-media/strings";

import { useEditStyle } from "../../style-review/edit-style";

const M = defineMessages("app.paragraphExtras", {
  style: "Paragraph style",
  mixed: "Mixed",
  editStyle: "Edit style…",
  indents: "Indents",
  lineStart: "Line start",
  lineEnd: "Line end",
  checkBreaks: "Check breaks",
  checkBreaksTitle:
    "Open the Typography debugger on this story: how tightly each line is set and why it broke there",
});

const PARAGRAPH_STYLES_PANEL = "paged.paragraph-styles";
const TYPOGRAPHY_PANEL = "paged.typography";

/** The paragraph style the selected text is in, and "Edit style…". */
export function ParagraphStyleRow() {
  const strings = useStrings();
  const scope = useEditorScope();
  const edit = useEditStyle();
  const applied = useObjectProperty({
    path: "appliedParagraphStyle",
    scope: "content",
  });
  const styles = useCollection<ParagraphStyleSummary>("paragraphStyles");
  const s = applied.state;
  if (s.state !== "value" && s.state !== "mixed") return null;
  const id = s.state === "value" && typeof s.value === "string" ? s.value : "";
  const name =
    s.state === "mixed"
      ? strings.t(M.mixed)
      : displayName(styles?.find((x) => x.selfId === id)?.name ?? id);
  return (
    <div
      className="flex items-center gap-2"
      data-paragraph-style-row={s.state === "mixed" ? "mixed" : id}
    >
      <span className="pg-label">{strings.t(M.style)}</span>
      <span className="min-w-0 flex-1 truncate text-xs">{name}</span>
      {id ? (
        <CockpitBtn
          sm
          testId="paragraph-edit-style"
          onClick={() => {
            // The review shows in Paragraph styles, beside the list.
            cockpitActionsOf(scope).openPanel?.(PARAGRAPH_STYLES_PANEL);
            edit(`style:paragraph/${id}`);
          }}
        >
          {strings.t(M.editStyle)}
        </CockpitBtn>
      ) : null}
    </div>
  );
}

const num = (s: { state: string; value?: unknown }): number | null =>
  s.state === "value" && typeof s.value === "number" ? s.value : null;

/** The indents on a paragraph, start and end marked for its direction. */
export function IndentDiagram() {
  const strings = useStrings();
  const left = useObjectProperty({
    path: "paragraphLeftIndent",
    scope: "content",
  });
  const right = useObjectProperty({
    path: "paragraphRightIndent",
    scope: "content",
  });
  const first = useObjectProperty({
    path: "paragraphFirstLineIndent",
    scope: "content",
  });
  const direction = useObjectProperty({
    path: "paragraphDirection",
    scope: "content",
  });
  if (left.state.state === "none") return null;
  const rtl =
    direction.state.state === "value" && direction.state.value === "rtl";
  const l = num(left.state) ?? 0;
  const r = num(right.state) ?? 0;
  const f = num(first.state) ?? 0;
  // 200 pt of measure across 160 px; indents drawn to that scale, kept
  // inside the drawing.
  const W = 160;
  const k = W / 200;
  const clamp = (x: number) => Math.max(0, Math.min(W, x));
  const x0 = clamp(l * k);
  const x1 = clamp(W - r * k);
  // The first line's indent counts from the line's start.
  const firstX = rtl ? clamp(x1 - f * k) : clamp(x0 + f * k);
  const lines = [0, 1, 2].map((i) => {
    const y = 8 + i * 9;
    if (i === 0) return rtl ? [x0, y, firstX] : [firstX, y, x1];
    return [x0, y, x1];
  });
  return (
    <div
      data-indent-diagram={rtl ? "rtl" : "ltr"}
      className="flex flex-col gap-1"
      aria-label={strings.t(M.indents)}
    >
      <svg width={W} height={36} aria-hidden="true">
        {lines.map(([a, y, b], i) => (
          <line
            key={i}
            x1={a}
            y1={y}
            x2={b}
            y2={y}
            stroke="var(--pg-fg)"
            strokeWidth={3}
            strokeOpacity={0.55}
          />
        ))}
      </svg>
      <div className="flex justify-between text-[10px] text-muted-foreground">
        <span data-indent-edge={rtl ? "end" : "start"}>
          {strings.t(rtl ? M.lineEnd : M.lineStart)}
        </span>
        <span data-indent-edge={rtl ? "start" : "end"}>
          {strings.t(rtl ? M.lineStart : M.lineEnd)}
        </span>
      </div>
    </div>
  );
}

/** "Check breaks": the Typography debugger on the selected text. */
export function CheckBreaks() {
  const strings = useStrings();
  const scope = useEditorScope();
  const { contentSelection } = useContentSelection();
  return (
    <div title={strings.t(M.checkBreaksTitle)}>
      <CockpitBtn
        sm
        testId="paragraph-check-breaks"
        disabled={!contentSelection}
        onClick={() => {
          setViewToggle(scope, "typography", true);
          cockpitActionsOf(scope).openPanel?.(TYPOGRAPHY_PANEL);
        }}
      >
        {strings.t(M.checkBreaks)}
      </CockpitBtn>
    </div>
  );
}
