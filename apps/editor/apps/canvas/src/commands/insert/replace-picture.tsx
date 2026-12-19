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

// Place image over a picture (Direct Layout 13.09): a picture dropped on a
// frame that holds one asks first. The sheet names the frame, the
// incoming and the current picture and the frame's size, and offers
// Replace picture (the frame keeps its geometry and effects; only the
// picture inside changes), New frame (a fresh placement where it was
// dropped) or Cancel (nothing changes). This is the eager half: the
// question, its open state and the mount point; the sheet's body loads
// the first time it shows (`replace-picture-sheet.tsx`). An editor with no
// sheet mounted (a host's own shell) places as before, without asking.

import { useEffect, useSyncExternalStore } from "react";

import {
  createValueStore,
  documentScoped,
  Deferred,
  type EditorScope,
  lazyPart,
  useEditorScope,
  useScoped,
} from "@paged-media/shell";

/** What Place asks before it replaces a picture. */
export interface ReplacePictureFacts {
  /** The frame's name, as the layers list shows it. */
  readonly frame: string;
  /** The file dropped. */
  readonly incoming: string;
  /** The picture the frame holds now, when it has a name. */
  readonly current: string | null;
  /** The frame's size, points. */
  readonly sizePt: readonly [number, number] | null;
}

/** The answer: replace the picture, place a new frame, or nothing. */
export type ReplacePictureAnswer = "replace" | "new-frame" | "cancel";

interface Pending {
  readonly facts: ReplacePictureFacts;
  readonly answer: (a: ReplacePictureAnswer) => void;
}

const ASK = documentScoped("replacePicture", () => ({
  pending: createValueStore<Pending | null>(null),
  mounted: 0,
}));

/** Ask `scope`'s editor whether a dropped picture replaces the frame's.
 *  "replace" at once when no sheet is mounted to ask. */
export function askReplacePicture(
  scope: EditorScope,
  facts: ReplacePictureFacts,
): Promise<ReplacePictureAnswer> {
  const slot = scope.get(ASK);
  if (slot.mounted === 0) return Promise.resolve("replace");
  // A question still open is answered Cancel: one drop at a time.
  slot.pending.get()?.answer("cancel");
  return new Promise((resolve) => {
    slot.pending.set({
      facts,
      answer: (a) => {
        if (slot.pending.get()?.facts === facts) slot.pending.set(null);
        resolve(a);
      },
    });
  });
}

const ReplacePictureBody = lazyPart(() =>
  import("./replace-picture-sheet").then((m) => ({
    default: m.ReplacePictureBody,
  })),
);

/** A sheet that asks is mounted in `scope`'s editor until the returned
 *  call; unmounted with a question open, the answer is Cancel. */
function mountSheet(scope: EditorScope): () => void {
  const slot = scope.get(ASK);
  slot.mounted += 1;
  return () => {
    slot.mounted -= 1;
    slot.pending.get()?.answer("cancel");
  };
}

export function ReplacePictureSheet() {
  const scope = useEditorScope();
  const slot = useScoped(ASK);
  const pending = useSyncExternalStore(
    slot.pending.subscribe,
    slot.pending.get,
    slot.pending.get,
  );
  useEffect(() => mountSheet(scope), [scope]);
  return pending ? (
    <Deferred onFailed={() => pending.answer("cancel")}>
      <ReplacePictureBody facts={pending.facts} answer={pending.answer} />
    </Deferred>
  ) : null;
}
