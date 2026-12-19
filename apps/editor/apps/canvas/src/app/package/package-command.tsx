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
// File ▸ Package… (Direct Layout 13.22): the command and the dialog's open
// state, which the first load holds. The dialog itself (`package-dialog.tsx`)
// loads the first time the command opens it.

import { useSyncExternalStore } from "react";

import {
  type CommandContribution,
  commandNeeds,
  createValueStore,
  documentScoped,
  Deferred,
  type EditorScope,
  lazyPart,
  scopeOf,
  useScoped,
  whenNeeds,
} from "@paged-media/shell";
import { defineMessages, t } from "@paged-media/strings";

const M = defineMessages("app.packageCommand", {
  command: "Package…",
});

/** Opens the dialog (File ▸ Package…). */
export const PACKAGE_COMMAND = "paged.file.package";

const OPEN = documentScoped("packageDialog", () => createValueStore(false));

/** Show `scope`'s Package dialog. */
export function openPackage(scope: EditorScope): void {
  scope.get(OPEN).set(true);
}

export function buildPackageCommands(): CommandContribution[] {
  return [
    {
      id: PACKAGE_COMMAND,
      get title() {
        return t(M.command);
      },
      category: "File",
      when: whenNeeds("document"),
      applicability: commandNeeds("document"),
      handler: (paged) => openPackage(scopeOf(paged)),
    },
  ];
}

const Package = lazyPart(() =>
  import("./package-dialog").then((m) => ({ default: m.Package })),
);

/** The Package dialog, while it is open. */
export function PackageDialog() {
  const store = useScoped(OPEN);
  const open = useSyncExternalStore(store.subscribe, store.get, store.get);
  return open ? (
    <Deferred onFailed={() => store.set(false)}>
      <Package onClose={() => store.set(false)} />
    </Deferred>
  ) : null;
}
