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

// What the session may do to the items in hand (engine ADRs 1000 and
// 1001). An author and an editor may do everything a template's policy
// speaks of and a viewer nothing; what a filler may do is the template's to
// say, item by item, and only the engine decides it. So the answer is the
// engine's: the role reason of an item's lock facts (engine ADR 1309),
// which names what the role may not do to it.

import { useEffect, useState } from "react";

import {
  onDocumentChange,
  type ElementId,
  type Explanation,
  type Permission,
} from "@paged-media/client";

import { useOptionalCanvasClient } from "./canvas-client-context";
import { useSessionRole } from "./session-role";

/** What the engine's lock facts name (`explain.rs`, `watched`). */
export type ItemPermission = Extract<
  Permission,
  | "select"
  | "item.move"
  | "item.resize"
  | "item.rotate"
  | "item.delete"
  | "text.edit"
  | "image.replace"
>;

/** What an item's facts say the role may not do to it. */
export function deniedOf(facts: Pick<Explanation, "lock">): readonly string[] {
  return facts.lock.reasons.flatMap((r) => (r.kind === "role" ? r.denied : []));
}

/** Whether the session may do `permission` to every one of `ids`. For a
 *  filler it is false until the engine has answered: nothing is offered
 *  that is then taken back. Asked again when the document changes. */
export function useItemPermission(
  permission: ItemPermission,
  ids: readonly ElementId[],
): boolean {
  const client = useOptionalCanvasClient();
  const role = useSessionRole();
  const bound = role === "filler";
  // The answer, with what it answers: an answer for other items is not
  // read (no state is reset during an effect).
  const [answer, setAnswer] = useState<{
    asked: string;
    denied: readonly string[];
  } | null>(null);
  const [revision, setRevision] = useState(0);
  const asked = JSON.stringify(ids);
  useEffect(() => {
    if (!client || !bound) return;
    return onDocumentChange(client, () => setRevision((n) => n + 1));
  }, [client, bound]);
  useEffect(() => {
    const items = JSON.parse(asked) as ElementId[];
    if (!client || !bound || items.length === 0) return;
    let live = true;
    void Promise.all(
      items.map((id) => client.explain(id, { aspect: "overview" })),
    ).then(
      (facts) => {
        if (live) setAnswer({ asked, denied: facts.flatMap(deniedOf) });
      },
      // An item that is gone, a document that was closed: no answer.
      () => {},
    );
    return () => {
      live = false;
    };
  }, [client, bound, asked, revision]);
  if (role === "viewer") return false;
  if (!bound) return true;
  return answer?.asked === asked && !answer.denied.includes(permission);
}
