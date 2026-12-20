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

// The pin of a panel's section: its fields kept on the control bar (Direct
// Layout, "Pin to bar"; editor ADR 1251). It loads on demand, as the bar
// does (shell `control-bar-ui`), and only where a bar takes pins.

import {
  Icon,
  appliesIn,
  barPinsOf,
  useEditorScope,
  useRegistries,
  useRegistryView,
  type FeatureId,
} from "@paged-media/shell";
import {
  LAYOUT_CONTEXT,
  propertyPinId,
  unpinControl,
  useBarPrefs,
} from "@paged-media/shell/control-bar-ui";
import { defineMessages, useStrings } from "@paged-media/strings";

const M = defineMessages("app.sectionPin", {
  pin: "Keep {section} on the control bar",
});

export interface SectionPinProps {
  /** The section's title, in the editor's language. */
  section: string;
  /** The bar context the fields belong to (`text`). */
  context: string;
  fields: readonly { readonly path: string; readonly label: string }[];
  /** What the editor must offer for the pins to show. */
  features?: readonly FeatureId[];
}

export default function SectionPin({
  section,
  context,
  fields,
  features,
}: SectionPinProps) {
  const strings = useStrings();
  const scope = useEditorScope();
  const registries = useRegistries();
  const controls = useRegistryView(registries.controls).list();
  const where = `${LAYOUT_CONTEXT}${context}`;
  const { pins } = useBarPrefs(where);
  // A control the bar has for the property is the one it pins.
  const idOf = (path: string) =>
    controls.find((c) => c.property === path && appliesIn(c, [where]))?.id ??
    propertyPinId(path);
  const pinned = fields.every((f) => pins.includes(idOf(f.path)));
  const label = strings.t(M.pin, { section });
  return (
    <button
      type="button"
      className="pg-icon-button"
      aria-pressed={pinned}
      aria-label={label}
      title={label}
      data-section-pin={context}
      onClick={() => {
        if (pinned) {
          for (const f of fields) unpinControl(scope, where, idOf(f.path));
          return;
        }
        const door = barPinsOf(scope);
        for (const f of fields)
          door.pin(
            { control: f.path, context, label: f.label, features },
            registries.features,
          );
      }}
    >
      <Icon name="ui-pin" size={16} />
    </button>
  );
}
