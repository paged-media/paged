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

// The text target's commands (Direct Layout MN-3, the brief's 08.14): on
// the caret or the selected range in body text.
//
//   Clear local overrides   every property the text sets itself (its
//                           characters' or its paragraphs' own values, as
//                           the engine's provenance read names them) back
//                           to its styles': one batch of `clearProperty`
//                           (protocol 91), one undo step. A caret clears
//                           its paragraph; a range clears the range (and
//                           the paragraph values of the paragraphs it
//                           touches).
//   Explain formatting      X-Ray, which explains the live text selection.
//   Why this break?         the Typography panel, on the caret's lines.
//   Comment on text         the Comments panel on the range, its field
//                           focused.
//   Make text editable      the frame holding the text selected and the
//                           Template panel opened on it, where an author
//                           makes it a field. Offered only where the
//                           session may author a template: a filler's or
//                           a viewer's editor does not have it at all.
//   Apply style             `{ kind, styleId }`: a paragraph style on the
//                           touched paragraphs, a character style on the
//                           range; `styleChoices` lists what a menu offers.
//
// Text in a table cell is not their target yet: its offsets are the
// cell's own, which the story-range reads and `clearProperty`'s address
// do not take. They say so.

import type {
  CommandApplicability,
  CommandContribution,
  PagedEditor,
} from "@paged-media/shell";
import type {
  CanvasClient,
  ContentSelection,
  Mutation,
  PropertyFact,
  Role,
  ValueSource,
} from "@paged-media/client";
import { contentToChar, formatAddress } from "@paged-media/plugin-sdk";
import { t } from "@paged-media/strings";

import { frameHoldingCaret } from "../../ui/useTextEditing";
import { requestComment } from "../../panels/review/comment-request";
import { refusalOf } from "../object";
import { M } from "./messages";
import type { TargetCommandDeps, TargetReport } from "./deps";
import { displayStyleName } from "./table";
import {
  HERE,
  bodyText,
  bodyTextReason,
  live,
  needs,
  panelApplicability,
  paragraphAt,
  paragraphSpans,
  showPanel,
  storyParagraphs,
  asContributions,
} from "./live";

export const TEXT_COMMAND_IDS = {
  clearLocalOverrides: "paged.text.clearLocalOverrides",
  explainFormatting: "paged.text.explainFormatting",
  whyThisBreak: "paged.text.whyThisBreak",
  commentOnText: "paged.comments.commentOnText",
  makeTextEditable: "paged.template.makeTextEditable",
  applyStyle: "paged.text.applyStyle",
} as const;

const XRAY_PANEL = "paged.xray";
const TYPOGRAPHY_PANEL = "paged.typography";
export const COMMENTS_PANEL = "paged.comments";
const TEMPLATE_PANEL = "paged.template";

/** Who may make text a template field: an author, and an editor, who may
 *  take up authoring (the Template panel offers it). */
export function mayAuthorTemplates(role: Role): boolean {
  return role === "author" || role === "editor";
}

/** A source that is the text's own value, not its styles' or the default. */
const isLocal = (source: ValueSource): boolean =>
  source.kind === "character" ||
  source.kind === "paragraph" ||
  source.kind === "item";

/** The paths a provenance item's facts and runs set locally. */
export function localOverridePaths(item: {
  facts: readonly PropertyFact[];
  runs: ReadonlyArray<{ properties: readonly PropertyFact[] }>;
}): string[] {
  const out = new Set<string>();
  for (const f of [...item.facts, ...item.runs.flatMap((r) => r.properties)])
    if (f.path && isLocal(f.source)) out.add(f.path);
  return [...out];
}

/** The story-range address the selection's overrides are cleared on: a
 *  caret's paragraph, else the range (character offsets). */
function overrideRange(
  paras: readonly string[],
  sel: ContentSelection,
): [number, number] {
  const start = contentToChar(paras, sel.start);
  const end = contentToChar(paras, sel.end);
  if (start !== end) return [start, end];
  const spans = paragraphSpans(paras);
  const span = spans[paragraphAt(spans, start)] ?? [start, start];
  return [span[0], span[1]];
}

/** Clear the selection's local overrides: one batch, one undo step. The
 *  refusal (or "nothing to clear") in words, or null when it cleared. */
