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

// Document changed elsewhere (editor ADR 1250, amendment 4): the library
// holds a newer version than the one opened here, so the save asks before
// it writes. Keep both loses nothing and starts with focus; Escape and the
// backdrop save nothing.

import { useEffect, useSyncExternalStore } from "react";
import { useStrings } from "@paged-media/strings";

import { Button } from "../../components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "../../components/ui/dialog";
import { useEditorScope } from "../../state/editor-scope";
import { LIBRARY_MOVED_QUESTION } from "../../state/library-moved";
import { LIBRARY_MOVED } from "./messages";
import { noteStyle } from "./styles";

/** When a version was saved: the time, with its day when that was not
 *  today. */
function whenSaved(at: number, locale: string): string {
  const then = new Date(at);
  const today = then.toDateString() === new Date().toDateString();
  return then.toLocaleString(locale, {
    ...(today ? {} : { dateStyle: "medium" }),
    timeStyle: "short",
  });
}

export function LibraryMovedDialog() {
  const strings = useStrings();
  const scope = useEditorScope();
  useEffect(() => LIBRARY_MOVED_QUESTION.attach(scope), [scope]);
  const subscribe = (l: () => void) =>
    LIBRARY_MOVED_QUESTION.subscribe(scope, l);
  const read = () => LIBRARY_MOVED_QUESTION.current(scope);
  const pending = useSyncExternalStore(subscribe, read, read);
  if (!pending) return null;
  const { name, copyName, savedAt } = pending;
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) pending.answer("cancel");
      }}
    >
      <DialogContent
        role="alertdialog"
        data-testid="library-moved-dialog"
        className="max-w-md"
        closeButton={false}
        onOpenAutoFocus={(e) => {
          const both = (
            e.currentTarget as HTMLElement
          ).querySelector<HTMLElement>(
            '[data-testid="library-moved-separate"]',
          );
          if (both) {
            e.preventDefault();
            both.focus();
          }
        }}
        onKeyDown={(e) => e.stopPropagation()}
      >
        <DialogHeader>
          <DialogTitle>{strings.t(LIBRARY_MOVED.title)}</DialogTitle>
          <DialogDescription data-testid="library-moved-lead">
            {savedAt === null
              ? strings.t(LIBRARY_MOVED.leadUndated, { name })
              : strings.t(LIBRARY_MOVED.lead, {
                  name,
                  time: whenSaved(savedAt, strings.locale),
                })}
          </DialogDescription>
        </DialogHeader>
        <p style={noteStyle}>
          {strings.t(LIBRARY_MOVED.note, { copy: copyName })}
        </p>
        <DialogFooter className="gap-2">
          <Button
            type="button"
            variant="ghost"
            data-testid="library-moved-cancel"
            onClick={() => pending.answer("cancel")}
          >
            {strings.t(LIBRARY_MOVED.cancel)}
          </Button>
          <Button
            type="button"
            variant="outline"
            data-testid="library-moved-over"
            onClick={() => pending.answer("over")}
          >
            {strings.t(LIBRARY_MOVED.saveAnyway)}
          </Button>
          <Button
            type="button"
            data-testid="library-moved-separate"
            onClick={() => pending.answer("separate")}
          >
            {strings.t(LIBRARY_MOVED.keepBoth)}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
