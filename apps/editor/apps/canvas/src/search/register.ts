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

// What the editor's search finds besides commands (Direct Layout MN-2,
// editor ADR 1248): the canvas app's search providers, registered with its
// commands. The shell adds the settings (`paged.search.settings`).

import type { CanvasClient } from "@paged-media/client";
import type { Disposable, ShellRegistries } from "@paged-media/shell";

import { fieldsSearchProvider } from "./fields";
import { glyphsSearchProvider } from "./glyphs";
import { helpSearchProvider } from "./help";
import { menuPathsSearchProvider } from "./menu-paths";
import { reuseSearchProvider } from "./reuse";
import { stylesSearchProvider } from "./styles";

export function registerSearchProviders(
  registries: Pick<ShellRegistries, "searchProviders" | "commands" | "panels">,
  client: () => CanvasClient | null,
): Disposable {
  const registered = [
    fieldsSearchProvider(),
    stylesSearchProvider(client),
    glyphsSearchProvider(client),
    helpSearchProvider(registries.commands),
    menuPathsSearchProvider(registries.panels),
    reuseSearchProvider(registries.panels),
  ].map((p) => registries.searchProviders.register(p));
  return {
    dispose() {
      for (const r of registered) r.dispose();
    },
  };
}
