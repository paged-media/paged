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

// SDK Phase 5 / panel-gallery pass — Object Styles panel.
//
// The shared style-manager surface (style-apply.tsx → shell
// ApplyList). Element-scope binding to appliedObjectStyle — the
// apply arm (Track A's Task G) routes the Value::Text(selfId)
// commit to the page item's `applied_object_style` field; the
// style cascade resolves on the next rebuild. New/Delete ride
// createObjectStyle / deleteObjectStyle.
//
// Direct Layout, the Styles browser (the brief's 16.04): a style applies
// to the ELIGIBLE selection, one batch and one undo step. A locked object
// is excluded, by name, and the excluded row selects it so it can be found;
// applying never touches it. Applying a style changes the style reference
// alone: each object's local values (a crop, a stroke set by hand) stay
// over the style's. "Edit style…" stays its own step, on the shared
// definition.

import {
  useCanvasClient,
  useObjectField,
  useSelection,
} from "@paged-media/shell";

import { defineMessages, useStrings } from "@paged-media/strings";

import { useAddressOfElement } from "../../document/object-model";
import { StyleApplyPanel } from "./style-apply";
import { StylesBrowserTabs } from "./styles-browser";

const M = defineMessages("app.objectStylesPanel", {
  newStyle: "New object style",
  eligible:
    "Applies to {eligible, plural, one {# object} other {# objects}} of {total}.",
  excluded:
    "{count, plural, one {# locked object is} other {# locked objects are}} left out",
  locate: "Select",
  unnamed: "Object {n}",
  keepsLocal: "Each object keeps its own local values over the style’s.",
});

export function ObjectStylesPanel() {
  const strings = useStrings();
  const client = useCanvasClient();
  const addressOf = useAddressOfElement();
  const { elementSelection, setElementSelection, setElementGeometry } =
    useSelection();
  // ADR 323 — the applied style is an object-model field on the selection;
  // each target's lock is read with it.
  const applied = useObjectField({
    path: "appliedObjectStyle",
    scope: "element",
    targetRows: true,
  });
  const locked = applied.targets.filter((t) => t.locked);
  const eligible = applied.targets.length - locked.length;
  const commitEach = applied.commitEach;
  // With a locked object among the targets, the style goes on the others
  // only, in one batch.
  const onApply =
    locked.length > 0 && commitEach
      ? (selfId: string) => {
          const skip = new Set(locked.map((t) => t.address));
          void commitEach((_, address) =>
            skip.has(address) ? undefined : selfId,
          );
        }
      : undefined;
  const locate = async (address: string) => {
    const id = elementSelection.find((e) => addressOf(e) === address);
    if (!id) return;
    const ids = await client.setElementSelection([id], "replace");
    setElementSelection(ids);
    setElementGeometry(await client.elementGeometry(ids).catch(() => []));
  };
  return (
    <div className="p-0" data-object-styles-panel="ready">
      <StylesBrowserTabs family="object" />
      {locked.length > 0 && (
        <section
          className="flex flex-col gap-1 border-b border-input px-3 py-2 text-[11px]"
          data-object-style-targets={eligible}
        >
          <div>
            {strings.t(M.eligible, {
              eligible,
              total: applied.targets.length,
            })}{" "}
            {strings.t(M.keepsLocal)}
          </div>
          <details data-object-style-excluded={locked.length}>
            <summary style={{ color: "var(--pg-muted-fg)" }}>
              {strings.t(M.excluded, { count: locked.length })}
            </summary>
            <ul className="mt-1 flex flex-col gap-0.5">
              {locked.map((t, i) => (
                <li
                  key={t.address}
                  className="flex items-center gap-2"
                  data-excluded-object={t.address}
                >
                  <span className="flex-1 truncate">
                    {t.name ?? strings.t(M.unnamed, { n: i + 1 })}
                  </span>
                  <button
                    type="button"
                    data-locate-object={t.address}
                    onClick={() => void locate(t.address)}
                    className="rounded-[4px] border border-input px-1.5 text-[11px]"
                  >
                    {strings.t(M.locate)}
                  </button>
                </li>
              ))}
            </ul>
          </details>
        </section>
      )}
      <StyleApplyPanel
        collection="objectStyles"
        applied={applied}
        family="object"
        itemIcon="panel-object-styles"
        testId="object-styles"
        createOp="createObjectStyle"
        deleteOp="deleteObjectStyle"
        newName={strings.t(M.newStyle)}
        onApply={onApply}
      />
    </div>
  );
}
