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

// The face the Paragraph, Character and Object style panels share: the
// family switch, the search, the list (the shell's `ApplyList`), what the
// family shows over and under it, and the footer. Items come from the named
// collection, the applied style from the `applied*Style` binding; a row
// applies through the same write, and New / Delete go through the
// collection ops. Redefine is the family panel's (`onRedefine`; Paragraph
// Styles redefines from the selection, 13.15); an action without a handler
// is left out, never shown disabled (ADR 1248, DL-D6).
//
// ADR 323 — the applied style is an object-model field: read/written
// through `host.objects` (`appliedParagraphStyle` / `…Character…` /
// `…Object…` are `ref` rows; one batch over a multi-selection = one undo
// step), and the list sits in an `ObjectFieldFrame` so "Bind to data…"
// binds the applied style. New / Delete stay collection ops (they make
// and remove STYLES, not set a property).
//
// Direct Layout (the Styles browser, 16.02/16.04/16.05; ADR 1251): each
// name is set as its style sets text, with its use count at the end; the
// applied row carries the "+" of local differences. The search ("Find
// paragraph style") stands in a tall dock or over a long list, and comes
// from the panel's menu otherwise; New, Redefine, Delete, the other
// families and Style Options are in that menu. A list that could not be
// read says so with Retry, never as an empty document.

import { useRef, useState, type CSSProperties, type ReactNode } from "react";

import {
  ApplyList,
  ObjectFieldFrame,
  matchesQuery,
  normalizeSearch,
  useCanvasClient,
  useCollectionRead,
  useEditorScope,
  type ObjectField,
  type PanelMenuItem,
} from "@paged-media/shell";
import { LoadFailed, offersSearch } from "@paged-media/panel-kit";
import type { CollectionName, Mutation, Value } from "@paged-media/client";

import { defineMessages, useStrings } from "@paged-media/strings";

import { PanelSearch } from "../../ui/panel-search";
import { useStyleLooks, type StyleLook } from "./style-looks";
import { openStyleOptions, type StyleFamily } from "./style-options-target";
import {
  NoStyleMatch,
  StyleUsesLink,
  StylesBrowserTabs,
  familyWords,
  findStyleWords,
  useStyleUses,
  usesWords,
} from "./styles-browser";

const M = defineMessages("app.styleApply", {
  styleOptions: "Style Options…",
  readFailed: "The styles could not be read.",
  newStyle: "New style",
  redefine: "Redefine style from selection…",
  deleteStyle: "Delete style",
  selectText: "Select text to give it a style.",
  selectObject: "Select an object to give it a style.",
});

/** Styles past which the search stands over the list in a low dock too. */
const LONG_LIST = 24;

interface StyleRow {
  selfId: string;
  name: string;
  basedOn?: string | null;
  nextStyle?: string | null;
}

type CreateStyleOp =
  "createParagraphStyle" | "createCharacterStyle" | "createObjectStyle";
type DeleteStyleOp =
  "deleteParagraphStyle" | "deleteCharacterStyle" | "deleteObjectStyle";

export interface StyleApplyPanelProps {
  /** Document collection feeding the list. */
  collection: CollectionName;
  /** The applied-style object-model field (`appliedParagraphStyle` on
   *  the text selection, `appliedObjectStyle` on the page items, …) —
   *  built by the family's panel, which names its path. */
  applied: ObjectField;
  family: StyleFamily & ("paragraph" | "character" | "object");
  /** The mark every row begins with. */
  glyph: ReactNode;
  /** ApplyList's `data-apply-list` hook. */
  testId: string;
  /** createXStyle / deleteXStyle mutation op names. */
  createOp: CreateStyleOp;
  deleteOp: DeleteStyleOp;
  /** Default name for a freshly created style. */
  newName: string;
  /** A collapsed caret's held style (PN-152, ADR 236): when `caret` is
   *  given, choosing a style hands it to `caret.hold` instead of writing
   *  an empty range, and `caret.held` is the style the list marks. */
  caret?: { held: string | null; hold: (selfId: string) => void } | null;
  /** The selection differs locally from its applied style: the applied
   *  row carries the "+" marker. */
  appliedOverride?: boolean;
  /** Instead of applying, `onApply` (the object styles' eligible
   *  targets). */
  onApply?: (selfId: string) => void;
  /** Redefine the applied style from the selection (13.15). */
  onRedefine?: (() => void) | null;
  /** More entries of the panel's menu. */
  menu?: readonly PanelMenuItem[];
  /** Over the list, scrolling with it. */
  notes?: ReactNode;
  /** Under the list: what belongs to the selection alone. */
  local?: ReactNode;
  /** The footer's button; absent: Style Options…, in the menu otherwise. */
  action?: ReactNode;
  /** In place of the list while something else is being done (an open
   *  "Edit style…" review). */
  instead?: ReactNode;
}

function unwrapAppliedId(v: Value | null): string {
  if (!v) return "";
  if (v.type === "text") return (v.value as string) ?? "";
  return "";
}

/** "Next: Body" — a paragraph style's next style, by name. */
function nextOf(
  rows: readonly StyleRow[],
  appliedId: string,
): string | undefined {
  const next = rows.find((r) => r.selfId === appliedId)?.nextStyle;
  if (!next || next === appliedId) return undefined;
  const row = rows.find((r) => r.selfId === next);
  return row ? row.name : undefined;
}

/** How a list sets a name: its style's own face, or the interface's with
 *  the style's slant. */
const lookOf = (look: StyleLook | undefined): CSSProperties | undefined =>
  look && {
    fontFamily: look.face
      ? `"${look.face}", var(--font-sans)`
      : "var(--font-sans)",
    fontSize: look.size,
    fontStyle: look.italic ? "italic" : undefined,
    fontWeight: look.weight,
  };

