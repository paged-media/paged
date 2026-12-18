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

// Bullets and numbering (paged.bullets-numbering; the brief's 17.01,
// Type → Lists) over the paragraphs at the caret or in the selection.
//
// Three parts, top to bottom:
//
//   · CURRENT LIST — what the paragraphs carry, as the engine numbers them
//     (protocol 92's `numbering` lookup, engine ADR 1390): the list kind,
//     the named list, the level and the labels the composer sets, an
//     assignment that comes from the paragraph style included. A read that
//     fails says "Current list unknown" with Retry; it never shows a
//     conclusive "None".
//   · PROPOSED ASSIGNMENT — a draft: Numbers, Bullets or None, the named
//     list, the level, how numbering continues or restarts, the number
//     format. Opening the panel writes nothing; Apply list writes the
//     changed fields as ONE batch (one undo step); Cancel drops the draft.
//     Restart at N restarts the first selected paragraph and continues the
//     others (`restartNumbering`, Word's op with its exact undo), so three
//     items restarted at 7 read 7, 8, 9 and the list goes on from 10. The
//     numbers the draft gives are previewed from a copy of the document in
//     a second engine (list-reads.ts), the engine's own numbering.
//   · MARKER — the marker's look, one write per change, each an object
//     field (Bind to data…): the number expression and its character
//     style, or the bullet glyph, the text after it and its character
//     style; the paragraph's indents.
//
// Named lists (17.10) sit below, each linking to its continuity options
// (named-lists.tsx).
//
// ONE path stays on the selection binding: `paragraphNumberingContinue`
// is three-state on the wire (Bool, or Text("") = inherit) while its
// schema row says `text`, so `host.objects` would refuse the Bool. The
// draft's "[Style default]" writes it with the other fields through
// `setElementProperty`.

import { useState } from "react";

import type { CompositionNode } from "@paged-media/catalog";
import {
  CatalogRegistryProvider,
  CockpitBtn,
  CockpitPanelHeader,
  CockpitRow,
  CockpitSection,
  CompositionRenderer,
  ObjectFieldFrame,
  PAGED_INPUT_COLLECTION_SELECT,
  PropertyField,
  asPropertyFields,
  displayName,
  mutateReported,
  useBindings,
  useCanvasClient,
  useCollection,
  useContentSelection,
  useObjectBinding,
} from "@paged-media/shell";
import type {
  ContentSelection,
  Mutation,
  NumberingListSummary,
  Value,
} from "@paged-media/client";
import { LoadFailed, StatusLine, Tab, TabList } from "@paged-media/panel-kit";
import { KitSelect, NumberInput } from "@paged-media/ui";
import { defineMessages, useStrings } from "@paged-media/strings";

import { appCatalogRegistry } from "../catalog-registry";
import {
  paragraphStarts,
  selectedParagraphs,
  shownLabel,
  useNumberingPreview,
  useStoryLists,
  type PreviewRead,
  type StoryLists,
} from "./list-reads";
import { NamedLists } from "./named-lists";

const M = defineMessages("app.conceptBulletsPanel", {
  title: "Bullets and numbering",
  currentList: "Current list",
  currentUnknown:
    "Current list unknown. This file's assignment cannot be read.",
  reading: "Reading the list…",
  currentNone: "Not in a list",
  mixed: "Mixed",
  defaultList: "Default list",
  levelN: "Level {level}",
  labels: "{first}–{last}",
  acrossStories:
    "This list continues across stories. The numbers here are counted within this story; the engine does not report the count carried on from earlier stories yet.",
  noCaret:
    "Place a text caret or select paragraphs to see and change their list.",
  proposed: "Proposed assignment",
  listKind: "List kind",
  numbers: "Numbers",
  bullets: "Bullets",
  none: "None",
  namedList: "Named list",
  unchanged: "Unchanged",
  level: "Level",
  mode: "Mode",
  styleDefault: "[Style default]",
  continueFromPrevious: "Continue from previous number",
  restartAt: "Restart at",
  startAt: "Start at",
  numberFormat: "Number format",
  noneNote: "The paragraphs leave the list: no marker, no number.",
  previewNo: "No.",
  previewText: "Preview",
  next: "Next item · {label}",
  checking: "Numbering the draft…",
  previewUnavailable:
    "No preview of the draft's numbers: this editor cannot open a second copy of the document.",
  previewFailed: "The draft's numbers could not be read: {reason}",
  cancel: "Cancel",
  apply: "Apply list",
  marker: "Marker",
  markerNote: "Each change here applies to the selected paragraphs at once.",
  number: "Number",
  charStyle: "Char style",
  glyph: "Glyph",
  textAfter: "Text after",
});

