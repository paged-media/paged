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

// The paragraph's alignment as one quiet button, "≡ Left ⌄": what a low
// dock shows in place of the row of four (Direct Layout, editor ADR 1251).
// Both write the same property through the same field.

import { Icon, PanelMenuButton, useObjectField } from "@paged-media/shell";
import { defineMessages, useStrings } from "@paged-media/strings";

const M = defineMessages("app.alignMenu", {
  align: "Align: {value}",
  left: "Left",
  center: "Center",
  right: "Right",
  justify: "Justify",
  mixed: "Mixed",
});

export const ALIGNMENTS = [
  { value: "LeftAlign", icon: "ui-align-left", label: M.left },
  { value: "CenterAlign", icon: "ui-align-center", label: M.center },
  { value: "RightAlign", icon: "ui-align-right", label: M.right },
  { value: "LeftJustified", icon: "ui-align-justify", label: M.justify },
] as const;

export function AlignMenu() {
  const strings = useStrings();
  const field = useObjectField({
    path: "paragraphJustification",
    scope: "content",
  });
  const s = field.state;
  if (s.state !== "value" && s.state !== "mixed") return null;
  // Unset is the format's own default, Left.
  const value = s.state === "value" ? s.value || "LeftAlign" : null;
  const now = ALIGNMENTS.find((a) => a.value === value);
  const words = now
    ? strings.t(now.label)
    : s.state === "mixed"
      ? strings.t(M.mixed)
      : String(value ?? "—");
  return (
    <PanelMenuButton
      label={strings.t(M.align, { value: words })}
      className="pg-text-button pg-foot-menu pg-short-only"
      data={{ "data-align-menu": "" }}
      items={ALIGNMENTS.map((a) => ({
        id: a.value,
        label: strings.t(a.label),
        radio: true,
        checked: a.value === value,
        unavailable: null,
        onSelect: () => void field.commit?.(a.value),
        data: { "data-align-option": a.value },
      }))}
    >
      <Icon name={now?.icon ?? "ui-align-left"} size={16} />
      <span className="pg-foot-menu-words">{words}</span>
      <Icon name="ui-chevron-down" size={12} />
    </PanelMenuButton>
  );
}
