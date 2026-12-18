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

// The text selection as the story range the engine reads and writes.
//
// Two offset spaces meet here. The content selection counts CONTENT
// offsets: UTF-8 bytes of the paragraph text, one "\n" between paragraphs
// (what the caret, `insertText` and `deleteRange` count). A `storyRange`
// counts the story's CHARACTERS with no paragraph separator (engine ADR
// 1390). Passing one as the other reads and writes the wrong text from the
// second paragraph on, and from the first letter past ASCII. Every
// content-scope binding (`useBindings`, `useObjectProperty`, a schema
// panel's apply) and every panel that addresses the selection takes its
// range from here.
//
// The conversion is plugin-sdk's (`contentToChar` over the story's
// paragraph texts), which the shell cannot import (ADR 226): the app hands
// its resolver down through `<PagedShell storyRanges>`, as it hands down
// the binding providers and the object model. A shell mounted without one
// (a test of the shell on its own) passes the offsets as they are.

import {
  createContext,
  useContext,
  useEffect,
  useState,
  type PropsWithChildren,
} from "react";

import {
  onDocumentChange,
  type CanvasClient,
  type ContentSelection,
  type ElementId,
} from "@paged-media/client";

import { useCanvasClient } from "./canvas-client-context";

/** A story range on the wire: characters, and for a caret the paragraph
 *  it stands in (engine ADR 1098, amendment), or a table cell's own text. */
export type StoryRangeId = Extract<ElementId, { kind: "storyRange" }>;

/** The story range a text selection covers; `null` when the story cannot
 *  be read. The app's is plugin-sdk's conversion over the story's text,
 *  read once per story and document revision. */
export type StoryRangeResolver = (
  client: CanvasClient,
  selection: ContentSelection,
) => Promise<StoryRangeId | null>;

const Context = createContext<StoryRangeResolver | null>(null);

export function StoryRangeProvider({
  resolver,
  children,
}: PropsWithChildren<{ resolver: StoryRangeResolver | null }>) {
  return <Context.Provider value={resolver}>{children}</Context.Provider>;
}

/** The selection's offsets taken as they are: the range of a shell the app
 *  gave no resolver. */
export function unconvertedStoryRange(
  selection: ContentSelection,
): StoryRangeId {
  return {
    kind: "storyRange",
    id: {
      story_id: selection.storyId,
      start: selection.start,
      end: selection.end,
    },
  };
}

/** The resolver a handler converts with when it writes (the hook below is
 *  for what renders). */
export function useStoryRangeResolver(): StoryRangeResolver {
  return useContext(Context) ?? resolveUnconverted;
}

function resolveUnconverted(
  _client: CanvasClient,
  selection: ContentSelection,
): Promise<StoryRangeId> {
  return Promise.resolve(unconvertedStoryRange(selection));
}

/** What `useStoryRange` keys a selection by. */
function keyOf(selection: ContentSelection): string {
  return JSON.stringify([
    selection.storyId,
    selection.start,
    selection.end,
    selection.cell ?? null,
  ]);
}

/**
 * The story range of `selection`, read again when the document changes.
 * `null` without a selection, while the first range of a story is read,
 * and when the story cannot be read.
 *
 * While the range of a new selection is read, the last one of the same
 * story stands: a key typed or a property written does not flash the
 * panels empty. An answer that comes late (the selection moved, the
 * document changed or a newer question was asked) is dropped.
 */
export function useStoryRange(
  selection: ContentSelection | null,
): StoryRangeId | null {
  const client = useCanvasClient();
  const resolver = useContext(Context);
  const key = selection ? keyOf(selection) : null;
  const [answer, setAnswer] = useState<{
    key: string;
    range: StoryRangeId | null;
  } | null>(null);
  // Nothing selected: no answer (set while rendering, not from an effect).
  if (key === null && answer !== null) setAnswer(null);
  useEffect(() => {
    if (key === null || !resolver) return;
    const [storyId, start, end, cell] = JSON.parse(key) as [
      string,
      number,
      number,
      ContentSelection["cell"],
    ];
    const asked: ContentSelection = {
      storyId,
      start,
      end,
      ...(cell ? { cell } : {}),
    };
    let live = true;
    let question = 0;
    const ask = () => {
      const n = ++question;
      const at = revisionOf(client);
      void resolver(client, asked).then(
        (range) => {
          if (!live || n !== question || revisionOf(client) !== at) return;
          const json = JSON.stringify(range);
          setAnswer((prev) =>
            prev?.key === key && JSON.stringify(prev.range) === json
              ? prev
              : { key, range },
          );
        },
        () => {
          /* the next change asks again */
        },
      );
    };
    ask();
    const off = onDocumentChange(client, ask);
    return () => {
      live = false;
      off();
    };
  }, [client, resolver, key]);
  if (!selection) return null;
  if (!resolver) return unconvertedStoryRange(selection);
  if (!answer) return null;
  if (answer.key === key) return answer.range;
  return answer.range?.id.story_id === selection.storyId ? answer.range : null;
}

/** The open document's revision as a key; "" when the client keeps none. */
function revisionOf(client: CanvasClient): string {
  const r = (client as Partial<Pick<CanvasClient, "documentRevision">>)
    .documentRevision;
  return r ? `${r.docId}#${r.revision}` : "";
}
