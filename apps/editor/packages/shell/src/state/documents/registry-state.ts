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

// What a bundle has the editor show for one document (editor ADR 1250):
// its module view in the canvas's place (a slide sorter) and the content
// type it says the document is (a deck). The registries hold one of each,
// the one on screen's; a switch puts away what the document had and brings
// the other's back.

import { useLayoutEffect } from "react";

import type { CanvasClient } from "@paged-media/client";

import type { ShellRegistries } from "../registries-context";
import { documentScoped, type EditorScope } from "../editor-scope";
import { documentSessionsOf } from "./sessions";

const SHOWN = documentScoped("registriesShown", () => ({
  view: null as string | null,
  context: null as { pluginId: string; type: string } | null,
}));

export function useRegistriesPerDocument(
  scope: EditorScope,
  registries: ShellRegistries,
): void {
  // A layout effect: the bundles hear of a switch after this, and say what
  // the document is on top of what it was.
  useLayoutEffect(() => {
    const { views, documentContext } = registries;
    const sessions = documentSessionsOf(scope);
    // A document loaded in the place of another is not what that one was,
    // until its bundle says so again. Heard before the bundles hear of it,
    // or what they say at once would be taken back.
    let client: CanvasClient | null = null;
    let offLoads = () => {};
    const follow = () => {
      const next = sessions.snapshot().active.client;
      if (next === client) return;
      offLoads();
      client = next;
      offLoads =
        next?.subscribe((msg) => {
          if (msg.kind === "documentLoaded") documentContext.clear();
        }) ?? (() => {});
    };
    follow();
    const offSessions = sessions.subscribe(follow);
    const offSwitches = sessions.switched.subscribe(({ from, to }) => {
      const left = from.scope.get(SHOWN);
      left.view = views.active();
      left.context = documentContext.get();
      const { view, context } = to.scope.get(SHOWN);
      if (view === null || !views.show(view)) views.show(null);
      if (context) documentContext.set(context.pluginId, context.type);
      else documentContext.clear();
    });
    return () => {
      offSwitches();
      offSessions();
      offLoads();
    };
  }, [scope, registries]);
}
