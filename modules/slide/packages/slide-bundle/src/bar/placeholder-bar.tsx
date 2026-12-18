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

// The selected placeholder on the deck's bar (Direct Layout 09.68, slide
// ADR 727): what the selected item is to its slide's layout (its role and
// the layout it comes from, as the Placeholder panel says it, read from the
// same published bindings), and the host's picture commands, Replace image
// and Crop, which act on the selected picture in its own frame — the
// layout, the master and every other slide keep theirs.

import type {
  BundleHost,
  ControlContribution,
  ControlGroupContribution,
  ControlProps,
} from "@paged-media/plugin-api";
import { t, useStrings } from "@paged-media/strings";
import { useSyncExternalStore, type CSSProperties } from "react";

import { DECK_CONTEXT } from "../commands.js";
import { DECK_BAR as M, PANEL_TEXT } from "../messages.js";
import { SLIDE_BIND } from "../panel-bindings.js";

const NS = "media.paged.slide.bar.placeholder";

/** The host's picture commands (the Placeholder panel's two rows). */
export const PICTURE_COMMANDS = {
  replace: "paged.picture.replace",
  crop: "paged.picture.crop",
} as const;

/** The placeholder group of the deck's bar. */
export function placeholderBar(host: BundleHost): {
  group: ControlGroupContribution;
  controls: ControlContribution[];
} {
  const contexts = [DECK_CONTEXT];
  // One string snapshot of the two bindings (stable while they hold).
  const read = () =>
    [
      host.bindings.get(SLIDE_BIND.placeholderRole),
      host.bindings.get(SLIDE_BIND.placeholderLayout),
      host.bindings.get(SLIDE_BIND.placeholderPicture),
    ]
      .map((v) => (v === undefined || v === null ? "" : String(v)))
      .join("\u0000");
  const subscribe = (listener: () => void) => {
    const sub = host.bindings.onDidChange(listener);
    return () => sub.dispose();
  };

  function PlaceholderRole(_props: ControlProps) {
    const strings = useStrings();
    const [role = "", layout = "", picture = ""] = useSyncExternalStore(
      subscribe,
      read,
      read,
    ).split("\u0000");
    return (
      <span
        style={readout}
        data-deck-bar="placeholder"
        data-placeholder-role={role}
        data-placeholder-picture={picture === "true" ? "" : undefined}
        title={layout || undefined}
      >
        {role
          ? layout
            ? `${role} · ${layout}`
            : role
          : strings.t(M.noPlaceholder)}
      </span>
    );
  }

  return {
    group: {
      id: NS,
      label: t(M.placeholder),
      contexts,
      order: 15,
      priority: 50,
      detail: { panel: "media.paged.slide.panel.placeholder" },
    },
    controls: [
      {
        id: `${NS}.role`,
        label: t(M.placeholder),
        contexts,
        group: NS,
        type: "custom",
        render: PlaceholderRole,
        minWidth: 120,
        priority: 50,
      },
      {
        id: `${NS}.replace`,
        label: t(PANEL_TEXT.replaceImage),
        contexts,
        group: NS,
        type: "action",
        command: PICTURE_COMMANDS.replace,
        priority: 45,
      },
      {
        id: `${NS}.crop`,
        label: t(PANEL_TEXT.crop),
        contexts,
        group: NS,
        type: "action",
        command: PICTURE_COMMANDS.crop,
        priority: 35,
      },
    ],
  };
}

const readout: CSSProperties = {
  fontSize: 12,
  whiteSpace: "nowrap",
  color: "var(--pg-fg)",
};
