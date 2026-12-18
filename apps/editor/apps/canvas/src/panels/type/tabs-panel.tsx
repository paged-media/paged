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

// W2.4 (2026-06-06) — Tabs panel. LIVE on the W0.2 wire: protocol
// v28's `paragraphTabStops` path replaces a paragraph's whole
// `<TabList>` in one op (`Value::TabStops(TabStopSpec[])`, the
// gradient-feather stop-list precedent — `Value` has no per-element
// list-edit form). The ruler-style stop editor reads the current
// stops from the content-scope snapshot, edits them in local state,
// and commits the WHOLE list on each change (a single
// `setElementProperty` mutate, never one-per-keystroke), undoable.
// Content scope; the apply layer rounds the StoryRange to whole
// paragraphs.
//
// The panel reads and writes the caret's paragraph itself, at the
// caret's story CHARACTER offset (`tab-column`): the content-scope
// binding it used before addressed a story range with the caret's
// content offset, which names a later paragraph (or none) once the caret
// is past the first paragraph break.
//
// IDML alignment strings (paged_parse::TabStop): LeftAlign /
// CenterAlign / RightAlign / CharacterAlign. The align-on character
// only applies to CharacterAlign stops; the leader is a short string
// repeated to fill the gap (e.g. "." for a dot leader).

// Direct Layout, Tabs and ruler (the brief's 17.14): stops are measured
// from the left edge of the text column the paragraph is set in, so the
// panel names that column ("Column 2 of 2") and, with "Ruler above the
// column" on, puts a ruler on the canvas above it: its origin at the
// column's edge, a marker per stop, the selected one filled
// (`overlays/tab-ruler`). Positions read in the document unit. A row
// picks a stop; the arrow keys move it one unit (Shift: ten), one undo
// step each. Zoom moves the ruler on screen and never the distances.

import { useEffect, useState, type KeyboardEvent } from "react";

import {
  CatalogRegistryProvider,
  CompositionRenderer,
  Icon,
  mutateReported,
  useCanvasClient,
  useEditorScope,
  useOptionalContentSelection,
} from "@paged-media/shell";
import {
  KitSelect,
  LengthInput,
  POINTS_PER_UNIT,
  useDocumentUnit,
} from "@paged-media/ui";
import type { Mutation, TabStopSpec } from "@paged-media/client";

import { tabsComposition } from "./tabs.composition";
import { appCatalogRegistry } from "../catalog-registry";
import { defineMessages, useStrings } from "@paged-media/strings";
import { Checkbox, LoadFailed } from "@paged-media/panel-kit";
import { useEngineRead } from "../../document/use-engine-read";
import { readCaretTabs, type CaretTabs } from "./tab-column";
import { tabRulerKey, type TabColumn } from "./tab-ruler-state";

const M = defineMessages("app.conceptTabsPanel", {
  left: "Left",
  center: "Center",
  right: "Right",
  decimal: "Decimal",
  ruler: "Tab ruler",
  placeCaret: "Place a text caret to edit tab stops.",
  readFailed: "The tab stops could not be read.",
  empty: "No tab stops. Add one to begin.",
  stopAlignment: "stop {index} alignment",
  moveUp: "Move up",
  moveStopUp: "move stop {index} up",
  moveDown: "Move down",
  moveStopDown: "move stop {index} down",
  deleteStop: "Delete stop",
  deleteStopLabel: "delete stop {index}",
  stopPosition: "stop {index} position",
  leader: "Leader",
  stopLeader: "stop {index} leader",
  alignOn: "Align on",
  stopAlignChar: "stop {index} align character",
  add: "Add tab stop",
  origin: "Origin",
  column: "Column {index} of {count}",
  columnStart: "Column start",
  originUnknown: "Unknown",
  rulerOnCanvas: "Ruler above the column",
  stops: "Tab stops",
  stopRow: "stop {index}",
  keys: "Use the arrow keys to move the selected stop; Shift moves it ten steps.",
});

const RULER_HOOK: Record<string, string> = { "data-tabs-canvas-ruler": "" };

const ALIGNMENTS: Array<{ value: string; label: string }> = [
  { value: "LeftAlign", label: M.left },
  { value: "CenterAlign", label: M.center },
  { value: "RightAlign", label: M.right },
  { value: "CharacterAlign", label: M.decimal },
];

/** The panel's stop ruler: 0 at the column's left edge, its width the
 *  column's (RULER_MAX pt while the column is unknown). */