const TEXT_BINDINGS = {
  listType: { scope: "content" as const, path: "paragraphListType" },
  level: { scope: "content" as const, path: "paragraphNumberingLevel" },
  bullet: { scope: "content" as const, path: "paragraphBulletCharacter" },
  format: { scope: "content" as const, path: "paragraphNumberingFormat" },
  expression: {
    scope: "content" as const,
    path: "paragraphNumberingExpression",
  },
  textAfter: { scope: "content" as const, path: "paragraphBulletsTextAfter" },
  startAt: { scope: "content" as const, path: "paragraphNumberingStartAt" },
};

/** Three-state on the wire; see the module header. */
const CONTINUE_BINDING = {
  continue: {
    kind: "selectionProperty" as const,
    scope: "content" as const,
    path: "paragraphNumberingContinue" as const,
  },
};

/** IDML `NumberingFormat` sample strings — the counter style the
 *  renderer reads from the text before the first comma. */
const NUMBERING_FORMATS = [
  "1, 2, 3, 4...",
  "01, 02, 03...",
  "I, II, III, IV...",
  "i, ii, iii, iv...",
  "A, B, C, D...",
  "a, b, c, d...",
];

/** A character-style picker over the document's `characterStyles`
 *  (the marker's style; `[None]` = the empty string, which clears the
 *  override). */
function charStylePicker(
  path: "paragraphBulletsCharacterStyle" | "paragraphNumberingCharacterStyle",
): CompositionNode {
  return asPropertyFields({
    catalogId: PAGED_INPUT_COLLECTION_SELECT,
    props: { collectionName: "characterStyles" },
    bindings: {
      value: { kind: "selectionProperty", scope: "content", path },
    },
  });
}

const BULLET_CHAR_STYLE = charStylePicker("paragraphBulletsCharacterStyle");
const NUMBER_CHAR_STYLE = charStylePicker("paragraphNumberingCharacterStyle");

type Kind = "numbers" | "bullets" | "none";
const KINDS: ReadonlyArray<{ id: Kind; wire: string; label: string }> = [
  { id: "numbers", wire: "NumberedList", label: M.numbers },
  { id: "bullets", wire: "BulletList", label: M.bullets },
  { id: "none", wire: "NoList", label: M.none },
];

/** `paragraphNumberingContinue`: `Bool` sets it, `Text("")` is "inherit"
 *  — and inherit is NOT `true` (an inheriting paragraph restarts after a
 *  non-list paragraph, an explicitly continuing one resumes). */
type NumberingMode = "" | "continue" | "restart";

function unwrapMode(v: Value | null): NumberingMode | null {
  if (!v) return null;
  if (v.type === "bool") return v.value ? "continue" : "restart";
  if (v.type === "text" && v.value === "") return "";
  return null;
}

function modeValue(mode: NumberingMode): Value {
  return mode === ""
    ? ({ type: "text", value: "" } as Value)
    : ({ type: "bool", value: mode === "continue" } as Value);
}

function unwrapCount(v: Value | null): number | null {
  if (!v || v.type !== "length") return null;
  return v.value;
}

/** Unwrap a `Value::Text` to its string (empty = cleared override). */
function unwrapText(v: Value | null): string {
  if (!v || v.type !== "text") return "";
  return v.value;
}

