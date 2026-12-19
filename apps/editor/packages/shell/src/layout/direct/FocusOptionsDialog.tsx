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

// Focus workspace options (the brief's 07.12), in the Direct Layout body:
// which regions stay visible while focused, then Enter focus. View ▸ Focus
// workspace options… opens it; the Focus command itself (Cmd/Ctrl+., the
// shelf's full-screen button) still toggles at once with the regions
// chosen last.
//
// Preview (W) and print simulation are shown as they are: Focus never
// changes them (nor the fit), so they read "Not changed by Focus". The
// return line names the shortcut this platform runs Focus with, read from
// the keybindings.

import { useStrings } from "@paged-media/strings";
import { useEffect, useState } from "react";

import { Deferred } from "../../chrome/ContainedError";
import { lazyPart, useWarm } from "../../chrome/lazy-part";
import { placed } from "../../chrome/menu/placement";
import {
  createEmitter,
  scopeOf,
  scoped,
  useScoped,
} from "../../state/editor-scope";
import { useRegistries } from "../../state/registries-context";
import { FOCUS } from "./focus-messages";

export const FOCUS_OPTIONS_COMMAND = "paged.view.focusWorkspaceOptions";

const loadForm = () => import("./FocusOptionsForm");
const FocusOptionsForm = lazyPart(loadForm);

const DIALOG = scoped("focusOptionsDialog", () => createEmitter<boolean>());

/** Register View ▸ Focus workspace options… for the calling body. */
export function useFocusOptionsCommand(): void {
  const registries = useRegistries();
  const strings = useStrings();
  const title = strings.t(FOCUS.options);
  useEffect(() => {
    const disposables = [
      registries.commands.register({
        id: FOCUS_OPTIONS_COMMAND,
        title,
        category: "View",
        handler: (paged) => scopeOf(paged).get(DIALOG).emit(true),
      }),
      // The workspace's own row, registered while it is mounted.
      registries.menus.register(placed(FOCUS_OPTIONS_COMMAND)),
    ];
    return () => {
      for (const d of disposables) d.dispose();
    };
  }, [registries, title]);
}

/** The options dialog; renders nothing while closed. */
export function FocusOptionsDialog() {
  const dialog = useScoped(DIALOG);
  const [open, setOpen] = useState(false);
  useEffect(() => dialog.subscribe(setOpen), [dialog]);
  useWarm(loadForm);
  if (!open) return null;
  const close = () => setOpen(false);
  return (
    <Deferred onFailed={close}>
      <FocusOptionsForm onClose={close} />
    </Deferred>
  );
}
