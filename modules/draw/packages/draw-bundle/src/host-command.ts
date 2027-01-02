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

// Runs a command of the editor: a tool's activation, a host's own verb. The
// contract has no door for it, so the registry is read from what the host
// hands a command (`paged`), or from `host.editor`.

import type { BundleHost } from "@paged-media/plugin-api";

type Invoke = (id: string) => unknown;

function invokeOf(editor: unknown): Invoke | null {
  const commands = (
    editor as { registries?: { commands?: { invoke?: unknown } } } | null
  )?.registries?.commands;
  const invoke = commands?.invoke;
  return typeof invoke === "function"
    ? (id) => (invoke as Invoke).call(commands, id)
    : null;
}

/** False where the host has no such command, or it failed (logged). */
export async function runHostCommand(
  host: BundleHost,
  id: string,
  paged?: unknown,
): Promise<boolean> {
  const invoke = invokeOf(paged) ?? invokeOf(host.editor);
  if (!invoke) return false;
  try {
    await invoke(id);
    return true;
  } catch (e) {
    host.log.warn(`${id}: ${String(e)}`);
    return false;
  }
}