const RULER_MAX = 432; // 6 in at 72 pt/in — enough for body columns.

function StopRuler({
  stops,
  width,
  selected,
}: {
  stops: TabStopSpec[];
  width: number;
  selected: number | null;
}) {
  const strings = useStrings();
  return (
    <div
      data-tabs-ruler
      className="relative h-[30px] overflow-hidden rounded-[6px] border border-input bg-background"
      title={strings.t(M.ruler)}
    >
      {Array.from({ length: 19 }, (_, i) => (
        <span
          key={i}
          className="absolute bottom-0 top-0 w-px"
          style={{
            left: `${(i + 1) * 5}%`,
            background: "var(--pg-border)",
            opacity: i % 4 === 3 ? 1 : 0.45,
          }}
        />
      ))}
      {stops.map((s, i) => (
        <span
          key={i}
          data-tab-marker
          data-selected={selected === i ? "" : undefined}
          className="absolute bottom-[3px]"
          style={{
            left: `${Math.min(100, Math.max(0, (s.position / width) * 100))}%`,
            width: 0,
            height: 0,
            borderLeft: "5px solid transparent",
            borderRight: "5px solid transparent",
            borderBottom: `8px solid ${selected === i ? "var(--pg-primary)" : "var(--pg-muted-fg)"}`,
            transform: "translateX(-5px)",
          }}
        />
      ))}
    </div>
  );
}

/** The caret's paragraph, its stops and column; re-read on every change. */
function useCaretTabs() {
  const sel = useOptionalContentSelection()?.contentSelection ?? null;
  const usable = sel && !sel.cell ? sel : null;
  const key = usable
    ? `${usable.storyId}@${Math.min(usable.start, usable.end)}`
    : null;
  return useEngineRead<CaretTabs>(key, (client) =>
    readCaretTabs(client, usable!),
  );
}

/** Puts the ruler on the canvas while the panel shows it. */
function usePublishRuler(
  column: TabColumn | null,
  stops: TabStopSpec[],
  selected: number | null,
) {
  const store = useEditorScope().get(tabRulerKey);
  const ruler = column ? { column, stops, selected } : null;
  const key = JSON.stringify(ruler);
  useEffect(() => {
    store.set(key === "null" ? null : (JSON.parse(key) as typeof ruler));
  }, [store, key]);
  useEffect(() => () => store.set(null), [store]);
}

