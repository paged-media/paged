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

// File ▸ Automate ▸ Batch…: the command, its menu row and whether the
// dialog is open. The form and the batch itself (`batch-form.tsx`) load the
// first time it opens.

import { useSyncExternalStore } from "react";

import {
  type CommandContribution,
  createValueStore,
  Deferred,
  lazyPart,
  placed,
  type RouteContribution,
  scoped,
  scopeOf,
  useScoped,
} from "@paged-media/shell";
import { defineMessages, t } from "@paged-media/strings";

const M = defineMessages("app.batchDialog", { command: "Batch…" });

defineMessages("menu", {
  Automate: "Automate",
  "Batch…": "Batch…",
});

/** Opens the dialog. */
export const BATCH_COMMAND = "paged.actions.batch";

const OPEN = scoped("batchDialog", () => createValueStore<boolean>(false));

export function buildBatchCommands(): CommandContribution[] {
  return [
    {
      id: BATCH_COMMAND,
      get title() {
        return t(M.command);
      },
      category: "Actions",
      handler: (paged) => scopeOf(paged).get(OPEN).set(true),
    },
  ];
}

export const BATCH_MENU_ITEMS: RouteContribution[] = [placed(BATCH_COMMAND)];

const BatchForm = lazyPart(() =>
  import("./batch-form").then((m) => ({ default: m.BatchForm })),
);

export function BatchDialog() {
  const store = useScoped(OPEN);
  const open = useSyncExternalStore(store.subscribe, store.get, store.get);
  const close = () => store.set(false);
  return open ? (
    <Deferred onFailed={close}>
      <BatchForm close={close} />
    </Deferred>
  ) : null;
}
