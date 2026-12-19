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

// One text frame on the bar (studies 09.13, 09.14), after the object's
// own groups (CB-2a). The text frame's group: Edit text, which puts the
// caret at the start of THIS frame's own text (its first line, not the
// story's start: the second frame of a thread), its columns and gutter,
// and where its story goes from here (Story ends, Continues, Overset). The
// target chip's Frame | Text switch is the level (`BarTarget`): Text goes
// to the same place as Edit text, Frame back to this frame.
//
// When the story runs past the frame, the overset group: how many lines
// the hidden text would set ("3 lines"), Show text — the hidden lines to
// read, writing nothing — and Continue story, which loads the out-port to
// flow it on (the threading of 09.15). The facts are the engine's
// (`explain`, aspect `overset`); nothing here guesses them.

import type { ElementId, PageId } from "@paged-media/client";
import {
  frameTextRange,
  useCanvasClient,
  useContentSelection,
  useOptionalThreading,
  useSelection,
} from "@paged-media/shell";
import { BAR_CONTEXT, useFrameFlow } from "@paged-media/shell/control-bar-ui";
import { t, useStrings } from "@paged-media/strings";
import { useLayoutEffect, useRef, useState } from "react";

import { textBar, type TextBarContribution } from "./kit";
import { TEXT } from "./messages";

const FRAME = [BAR_CONTEXT.textFrame] as const;
const OVERSET = [BAR_CONTEXT.overset] as const;

/** The one selected text frame, its story and page. */
function useTextFrame(): {
  id: ElementId;
  frameId: string;
  storyId: string | null;
  pageId: PageId | null;
} | null {
  const { elementSelection, elementGeometry } = useSelection();
  if (elementSelection.length !== 1) return null;
  const id = elementSelection[0]!;
  if ((id as { kind?: string }).kind !== "textFrame") return null;
  const key = JSON.stringify(id);
  const g = elementGeometry.find((x) => JSON.stringify(x.id) === key);
  return {
    id,
    frameId: String((id as { id: unknown }).id),
    storyId: g?.storyId ?? null,
    pageId: (g?.pageId as PageId | null | undefined) ?? null,
  };
}

function EditText() {
  const strings = useStrings();
  const client = useCanvasClient();
  const { setContentSelection } = useContentSelection();
  const frame = useTextFrame();
  const storyId = frame?.storyId ?? null;
  return (
    <button
      type="button"
      data-control-field="edit-text"
      title={strings.t(TEXT.editTextTitle)}
      disabled={!frame || !storyId}
      onClick={() => {
        if (!frame || !storyId) return;
        void frameTextRange(client, storyId, frame.frameId).then(({ start }) =>
          setContentSelection({ storyId, start, end: start }),
        );
      }}
      style={buttonStyle}
    >
      {strings.t(TEXT.editText)}
    </button>
  );
}

function ThreadState() {
  const strings = useStrings();
  const frame = useTextFrame();
  const flow = useFrameFlow(frame?.id ?? null);
  if (!flow) return <span style={readout}>…</span>;
  const state = flow.next ? "continues" : flow.overset ? "overset" : "ends";
  const words = {
    continues: [TEXT.threadContinues, TEXT.threadContinuesTitle],
    overset: [TEXT.threadOverset, TEXT.threadOversetTitle],
    ends: [TEXT.threadEnds, TEXT.threadEndsTitle],
  } as const;
  const [word, title] = words[state];
  return (
    <span
      data-control-field="thread-state"
      data-thread-state={state}
      title={strings.t(title)}
      style={{
        ...readout,
        color: state === "overset" ? "var(--pg-danger)" : readout.color,
      }}
    >
      {strings.t(word)}
    </span>
  );
}

function OversetLines() {
  const strings = useStrings();
  const frame = useTextFrame();
  const flow = useFrameFlow(frame?.id ?? null);
  const lines = flow?.oversetLines;
  return (
    <span
      data-control-field="overset-lines"
      data-overset-lines={lines ?? undefined}
      title={strings.t(TEXT.oversetTitle)}
      style={{ ...readout, color: "var(--pg-danger)" }}
    >
      {!flow
        ? "…"
        : typeof lines === "number"
          ? strings.t(TEXT.oversetLines, { count: lines })
          : strings.t(TEXT.oversetCharacters, {
              count: flow.oversetCharacters,
            })}
    </span>
  );
}

