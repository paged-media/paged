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

// The header's collaboration seam: one Share button, shown only while the
// host provides a collaboration service (Direct Layout 12.32, the host's
// settings policy: settings/host-policy.ts). Without one there is no
// Share, no placeholder avatars and no invitation control: Settings ▸
// Collaboration says so and offers the file routes (Export PDF, Save a
// copy) instead. With one, the host's own flow names the document, the
// people and their permission before any invitation; until that flow is
// wired the button stays disabled with an honest tooltip, quiet in the
// muted text colour (UX audit F-24).

import { useStrings } from "@paged-media/strings";

import { useHostSettingsPolicy } from "../settings/host-policy";
import { COLLAB } from "./messages";

export function ShareButton() {
  const strings = useStrings();
  const policy = useHostSettingsPolicy();
  if (!policy.collaboration) return null;
  return (
    <button
      type="button"
      disabled
      data-collab-share
      title={strings.t(COLLAB.soon)}
      style={{
        display: "inline-flex",
        alignItems: "center",
        gap: 6,
        height: "var(--density-control-h)",
        padding: "0 12px",
        borderRadius: "var(--radius-lg)",
        border: "1px solid var(--pg-border)",
        cursor: "default",
        background: "transparent",
        color: "var(--pg-muted-fg)",
        fontFamily: "var(--font-sans)",
        fontSize: 13,
        fontWeight: 500,
        opacity: 0.7,
        flexShrink: 0,
      }}
    >
      {strings.t(COLLAB.share)}
    </button>
  );
}
