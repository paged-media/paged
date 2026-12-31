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

// The stories each data field's text variable has an instance in, read from
// the stories' runs (a run names the variable it is an instance of): the
// copies a user pasted by hand as well as the session's own.

import type { BundleHost } from "@paged-media/plugin-api";

import type { LabelledElement } from "./labels";
import { ownTextVariables } from "./text-variables";

/** How many stories are asked for at once. A long document has more than a
 *  thousand, and a save waits for them. */
const TOGETHER = 64;

/** The bindings asked for, each with the frame its label names, if any. */
export type Wanted = ReadonlyMap<string, string | null>;

/** A text variable's id without the `TextVariable/` a run may name it by. */
function bareVariableId(id: string): string {
  return id.startsWith("TextVariable/") ? id.slice("TextVariable/".length) : id;
}

/** `bindings`, each with the frame whose label carries it. */
export function labelledFrames(
  bindings: readonly string[],
  elements: readonly LabelledElement[],
): Wanted {
  const out = new Map<string, string | null>(bindings.map((id) => [id, null]));
  for (const { element, data } of elements)
    for (const b of Array.isArray(data?.bind) ? data.bind : []) {
      const id = (b as { id?: unknown } | null)?.id;
      if (typeof id === "string" && out.get(id) === null)
        out.set(id, element.id as string);
    }
  return out;
}

/** Every story of every variable; for `wanted` bindings, at least one story
 *  of each that is shown. A save asks for those: the story its label names is
 *  read first, and the whole document only when a variable is not there. */
export async function storiesOfVariables(
  host: BundleHost,
  wanted?: Wanted,
): Promise<Map<string, Set<string>>> {
  const out = new Map<string, Set<string>>();
  try {
    const bindingOf = new Map<string, string>();
    for (const [binding, id] of await ownTextVariables(host))
      if (!wanted || wanted.has(binding))
        bindingOf.set(bareVariableId(id), binding);
    if (bindingOf.size === 0) return out;

    const read = async (stories: readonly string[]) => {
      for (let from = 0; from < stories.length; from += TOGETHER) {
        const some = stories.slice(from, from + TOGETHER);
        const contents = await Promise.all(
          some.map((storyId) => host.document.storyContent(storyId)),
        );
        contents.forEach((content, i) => {
          for (const para of content?.paragraphs ?? [])
            for (const { textVariable } of para.runs) {
              const binding = textVariable
                ? bindingOf.get(bareVariableId(textVariable))
                : undefined;
              if (!binding) continue;
              let set = out.get(binding);
              if (!set) out.set(binding, (set = new Set()));
              set.add(some[i]!);
            }
        });
      }
    };

    const near = wanted ? await storiesIn(host, wanted) : [];
    await read(near);
    if (wanted && [...bindingOf.values()].every((b) => out.has(b))) return out;
    const seen = new Set(near);
    await read(
      (await host.objects.query("story"))
        .map((address) => address.slice("story:".length))
        .filter((id) => !seen.has(id)),
    );
  } catch {
    // a host without the object model or story reads: the session's own
    // placements are still checked
  }
  return out;
}

/** The stories that flow through the frames `wanted` names. */
async function storiesIn(host: BundleHost, wanted: Wanted): Promise<string[]> {
  const frames = new Set([...wanted.values()].filter((f) => f !== null));
  if (frames.size === 0) return [];
  const stories = await host.document.collection<{
    selfId: string;
    frames?: readonly string[];
  }>("stories");
  return stories
    .filter((s) => s.frames?.some((f) => frames.has(f)))
    .map((s) => s.selfId);
}