/** Kit-styled bare text field bound to a `Value::Text` content path.
 *  Commits the whole string on Enter / blur (one write per commit). */
function TextField({
  testId,
  value,
  placeholder,
  mono,
  disabled,
  onCommit,
}: {
  testId: string;
  value: string;
  placeholder?: string;
  mono?: boolean;
  disabled?: boolean;
  onCommit?: (next: Value) => void;
}) {
  const commit = (raw: string) => {
    if (disabled) return;
    if (raw === value) return;
    onCommit?.({ type: "text", value: raw } as Value);
  };
  return (
    <input
      data-bullets-field={testId}
      defaultValue={value}
      // Re-key on the resolved value so an external change (undo /
      // selection switch) re-seeds the uncontrolled field.
      key={value}
      placeholder={placeholder}
      disabled={disabled}
      onKeyDown={(e) => {
        if (e.key === "Enter") (e.target as HTMLInputElement).blur();
      }}
      onBlur={(e) => commit(e.target.value)}
      aria-label={testId}
      className="h-[28px] w-full rounded-[6px] border border-input bg-background px-2 text-[11.5px] text-foreground disabled:opacity-55"
      style={{ fontFamily: mono ? "var(--font-mono)" : "var(--font-sans)" }}
    />
  );
}

/** The draft of the proposed assignment. `list` "" leaves the named list
 *  as it is; `level` / `startAt` null leave theirs. */
interface Draft {
  kind: Kind;
  list: string;
  level: number | null;
  mode: NumberingMode | null;
  startAt: number | null;
  format: string;
}

/** The story range of the selection, as `setElementProperty` names it. */
function rangeElement(sel: ContentSelection) {
  return {
    kind: "storyRange" as const,
    id: {
      story_id: sel.storyId,
      start: sel.start,
      end: sel.end,
      ...(sel.cell ? { cell: sel.cell } : {}),
    },
  };
}

/** Where a restart or a continuation lands, in story characters: the
 *  first selected paragraph's start, the second's (null with one) and the
 *  end of the last. */
export interface ListTarget {
  storyId: string;
  firstStart: number;
  secondStart: number | null;
  lastEnd: number;
}

/** The selected paragraphs of a read story, as a restart addresses them. */
export function listTarget(
  story: StoryLists,
  sel: Pick<ContentSelection, "start" | "end">,
): ListTarget {
  const [first, last] = selectedParagraphs(story.texts, sel);
  const starts = paragraphStarts(story.texts);
  return {
    storyId: story.storyId,
    firstStart: starts[first] ?? 0,
    secondStart: last > first ? (starts[first + 1] ?? null) : null,
    lastEnd: (starts[last] ?? 0) + [...(story.texts[last] ?? "")].length,
  };
}

/** How numbering goes on: restart the first paragraph (at `startAt`) and
 *  continue the others, or continue them all (Word's Restart / Continue
 *  Numbering, `restartNumbering`). */
function modeOps(
  t: ListTarget,
  mode: "continue" | "restart",
  startAt: number | null,
): Mutation[] {
  if (mode === "continue")
    return [
      {
        op: "restartNumbering",
        args: {
          storyId: t.storyId,
          start: t.firstStart,
          end: t.secondStart === null ? t.firstStart : t.lastEnd,
          continueNumbering: true,
        },
      } as Mutation,
    ];
  const ops: Mutation[] = [
    {
      op: "restartNumbering",
      args: {
        storyId: t.storyId,
        start: t.firstStart,
        end: t.firstStart,
        ...(startAt !== null ? { startAt } : {}),
      },
    } as Mutation,
  ];
  if (t.secondStart !== null)
    ops.push({
      op: "restartNumbering",
      args: {
        storyId: t.storyId,
        start: t.secondStart,
        end: t.lastEnd,
        continueNumbering: true,
      },
    } as Mutation);
  return ops;
}

