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

// Some work is not in the document (editor ADR 1259): what a save, a copy
// or a switch asks when a module could not put its work in. Keep editing
// loses nothing and starts with focus; Escape and the backdrop answer it.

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
import {
  attachUnpreparedSurface,
  currentUnprepared,
  subscribeUnprepared,
  type PreparePurpose,
} from "../../state/unprepared";
import { UNPREPARED } from "./messages";
import { columnStyle, noteStyle } from "./styles";

/** Going on without the work, where that is offered. */
const PROCEED: Partial<Record<PreparePurpose, keyof typeof UNPREPARED>> = {
  save: "saveCopy",
  copy: "saveCopy",
  switch: "switchAnyway",
};

export function UnpreparedDialog() {
  const strings = useStrings();
  const scope = useEditorScope();
  useEffect(() => attachUnpreparedSurface(scope), [scope]);
  const subscribe = (l: () => void) => subscribeUnprepared(scope, l);
  const read = () => currentUnprepared(scope);
  const pending = useSyncExternalStore(subscribe, read, read);
  if (!pending) return null;
  const proceed = PROCEED[pending.purpose];
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) pending.answer("keep");
      }}
    >
      <DialogContent
        role="alertdialog"
        data-testid="unprepared-dialog"
        data-unprepared-purpose={pending.purpose}
        className="max-w-md"
        closeButton={false}
        onOpenAutoFocus={(e) => {
          const keep = (
            e.currentTarget as HTMLElement
          ).querySelector<HTMLElement>('[data-testid="unprepared-keep"]');
          if (keep) {
            e.preventDefault();
            keep.focus();
          }
        }}
        onKeyDown={(e) => e.stopPropagation()}
      >
        <DialogHeader>
          <DialogTitle>{strings.t(UNPREPARED.title)}</DialogTitle>
          <DialogDescription>
            {strings.t(
              pending.purpose === "switch"
                ? UNPREPARED.bodySwitch
                : UNPREPARED.bodySave,
            )}
          </DialogDescription>
        </DialogHeader>
        <div style={columnStyle} data-testid="unprepared-reasons">
          {(pending.reasons.length > 0
            ? pending.reasons
            : [strings.t(UNPREPARED.noReason)]
          ).map((reason) => (
            <p key={reason} style={noteStyle}>
              {reason}
            </p>
          ))}
        </div>
        <DialogFooter className="gap-2">
          <Button
            type="button"
            variant="outline"
            data-testid="unprepared-keep"
            onClick={() => pending.answer("keep")}
          >
            {strings.t(UNPREPARED.keep)}
          </Button>
          {proceed && (
            <Button
              type="button"
              variant="outline"
              data-testid="unprepared-proceed"
              onClick={() => pending.answer("proceed")}
            >
              {strings.t(UNPREPARED[proceed])}
            </Button>
          )}
          <Button
            type="button"
            data-testid="unprepared-retry"
            onClick={() => pending.answer("retry")}
          >
            {strings.t(UNPREPARED.retry)}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
