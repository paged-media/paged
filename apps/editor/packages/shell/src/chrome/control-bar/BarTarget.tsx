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

// The control bar's target chip (editor ADR 1254; studies 07.05, 09.13):
// first in every layout, it says what the controls act on ("Headline ·
// 4 words", "Rectangle", "3 objects") and, for a text frame, offers the
// Frame | Text switch: the frame as an object, or the text inside it
// (a caret at its start). It extends the frame levels of editor ADR 1215
// (frame-levels.tsx) to text frames. An application (editor ADR 1267) has
// no levels of its text, and none to name where the caret stands or nothing
// is selected: what one works on is the document.

import type { ElementId } from "@paged-media/client";
import { useStrings } from "@paged-media/strings";
import { useEffect, useState } from "react";

import { useObjectModel } from "../../catalog/object-model";
import { useOptionalCanvasClient } from "../../state/canvas-client-context";
import { useOptionalContentSelection } from "../../state/content-selection-context";
import { useOptionalDocument } from "../../state/document-context";
import {
  applicationOf,
  useModuleDocument,
} from "../../state/documents/document-kind";
import { useEditorScope } from "../../state/editor-scope";
import { useContextStays } from "../../state/edit-context-stack";
import { frameTextRange } from "../../state/frame-text";
import { useOptionalRegistries } from "../../state/registries-context";
import { useOptionalSelection } from "../../state/selection-context";
import { useOptionalTableSelection } from "../../state/table-selection-context";
import {
  FrameLevelSwitch,
  useFrameLevels,
  type FrameLevelsView,
} from "../frame-levels";
import { CONTROL_BAR as M } from "./messages";

type Client = NonNullable<ReturnType<typeof useOptionalCanvasClient>>;

/** The host's table commands: the cell selected as a cell, and the caret
 *  at the start of its text. */
const SELECT_CELL = "paged.table.selectCell";
const EDIT_CELL_TEXT = "paged.table.editCellText";

interface StoryText {
  paragraphs: Array<{ runs: Array<{ text: string }> }>;
}

const WORDS =
  typeof Intl !== "undefined" && "Segmenter" in Intl
    ? new Intl.Segmenter(undefined, { granularity: "word" })
    : null;

