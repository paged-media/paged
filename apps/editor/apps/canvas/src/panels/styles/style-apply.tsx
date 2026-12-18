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
// Character / Paragraph / Object (and readonly Cell / Table)
// Styles. Wraps the shell's `ApplyList` archetype with the live
// wire: items from the named collection, the applied style from
// the `applied*Style` binding, apply through the same
// SetElementProperty arm the old collection-select used, and
// New / Delete through the collection-mutation ops. Redefine is the
// family panel's (`onRedefine`; Paragraph Styles redefines from the
// selection, 13.15); without one ApplyList renders the handlerless button
// disabled.
//
// ADR 323 — the applied style is an object-model field: read/written
// through `host.objects` (`appliedParagraphStyle` / `…Character…` /
// `…Object…` are `ref` rows; one batch over a multi-selection = one undo
// step), and the list sits in an `ObjectFieldFrame` so "Bind to data…"
// binds the applied style. New / Delete stay collection ops (they make
// and remove STYLES, not set a property).

import { useCallback, useEffect, useState } from "react";

import {
  ApplyList,
  CockpitBtn,
  ObjectFieldFrame,
  useCanvasClient,
  useEditorScope,
  type ObjectField,
} from "@paged-media/shell";
import type { CollectionName, Mutation, Value } from "@paged-media/client";
import { onDocumentChange } from "@paged-media/client";

import { defineMessages, useStrings } from "@paged-media/strings";

import { openStyleOptions, type StyleFamily } from "./style-options-panel";

const M = defineMessages("app.styleApply", {
  styleOptions: "Style Options…",
});

interface StyleRow {
  selfId: string;
  name: string;
  basedOn?: string | null;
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
  /** Redefine the applied style from the selection (13.15); without it
   *  the list's Redefine stays the disabled seam. */
  onRedefine?: (() => void) | null;
}

function unwrapAppliedId(v: Value | null): string {
  if (!v) return "";
  if (v.type === "text") return (v.value as string) ?? "";
  return "";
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
  onRedefine,
}: StyleApplyPanelProps) {
  const scope = useEditorScope();
  const strings = useStrings();
  const client = useCanvasClient();
  const appliedId = caret?.held ?? unwrapAppliedId(applied.value);
  const onCommit = applied.onCommit;

  const [items, setItems] = useState<StyleRow[]>([]);
  // eslint-disable-next-line no-restricted-syntax -- keeps an effect dependency stable (ADR 229)
  const refresh = useCallback(() => {
    void client
      .collection<StyleRow>(collection)
      .then((rows) => setItems([...rows]))
      .catch(() => setItems([]));
  }, [client, collection]);

  useEffect(() => {
    refresh();
    const off = onDocumentChange(client, () => refresh());
    return off;
  }, [client, refresh]);

  const apply = caret
    ? caret.hold
    : onCommit
      ? (selfId: string) => {
          onCommit({ type: "text", value: selfId } as Value);
        }
      : undefined;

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
      <ApplyList
        appliedId={appliedId}
        mixed={!caret?.held && applied.bindingState === "mixed"}
        groups={[{ items }]}
        itemIcon={itemIcon}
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