/** The draft's changed fields, as one mutation (a batch when several).
 *  A change to how numbering goes on needs `target` (the story read). */
export function assignmentMutation(
  sel: ContentSelection,
  seed: Draft,
  draft: Draft,
  target: ListTarget | null,
): Mutation | null {
  const elementId = rangeElement(sel);
  const ops: Mutation[] = [];
  const set = (path: string, value: Value) =>
    ops.push({
      op: "setElementProperty",
      args: { elementId, path, value },
    } as Mutation);
  if (draft.kind !== seed.kind)
    set("paragraphListType", {
      type: "text",
      value: KINDS.find((k) => k.id === draft.kind)!.wire,
    } as Value);
  if (draft.kind !== "none") {
    if (draft.list !== "" && draft.list !== seed.list)
      set("paragraphAppliedNumberingList", {
        type: "text",
        value: draft.list,
      } as Value);
  }
  if (draft.kind === "numbers") {
    if (draft.level !== null && draft.level !== seed.level)
      set("paragraphNumberingLevel", {
        type: "length",
        value: draft.level,
      } as Value);
    const modeChanged =
      draft.mode !== null &&
      (draft.mode !== seed.mode ||
        (draft.mode === "restart" && draft.startAt !== seed.startAt));
    if (modeChanged && draft.mode === "") {
      set("paragraphNumberingContinue", modeValue(""));
    } else if (modeChanged && draft.mode !== null && draft.mode !== "") {
      if (!target) return null;
      ops.push(
        ...modeOps(
          target,
          draft.mode,
          draft.mode === "restart" ? draft.startAt : null,
        ),
      );
    }
    if (draft.format !== seed.format)
      set("paragraphNumberingFormat", {
        type: "text",
        value: draft.format,
      } as Value);
  }
  if (ops.length === 0) return null;
  return ops.length === 1
    ? ops[0]!
    : ({ op: "batch", args: { ops } } as Mutation);
}

function kindOf(listType: string): Kind {
  return listType === "BulletList"
    ? "bullets"
    : listType === "NoList" || listType === ""
      ? "none"
      : "numbers";
}

/** The draft, seeded from what the paragraphs carry. Another selection,
 *  or values that changed under it, start it again (set while rendering,
 *  not from an effect). */
function useDraft(sel: ContentSelection | null, seed: Draft) {
  const key = JSON.stringify([sel?.storyId, sel?.start, sel?.end, seed]);
  const [state, setState] = useState<{ key: string; draft: Draft }>({
    key,
    draft: seed,
  });
  if (state.key !== key) setState({ key, draft: seed });
  const draft = state.key === key ? state.draft : seed;
  return {
    draft,
    patch: (p: Partial<Draft>) => setState({ key, draft: { ...draft, ...p } }),
    reset: () => setState({ key, draft: seed }),
  };
}

const NO_STORIES: readonly string[] = [];

/** The selected paragraphs' numbers, now or with the draft, and the item
 *  after them. */
