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

// The replace question (ADR 230, amended 2026-12-17; Direct Layout
// 13.14): Save, Don't save, Cancel, asked before anything replaces a
// document with unsaved edits. Renders the queue the one guard
// (`state/replace-guard.ts`) fills; while this is mounted the guard asks
// here instead of through the platform's `confirm`.
//
// It names what the answer costs: the edits that are unsaved, where Save
// writes, and the document that would open next, with where it was asked
// for. Cancel is where focus starts (it was Save): a question the person
// did not read keeps the document. A save that fails or is cancelled keeps
// it too (the guard checks the document is clean afterwards).
//
// Escape, the backdrop and Cancel keep the document. Keys pressed inside
// the prompt stay inside it, so a window shortcut (Tab's chrome toggle, a
// tool letter) cannot act on the canvas behind a modal question.

import { useEffect, useSyncExternalStore } from "react";
import { useStrings, type Strings } from "@paged-media/strings";

import { Button } from "../components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "../components/ui/dialog";
import { useOptionalDocument } from "../state/document-context";
import {
  attachReplacePromptSurface,
  replacePrompts,
  type PendingReplace,
} from "../state/replace-guard";
import type { SaveTarget } from "../state/save-dialogs";
import { useEditorScope } from "../state/editor-scope";
import { REPLACE } from "./messages";
import { richText } from "./rich";

export function ReplaceDocumentPrompt() {
  const scope = useEditorScope();
  useEffect(() => attachReplacePromptSurface(scope), [scope]);
  const prompts = replacePrompts(scope);
  const pending = useSyncExternalStore(
    prompts.subscribe,
    prompts.current,
    prompts.current,
  );
  const sourceName = useOptionalDocument()?.sourceName ?? null;
  return pending ? (
    <ReplaceQuestion key={pending.id} pending={pending} openName={sourceName} />
  ) : null;
}

function targetText(target: SaveTarget, strings: Strings): string {
  switch (target.kind) {
    case "file":
      return target.name;
    case "ask":
      return target.source === null
        ? strings.t(REPLACE.toAskNew)
        : strings.t(REPLACE.toAsk, { source: target.source });
    case "library":
      return strings.t(REPLACE.toLibrary);
    case "host":
      return strings.t(REPLACE.toHost);
    case "download":
      return strings.t(REPLACE.toDownload);
  }
}