export function TabsPanel() {
  const strings = useStrings();
  const unit = useDocumentUnit();
  const client = useCanvasClient();
  const caret = useCaretTabs();
  const target = caret.value;
  const live = target?.stops ?? [];
  const disabled = target === null;
  const [rulerOn, setRulerOn] = useState(true);
  const [selected, setSelected] = useState<number | null>(null);

  // Local draft of the stop list. Re-seed from the engine on every
  // resolved-value change (selection switch, undo/redo, external
  // edit) so the editor reflects the document; local edits between
  // commits stay in `draft`.
  const [draft, setDraft] = useState<TabStopSpec[]>(live);
  // Re-seed keyed on the wire shape so an identical list doesn't clobber
  // an in-flight edit (set while rendering, when the shape changes).
  const liveKey = JSON.stringify(target && [target.storyId, target.char, live]);
  const [draftOf, setDraftOf] = useState(liveKey);
  if (draftOf !== liveKey) {
    setDraftOf(liveKey);
    setDraft(live);
  }

  /** Commit the WHOLE list as one op (the only wire shape there is).
   *  Single mutate per call — callers pass the full next list. */
  const commit = (next: TabStopSpec[]) => {
    setDraft(next);
    if (!target) return;
    void mutateReported(client, {
      op: "setElementProperty",
      args: {
        elementId: {
          kind: "storyRange",
          id: {
            story_id: target.storyId,
            start: target.char,
            end: target.char,
          },
        },
        path: "paragraphTabStops",
        value: { type: "tabStops", value: next },
      },
    } as Mutation);
  };

  const patch = (index: number, delta: Partial<TabStopSpec>) => {
    commit(draft.map((s, i) => (i === index ? { ...s, ...delta } : s)));
  };

  const addStop = () => {
    // Append a left stop past the last position (or at 36 pt for the
    // first), keeping the list position-sorted by construction.
    const last = draft.length ? draft[draft.length - 1].position : 0;
    const next: TabStopSpec = {
      position: Math.round(last + 36),
      alignment: "LeftAlign",
      alignmentCharacter: null,
      leader: null,
    };
    setSelected(draft.length);
    commit([...draft, next]);
  };

  const removeStop = (index: number) => {
    setSelected(null);
    commit(draft.filter((_, i) => i !== index));
  };

  /** The stop list's keys: Up and Down pick a stop; Left and Right move
   *  the picked one a document unit (Shift: ten), one undo step each. */
  const onListKey = (e: KeyboardEvent<HTMLDivElement>) => {
    if (disabled || draft.length === 0) return;
    const tag = (e.target as HTMLElement).tagName;
    if (tag === "INPUT" || tag === "SELECT" || tag === "TEXTAREA") return;
    const at = selected !== null && selected < draft.length ? selected : null;
    if (e.key === "ArrowUp" || e.key === "ArrowDown") {
      e.preventDefault();
      const next =
        at === null
          ? 0
          : Math.min(
              draft.length - 1,
              Math.max(0, at + (e.key === "ArrowUp" ? -1 : 1)),
            );
      setSelected(next);
      return;
    }
    if (at === null || (e.key !== "ArrowLeft" && e.key !== "ArrowRight"))
      return;
    e.preventDefault();
    const step = POINTS_PER_UNIT[unit] * (e.shiftKey ? 10 : 1);
    const delta = e.key === "ArrowLeft" ? -step : step;
    patch(at, { position: Math.max(0, draft[at].position + delta) });
  };

  const col = target?.column ?? null;
  const picked = selected !== null && selected < draft.length ? selected : null;
  usePublishRuler(rulerOn && !disabled ? col : null, draft, picked);

  const moveStop = (index: number, dir: -1 | 1) => {
    const j = index + dir;
    if (j < 0 || j >= draft.length) return;
    const next = draft.slice();
    [next[index], next[j]] = [next[j], next[index]];
    commit(next);
  };

  return (
    <CatalogRegistryProvider registry={appCatalogRegistry()}>
      <div className="flex flex-col gap-2 p-3" data-tabs-panel="ready">
        <CompositionRenderer composition={tabsComposition(strings)} />
        {!disabled ? (
          <div
            className="flex items-center justify-between text-[11.5px]"
            data-tabs-origin={col ? `${col.index}/${col.count}` : "unknown"}
          >
            <span className="text-muted-foreground">{strings.t(M.origin)}</span>
            <span>
              {!col
                ? strings.t(M.originUnknown)
                : col.count > 1
                  ? strings.t(M.column, { index: col.index, count: col.count })
                  : strings.t(M.columnStart)}
            </span>
          </div>
        ) : null}
        <StopRuler
          stops={draft}
          width={col?.width ?? RULER_MAX}
          selected={picked}
        />
        {!disabled ? (
          <Checkbox
            checked={rulerOn}
            onChange={setRulerOn}
            label={strings.t(M.rulerOnCanvas)}
            inputProps={RULER_HOOK}
          />
        ) : null}

        {caret.error ? (
          <LoadFailed
            message={strings.t(M.readFailed)}
            detail={caret.error}
            onRetry={caret.retry}
          />
        ) : null}
        {draft.length === 0 && !caret.error && (
          <div className="text-xs italic text-muted-foreground" data-tabs-empty>
            {disabled ? strings.t(M.placeCaret) : strings.t(M.empty)}
          </div>
        )}

        {draft.length > 0 ? (
          <div
            role="listbox"
            aria-label={strings.t(M.stops)}
            tabIndex={0}
            onKeyDown={onListKey}
            className="flex flex-col gap-2"
          >
            {draft.map((stop, i) => {
              const isChar =
                (stop.alignment ?? "LeftAlign") === "CharacterAlign";
              return (
                <div
                  key={i}
                  data-tab-stop={i}
                  role="option"
                  aria-selected={picked === i}
                  aria-label={strings.t(M.stopRow, { index: i })}
                  tabIndex={-1}
                  onFocus={() => setSelected(i)}
                  onClick={() => setSelected(i)}
                  className={`flex flex-col gap-1.5 rounded-[7px] border p-2 ${picked === i ? "border-primary" : "border-input"}`}
                >
                  <div className="flex items-center gap-1.5">
                    <KitSelect
                      value={stop.alignment ?? "LeftAlign"}
                      disabled={disabled}
                      aria-label={strings.t(M.stopAlignment, { index: i })}
                      data-tab-alignment={i}
                      onChange={(e) => patch(i, { alignment: e.target.value })}
                    >
                      {ALIGNMENTS.map((a) => (
                        <option key={a.value} value={a.value}>
                          {strings.t(a.label)}
                        </option>
                      ))}
                    </KitSelect>
                    <button
                      type="button"
                      disabled={disabled || i === 0}
                      title={strings.t(M.moveUp)}
                      aria-label={strings.t(M.moveStopUp, { index: i })}
                      onClick={() => moveStop(i, -1)}
                      className="flex h-[28px] w-[28px] items-center justify-center rounded-[6px] border border-input bg-background text-muted-foreground disabled:opacity-40"
                    >
                      {/* No up-chevron in the registry — rotate the down. */}
                      <Icon
                        name="ui-chevron-down"
                        size={13}
                        style={{ transform: "rotate(180deg)" }}
                      />
                    </button>
                    <button
                      type="button"
                      disabled={disabled || i === draft.length - 1}
                      title={strings.t(M.moveDown)}
                      aria-label={strings.t(M.moveStopDown, { index: i })}
                      onClick={() => moveStop(i, 1)}
                      className="flex h-[28px] w-[28px] items-center justify-center rounded-[6px] border border-input bg-background text-muted-foreground disabled:opacity-40"
                    >
                      <Icon name="ui-chevron-down" size={13} />
                    </button>
                    <button
                      type="button"
                      disabled={disabled}
                      title={strings.t(M.deleteStop)}
                      aria-label={strings.t(M.deleteStopLabel, { index: i })}
                      data-tab-remove={i}
                      onClick={() => removeStop(i)}
                      className="flex h-[28px] w-[28px] items-center justify-center rounded-[6px] border border-input bg-background text-muted-foreground disabled:opacity-40"
                    >
                      <Icon name="ui-x" size={13} />
                    </button>
                  </div>

                  <div className="grid grid-cols-2 gap-1.5">
                    <LengthInput
                      valuePt={stop.position}
                      min={0}
                      icon="ui-size"
                      disabled={disabled}
                      aria-label={strings.t(M.stopPosition, { index: i })}
                      onChangePt={() => {}}
                      onCommitPt={(next) => patch(i, { position: next })}
                    />
                    <input
                      data-tab-leader={i}
                      defaultValue={stop.leader ?? ""}
                      key={`leader-${stop.leader ?? ""}`}
                      placeholder={strings.t(M.leader)}
                      disabled={disabled}
                      aria-label={strings.t(M.stopLeader, { index: i })}
                      onKeyDown={(e) => {
                        if (e.key === "Enter")
                          (e.target as HTMLInputElement).blur();
                      }}
                      onBlur={(e) =>
                        patch(i, { leader: e.target.value || null })
                      }
                      className="h-[28px] w-full rounded-[6px] border border-input bg-background px-2 text-[11.5px] text-foreground disabled:opacity-55"
                      style={{ fontFamily: "var(--font-mono)" }}
                    />
                  </div>

                  {isChar && (
                    <input
                      data-tab-align-char={i}
                      defaultValue={stop.alignmentCharacter ?? "."}
                      key={`alignchar-${stop.alignmentCharacter ?? "."}`}
                      placeholder={strings.t(M.alignOn)}
                      disabled={disabled}
                      aria-label={strings.t(M.stopAlignChar, { index: i })}
                      onKeyDown={(e) => {
                        if (e.key === "Enter")
                          (e.target as HTMLInputElement).blur();
                      }}
                      onBlur={(e) =>
                        patch(i, { alignmentCharacter: e.target.value || null })
                      }
                      className="h-[28px] w-full rounded-[6px] border border-input bg-background px-2 text-[11.5px] text-foreground disabled:opacity-55"
                      style={{ fontFamily: "var(--font-mono)" }}
                    />
                  )}
                </div>
              );
            })}
          </div>
        ) : null}
        {draft.length > 0 && !disabled ? (
          <div
            className="text-[11px] text-muted-foreground"
            data-tabs-keys-note
          >
            {strings.t(M.keys)}
          </div>
        ) : null}

        <button
          type="button"
          disabled={disabled}
          data-tab-add
          onClick={addStop}
          className="h-[28px] self-start rounded-[6px] border border-input bg-background px-3 text-xs text-foreground disabled:opacity-55"
        >
          {strings.t(M.add)}
        </button>
      </div>
    </CatalogRegistryProvider>
  );
}
