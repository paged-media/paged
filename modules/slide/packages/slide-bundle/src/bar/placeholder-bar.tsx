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
// same published bindings); for a filled picture slot the host's picture
// commands, Replace on this slide and Crop, and the slot's Fit and Focus
// (the frame's fitting and its focal point, the inspector's fields), which
// act on the selected picture in its own frame — the layout, the master and
// every other slide keep theirs; and View master, the Slide Master view,
// where the shared definition is edited.

import type {
  BundleHost,
  ControlAvailability,
  ControlContribution,
  ControlGroupContribution,
  ControlProps,
} from "@paged-media/plugin-api";
import { t, useStrings } from "@paged-media/strings";
import { useSyncExternalStore, type CSSProperties } from "react";

import { DECK_CONTEXT } from "../commands.js";
import { MASTER_CMD } from "../masters-commands.js";
import { DECK_BAR as M, PANEL_TEXT } from "../messages.js";
import { SLIDE_BIND } from "../panel-bindings.js";

const NS = "media.paged.slide.bar.placeholder";

/** The host's picture commands (the Placeholder panel's two rows). */
export const PICTURE_COMMANDS = {
  replace: "paged.picture.replace",
  crop: "paged.picture.crop",
} as const;

/** The host's context of one selected frame that shows a picture. */
const PICTURE_CONTEXT = "paged.layout.picture";

/** Offered while one picture is selected (a filled picture slot). */
const onPicture = ({
  contexts,
}: {
  contexts: readonly string[];
}): ControlAvailability =>
  contexts.includes(PICTURE_CONTEXT)
    ? { available: true }
    : { available: false, reason: t(M.needsPicture) };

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
        label: t(M.replaceHere),
        contexts,
        group: NS,
        type: "action",
        command: PICTURE_COMMANDS.replace,
        priority: 45,
        aliases: [t(PANEL_TEXT.replaceImage)],
        availability: onPicture,
      },
      {
        id: `${NS}.crop`,
        label: t(PANEL_TEXT.crop),
        contexts,
        group: NS,
        type: "action",
        command: PICTURE_COMMANDS.crop,
        priority: 35,
        availability: onPicture,
      },
      {
        // How the slot fits a picture placed in it, this slide's frame
        // only: the inspector's field over the selection.
        id: `${NS}.fit`,
        label: t(M.fit),
        contexts,
        group: NS,
        type: "select",
        property: "frameFittingType",
        minWidth: 120,
        priority: 30,
        availability: onPicture,
      },
      {
        // Where the fitting keeps the picture (its focal point).
        id: `${NS}.focus`,
        label: t(M.focus),
        contexts,
        group: NS,
        type: "select",
        property: "frameFittingReferencePoint",
        minWidth: 110,
        priority: 25,
        availability: onPicture,
      },
      {
        // The shared definition: the Slide Master view, where the
        // layout's placeholder is edited for every slide made from it.
        id: `${NS}.master`,
        label: t(M.viewMaster),
        contexts,
        group: NS,
        type: "action",
        command: MASTER_CMD.slideMaster,
        priority: 20,
      },
    ],
  };
}

const readout: CSSProperties = {
  fontSize: "var(--dock-text, 14px)",
  whiteSpace: "nowrap",
  color: "var(--pg-text-primary)",
};
