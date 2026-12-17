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

// Delete pages (the Direct Layout brief's three concepts): the Pages
// panel's confirmation for the page selection. It pins the pages when it
// opens: their ids and their numbers then ("Delete pages 6–7?"). Scrolling
// the panel or moving the camera after that changes neither the question
// nor what is deleted. Delete reads the document's pages again; when a
// pinned page is gone it deletes nothing and says so. Otherwise it deletes
// exactly the pinned pages, in one batch: one undo step.

import { color, font, radius } from "@paged-media/panel-kit";
import {
  clearPageSelection,
  ModalDialog,
  ModalDialogTitle,
  pageRange,
  useCanvasClient,
  useEditorScope,
  useDocument,
  useEscapeHandler,
} from "@paged-media/shell";
import { defineMessages, useStrings } from "@paged-media/strings";
import { useState, type CSSProperties } from "react";

import type { Mutation } from "@paged-media/client";

import { refusalOf } from "../../commands/object/report";

export const DELETE_PAGES = defineMessages("app.deletePages", {
  open: "Delete pages…",
  openFirst: "Delete pages (pick pages first)",
  title:
    "{count, plural, one {Delete page {range}?} other {Delete pages {range}?}}",
  body: "{count, plural, one {The page and everything on it are removed.} other {The # pages and everything on them are removed.}} Undo restores them in one step.",
  delete: "Delete",
  cancel: "Cancel",
  changed: "The pages changed since this was opened. Nothing was deleted.",
  keepOne: "A document keeps at least one page.",
  refused: "Not deleted: {reason}",
});

/** The pages a confirmation is about, as they were when it opened. */
export interface PagesPin {
  ids: readonly string[];
  /** Their numbers then ("6–7"). */
  range: string;
}

export function pinPages(
  ids: readonly string[],
  order: readonly string[],
): PagesPin {
  return { ids: [...ids], range: pageRange(ids, order) };
}

type Phase = "ready" | "busy" | "changed" | { refused: string };

export function DeletePagesDialog({
  pin,
  onClose,
}: {
  pin: PagesPin;
  onClose: () => void;
}) {
  const strings = useStrings();
  const client = useCanvasClient();
  const scope = useEditorScope();
  const pageCount = useDocument().handle?.pageCount ?? 0;
  const [phase, setPhase] = useState<Phase>("ready");
  const keepsOne = pin.ids.length >= pageCount;

  useEscapeHandler({
    id: "paged.deletePages",
    tier: "modal",
    isActive: () => true,
    resolve: () => onClose(),
  });

  const confirm = async () => {
    setPhase("busy");
    // The pinned pages, checked against the document now.
    const pages = await client.collection<{ selfId: string }>("pages");
    const live = new Set(pages.map((p) => p.selfId));
    if (!pin.ids.every((id) => live.has(id))) {
      setPhase("changed");
      return;
    }
    const reply = await client.mutate({
      op: "batch",
      args: {
        ops: pin.ids.map((pageId) => ({ op: "deletePage", args: { pageId } })),
      },
    } as Mutation);
    const refusal = refusalOf(reply);
    if (refusal) {
      setPhase({ refused: refusal });
      return;
    }
    clearPageSelection(scope);
    onClose();
  };

  const note =
    phase === "changed"
      ? strings.t(DELETE_PAGES.changed)
      : typeof phase === "object"
        ? strings.t(DELETE_PAGES.refused, { reason: phase.refused })
        : keepsOne
          ? strings.t(DELETE_PAGES.keepOne)
          : null;
  const count = pin.ids.length;

  return (
    <ModalDialog
      onClose={onClose}
      data-delete-pages={pin.ids.join(" ")}
      style={dialogStyle}
    >
      <ModalDialogTitle id="delete-pages-title" style={titleStyle}>
        {strings.t(DELETE_PAGES.title, { count, range: pin.range })}
      </ModalDialogTitle>
      <p style={bodyStyle}>{strings.t(DELETE_PAGES.body, { count })}</p>
      {note && (
        <p role="alert" data-delete-pages-note style={noteStyle}>
          {note}
        </p>
      )}
      <div style={actionsStyle}>
        <button
          type="button"
          data-delete-pages-cancel
          onClick={onClose}
          style={secondaryStyle}
        >
          {strings.t(DELETE_PAGES.cancel)}
        </button>
        <button
          type="button"
          data-delete-pages-confirm
          disabled={keepsOne || phase !== "ready"}
          onClick={() => void confirm()}
          style={primaryStyle}
        >
          {strings.t(DELETE_PAGES.delete)}
        </button>
      </div>
    </ModalDialog>
  );
}

const dialogStyle: CSSProperties = {
  font: `13px/1.5 ${font.sans}`,
  width: "min(400px, 92vw)",
  padding: 20,
  borderRadius: radius.lg,
  border: `1px solid ${color.border}`,
  background: color.elevated,
  color: color.fg,
};

const titleStyle: CSSProperties = { margin: "0 0 6px", fontSize: 15 };

const bodyStyle: CSSProperties = { margin: "0 0 12px", color: color.mutedFg };

const noteStyle: CSSProperties = { margin: "0 0 12px", color: color.fg };

const actionsStyle: CSSProperties = {
  display: "flex",
  justifyContent: "flex-end",
  gap: 8,
};

const secondaryStyle: CSSProperties = {
  padding: "6px 12px",
  borderRadius: radius.md,
  border: `1px solid ${color.border}`,
  background: color.bg,
  color: color.fg,
  font: "inherit",
  cursor: "pointer",
};

const primaryStyle: CSSProperties = {
  ...secondaryStyle,
  border: "none",
  background: color.primary,
  color: color.primaryFg,
};
