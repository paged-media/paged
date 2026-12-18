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
//
// Remove spread? (Direct Layout 13.16): where the engine says what the
// deletion breaks (`page-delete-consequences.ts`), the dialog leads with
// it: the pages left, the threaded story it interrupts, the frames,
// pictures and destinations that go. A deletion that cuts a thread is
// reviewed first (Review story shows where the story resumes and its
// surviving text); only that final step offers Remove N pages. Escape and
// Cancel leave the pages as they are.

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
import { useEffect, useId, useState, type CSSProperties } from "react";

import type { Mutation } from "@paged-media/client";

import { refusalOf } from "../../commands/object/report";
import {
  hasConsequences,
  pageDeleteConsequenceRead,
  type PageDeleteConsequences,
} from "./page-delete-consequences";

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
  lead: "{count, plural, one {Removing this page} other {Removing these # pages}} would leave {left, plural, one {# page} other {# pages}}.",
  leadThread:
    "{count, plural, one {Removing this page} other {Removing these # pages}} would leave {left, plural, one {# page} other {# pages}} and interrupt a threaded story.",
  affected: "Affected content",
  textFrames: "Text frames · {count}",
  pictures:
    "{count, plural, one {Placed picture} other {Placed pictures}} · {names}",
  bookmarks:
    "{count, plural, one {Bookmark · # destination} other {Bookmarks · # destinations}}",
  hyperlinks:
    "{count, plural, one {Hyperlink · # destination} other {Hyperlinks · # destinations}}",
  continues: "Story continues · Page {page}",
  storyEnds: "Story ends on these pages",
  inspect:
    "Inspect the story before removing these pages. Linked source files will stay on disk.",
  sourcesStay: "Linked source files will stay on disk.",
  resumes: "The story resumes on page {page}: “{excerpt}”",
  nothingLeft: "No frame of the story stays: its text goes with these pages.",
  review: "Review story",
  back: "Back",
  remove: "{count, plural, one {Remove # page} other {Remove # pages}}",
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
  // What the deletion breaks, when the engine says (13.16).
  const [consequences, setConsequences] =
    useState<PageDeleteConsequences | null>(null);
  const [step, setStep] = useState<"consequences" | "review">("consequences");
  useEffect(() => {
    const read = pageDeleteConsequenceRead(client);
    if (!read) return;
    let live = true;
    void read(pin.ids).then(
      (c) => {
        if (live) setConsequences(c);
      },
      () => undefined,
    );
    return () => {
      live = false;
    };
  }, [client, pin]);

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
  // Delete waits while the note says why (a document keeps one page; the
  // pages changed; a refusal): it stays focusable, described by the note,
  // and runs nothing (Direct Layout §32). A page inserted by another
  // route while it waits lifts "keeps one page".
  const noteId = useId();
  const blocked = keepsOne || phase !== "ready";
  const confirmGate = {
    "aria-disabled": blocked,
    "aria-describedby": note ? noteId : undefined,
    onClick: () => {
      if (!blocked) void confirm();
    },
    style: blocked ? primaryOffStyle : primaryStyle,
  };
  const count = pin.ids.length;
  const shown =
    consequences && hasConsequences(consequences) ? consequences : null;
  const cutsThread = (shown?.threads.length ?? 0) > 0;

  if (shown)
    return (
      <ModalDialog
        onClose={onClose}
        data-delete-pages={pin.ids.join(" ")}
        data-delete-pages-step={step}
        style={dialogStyle}
      >
        <ModalDialogTitle id="delete-pages-title" style={titleStyle}>
          {strings.t(DELETE_PAGES.title, { count, range: pin.range })}
        </ModalDialogTitle>
        <p data-delete-pages-lead style={leadStyle}>
          {strings.t(cutsThread ? DELETE_PAGES.leadThread : DELETE_PAGES.lead, {
            count,
            left: shown.pagesLeft,
          })}
        </p>
        {step === "consequences" ? (
          <>
            <h3 style={headStyle}>{strings.t(DELETE_PAGES.affected)}</h3>
            <ul data-delete-pages-affected style={listStyle}>
              {shown.textFrames > 0 && (
                <li data-affected="text-frames">
                  {strings.t(DELETE_PAGES.textFrames, {
                    count: shown.textFrames,
                  })}
                </li>
              )}
              {shown.pictures.length > 0 && (
                <li data-affected="pictures">
                  {strings.t(DELETE_PAGES.pictures, {
                    count: shown.pictures.length,
                    names: shown.pictures.map((p) => p.name).join(", "),
                  })}
                </li>
              )}
              {shown.bookmarks > 0 && (
                <li data-affected="bookmarks">
                  {strings.t(DELETE_PAGES.bookmarks, {
                    count: shown.bookmarks,
                  })}
                </li>
              )}
              {shown.hyperlinkDestinations > 0 && (
                <li data-affected="hyperlinks">
                  {strings.t(DELETE_PAGES.hyperlinks, {
                    count: shown.hyperlinkDestinations,
                  })}
                </li>
              )}
              {shown.threads.map((th) => (
                <li key={th.storyId} data-affected="thread">
                  {th.continuesOnPage === null
                    ? strings.t(DELETE_PAGES.storyEnds)
                    : strings.t(DELETE_PAGES.continues, {
                        page: th.continuesOnPage,
                      })}
                </li>
              ))}
            </ul>
            <p style={bodyStyle}>
              {strings.t(
                cutsThread ? DELETE_PAGES.inspect : DELETE_PAGES.sourcesStay,
              )}
            </p>
          </>
        ) : (
          <div data-delete-pages-review>
            {shown.threads.map((th) => (
              <p
                key={th.storyId}
                data-review-story={th.storyId}
                style={bodyStyle}
              >
                {th.continuesOnPage === null
                  ? strings.t(DELETE_PAGES.nothingLeft)
                  : strings.t(DELETE_PAGES.resumes, {
                      page: th.continuesOnPage,
                      excerpt: th.excerpt,
                    })}
              </p>
            ))}
            <p style={bodyStyle}>{strings.t(DELETE_PAGES.sourcesStay)}</p>
          </div>
        )}
        {note && (
          <p id={noteId} role="alert" data-delete-pages-note style={noteStyle}>
            {note}
          </p>
        )}
        <div style={actionsStyle}>
          {step === "review" ? (
            <button
              type="button"
              data-delete-pages-back
              onClick={() => setStep("consequences")}
              style={secondaryStyle}
            >
              {strings.t(DELETE_PAGES.back)}
            </button>
          ) : (
            <button
              type="button"
              data-delete-pages-cancel
              // The consequences arrive after the dialog opened: Cancel,
              // not the deletion, keeps the focus.
              autoFocus
              onClick={onClose}
              style={secondaryStyle}
            >
              {strings.t(DELETE_PAGES.cancel)}
            </button>
          )}
          {step === "consequences" && cutsThread ? (
            <button
              type="button"
              data-delete-pages-review-story
              onClick={() => setStep("review")}
              style={primaryStyle}
            >
              {strings.t(DELETE_PAGES.review)}
            </button>
          ) : (
            <button type="button" data-delete-pages-confirm {...confirmGate}>
              {strings.t(DELETE_PAGES.remove, { count })}
            </button>
          )}
        </div>
      </ModalDialog>
    );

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
        <p id={noteId} role="alert" data-delete-pages-note style={noteStyle}>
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
        <button type="button" data-delete-pages-confirm {...confirmGate}>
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

const leadStyle: CSSProperties = { margin: "0 0 10px", color: color.fg };

const headStyle: CSSProperties = {
  margin: "0 0 4px",
  fontSize: 12,
  fontWeight: 600,
};

const listStyle: CSSProperties = {
  margin: "0 0 10px",
  paddingLeft: 18,
  fontVariantNumeric: "tabular-nums",
};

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

/** Delete while it waits: dimmed, still a tab stop. */
const primaryOffStyle: CSSProperties = {
  ...primaryStyle,
  opacity: 0.55,
  cursor: "default",
};
