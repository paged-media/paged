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

// How a field's value stands beside the value itself (Direct Layout §3,
// "Field semantics"; the brief's §04: "Blank, zero, inherited, unavailable
// and mixed each have a separate representation. Display the source of
// inherited and bound values"). One vocabulary for every field of the
// editor and the built-in modules: the numeric field, the checkbox, the
// select, the slider, and through `host.widgets` a plug-in's fields (the
// contract's `FieldValueState` is the same shape).
//
//   · `inherited`: the value is not set here; it comes from `source` (a
//     style, a parent, a default). Shown muted, with its source.
//   · `local`: the value is set here and overrides what it would inherit
//     (`inherited`, as text, and its `source`); a reset removes the
//     override instead of writing a copy of the inherited value.
//   · `bound`: the value comes from data: `source` (the data source or
//     field) and the current `record`.
//   · `unavailable`: there is no value to show, and `reason` says why (not
//     the same as mixed, and not the same as locked).
//   · `locked`: the value shows but cannot be changed here; `owner` names
//     what holds it (a locked layer, a parent page, the host's profile).
//   · `mixed`: the targets disagree; `count` of them, when known.
//
// An inherited or bound value can carry `reveal`: what shows its definition
// (the style, the binding) WITHOUT applying anything. A field offers it as
// "Show {source}" beside the value; the owner decides where it leads.

import { defineMessages, type Strings } from "@paged-media/strings";

export type FieldValueState =
  | { state: "inherited"; source: string; reveal?: () => void }
  | { state: "local"; inherited?: string; source?: string }
  | { state: "bound"; source: string; record?: string; reveal?: () => void }
  | { state: "unavailable"; reason: string }
  | { state: "locked"; owner: string }
  | { state: "mixed"; count?: number };

export const FIELD_STATE = defineMessages("fieldState", {
  inherited: "From {source}",
  local: "Local override",
  localOf: "Local override of {inherited} from {source}",
  bound: "Bound to {source}",
  boundRecord: "Bound to {source}, record {record}",
  unavailable: "Unavailable: {reason}",
  locked: "Locked: {owner}",
  mixed: "Mixed",
  mixedCount: "Mixed: {count} different values",
  reset: "Reset",
  resetTo: "Reset to {value}",
  reveal: "Show {source}",
});

/** The state in words: what a field's description (and its tooltip) says
 *  beside its value. */
export function fieldStateText(
  strings: Pick<Strings, "t">,
  s: FieldValueState,
): string {
  switch (s.state) {
    case "inherited":
      return strings.t(FIELD_STATE.inherited, { source: s.source });
    case "local":
      return s.inherited !== undefined && s.source !== undefined
        ? strings.t(FIELD_STATE.localOf, {
            inherited: s.inherited,
            source: s.source,
          })
        : strings.t(FIELD_STATE.local);
    case "bound":
      return s.record !== undefined
        ? strings.t(FIELD_STATE.boundRecord, {
            source: s.source,
            record: s.record,
          })
        : strings.t(FIELD_STATE.bound, { source: s.source });
    case "unavailable":
      return strings.t(FIELD_STATE.unavailable, { reason: s.reason });
    case "locked":
      return strings.t(FIELD_STATE.locked, { owner: s.owner });
    case "mixed":
      return s.count !== undefined && s.count > 1
        ? strings.t(FIELD_STATE.mixedCount, { count: s.count })
        : strings.t(FIELD_STATE.mixed);
  }
}

/** The definition a field's value comes from, shown without applying it:
 *  the words ("Show Feature title") and the door; null where there is none. */
export function fieldStateReveal(
  strings: Pick<Strings, "t">,
  s: FieldValueState | null | undefined,
): { label: string; run: () => void } | null {
  if (!s || (s.state !== "inherited" && s.state !== "bound") || !s.reveal)
    return null;
  const run = s.reveal;
  return { label: strings.t(FIELD_STATE.reveal, { source: s.source }), run };
}

/** A field in this state takes no edit (it shows, it may be selected and
 *  copied, but typing, stepping and scrubbing change nothing). */
export function isFieldStateReadOnly(s: FieldValueState | undefined): boolean {
  return s?.state === "unavailable" || s?.state === "locked";
}