function NumberPreview({
  story,
  sel,
  draft,
}: {
  story: StoryLists;
  sel: ContentSelection;
  draft: PreviewRead;
}) {
  const strings = useStrings();
  if (draft.state === "checking")
    return (
      <div className="pg-ui-xs px-3.5 pb-1" data-bullets-preview="checking">
        {strings.t(M.checking)}
      </div>
    );
  if (draft.state === "unavailable" || draft.state === "failed")
    return (
      <div
        className="pg-ui-xs px-3.5 pb-1"
        data-bullets-preview={draft.state}
        style={{ color: "var(--pg-muted-fg)", lineHeight: 1.45 }}
      >
        {draft.state === "failed"
          ? strings.t(M.previewFailed, { reason: draft.reason ?? "" })
          : strings.t(M.previewUnavailable)}
      </div>
    );
  const numbering = draft.numbering?.get(story.storyId) ?? story.numbering;
  const [first, last] = selectedParagraphs(story.texts, sel);
  const rows: Array<{ index: number; label: string; text: string }> = [];
  for (let i = first; i <= last && rows.length < 6; i++)
    rows.push({
      index: i,
      label: shownLabel(numbering[i]?.label ?? null),
      text: story.texts[i] ?? "",
    });
  const nextAt = numbering.findIndex(
    (n, i) => i > last && n.label !== null && n.listType !== "NoList",
  );
  const next = nextAt >= 0 ? shownLabel(numbering[nextAt]!.label) : null;
  return (
    <div
      className="px-3.5 pb-1"
      data-bullets-preview={draft.state === "ready" ? "draft" : "read"}
    >
      <table className="w-full text-[11.5px]" data-bullets-preview-table="">
        <thead>
          <tr style={{ color: "var(--pg-muted-fg)" }}>
            <th className="w-[44px] text-left font-normal">
              {strings.t(M.previewNo)}
            </th>
            <th className="text-left font-normal">
              {strings.t(M.previewText)}
            </th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.index} data-bullets-preview-row={r.index}>
              <td className="pg-value" data-bullets-preview-label="">
                {r.label}
              </td>
              <td className="truncate">{r.text}</td>
            </tr>
          ))}
        </tbody>
      </table>
      {next !== null ? (
        <div
          className="pg-ui-xs pt-1"
          data-bullets-next={next}
          style={{ color: "var(--pg-muted-fg)" }}
        >
          {strings.t(M.next, { label: next })}
        </div>
      ) : null}
    </div>
  );
}

