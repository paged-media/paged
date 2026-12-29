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

// The checks of Type ▸ Character formatting and Paragraph formatting (the
// brief's chapter 33: "23 actions, tri-state checks"). A toggle verb's row
// shows whether the text selection has it: ticked, unticked, or a dash
// when the selection holds both (`aria-checked="mixed"`). The state is
// read by the verbs' own door (text-format-commands.ts) and the shared
// rule of what "on" is (`textVerbState`, @paged-media/helpers), once the
// caret settles and after every change to the document, and kept per
// editor; a menu row reads it as it renders.

import { useEffect, useState } from "react";

import {
  TEXT_VERB_STATE_PATHS,
  TEXT_VERBS,
  textVerbState,
  type TextRead,
  type TextVerb,
} from "@paged-media/helpers";
import {
  createValueStore,
  placed,
  documentScoped,
  scopeOf,
  useOptionalPaged,
  useScoped,
  type RouteContribution,
} from "@paged-media/shell";

import type { ContentSelection } from "@paged-media/client";

import { textCommandId, textDoorOf } from "./text-format-commands";

type Reads = ReadonlyMap<string, TextRead<unknown>>;

const NOTHING: Reads = new Map();

/** The selection's reads of the toggle properties, per editor. */
export const TEXT_FORMAT_STATE = documentScoped("textFormatState", () =>
  createValueStore<Reads>(NOTHING),
);

/** A verb's check for the editor `paged` (null: the verb is no toggle). */
export function textVerbChecked(
  paged: unknown,
  verb: TextVerb,
): boolean | "mixed" {
  const reads = scopeOf(paged).get(TEXT_FORMAT_STATE).get();
  return textVerbState(verb, (path) => reads.get(path) ?? null) ?? false;
}

/** Type ▸ Character formatting ▸ … and Paragraph formatting ▸ …: every
 *  verb's row, a toggle's with its check. */
export const TEXT_FORMAT_MENU_ITEMS: RouteContribution[] = TEXT_VERBS.map(
  (verb) =>
    textVerbState(verb, () => null) === null
      ? placed(textCommandId(verb))
      : placed(textCommandId(verb), {
          checked: (paged) => textVerbChecked(paged, verb),
        }),
);

/** How long the caret rests before the state is read again (ms). */
const SETTLE_MS = 120;

/** Keeps TEXT_FORMAT_STATE for the editor it is mounted in. */
export function TextFormatState(): null {
  const paged = useOptionalPaged();
  const store = useScoped(TEXT_FORMAT_STATE);
  const client = paged?.client ?? null;
  const selection = paged?.contentSelection.contentSelection ?? null;
  const key = selection ? JSON.stringify(selection) : "";
  // Formatting chosen at the caret for the text typed next.
  const held = paged?.contentSelection.typingStyle ?? null;
  // Bumped by every change to the document: the same caret may now sit in
  // bold text.
  const [changes, setChanges] = useState(0);
  useEffect(() => {
    if (!client) return;
    return client.subscribe((message) => {
      if (
        message.kind === "mutationApplied" ||
        message.kind === "undoApplied" ||
        message.kind === "redoApplied"
      )
        setChanges((n) => n + 1);
    });
  }, [client]);
  useEffect(() => {
    if (!client || !key) {
      store.set(NOTHING);
      return;
    }
    let live = true;
    const at = JSON.parse(key) as ContentSelection;
    const door = textDoorOf({ client, getSelection: () => at });
    const timer = setTimeout(() => {
      void Promise.all(
        TEXT_VERB_STATE_PATHS.map(
          async (path) => [path, await door.read(path)] as const,
        ),
      ).then((reads) => {
        if (live) store.set(new Map(reads));
      });
    }, SETTLE_MS);
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [client, key, held, changes, store]);
  return null;
}