function ReplaceQuestion({
  pending,
  openName,
}: {
  pending: PendingReplace;
  openName: string | null;
}) {
  const strings = useStrings();
  const opening = pending.documentName !== null;
  const title = opening
    ? strings.t(REPLACE.titleOpening)
    : openName
      ? strings.t(REPLACE.titleNamed, { name: openName })
      : strings.t(REPLACE.title);
  const time = (at: number) =>
    new Date(at).toLocaleTimeString(strings.locale, {
      hour: "2-digit",
      minute: "2-digit",
    });
  const saved = pending.lastSaved;
  const lastSaved =
    saved === null
      ? strings.t(REPLACE.notSaved)
      : saved.revision === null
        ? strings.t(REPLACE.lastSavedUndated, { time: time(saved.at) })
        : strings.t(REPLACE.lastSaved, {
            time: time(saved.at),
            revision: String(saved.revision),
          });
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) pending.answer("cancel");
      }}
    >
      <DialogContent
        role="alertdialog"
        data-testid="replace-document-dialog"
        className="max-w-md"
        onOpenAutoFocus={(e) => {
          // ADR 230, amended (Direct Layout 13.14): Cancel starts with
          // focus, so Enter on an unread question keeps the document.
          const target = (
            e.currentTarget as HTMLElement
          ).querySelector<HTMLElement>('[data-testid="replace-document-keep"]');
          if (target) {
            e.preventDefault();
            target.focus();
          }
        }}
        onKeyDown={(e) => {
          // Radix runs its own Escape and Tab handling on this element;
          // stopping here keeps the window's shortcut listeners out.
          e.stopPropagation();
        }}
      >
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription data-testid="replace-document-body">
            {pending.requester
              ? richText(strings.t(REPLACE.wantsToOpen), {
                  requester: (
                    <strong data-testid="replace-document-requester">
                      {pending.requester}
                    </strong>
                  ),
                  document: (
                    <strong data-testid="replace-document-name">
                      {pending.documentName ?? strings.t(REPLACE.aDocument)}
                    </strong>
                  ),
                })
              : pending.documentName &&
                  !pending.action.includes(pending.documentName)
                ? richText(
                    strings.t(REPLACE.replacesWith, { action: pending.action }),
                    {
                      document: (
                        <strong data-testid="replace-document-name">
                          {pending.documentName}
                        </strong>
                      ),
                    },
                  )
                : pending.closes
                  ? null
                  : strings.t(REPLACE.replaces, {
                      action: pending.action,
                    })}{" "}
            <span data-testid="replace-document-edits">
              {pending.edits !== null && pending.edits > 0
                ? strings.t(REPLACE.editsUnsaved, { count: pending.edits })
                : strings.t(REPLACE.unsaved)}
            </span>
          </DialogDescription>
        </DialogHeader>
        <dl style={factsStyle}>
          <dt style={termStyle}>{strings.t(REPLACE.current)}</dt>
          <dd style={defStyle} data-testid="replace-document-current">
            {openName ?? strings.t(REPLACE.thisDocument)} · {lastSaved}
          </dd>
          {pending.canSave && (
            <>
              <dt style={termStyle}>{strings.t(REPLACE.saveTo)}</dt>
              <dd style={defStyle} data-testid="replace-document-save-to">
                {targetText(pending.saveTo, strings)}
              </dd>
            </>
          )}
          {pending.documentName && (
            <>
              <dt style={termStyle}>{strings.t(REPLACE.next)}</dt>
              <dd style={defStyle} data-testid="replace-document-next">
                {pending.from
                  ? strings.t(REPLACE.requestedFrom, {
                      name: pending.documentName,
                      from: pending.from,
                    })
                  : pending.documentName}
              </dd>
            </>
          )}
        </dl>
        <DialogFooter className="gap-2 sm:justify-between">
          <Button
            type="button"
            variant="ghost"
            data-testid="replace-document-discard"
            onClick={() => pending.answer("discard")}
          >
            {strings.t(opening ? REPLACE.openWithoutSaving : REPLACE.dontSave)}
            {pending.edits !== null && pending.edits > 0 && (
              <span style={loseStyle}>
                {strings.t(REPLACE.lose, { count: pending.edits })}
              </span>
            )}
          </Button>
          <div className="flex gap-2">
            <Button
              type="button"
              variant="outline"
              data-testid="replace-document-keep"
              onClick={() => pending.answer("cancel")}
            >
              {strings.t(REPLACE.cancel)}
            </Button>
            {pending.canSave && (
              <Button
                type="button"
                data-testid="replace-document-save"
                onClick={() => pending.answer("save")}
              >
                {strings.t(opening ? REPLACE.saveAndOpen : REPLACE.save)}
              </Button>
            )}
          </div>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

const factsStyle: React.CSSProperties = {
  display: "grid",
  gridTemplateColumns: "max-content 1fr",
  gap: "4px 12px",
  margin: 0,
  fontSize: "var(--dock-text)",
};

const termStyle: React.CSSProperties = {
  margin: 0,
  color: "var(--pg-muted-fg)",
};

const defStyle: React.CSSProperties = {
  margin: 0,
  fontVariantNumeric: "tabular-nums",
};

const loseStyle: React.CSSProperties = {
  marginLeft: 6,
  fontSize: "var(--dock-text-2)",
  color: "var(--pg-muted-fg)",
  fontWeight: 400,
};