/** The proposed assignment: the draft and its Cancel / Apply list. */
function ProposedAssignment({
  sel,
  seed,
  lists,
  state,
  story,
}: {
  sel: ContentSelection | null;
  seed: Draft;
  lists: readonly NumberingListSummary[];
  state: ReturnType<typeof useDraft>;
  story: StoryLists | null;
}) {
  const strings = useStrings();
  const client = useCanvasClient();
  const { draft, patch } = state;
  const target = sel && story ? listTarget(story, sel) : null;
  const mutation = sel ? assignmentMutation(sel, seed, draft, target) : null;
  const preview = useNumberingPreview(
    story && draft.kind === "numbers" ? [story.storyId] : NO_STORIES,
    mutation,
  );
  const off = sel === null;

  const apply = () => {
    if (!mutation) return;
    void mutateReported(client, mutation, { action: strings.t(M.apply) });
  };

  return (
    <CockpitSection title={strings.t(M.proposed)}>
      <TabList
        label={strings.t(M.listKind)}
        className="flex gap-[4px] px-3 pb-2"
        data-bullets-kinds=""
      >
        {KINDS.map((k) => (
          <Tab
            key={k.id}
            selected={draft.kind === k.id}
            data-bullets-kind={k.id}
            disabled={off}
            onClick={() => patch({ kind: k.id })}
            className="rounded-[5px] border-0 px-2 py-1 text-[12px] disabled:opacity-45"
            style={{
              color:
                draft.kind === k.id ? "var(--pg-fg)" : "var(--pg-muted-fg)",
              background:
                draft.kind === k.id ? "var(--pg-muted)" : "transparent",
            }}
          >
            {strings.t(k.label)}
          </Tab>
        ))}
      </TabList>
      {draft.kind === "none" ? (
        <div
          className="pg-ui-xs px-3.5 pb-1"
          data-bullets-none-note=""
          style={{ color: "var(--pg-muted-fg)" }}
        >
          {strings.t(M.noneNote)}
        </div>
      ) : (
        <CockpitRow label={strings.t(M.namedList)}>
          <KitSelect
            data-bullets-field="named-list"
            value={draft.list}
            disabled={off}
            onChange={(e) => patch({ list: e.target.value })}
          >
            <option value="">{strings.t(M.unchanged)}</option>
            {lists.map((l) => (
              <option key={l.selfId} value={l.selfId}>
                {displayName(l.name)}
              </option>
            ))}
          </KitSelect>
        </CockpitRow>
      )}
      {draft.kind === "numbers" ? (
        <>
          <CockpitRow label={strings.t(M.level)}>
            <NumberInput
              value={draft.level}
              unsetText={draft.level === null ? "" : undefined}
              min={1}
              max={9}
              precision={0}
              disabled={off}
              inputAttributes={{ "data-num-input": "numbering-level" }}
              onChange={() => {}}
              onCommit={(v) =>
                patch({ level: Math.min(9, Math.max(1, Math.round(v))) })
              }
            />
          </CockpitRow>
          <CockpitRow label={strings.t(M.mode)}>
            <KitSelect
              data-bullets-field="numbering-mode"
              value={draft.mode ?? "__mixed__"}
              soft={draft.mode === null}
              disabled={off}
              onChange={(e) => {
                const next = e.target.value;
                if (next !== "__mixed__")
                  patch({ mode: next as NumberingMode });
              }}
            >
              {draft.mode === null && (
                <option value="__mixed__" disabled>
                  —
                </option>
              )}
              <option value="">{strings.t(M.styleDefault)}</option>
              <option value="continue">
                {strings.t(M.continueFromPrevious)}
              </option>
              <option value="restart">{strings.t(M.restartAt)}</option>
            </KitSelect>
          </CockpitRow>
          <CockpitRow label={strings.t(M.startAt)}>
            <NumberInput
              value={draft.startAt}
              unsetText={draft.startAt === null ? "" : undefined}
              min={1}
              precision={0}
              disabled={off || draft.mode !== "restart"}
              inputAttributes={{ "data-num-input": "numbering-start-at" }}
              onChange={() => {}}
              onCommit={(v) => patch({ startAt: Math.max(1, Math.round(v)) })}
            />
          </CockpitRow>
          <CockpitRow label={strings.t(M.numberFormat)}>
            <KitSelect
              data-bullets-field="numbering-format"
              value={draft.format}
              disabled={off}
              onChange={(e) => patch({ format: e.target.value })}
            >
              <option value="">{strings.t(M.styleDefault)}</option>
              {NUMBERING_FORMATS.map((f) => (
                <option key={f} value={f}>
                  {f}
                </option>
              ))}
              {draft.format !== "" &&
              !NUMBERING_FORMATS.includes(draft.format) ? (
                <option value={draft.format}>{draft.format}</option>
              ) : null}
            </KitSelect>
          </CockpitRow>
          {sel && story ? (
            <NumberPreview story={story} sel={sel} draft={preview} />
          ) : null}
        </>
      ) : null}
      <div className="flex justify-end gap-[5px] px-3 pb-1 pt-1">
        <CockpitBtn
          sm
          testId="bullets-cancel"
          disabled={mutation === null}
          onClick={state.reset}
        >
          {strings.t(M.cancel)}
        </CockpitBtn>
        <CockpitBtn
          sm
          primary
          testId="bullets-apply"
          disabled={mutation === null}
          onClick={apply}
        >
          {strings.t(M.apply)}
        </CockpitBtn>
      </div>
    </CockpitSection>
  );
}

