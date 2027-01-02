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

// The picture editor as an application (editor ADR 1265, image ADR 498): what
// the bundle adds where the picture is the document, and nowhere else. The
// pixel tools and verbs take the keys their people know, which in the page
// editor belong to the page's tools and objects; the foot of the window says
// how large the picture is and how large it is shown.

import { useEffect, useState } from "react";
import type {
  BundleHost,
  CommandContribution,
  Disposable,
} from "@paged-media/plugin-api";
import { onDidChangeOf, useLive } from "@paged-media/react-live";
import { defineMessages, t, useStrings } from "@paged-media/strings";

import { modeLabel } from "./mode-verbs";
import type { ImageSession } from "./session";

const M = defineMessages("image.application", {
  size: "{width} × {height} px",
  ppi: "{ppi} ppi",
  mode: "{mode} · {bits} bit",
  zoom: "{percent}%",
  defaultColors: "Default colors: black and white",
});

const COMMAND = "media.paged.image.command.";

/** The verbs' keys; `cmd` stands for Ctrl where there is no Command key. */
const COMMAND_KEYS: ReadonlyArray<readonly [string, string]> = [
  ["cmd+a", "selectAll"],
  ["cmd+d", "deselect"],
  ["cmd+shift+i", "invertSelection"],
  ["shift+f6", "featherSelection"],
  // ⌘T is the browser's.
  ["cmd+alt+t", "freeTransform"],
  ["cmd+j", "layerViaCopy"],
  ["cmd+shift+j", "layerViaCut"],
  ["cmd+alt+shift+n", "addLayer"],
  ["cmd+e", "mergeDown"],
  ["cmd+shift+e", "mergeVisible"],
  ["cmd+alt+shift+e", "stampVisible"],
  ["cmd+alt+i", "imageSize"],
  ["cmd+alt+shift+s", "exportAs"],
  ["alt+backspace", "fillForeground"],
  ["shift+f5", "contentAwareFill"],
  ["q", "quickMask"],
  ["d", "defaultColors"],
];

const ZOOM_POLL_MS = 250;

/** Zoom, as image pixels per pixel of the screen. */
function zoomStatus(host: BundleHost) {
  const read = () => host.viewport.camera().scale;
  function ZoomStatus() {
    const strings = useStrings();
    const [scale, setScale] = useState(read);
    useEffect(() => {
      const timer = setInterval(() => setScale(read()), ZOOM_POLL_MS);
      return () => clearInterval(timer);
    }, []);
    return (
      <span data-picture-status="zoom">
        {strings.t(M.zoom, { percent: Math.round(scale * 100) })}
      </span>
    );
  }
  return ZoomStatus;
}

/** The picture's size in pixels, its resolution, its mode and depth. */
function sizeStatus(session: ImageSession) {
  function SizeStatus() {
    const strings = useStrings();
    const { source, ppi, mode } = useLive(session, onDidChangeOf).state();
    if (!source) return null;
    const { width, height } = source;
    return (
      <span data-picture-status="size">
        {[
          strings.t(M.size, { width, height }),
          ppi && strings.t(M.ppi, { ppi: Math.round(ppi) }),
          strings.t(M.mode, { mode: modeLabel(mode.color), bits: mode.bits }),
        ]
          .filter(Boolean)
          .join(" · ")}
      </span>
    );
  }
  return SizeStatus;
}

/** What the application has beyond the bundle, while `active`. */
export function contributePictureApplication({
  host,
  session,
  active,
  command,
}: {
  host: BundleHost;
  session: ImageSession;
  active: boolean;
  command(c: CommandContribution): Disposable;
}): Disposable {
  const subs: Disposable[] = [
    command({
      id: `${COMMAND}defaultColors`,
      title: t(M.defaultColors),
      category: "Image",
      when: () => active,
      handler: () => session.resetColors(),
    }),
  ];
  if (active) {
    const scope = { editContext: "rasterImage" };
    if (host.supports("contribute.keybinding.scope@1"))
      for (const [key, id] of COMMAND_KEYS)
        for (const combo of new Set([key, key.replace("cmd", "ctrl")]))
          subs.push(
            host.contribute.keybinding({
              key: combo,
              command: COMMAND + id,
              scope,
            }),
          );
    if (host.supports("contribute.statusItem@1"))
      subs.push(
        host.contribute.statusItem({
          id: "media.paged.image.status.size",
          scope,
          order: 10,
          render: sizeStatus(session),
        }),
        host.contribute.statusItem({
          id: "media.paged.image.status.zoom",
          scope,
          align: "end",
          order: 20,
          render: zoomStatus(host),
        }),
      );
  }
  return {
    dispose() {
      for (const sub of subs) sub.dispose();
    },
  };
}
