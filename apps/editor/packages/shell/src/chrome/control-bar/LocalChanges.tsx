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

// The bar's local changes (study 09.75; 09.17): beside the target, every
// text control that went to More and whose value is the selection's own
// override of its style's, by name ("Local Leading"). A field on the bar
// says it in its own label row; however narrow the bar, the change stays
// readable. Pressing it takes that one override off, as the field's own
// word does (`clearProperty` on that path, one undo step). Each control is
// read through the field's door and the batched provenance read.

import type { ControlContribution } from "@paged-media/plugin-api";
import { useStrings } from "@paged-media/strings";

import { useObjectField } from "../../catalog/object-field";
import {
  usePropertyProvenance,
  useResetProperty,
} from "../../catalog/property-provenance";
import { BAR_CONTEXT } from "./contexts";
import { CONTROL_BAR as M } from "./messages";

function LocalChange({
  control,
  context,
}: {
  control: ControlContribution;
  context: string;
}) {
  const strings = useStrings();
  const path = control.property!;
  const scope =
    context === BAR_CONTEXT.text || context === BAR_CONTEXT.cell
      ? "content"
      : "element";
  const field = useObjectField({ path, scope });
  const provenance = usePropertyProvenance(path, {
    addresses: field.addresses,
    scope,
  });
  const reset = useResetProperty(provenance);
  const standing = provenance?.standing;
  if (standing?.kind !== "local") return null;
  const name = strings.t(M.localName, { name: control.label });
  const title = strings.t(M.reset, { name: control.label });
  return (
    <button
      type="button"
      data-local-change={control.id}
      title={title}
      aria-label={`${name} · ${title}`}
      disabled={!reset}
      onClick={() => void reset?.()}
      className="pg-bar-local"
    >
      {name}
    </button>
  );
}

/** The local overrides among `controls` (those the bar has no room for). */
export function BarLocalChanges({
  controls,
  contexts,
}: {
  controls: readonly ControlContribution[];
  contexts: readonly string[];
}) {
  // Text only: a text property's standing is its style's or the text's
  // own, while an item's geometry is always its own.
  const text: readonly string[] = contexts.filter(
    (c) => c === BAR_CONTEXT.text || c === BAR_CONTEXT.cell,
  );
  const seen = new Set<string>();
  const probes = controls.filter((c) => {
    if (!c.property || seen.has(c.property)) return false;
    if (!c.contexts.some((x) => text.includes(x))) return false;
    seen.add(c.property);
    return true;
  });
  if (probes.length === 0) return null;
  return (
    <span data-bar-local-changes="" style={rowStyle}>
      {probes.map((c) => (
        <LocalChange
          key={c.id}
          control={c}
          context={contexts.find((x) => c.contexts.includes(x)) ?? contexts[0]!}
        />
      ))}
    </span>
  );
}

const rowStyle: React.CSSProperties = {
  display: "inline-flex",
  alignItems: "center",
  gap: 4,
  flexShrink: 0,
};