/** The marker's look, one write per change. */
function Marker({
  kind,
  fields,
}: {
  kind: Kind;
  fields: Record<
    "bullet" | "expression" | "textAfter",
    ReturnType<typeof useObjectBinding>
  >;
}) {
  const strings = useStrings();
  if (kind === "none") return null;
  return (
    <CockpitSection title={strings.t(M.marker)}>
      <div
        className="pg-ui-xs px-3.5 pb-1"
        style={{ color: "var(--pg-muted-fg)" }}
      >
        {strings.t(M.markerNote)}
      </div>
      {kind === "numbers" ? (
        <>
          <CockpitRow label={strings.t(M.number)}>
            <ObjectFieldFrame field={fields.expression}>
              <TextField
                testId="numbering-expression"
                value={unwrapText(fields.expression.value)}
                placeholder="^#.^t"
                mono
                disabled={fields.expression.onCommit == null}
                onCommit={fields.expression.onCommit ?? undefined}
              />
            </ObjectFieldFrame>
          </CockpitRow>
          <CockpitRow label={strings.t(M.charStyle)}>
            <div data-bullets-field="numbering-char-style" className="min-w-0">
              <CompositionRenderer composition={NUMBER_CHAR_STYLE} />
            </div>
          </CockpitRow>
        </>
      ) : (
        <>
          <CockpitRow label={strings.t(M.glyph)}>
            <ObjectFieldFrame field={fields.bullet}>
              <TextField
                testId="bullet-character"
                value={unwrapText(fields.bullet.value)}
                placeholder="•"
                disabled={fields.bullet.onCommit == null}
                onCommit={fields.bullet.onCommit ?? undefined}
              />
            </ObjectFieldFrame>
          </CockpitRow>
          <CockpitRow label={strings.t(M.textAfter)}>
            <ObjectFieldFrame field={fields.textAfter}>
              <TextField
                testId="bullets-text-after"
                value={unwrapText(fields.textAfter.value)}
                placeholder="^t"
                mono
                disabled={fields.textAfter.onCommit == null}
                onCommit={fields.textAfter.onCommit ?? undefined}
              />
            </ObjectFieldFrame>
          </CockpitRow>
          <CockpitRow label={strings.t(M.charStyle)}>
            <div data-bullets-field="bullets-char-style" className="min-w-0">
              <CompositionRenderer composition={BULLET_CHAR_STYLE} />
            </div>
          </CockpitRow>
        </>
      )}
      <div className="flex flex-col gap-1.5 px-3.5 pb-1 pt-1">
        <PropertyField path="paragraphLeftIndent" scope="content" />
        <PropertyField path="paragraphFirstLineIndent" scope="content" />
      </div>
    </CockpitSection>
  );
}