export function StyleApplyPanel({
  collection,
  applied,
  family,
  glyph,
  testId,
  createOp,
  deleteOp,
  newName,
  caret,
  appliedOverride = false,
  onApply,
  onRedefine,
  menu = [],
  notes,
  local,
  action,
  instead,
}: StyleApplyPanelProps) {
  const scope = useEditorScope();
  const strings = useStrings();
  const client = useCanvasClient();
  const appliedId = caret?.held ?? unwrapAppliedId(applied.value);
  const mixed = !caret?.held && applied.bindingState === "mixed";
  const onCommit = applied.onCommit;
  const read = useCollectionRead<StyleRow>(collection);
  const items = read.items ?? [];
  const addressOf = (selfId: string) => `style:${family}/${selfId}`;
  const addresses = items.map((r) => addressOf(r.selfId));
  const looks = useStyleLooks(family === "object" ? [] : addresses);
  const marked = appliedId && !mixed ? addressOf(appliedId) : null;
  const uses = useStyleUses(addresses, marked);
  const [query, setQuery] = useState("");
  const [finding, setFinding] = useState(false);
  const searchRef = useRef<HTMLInputElement>(null);
  const shown =
    normalizeSearch(query) === ""
      ? items
      : items.filter((r) => matchesQuery(query, [r.name]));

  const apply =
    onApply ??
    (caret
      ? caret.hold
      : onCommit
        ? (selfId: string) => {
            onCommit({ type: "text", value: selfId } as Value);
          }
        : undefined);

  const onNew = () => {
    void client
      .mutate({ op: createOp, args: { name: newName } } as Mutation)
      .catch(() => {});
  };
  const onOptions = () => openStyleOptions(scope, family, appliedId || null);

  const entries: PanelMenuItem[] = [];
  if (items.length > 0)
    entries.push({
      id: "find",
      label: findStyleWords(strings, family),
      onSelect: () => setFinding(true),
      data: { "data-style-find": family },
    });
  entries.push({
    id: "new",
    label: strings.t(M.newStyle),
    onSelect: onNew,
    separator: true,
    data: { "data-apply-action": "new" },
  });
  if (onRedefine)
    entries.push({
      id: "redefine",
      label: strings.t(M.redefine),
      onSelect: onRedefine,
      data: { "data-apply-action": "redefine" },
    });
  // Delete removes the style highlighted in the list (the applied
  // one); without an applied style there is nothing to target.
  if (appliedId)
    entries.push({
      id: "delete",
      label: strings.t(M.deleteStyle),
      onSelect: () => {
        void client
          .mutate({ op: deleteOp, args: { styleId: appliedId } } as Mutation)
          .catch(() => {});
      },
      data: { "data-apply-action": "delete" },
    });
  entries.push(...menu);
  if (action && items.length > 0)
    entries.push({
      id: "options",
      label: strings.t(M.styleOptions),
      onSelect: onOptions,
      data: { "data-cockpit-action": `${testId}-options` },
    });

  return (
    <>
      <StylesBrowserTabs family={family} menu={entries} />
      {instead ? (
        <div className="pg-panel-scroll">{instead}</div>
      ) : (
        <>
          {offersSearch(items.length, query) && (
            <PanelSearch
              label={findStyleWords(strings, family)}
              value={query}
              onChange={setQuery}
              asked={finding}
              onClose={finding ? () => setFinding(false) : undefined}
              inputRef={searchRef}
              className={
                finding || query !== "" || items.length > LONG_LIST
                  ? ""
                  : "pg-tall-only"
              }
              data={{ "data-style-search": family }}
            />
          )}
          <ObjectFieldFrame
            field={applied}
            className="pg-panel-scroll relative"
            data-style-apply={collection}
          >
            {notes}
            {read.error !== null && (
              <LoadFailed
                message={strings.t(M.readFailed)}
                detail={read.error}
                onRetry={read.retry}
                busy={read.loading}
                attr="data-style-list-failed"
              />
            )}
            {read.error === null && shown.length === 0 && query !== "" && (
              <NoStyleMatch
                query={query}
                search={searchRef}
                onClear={() => setQuery("")}
              />
            )}
            <ApplyList
              appliedId={appliedId}
              mixed={mixed}
              items={shown.map((r) => {
                const use = uses.get(addressOf(r.selfId));
                return {
                  selfId: r.selfId,
                  name: r.name,
                  override: r.selfId === appliedId && appliedOverride,
                  look: lookOf(looks.get(addressOf(r.selfId))),
                  ...(use && {
                    detail: String(use.uses),
                    detailWords: usesWords(strings, use),
                  }),
                };
              })}
              glyph={glyph}
              next={
                family === "paragraph" ? nextOf(items, appliedId) : undefined
              }
              collection={collection}
              label={familyWords(strings, family)}
              onApply={apply}
              testId={testId}
            />
          </ObjectFieldFrame>
          {local}
          <div className="pg-panel-foot pg-style-foot">
            {apply ? (
              <StyleUsesLink use={marked ? uses.get(marked) : undefined} />
            ) : (
              <span className="pg-panel-note pg-style-hint">
                {strings.t(family === "object" ? M.selectObject : M.selectText)}
              </span>
            )}
            <span className="pg-panel-foot-end">
              {action ?? (
                <button
                  type="button"
                  className="pg-outline-button"
                  data-cockpit-action={`${testId}-options`}
                  disabled={items.length === 0}
                  onClick={onOptions}
                >
                  {strings.t(M.styleOptions)}
                </button>
              )}
            </span>
          </div>
        </>
      )}
    </>
  );
}