export async function clearLocalOverrides(
  client: Pick<CanvasClient, "send" | "mutate" | "provenance" | "isCurrent">,
  sel: ContentSelection,
  report: TargetReport,
): Promise<boolean> {
  const paras = await storyParagraphs(client, sel.storyId);
  if (!paras) {
    report("error", t(M.noStory));
    return false;
  }
  const [start, end] = overrideRange(paras, sel);
  const address = formatAddress({
    kind: "storyRange",
    story: sel.storyId,
    start,
    end,
  });
  const read = await client.provenance({ items: [{ address }] });
  const item = read.items[0];
  if (!item?.found) {
    report("error", item?.error ?? t(M.noStory));
    return false;
  }
  const paths = localOverridePaths(item);
  if (paths.length === 0) {
    report("info", t(M.noOverrides));
    return false;
  }
  // An edit landed between the read and now: the paths may not be the
  // text's any more.
  if (!client.isCurrent(read)) {
    report("error", t(M.stale));
    return false;
  }
  const ops = paths.map((path) => ({
    op: "clearProperty" as const,
    args: { address, path },
  }));
  const reply = await client.mutate(
    (ops.length === 1 ? ops[0] : { op: "batch", args: { ops } }) as Mutation,
    { label: t(M.clearLocalOverrides) },
  );
  const refusal = refusalOf(reply);
  if (refusal) report("error", refusal);
  return refusal === null;
}

/** One style a menu can offer: its id, its name, and the payload
 *  `paged.text.applyStyle` takes. */
export interface StyleChoice {
  styleId: string;
  name: string;
  payload: { kind: "paragraph" | "character"; styleId: string };
}

/** The document's paragraph or character styles, as choices of
 *  `paged.text.applyStyle` (the brief's "Paragraph style ›" and
 *  "Character style ›"); empty when they cannot be read. */
export async function styleChoices(
  client: Pick<CanvasClient, "collection">,
  kind: "paragraph" | "character",
): Promise<StyleChoice[]> {
  let rows: ReadonlyArray<{ selfId: string; name?: string | null }> = [];
  try {
    rows = await client.collection<{ selfId: string; name?: string | null }>(
      kind === "paragraph" ? "paragraphStyles" : "characterStyles",
    );
  } catch {
    rows = [];
  }
  return rows.map((r) => ({
    styleId: r.selfId,
    name: displayStyleName(r.name ?? r.selfId),
    payload: { kind, styleId: r.selfId },
  }));
}

/** Apply a paragraph style to the touched paragraphs, or a character
 *  style to the range: one op, one undo step. */
export async function applyTextStyle(
  client: Pick<CanvasClient, "send" | "mutate" | "collection">,
  sel: ContentSelection,
  kind: "paragraph" | "character",
  styleId: string,
  report: TargetReport,
): Promise<boolean> {
  const known = await styleChoices(client, kind);
  if (!known.some((c) => c.styleId === styleId)) {
    report("error", t(M.noStyle, { style: styleId }));
    return false;
  }
  const paras = await storyParagraphs(client, sel.storyId);
  if (!paras) {
    report("error", t(M.noStory));
    return false;
  }
  const start = contentToChar(paras, sel.start);
  const end = contentToChar(paras, sel.end);
  if (kind === "character" && start === end) {
    report("error", t(M.needsRange));
    return false;
  }
  const spans = paragraphSpans(paras);
  const first = paragraphAt(spans, start);
  const last = paragraphAt(spans, end);
  const whole: [number, number] = [spans[first]![0], spans[last]![1]];
  // One empty paragraph has no range to name: its index does.
  const args =
    kind === "paragraph"
      ? whole[0] === whole[1]
        ? { start, end, paragraph: first }
        : { start: whole[0], end: whole[1] }
      : { start, end };
  const reply = await client.mutate({
    op: "applyStyle",
    args: { storyId: sel.storyId, style: styleId, scope: kind, ...args },
  });
  const refusal = refusalOf(reply);
  if (refusal) report("error", refusal);
  return refusal === null;
}

/** The `{ kind, styleId }` payload of `paged.text.applyStyle`. */
function stylePayload(payload: unknown): {
  kind: "paragraph" | "character";
  styleId: string;
} {
  const p = payload as { kind: "paragraph" | "character"; styleId: string };
  return { kind: p.kind, styleId: p.styleId };
}

