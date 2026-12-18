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

// Panel-gallery pass — the shared style-manager surface behind
// Character / Paragraph / Object Styles. Wraps the shell's `ApplyList`
// archetype with the live wire: items from the named collection, the
// applied style from the `applied*Style` binding, apply through the same
// SetElementProperty arm the old collection-select used, and New / Delete
// through the collection-mutation ops. Redefine is the family panel's
// (`onRedefine`; Paragraph Styles redefines from the selection, 13.15);
// without one ApplyList shows no Redefine.
//
// ADR 323 — the applied style is an object-model field: read/written
// through `host.objects` (`appliedParagraphStyle` / `…Character…` /
// `…Object…` are `ref` rows; one batch over a multi-selection = one undo
// step), and the list sits in an `ObjectFieldFrame` so "Bind to data…"
// binds the applied style. New / Delete stay collection ops (they make
// and remove STYLES, not set a property).
//
// Direct Layout (the Styles browser, 16.02/16.04/16.05): a search narrows
// the list ("Find paragraph style"); the applied row carries its local
// differences ("+") and its use count; a list that could not be read says
// so with Retry, never as an empty document.

import { useRef, useState } from "react";

import {
  ApplyList,
  CockpitBtn,
  ObjectFieldFrame,
  matchesQuery,
  normalizeSearch,
  useCanvasClient,
  useCollectionRead,
  useEditorScope,
  type ObjectField,
} from "@paged-media/shell";
import { LoadFailed, offersSearch } from "@paged-media/panel-kit";
import type { CollectionName, Mutation, Value } from "@paged-media/client";

import { defineMessages, useStrings } from "@paged-media/strings";

import { openStyleOptions, type StyleFamily } from "./style-options-panel";
import { NoStyleMatch, StyleSearch } from "./styles-browser";

const M = defineMessages("app.styleApply", {
  styleOptions: "Style Options…",
  readFailed: "The styles could not be read.",
});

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
  /** The style family "Style Options…" opens. */
  family: StyleFamily;
  /** The panel's row glyph. */
  itemIcon: string;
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
  /** A detail on the applied row (its use count). */
  appliedDetail?: string;
  /** Instead of applying, `onApply` (the object styles' eligible
   *  targets). */
  onApply?: (selfId: string) => void;
  /** Redefine the applied style from the selection (13.15); without it
   *  the list's Redefine stays the disabled seam. */
  onRedefine?: (() => void) | null;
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

export function StyleApplyPanel({
  collection,
  applied,
  family,
  itemIcon,
  testId,
  createOp,
  deleteOp,
  newName,
  caret,
  appliedOverride = false,
  appliedDetail,
  onApply,
  onRedefine,
}: StyleApplyPanelProps) {
  const scope = useEditorScope();
  const strings = useStrings();
  const client = useCanvasClient();
  const appliedId = caret?.held ?? unwrapAppliedId(applied.value);
  const onCommit = applied.onCommit;
  const read = useCollectionRead<StyleRow>(collection);
  const items = read.items ?? [];
  const [query, setQuery] = useState("");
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

  // Delete removes the style highlighted in the list (the applied
  // one); without an applied style there is nothing to target.
  const onDelete = appliedId
    ? () => {
        void client
          .mutate({ op: deleteOp, args: { styleId: appliedId } } as Mutation)
          .catch(() => {});
      }
    : undefined;

  return (
    <ObjectFieldFrame field={applied} data-style-apply={collection}>
      {offersSearch(items.length, query) && (
        <StyleSearch
          family={family}
          query={query}
          onQuery={setQuery}
          inputRef={searchRef}
        />
      )}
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
        mixed={!caret?.held && applied.bindingState === "mixed"}
        groups={[
          {
            items: shown.map((r) =>
              r.selfId === appliedId
                ? {
                    ...r,
                    override: appliedOverride,
                    ...(appliedDetail ? { detail: appliedDetail } : {}),
                  }
                : r,
            ),
          },
        ]}
        itemIcon={itemIcon}
        next={family === "paragraph" ? nextOf(items, appliedId) : undefined}
        collection={collection}
        onApply={apply}
        onNew={onNew}
        onRedefine={onRedefine ?? undefined}
        onDelete={onDelete}
        testId={testId}
      />
      <div className="px-3.5 py-2">
        <CockpitBtn
          sm
          testId={`${testId}-options`}
          disabled={items.length === 0}
          onClick={() => openStyleOptions(scope, family, appliedId || null)}
        >
          {strings.t(M.styleOptions)}
        </CockpitBtn>
      </div>
    </ObjectFieldFrame>
  );
}