/** What the selected paragraphs carry, as the engine numbers them. */
function CurrentList({
  sel,
  read,
  lists,
}: {
  sel: ContentSelection | null;
  read: ReturnType<typeof useStoryLists>;
  lists: readonly NumberingListSummary[];
}) {
  const strings = useStrings();
  if (sel === null)
    return (
      <div data-current-list="none">
        <StatusLine>{strings.t(M.noCaret)}</StatusLine>
      </div>
    );
  if (read.error !== null)
    return (
      <div data-current-list="unknown">
        <LoadFailed
          message={strings.t(M.currentUnknown)}
          detail={read.error}
          onRetry={read.retry}
        />
      </div>
    );
  const story = read.value;
  if (!story || story.storyId !== sel.storyId)
    return (
      <div data-current-list="reading">
        <StatusLine>{strings.t(M.reading)}</StatusLine>
      </div>
    );
  const [first, last] = selectedParagraphs(story.texts, sel);
  const items = story.numbering.slice(first, last + 1);
  const kinds = new Set(items.map((n) => kindOf(n.listType ?? "")));
  if (kinds.size === 1 && kinds.has("none"))
    return (
      <div data-current-list="read" data-current-kind="none">
        <StatusLine tone="ok">{strings.t(M.currentNone)}</StatusLine>
      </div>
    );
  const kind = kinds.size === 1 ? [...kinds][0]! : null;
  const listIds = new Set(items.map((n) => n.list ?? ""));
  const listId = listIds.size === 1 ? [...listIds][0]! : null;
  const listName =
    listId === null
      ? strings.t(M.mixed)
      : listId === ""
        ? strings.t(M.defaultList)
        : displayName(
            lists.find((l) => l.selfId === listId)?.name ??
              listId.replace(/^NumberingList\//, ""),
          );
  const levels = new Set(items.map((n) => n.level));
  const labelled = items.filter((n) => n.label !== null);
  const firstLabel = shownLabel(labelled[0]?.label ?? null);
  const lastLabel = shownLabel(labelled.at(-1)?.label ?? null);
  const parts = [
    kind === null
      ? strings.t(M.mixed)
      : strings.t(KINDS.find((k) => k.id === kind)!.label),
    listName,
    levels.size === 1
      ? strings.t(M.levelN, { level: [...levels][0]! })
      : strings.t(M.mixed),
    firstLabel && lastLabel && firstLabel !== lastLabel
      ? strings.t(M.labels, { first: firstLabel, last: lastLabel })
      : firstLabel,
  ].filter(Boolean);
  // The lookup counts a story alone (engine ADR 1390): a list that
  // continues across stories may print other numbers here.
  const across =
    listId !== null &&
    listId !== "" &&
    lists.some((l) => l.selfId === listId && l.continueAcrossStories);
  return (
    <div
      data-current-list="read"
      data-current-kind={kind ?? "mixed"}
      data-current-named-list={listId ?? ""}
    >
      <StatusLine tone="ok">{parts.join(" · ")}</StatusLine>
      {across ? (
        <div
          className="pg-ui-xs pt-1"
          data-current-list-across=""
          style={{ color: "var(--pg-muted-fg)", lineHeight: 1.45 }}
        >
          {strings.t(M.acrossStories)}
        </div>
      ) : null}
    </div>
  );
}

export function BulletsPanel() {
  const strings = useStrings();
  const { contentSelection } = useContentSelection();
  const lists = useCollection<NumberingListSummary>("numberingLists") ?? [];
  const f = {
    listType: useObjectBinding(TEXT_BINDINGS.listType),
    level: useObjectBinding(TEXT_BINDINGS.level),
    bullet: useObjectBinding(TEXT_BINDINGS.bullet),
    format: useObjectBinding(TEXT_BINDINGS.format),
    expression: useObjectBinding(TEXT_BINDINGS.expression),
    textAfter: useObjectBinding(TEXT_BINDINGS.textAfter),
    startAt: useObjectBinding(TEXT_BINDINGS.startAt),
  };
  const cont = useBindings(CONTINUE_BINDING).continue;
  const sel = contentSelection ?? null;
  // A table cell's paragraphs are not numbered by the story's lookup.
  const inCell = !!sel?.cell;
  const read = useStoryLists(sel && !inCell ? sel.storyId : null);
  const story =
    read.value && sel && read.value.storyId === sel.storyId ? read.value : null;
  // The first selected paragraph as the engine numbers it (its own list
  // type over its style's); the binding's own value until it is read.
  const firstItem = story
    ? (story.numbering[selectedParagraphs(story.texts, sel!)[0]] ?? null)
    : null;
  const seed: Draft = {
    kind: firstItem
      ? kindOf(firstItem.listType ?? "")
      : kindOf(unwrapText(f.listType.value)),
    list: "",
    level: firstItem ? firstItem.level : unwrapCount(f.level.value),
    mode: unwrapMode(cont.value),
    startAt: unwrapCount(f.startAt.value),
    format: unwrapText(f.format.value),
  };
  const draft = useDraft(sel, seed);

  return (
    <CatalogRegistryProvider registry={appCatalogRegistry()}>
      <div
        data-bullets-panel="ready"
        className="flex h-full min-h-0 flex-col overflow-y-auto pb-3"
      >
        <CockpitPanelHeader title={strings.t(M.title)} />
        <div className="px-3 pb-1" data-current-list-block="">
          <div className="pb-1 text-[11.5px] font-semibold">
            {strings.t(M.currentList)}
          </div>
          {inCell ? (
            <div data-current-list="unknown">
              <StatusLine tone="warn">{strings.t(M.currentUnknown)}</StatusLine>
            </div>
          ) : (
            <CurrentList sel={sel} read={read} lists={lists} />
          )}
        </div>
        <ProposedAssignment
          sel={sel}
          seed={seed}
          lists={lists}
          state={draft}
          story={story}
        />
        {/* The draft's kind decides which marker controls show. */}
        <Marker kind={draft.draft.kind} fields={f} />
        <NamedLists />
      </div>
    </CatalogRegistryProvider>
  );
}