export function buildTextTargetCommands(
  deps: TargetCommandDeps,
): CommandContribution[] {
  const onText =
    (range = false) =>
    (state: unknown): CommandApplicability =>
      needs(state, "document") ?? bodyTextReason(state, range) ?? HERE;
  const onTextIn =
    (panelId: string, range = false) =>
    (state: unknown): CommandApplicability => {
      const own = onText(range)(state);
      return own.state !== "here"
        ? own
        : (panelApplicability(state, panelId) ?? HERE);
    };
  return asContributions([
    {
      id: TEXT_COMMAND_IDS.clearLocalOverrides,
      title: t(M.clearLocalOverrides),
      category: "Type",
      applicability: onText(),
      handler: async (paged: PagedEditor) => {
        deps.clear();
        const sel = bodyText(paged);
        if (!sel) return;
        await clearLocalOverrides(paged.client, sel, deps.report);
      },
    },
    {
      id: TEXT_COMMAND_IDS.explainFormatting,
      title: t(M.explainFormatting),
      category: "Type",
      applicability: onTextIn(XRAY_PANEL),
      handler: (paged: PagedEditor) => showPanel(paged, XRAY_PANEL),
    },
    {
      id: TEXT_COMMAND_IDS.whyThisBreak,
      title: t(M.whyThisBreak),
      category: "Type",
      applicability: onTextIn(TYPOGRAPHY_PANEL),
      handler: (paged: PagedEditor) => showPanel(paged, TYPOGRAPHY_PANEL),
    },
    {
      id: TEXT_COMMAND_IDS.commentOnText,
      title: t(M.commentOnText),
      category: "Review",
      applicability: onTextIn(COMMENTS_PANEL, true),
      handler: async (paged: PagedEditor) => {
        const sel = bodyText(paged);
        if (!sel || sel.start === sel.end) return;
        requestComment(
          paged.scope,
          {
            kind: "text",
            storyId: sel.storyId,
            start: sel.start,
            end: sel.end,
          },
          {
            elements: paged.selection.elementSelection,
            content: paged.contentSelection.contentSelection,
          },
        );
        await showPanel(paged, COMMENTS_PANEL);
      },
    },
    {
      id: TEXT_COMMAND_IDS.makeTextEditable,
      title: t(M.makeTextEditable),
      category: "Type",
      applicability: (state: unknown): CommandApplicability => {
        // A filler or a viewer has no such command (its feature rule
        // hides it too: `templateAuthorFeature`).
        if (!mayAuthorTemplates(deps.role()))
          return { state: "absent", reason: t(M.needsAuthor) };
        const doc = needs(state, "document");
        if (doc) return doc;
        const frames = (live(state).selection?.elementSelection ?? []).filter(
          (id) => id.kind === "textFrame",
        );
        const own =
          live(state).contentSelection?.contentSelection || frames.length !== 1
            ? bodyTextReason(state)
            : null;
        return own ?? panelApplicability(state, TEMPLATE_PANEL) ?? HERE;
      },
      handler: async (paged: PagedEditor) => {
        deps.clear();
        const sel = bodyText(paged);
        const selected = paged.selection.elementSelection.filter(
          (id) => id.kind === "textFrame",
        );
        const frame = sel
          ? await frameHoldingCaret(paged.client, sel)
          : selected.length === 1
            ? String(selected[0]!.id)
            : null;
        if (!frame) {
          deps.report("error", t(M.noFrame));
          return;
        }
        // The frame, not its text: the Template panel makes the selected
        // item a field.
        if (sel) paged.contentSelection.setContentSelection(null);
        const applied = await paged.client.setElementSelection(
          [{ kind: "textFrame", id: frame } as never],
          "replace",
        );
        paged.selection.setElementSelection(applied);
        try {
          paged.selection.setElementGeometry(
            await paged.client.elementGeometry(applied),
          );
        } catch {
          /* geometry is selection chrome: its absence never blocks this. */
        }
        await showPanel(paged, TEMPLATE_PANEL);
      },
    },
    {
      id: TEXT_COMMAND_IDS.applyStyle,
      title: t(M.applyStyle),
      category: "Type",
      // ADR 323 — a typed command: which style, of which kind.
      args: {
        kind: "struct",
        fields: {
          kind: { kind: "enum", members: ["paragraph", "character"] },
          styleId: { kind: "text" },
        },
      },
      applicability: onText(),
      handler: async (paged: PagedEditor, payload?: unknown) => {
        deps.clear();
        const sel = bodyText(paged);
        if (!sel) return;
        const { kind, styleId } = stylePayload(payload);
        await applyTextStyle(paged.client, sel, kind, styleId, deps.report);
      },
    },
  ]);
}