/** Show text: the hidden lines, read-only; Escape or Close dismisses. */
function ShowText() {
  const strings = useStrings();
  const frame = useTextFrame();
  const flow = useFrameFlow(frame?.id ?? null);
  const [open, setOpen] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  const close = useRef<HTMLButtonElement>(null);
  useLayoutEffect(() => {
    if (open) close.current?.focus();
  }, [open]);
  const dismiss = () => {
    setOpen(false);
    trigger.current?.focus();
  };
  const preview = flow?.oversetPreview ?? [];
  const more = (flow?.oversetLines ?? 0) > preview.length;
  return (
    <span style={{ position: "relative", display: "inline-flex" }}>
      <button
        ref={trigger}
        type="button"
        data-control-field="show-overset"
        aria-expanded={open}
        title={strings.t(TEXT.showTextTitle)}
        disabled={!flow?.overset}
        onClick={() => (open ? dismiss() : setOpen(true))}
        style={buttonStyle}
      >
        {strings.t(TEXT.showText)}
      </button>
      {open ? (
        <div
          role="dialog"
          aria-label={strings.t(TEXT.hiddenText)}
          data-overset-preview=""
          onKeyDown={(e) => {
            if (e.key !== "Escape") return;
            e.stopPropagation();
            dismiss();
          }}
          style={popover}
        >
          <div style={popoverTitle}>{strings.t(TEXT.hiddenText)}</div>
          {preview.map((line, i) => (
            <p key={i} data-overset-line={i} style={lineStyle}>
              {line}
            </p>
          ))}
          {more ? (
            <p style={{ ...lineStyle, color: "var(--pg-muted-fg)" }}>
              {strings.t(TEXT.hiddenTextMore)}
            </p>
          ) : null}
          <button
            ref={close}
            type="button"
            data-overset-close=""
            onClick={dismiss}
            style={{ ...buttonStyle, alignSelf: "flex-end" }}
          >
            {strings.t(TEXT.close)}
          </button>
        </div>
      ) : null}
    </span>
  );
}

/** Continue story: the out-port loaded, to flow the story on (09.15). */
function ContinueStory() {
  const strings = useStrings();
  const frame = useTextFrame();
  const threading = useOptionalThreading();
  return (
    <button
      type="button"
      data-control-field="continue-story"
      title={strings.t(TEXT.continueStoryTitle)}
      disabled={!frame || !threading}
      onClick={() => {
        if (!frame || !threading) return;
        threading.loadCursor({
          sourceFrameId: frame.frameId,
          sourcePageId: frame.pageId,
        });
      }}
      style={buttonStyle}
    >
      {strings.t(TEXT.continueStory)}
    </button>
  );
}

export function frameContribution(): TextBarContribution {
  const { g, c } = textBar();
  return {
    groups: [
      // After the object's transform (10) and fill and stroke (12, 14).
      g("textFrame", t(TEXT.textFrame), FRAME, 15, {
        priority: 75,
        detail: { panel: "paged.text-frame-options" },
      }),
      g("overset", t(TEXT.overset), OVERSET, 16, {
        priority: 85,
        collapse: "never",
        detail: { panel: "paged.story-inspector" },
      }),
    ],
    controls: [
      c("editText", "textFrame", t(TEXT.editText), FRAME, {
        type: "action",
        minWidth: 72,
        aliases: ["type", "caret", "enter"],
        render: EditText,
      }),
      c("columns", "textFrame", t(TEXT.columns), FRAME, {
        type: "number",
        property: "textFrameColumnCount",
      }),
      c("gutter", "textFrame", t(TEXT.gutter), FRAME, {
        type: "length",
        property: "textFrameColumnGutter",
        priority: 20,
      }),
      c("threadState", "textFrame", t(TEXT.thread), FRAME, {
        type: "readout",
        minWidth: 84,
        render: ThreadState,
      }),
      c("oversetLines", "overset", t(TEXT.overset), OVERSET, {
        type: "readout",
        minWidth: 64,
        render: OversetLines,
      }),
      c("showOverset", "overset", t(TEXT.showText), OVERSET, {
        type: "action",
        minWidth: 76,
        aliases: ["hidden", "overset", "preview"],
        render: ShowText,
      }),
      c("continueStory", "overset", t(TEXT.continueStory), OVERSET, {
        type: "action",
        minWidth: 104,
        aliases: ["thread", "flow", "link"],
        render: ContinueStory,
      }),
    ],
  };
}

const readout: React.CSSProperties = {
  fontSize: 12,
  color: "var(--pg-fg)",
  whiteSpace: "nowrap",
  fontVariantNumeric: "tabular-nums",
};

const buttonStyle: React.CSSProperties = {
  height: 26,
  padding: "0 8px",
  border: "1px solid var(--chrome-divider)",
  borderRadius: "var(--radius-sm)",
  background: "transparent",
  color: "var(--pg-fg)",
  fontSize: 12,
  whiteSpace: "nowrap",
  cursor: "pointer",
};

const popover: React.CSSProperties = {
  position: "absolute",
  top: "calc(100% + 6px)",
  left: 0,
  zIndex: 30,
  width: 280,
  display: "flex",
  flexDirection: "column",
  gap: 4,
  padding: 10,
  border: "1px solid var(--chrome-border)",
  borderRadius: "var(--radius-md)",
  background: "var(--pg-surface, var(--pg-bg))",
  boxShadow: "var(--shadow-popover, 0 6px 20px rgba(0,0,0,.18))",
};

const popoverTitle: React.CSSProperties = {
  fontSize: 11,
  fontWeight: 600,
  color: "var(--pg-muted-fg)",
};

const lineStyle: React.CSSProperties = {
  margin: 0,
  fontSize: 12,
  color: "var(--pg-fg)",
  whiteSpace: "pre-wrap",
};
