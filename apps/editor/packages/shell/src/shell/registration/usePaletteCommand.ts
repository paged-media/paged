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

import { useEffect } from "react";
import {
  PALETTE_TOGGLE_COMMAND,
  PALETTE_TOGGLE_KEYBINDING,
  PALETTE_TOGGLE_KEYBINDING_CTRL,
} from "../../state/commands/built-in-commands";
import { useRegistries } from "../../state/registries-context";

/** Register the palette-toggle command + Cmd+K keybinding. The command
 *  body (notifyPalette) is shell-internal; binding via the registry means
 *  it shows up in the palette itself (handy for discovery) and lets bundles
 *  re-bind the key if needed. */
export function usePaletteCommand(): void {
  const registries = useRegistries();
  useEffect(() => {
    const cmd = registries.commands.register(PALETTE_TOGGLE_COMMAND);
    const k1 = registries.keybindings.register(PALETTE_TOGGLE_KEYBINDING);
    const k2 = registries.keybindings.register(PALETTE_TOGGLE_KEYBINDING_CTRL);
    return () => {
      cmd.dispose();
      k1.dispose();
      k2.dispose();
    };
  }, [registries]);
}