/** Words in a text, as the Info panel counts them. */
export function countWords(text: string): number {
  if (text === "") return 0;
  if (WORDS) {
    let n = 0;
    for (const s of WORDS.segment(text)) if (s.isWordLike) n++;
    return n;
  }
  return (text.match(/[\p{L}\p{N}]+(?:['’][\p{L}\p{N}]+)*/gu) ?? []).length;
}

const utf8 = new TextEncoder();

/** The text of a byte range of a story (paragraphs joined by "\n"). */
function rangeText(story: StoryText, start: number, end: number): string {
  const all = story.paragraphs
    .map((p) => p.runs.map((r) => r.text).join(""))
    .join("\n");
  return new TextDecoder().decode(
    utf8.encode(all).subarray(start, Math.max(start, end)),
  );
}

async function readStory(client: Client, storyId: string) {
  try {
    const reply = (await client.send({
      kind: "requestStoryContent",
      payload: { storyId },
    } as never)) as {
      kind: string;
      payload?: { content?: StoryText | null };
    };
    return reply.kind === "storyContentResult"
      ? (reply.payload?.content ?? null)
      : null;
  } catch {
    return null;
  }
}

/** The frame the text is named by: the one the caret is laid out in
 *  (`at`), or, with no geometry (overset, not composed yet), the first
 *  frame of the story's thread. */
async function frameOfText(
  client: Client,
  storyId: string,
  at: string | null | undefined,
): Promise<string | null> {
  if (at) return at;
  const links = await client.frameChain(storyId).catch(() => []);
  return links[0]?.frameId ?? null;
}

/** The name an object goes by: its own, else its kind. */
async function nameOf(
  model: ReturnType<typeof useObjectModel>,
  id: ElementId,
  fallback: string,
): Promise<string> {
  if (!model) return fallback;
  try {
    const r = await model.objects.get(model.addressOf(id), "itemName");
    return r.kind === "value" && typeof r.value === "string" && r.value !== ""
      ? r.value
      : fallback;
  } catch {
    return fallback;
  }
}

const KIND_NAMES: Record<string, (typeof M)[keyof typeof M]> = {
  textFrame: M.kindTextFrame,
  rectangle: M.kindRectangle,
  oval: M.kindOval,
  polygon: M.kindPolygon,
  graphicLine: M.kindLine,
  group: M.kindGroup,
  image: M.kindImage,
};

/** What the chip says, read once per target. */
function useTargetText(): string {
  const strings = useStrings();
  const client = useOptionalCanvasClient();
  const model = useObjectModel();
  const doc = useOptionalDocument();
  const own = useModuleDocument();
  const selection = useOptionalSelection();
  const text = useOptionalContentSelection();
  const ids = selection?.elementSelection ?? [];
  const sel = text?.contentSelection;
  // The text is named by the frame the caret is laid out in, which the
  // selection already knows: a typed key moves the caret, seldom its frame,
  // so it asks the engine for nothing here.
  const content = sel
    ? {
        storyId: sel.storyId,
        frameId: text.caret?.frameId ?? null,
        cell: !!sel.cell,
        range: sel.end > sel.start ? [sel.start, sel.end] : null,
      }
    : null;
  const key = JSON.stringify({ ids, content });
  const [said, setSaid] = useState("");
  useEffect(() => {
    const { ids: list, content: sel } = JSON.parse(key) as {
      ids: ElementId[];
      content: {
        storyId: string;
        frameId: string | null;
        cell: boolean;
        range: [number, number] | null;
      } | null;
    };
    let live = true;
    void (async () => {
      let next: string;
      if (sel && client) {
        const frameId = await frameOfText(client, sel.storyId, sel.frameId);
        const name = frameId
          ? await nameOf(
              model,
              { kind: "textFrame", id: frameId } as unknown as ElementId,
              strings.t(M.textName),
            )
          : strings.t(M.textName);
        if (sel.cell) {
          // No count: the offsets are the cell's, not the story's (09.21).
          next = strings.t(M.targetInCell, { name });
        } else if (sel.range) {
          const story = await readStory(client, sel.storyId);
          const count = story ? countWords(rangeText(story, ...sel.range)) : 0;
          next = strings.t(M.targetWords, { name, count });
        } else next = strings.t(M.targetCaret, { name });
      } else if (list.length === 1) {
        const kind = (list[0] as unknown as { kind?: string }).kind ?? "";
        const kindName = KIND_NAMES[kind];
        next = await nameOf(
          model,
          list[0]!,
          kindName ? strings.t(kindName) : kind,
        );
      } else if (list.length > 1) {
        next = strings.t(M.targetObjects, { count: list.length });
      } else next = "";
      if (live) setSaid(next);
    })();
    return () => {
      live = false;
    };
  }, [key, client, model, strings]);
  if (doc?.loading) return strings.t(M.targetOpening);
  if (!doc?.handle) return strings.t(own ? M.targetDocument : M.targetNone);
  return said || strings.t(M.targetDocument);
}

/** The Cell | Cell text switch (09.21), for a caret or text in a table
 *  cell, or one cell selected as a cell, through the table's own commands:
 *  up, Select cell (the caret leaves, the cell is selected); down, Edit
 *  cell text (a caret at the start of the cell's text). */
function useCellLevels(): Levels | null {
  const strings = useStrings();
  const registries = useOptionalRegistries();
  const tables = useOptionalTableSelection();
  const contentCtx = useOptionalContentSelection();
  const content = contentCtx?.contentSelection ?? null;
  const cell = tables?.cell ?? null;
  const oneCell =
    !!cell &&
    (!cell.focus ||
      (cell.focus.row === cell.row && cell.focus.col === cell.col));
  if (!contentCtx || !(content?.cell || (oneCell && !content))) return null;
  const level = content ? "text" : "cell";
  const run = (id: string) => () =>
    void registries?.commands.invoke(id).catch(() => {});
  return {
    label: strings.t(M.targetCellLevel),
    level,
    levels: [
      ["cell", strings.t(M.targetCell), run(SELECT_CELL)],
      ["text", strings.t(M.targetCellText), run(EDIT_CELL_TEXT)],
    ],
  };
}

/** The levels of a target: its current one, and each with its way there. */
interface Levels {
  label: string;
  level: string;
  levels: ReadonlyArray<readonly [string, string, () => void]>;
}

/** The levels of a target, the current one checked. */
function LevelSwitch(props: Levels) {
  return (
    <span
      role="radiogroup"
      aria-label={props.label}
      data-bar-target-level={props.level}
      className="pg-bar-segments"
    >
      {props.levels.map(([l, name, go]) => (
        <button
          key={l}
          type="button"
          role="radio"
          aria-checked={props.level === l}
          data-target-level={l}
          onClick={go}
        >
          {name}
        </button>
      ))}
    </span>
  );
}

/** The Frame | Text switch, for one text frame or text inside one. */
function useTextLevels(): Levels | null {
  const strings = useStrings();
  const client = useOptionalCanvasClient();
  const selection = useOptionalSelection();
  const contentCtx = useOptionalContentSelection();
  const content = contentCtx?.contentSelection ?? null;
  const geometry = selection?.elementGeometry ?? [];
  const ids = selection?.elementSelection ?? [];
  const frame =
    ids.length === 1 &&
    (ids[0] as unknown as { kind?: string }).kind === "textFrame"
      ? geometry.find((g) => JSON.stringify(g.id) === JSON.stringify(ids[0]))
      : undefined;
  if (!client || !selection || !contentCtx) return null;
  if (!content && !frame?.storyId) return null;
  if (content?.cell) return null;
  const level = content ? "text" : "frame";

  // Into the frame's own text: its first line, not the story's start
  // (the second frame of a thread; 09.13).
  const toText = () => {
    const storyId = frame?.storyId;
    if (!storyId || !frame) return;
    const frameId = String((frame.id as unknown as { id: unknown }).id);
    void frameTextRange(client, storyId, frameId).then(({ start }) =>
      contentCtx.setContentSelection({
        storyId,
        start,
        end: start,
      } as never),
    );
  };
  const toFrame = () => {
    if (!content) return;
    void (async () => {
      const frameId = await frameOfText(
        client,
        content.storyId,
        contentCtx.caret?.frameId,
      );
      contentCtx.setContentSelection(null);
      if (!frameId) return;
      const applied = await client.setElementSelection(
        [{ kind: "textFrame", id: frameId } as unknown as ElementId],
        "replace",
      );
      selection.setElementSelection(applied);
      selection.setElementGeometry(await client.elementGeometry(applied));
    })();
  };

  return {
    label: strings.t(M.targetLevel),
    level,
    levels: [
      ["frame", strings.t(M.targetFrame), toFrame],
      ["text", strings.t(M.targetText), toText],
    ],
  };
}

/** The target, first on the bar, in the bar's two rows. One that has levels
 *  is named over them ("Headline · 4 words" over Frame | Text); one that
 *  has none stands under what kind of target it is ("Objects" over
 *  "Rectangle"). `context` is that kind, in the bar's words. */
export function BarTarget({ context }: { context: string }) {
  const own = useModuleDocument();
  const stays = useContextStays();
  const client = useOptionalCanvasClient();
  const application = applicationOf(useEditorScope()) !== null;
  const typing = useOptionalContentSelection()?.contentSelection != null;
  const selected = (useOptionalSelection()?.elementSelection.length ?? 0) > 0;
  const open = useOptionalDocument()?.handle != null;
  // The selection of a document the engine does not hold, or one that is
  // what its context edits, is its module's, whose controls say what they
  // act on.
  if (own || stays || (application && open && (typing || !selected)))
    return null;
  const view = { context, levelled: !application };
  return client ? <FrameTarget {...view} /> : <Target {...view} frame={null} />;
}

interface TargetView {
  context: string;
  /** A text or a cell is offered the frame around it. */
  levelled: boolean;
}

function FrameTarget(view: TargetView) {
  return <Target {...view} frame={useFrameLevels()} />;
}

function Target({
  context,
  levelled,
  frame,
}: TargetView & { frame: FrameLevelsView | null }) {
  const strings = useStrings();
  const name = useTargetText();
  const cell = useCellLevels();
  const text = useTextLevels();
  const levels = levelled ? (text ?? cell) : null;
  const named = (
    <span
      // Announced as it changes: what the controls after it edit.
      role="status"
      aria-label={strings.t(M.target)}
      data-bar-target-name=""
      title={name}
    >
      {name}
    </span>
  );
  // Nothing open: said once, and not as a chosen target.
  const nothing = context === name;
  if (!levels && !frame)
    return (
      <span data-bar-target="" className="pg-bar-field">
        <span className="pg-bar-label">
          <span className="pg-bar-label-name">{nothing ? null : context}</span>
        </span>
        <span className="pg-bar-control">
          <span
            className="pg-bar-target-value"
            data-bar-target-nothing={nothing ? "" : undefined}
          >
            {named}
          </span>
        </span>
      </span>
    );
  return (
    <span data-bar-target="" className="pg-bar-field">
      <span className="pg-bar-label">
        <span className="pg-bar-target-name">{named}</span>
      </span>
      <span className="pg-bar-control">
        {levels ? <LevelSwitch {...levels} /> : null}
        {frame ? <FrameLevelSwitch view={frame} /> : null}
      </span>
    </span>
  );
}
