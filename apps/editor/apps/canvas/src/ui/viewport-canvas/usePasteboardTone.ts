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

import { useEffect, type RefObject } from "react";
import type { CanvasClient } from "@paged-media/client";

/** The renderer draws the pasteboard in the tone the stylesheet gives the
 *  canvas's element (`--canvas-surround`): the theme's, the user's own
 *  (Settings ▸ Pasteboard) or a host's, read again whenever the root's
 *  change. */
export function usePasteboardTone(
  wrapperRef: RefObject<HTMLElement | null>,
  client: CanvasClient,
): void {
  useEffect(() => {
    const wrapper = wrapperRef.current;
    if (!wrapper) return;
    const send = () => {
      const rgb = getComputedStyle(wrapper)
        .backgroundColor.match(/\d+(\.\d+)?/g)
        ?.slice(0, 3)
        .map((v) => Math.round(Number(v)));
      if (rgb?.length !== 3) return;
      client.setPasteboard?.(
        `#${rgb.map((v) => v.toString(16).padStart(2, "0")).join("")}`,
      );
    };
    send();
    const root = wrapper.closest("[data-paged-editor]");
    if (!root) return;
    const observer = new MutationObserver(send);
    observer.observe(root, {
      attributes: true,
      attributeFilter: ["class", "style", "data-pasteboard", "data-contrast"],
    });
    return () => observer.disconnect();
  }, [wrapperRef, client]);
}
