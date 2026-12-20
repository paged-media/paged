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

// "Edit style…": opens the shared definition of a style as a review (shell
// state/style-edit-review.ts) from where the user is, and shows it where
// the style was chosen. The review drafts; only Update style writes.

import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";

import {
  StyleReviewPanel,
  openStyleEditReview,
  setActiveStyleReview,
  useActiveStyleReview,
  useCanvasClient,
  useEditorRoot,
  useEditorScope,
  useObjectModel,
  useOptionalCockpitState,
  usePaged,
  type StyleEditReview,
  type StyleReviewField,
} from "@paged-media/shell";
import { defineMessages, useStrings } from "@paged-media/strings";

import { reviewHost } from "./review-host";

const M = defineMessages("app.editStyle", {
  editStyle: "Edit style…",
  editStyleTitle:
    "Change the shared definition: review its uses and affected pages before anything is written",
  size: "Size",
  leading: "Leading",
});

/** The properties the review drafts, by object-model path. */
const FIELDS = [
  { path: "characterFontSize", word: M.size },
  { path: "characterLeading", word: M.leading },
] as const;

/** Open a review of `style` (an ADR 131 style address) from the view the
 *  user is in; it becomes the editor's open review. */
export function useEditStyle(): (style: string) => StyleEditReview {
  const open = useOpenStyleReview();
  return (style) => open(style).review;
}

/** An open review, and the way back to where it was opened from with the
 *  review left open (13.15: a reviewed page, then the selection again). */
export interface OpenedStyleReview {
  readonly review: StyleEditReview;
  back(): Promise<void>;
}

/** {@link useEditStyle}, with the way back. */
export function useOpenStyleReview(): (style: string) => OpenedStyleReview {
  const scope = useEditorScope();
  const client = useCanvasClient();
  const paged = usePaged();
  const model = useObjectModel();
  const cockpit = useOptionalCockpitState();
  const root = useEditorRoot();
  // The latest editor around the review, read when it captures and
  // restores (the review outlives this render).
  const live = useRef({ paged, model, cockpit, root });
  useLayoutEffect(() => {
    live.current = { paged, model, cockpit, root };
  });
  return (style) => {
    const host = reviewHost({
      paged: () => live.current.paged,
      objects: () => live.current.model?.objects ?? null,
      cockpit: () => live.current.cockpit,
      // An editor with no root element is the page's only one.
      root: () => live.current.root ?? document.body,
    });
    const origin = host.capture();
    const review = openStyleEditReview(client, host, { style });
    setActiveStyleReview(scope, review);
    return { review, back: async () => host.restore(origin) };
  };
}

/** The style's values the review starts from. */
function useStyleValues(style: string | null): Record<string, number | null> {
  const model = useObjectModel();
  const [values, setValues] = useState<Record<string, number | null>>({});
  useEffect(() => {
    const objects = model?.objects;
    if (!style || !objects) return;
    let cancelled = false;
    void Promise.all(
      FIELDS.map(async (f) => {
        const read = await objects.get(style, f.path).catch(() => null);
        return [
          f.path,
          read?.kind === "value" && typeof read.value === "number"
            ? read.value
            : null,
        ] as const;
      }),
    ).then((pairs) => {
      if (!cancelled) setValues(Object.fromEntries(pairs));
    });
    return () => {
      cancelled = true;
    };
  }, [model, style]);
  return values;
}

/** The open review, for where the style was chosen; null while none is. */
export function useStyleReviewPanel(): ReactNode {
  const strings = useStrings();
  const active = useActiveStyleReview();
  const open = active?.state.status === "open" ? active.state : null;
  const values = useStyleValues(open?.style ?? null);
  if (!open) return null;
  const fields: StyleReviewField[] = FIELDS.map((f) => ({
    path: f.path,
    label: strings.t(f.word),
    value: values[f.path] ?? null,
  }));
  return <StyleReviewPanel fields={fields} />;
}

/** "Edit style…" for the applied style. */
export function EditStyleButton({ style }: { style: string | null }) {
  const strings = useStrings();
  const edit = useEditStyle();
  if (!style) return null;
  return (
    <button
      type="button"
      className="pg-outline-button"
      data-cockpit-action="edit-style"
      title={strings.t(M.editStyleTitle)}
      onClick={() => void edit(style)}
    >
      {strings.t(M.editStyle)}
    </button>
  );
}
