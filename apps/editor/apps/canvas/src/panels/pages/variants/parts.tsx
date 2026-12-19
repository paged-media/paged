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

// Small parts the Layout variants panel's views share (Direct Layout
// 18.10): the muted line, the field, the note, and a layout's first page
// as a picture.

import { useEffect, useState, type ReactNode } from "react";

import { useEditorScope } from "@paged-media/shell";
import { useStrings } from "@paged-media/strings";
import { Icon } from "@paged-media/ui";

import { layoutCard, type LayoutCard } from "../../../variants/layouts";
import { M } from "./messages";

export const MUTED = { color: "var(--pg-muted-fg)", lineHeight: 1.45 };

export const FIELD =
  "h-[28px] w-full rounded-[6px] border border-input bg-background px-2 text-[12px] text-foreground";

/** A line of information under what it is about. */
export function Note({ children }: { children: ReactNode }) {
  return (
    <div
      className="flex items-start gap-2 rounded-[6px] px-2 py-1.5 text-[11.5px]"
      style={{ ...MUTED, background: "var(--pg-muted)" }}
    >
      <span className="mt-[1px] shrink-0">
        <Icon name="ui-info" size={13} />
      </span>
      <span className="min-w-0">{children}</span>
    </div>
  );
}

/** What is known of the cards of `commits`, by commit: a card, null for a
 *  version that could not be read, nothing while it is read. */
export type Cards = Readonly<Record<string, LayoutCard | null>>;

/** Read how `commits` of the library document `docId` look. */
export function useLayoutCards(
  docId: string,
  commits: readonly (string | null)[],
): Cards {
  const scope = useEditorScope();
  const [cards, setCards] = useState<Cards>({});
  const wanted = commits.filter(Boolean).join(" ");
  useEffect(() => {
    let live = true;
    const put = (commit: string) => (card: LayoutCard | null) => {
      if (live) setCards((known) => ({ ...known, [commit]: card }));
    };
    for (const commit of wanted.split(" ").filter(Boolean))
      void layoutCard(scope, docId, commit).then(put(commit), () =>
        put(commit)(null),
      );
    return () => {
      live = false;
    };
  }, [scope, docId, wanted]);
  return cards;
}

/** A layout's first page, scaled into a box of `width` × `height`; its
 *  caption under it. `card` undefined: it is being read. */
export function Preview({
  name,
  caption,
  card,
  current,
}: {
  name: string;
  caption: string;
  card: LayoutCard | null | undefined;
  current: boolean;
}) {
  const strings = useStrings();
  return (
    <figure
      data-variant-preview={card === undefined ? "reading" : "ready"}
      className="m-0 flex min-w-0 flex-1 flex-col items-center justify-end gap-1.5"
    >
      {card?.preview ? (
        <img
          src={card.preview}
          alt={strings.t(M.previewOf, { name })}
          style={{
            maxWidth: 96,
            maxHeight: 84,
            border: "1px solid var(--pg-border)",
            background: "#fff",
          }}
        />
      ) : (
        <span
          className="flex h-[84px] items-center text-[11px]"
          style={MUTED}
          role={card === undefined ? "status" : undefined}
        >
          {strings.t(card === undefined ? M.reading : M.noPreview)}
        </span>
      )}
      <figcaption
        className="max-w-full truncate text-[11px] font-medium"
        style={{ color: current ? "var(--pg-primary)" : MUTED.color }}
      >
        {caption}
      </figcaption>
    </figure>
  );
}
