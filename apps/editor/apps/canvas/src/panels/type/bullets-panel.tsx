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
//   · CURRENT LIST — what the paragraphs carry, read back. A named list
//     assigned to the paragraphs themselves reads by name; an assignment
//     that comes from the paragraph style (every imported list that
//     continues through its style) cannot be read yet, and the panel
//     says exactly that rather than showing a conclusive "None".
//   · PROPOSED ASSIGNMENT — a draft: Numbers, Bullets or None, the named
//     list, the level, how numbering continues or restarts, the number
//     format. Opening the panel writes nothing; Apply list writes the
//     changed fields as ONE batch (one undo step); Cancel drops the
//     draft.
//   · MARKER — the marker's look, one write per change, each an object
//     field (Bind to data…): the number expression and its character
//     style, or the bullet glyph, the text after it and its character
//     style; the paragraph's indents.
//
// Named lists (17.10) sit below, each linking to its continuity options
// (named-lists.tsx).
//
// Waiting for the engine (protocol 92): the numbers the composer gives
// each paragraph. Without them the panel shows no number preview and
// cannot say what the next item after a restart will be.
//
// ONE path stays on the selection binding: `paragraphNumberingContinue`
// is three-state on the wire (Bool, or Text("") = inherit) while its
// schema row says `text`, so `host.objects` would refuse the Bool. The
// draft writes it with the other fields through `setElementProperty`.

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
  StatusBadge,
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
import { StatusLine, Tab, TabList } from "@paged-media/panel-kit";
import { KitSelect, NumberInput } from "@paged-media/ui";
import { defineMessages, useStrings } from "@paged-media/strings";

import { appCatalogRegistry } from "../catalog-registry";
import { NamedLists } from "./named-lists";

const M = defineMessages("app.conceptBulletsPanel", {
  title: "Bullets and numbering",
  currentList: "Current list",
  currentUnknown:
    "Current list unknown. This file's assignment cannot be read.",
  currentNamed: "Named list · {name}",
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
  previewGated:
    "No preview of the numbers: the editor cannot read the numbers the layout gives each paragraph yet.",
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
  applied: { scope: "content" as const, path: "paragraphAppliedNumberingList" },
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

/** The draft's changed fields, as one mutation (a batch when several). */
export function assignmentMutation(
  sel: ContentSelection,
  seed: Draft,
  draft: Draft,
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
    if (draft.mode !== null && draft.mode !== seed.mode)
      set("paragraphNumberingContinue", modeValue(draft.mode));
    if (
      draft.mode === "restart" &&
      draft.startAt !== null &&
      draft.startAt !== seed.startAt
    )
      set("paragraphNumberingStartAt", {
        type: "length",
        value: draft.startAt,
      } as Value);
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

/** The proposed assignment: the draft and its Cancel / Apply list. */
function ProposedAssignment({
  sel,
  seed,
  lists,
  state,
}: {
  sel: ContentSelection | null;
  seed: Draft;
  lists: readonly NumberingListSummary[];
  state: ReturnType<typeof useDraft>;
}) {
  const strings = useStrings();
  const client = useCanvasClient();
  const { draft, patch } = state;
  const mutation = sel ? assignmentMutation(sel, seed, draft) : null;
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
          <div
            className="pg-ui-xs px-3.5 pb-1"
            data-bullets-preview="unavailable"
            style={{ color: "var(--pg-muted-fg)", lineHeight: 1.45 }}
          >
            {strings.t(M.previewGated)}
          </div>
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

export function BulletsPanel() {
  const strings = useStrings();
  const { contentSelection } = useContentSelection();
  const lists = useCollection<NumberingListSummary>("numberingLists") ?? [];
  const f = {
    listType: useObjectBinding(TEXT_BINDINGS.listType),
    applied: useObjectBinding(TEXT_BINDINGS.applied),
    level: useObjectBinding(TEXT_BINDINGS.level),
    bullet: useObjectBinding(TEXT_BINDINGS.bullet),
    format: useObjectBinding(TEXT_BINDINGS.format),
    expression: useObjectBinding(TEXT_BINDINGS.expression),
    textAfter: useObjectBinding(TEXT_BINDINGS.textAfter),
    startAt: useObjectBinding(TEXT_BINDINGS.startAt),
  };
  const cont = useBindings(CONTINUE_BINDING).continue;
  const sel = contentSelection ?? null;
  const seed: Draft = {
    kind: kindOf(unwrapText(f.listType.value)),
    list: "",
    level: unwrapCount(f.level.value),
    mode: unwrapMode(cont.value),
    startAt: unwrapCount(f.startAt.value),
    format: unwrapText(f.format.value),
  };
  const appliedId = unwrapText(f.applied.value);
  const applied = appliedId
    ? (lists.find((l) => l.selfId === appliedId) ?? null)
    : null;
  const draft = useDraft(sel, seed);

  return (
    <CatalogRegistryProvider registry={appCatalogRegistry()}>
      <div
        data-bullets-panel="ready"
        className="flex h-full min-h-0 flex-col overflow-y-auto pb-3"
      >
        <CockpitPanelHeader
          title={strings.t(M.title)}
          action={<StatusBadge status="partial" />}
        />
        <div className="px-3 pb-1" data-current-list-block="">
          <div className="pb-1 text-[11.5px] font-semibold">
            {strings.t(M.currentList)}
          </div>
          {sel === null ? (
            <div data-current-list="none">
              <StatusLine>{strings.t(M.noCaret)}</StatusLine>
            </div>
          ) : applied ? (
            <div data-current-list="named">
              <StatusLine tone="ok">
                {strings.t(M.currentNamed, {
                  name: displayName(applied.name),
                })}
              </StatusLine>
            </div>
          ) : (
            <div data-current-list="unknown" data-applied-readback-seam="">
              <StatusLine tone="warn">{strings.t(M.currentUnknown)}</StatusLine>
            </div>
          )}
        </div>
        <ProposedAssignment sel={sel} seed={seed} lists={lists} state={draft} />
        {/* The draft's kind decides which marker controls show. */}
        <Marker kind={draft.draft.kind} fields={f} />
        <NamedLists />
      </div>
    </CatalogRegistryProvider>
  );
}
