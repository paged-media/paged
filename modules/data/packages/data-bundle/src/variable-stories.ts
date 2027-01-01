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

// The stories each data field's text variable has an instance in, as the
// document's list of stories names them (engine ADR 1583): the copies a user
// pasted by hand as well as the session's own.

import type { BundleHost, StorySummary } from "@paged-media/plugin-api";

import { ownTextVariables } from "./text-variables";

/** A text variable's id without the `TextVariable/` a story may name it by. */
function bareVariableId(id: string): string {
  return id.startsWith("TextVariable/") ? id.slice("TextVariable/".length) : id;
}

/** Every story of every variable that is shown, by the variable's binding. */
export async function storiesOfVariables(
  host: BundleHost,
): Promise<Map<string, Set<string>>> {
  const out = new Map<string, Set<string>>();
  try {
    const bindingOf = new Map<string, string>();
    for (const [binding, id] of await ownTextVariables(host))
      bindingOf.set(bareVariableId(id), binding);
    if (bindingOf.size === 0) return out;
    for (const story of await host.document.collection<StorySummary>("stories"))
      for (const id of story.textVariables ?? []) {
        const binding = bindingOf.get(bareVariableId(id));
        if (!binding) continue;
        let stories = out.get(binding);
        if (!stories) out.set(binding, (stories = new Set()));
        stories.add(story.selfId);
      }
  } catch {
    // a host without the object model or the stories: the session's own
    // placements are still checked
  }
  return out;
}
