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

// A modal dialog of the application's own kind: a form with its own buttons
// (OK and Cancel), open while it is mounted. It is the shell's `Dialog`
// (./dialog.tsx), so it has that dialog's focus handling and no second copy
// of it (ADR 234, ADR 1206): focus moves in as it opens, Tab stays inside,
// the rest of the editor is hidden from assistive technology and takes no
// pointer, and focus returns to what opened it, or to the canvas when that
// is gone (a menu item). It portals into the editor's root.
//
//   <ModalDialog onClose={close} data-star-dialog="" style={{ width: 340 }}>
//     <ModalDialogTitle id="star-title">Star</ModalDialogTitle>
//     …
//   </ModalDialog>
//
// The surface is the caller's (`style`): the dialog brings no padding, grid
// or width of its own, and no corner close button.
//
// Escape: a dialog that registers a modal-tier handler with the Escape
// arbiter (ADR 1207) is closed by that handler, as before; one that
// registers none is closed by `onClose` through the dialog's own Escape.
//
// An inner preview (`ModalDialogPreview`, Direct Layout 11.38): a part of
// the dialog a button opens in place (the uses a change leaves alone, the
// details of a conversion). Open, it answers Escape before its dialog
// (the arbiter's menu tier, "an open menu or popover", ranks above the
// modal one): the first press closes the preview and puts the focus back
// on its button, the next reaches the dialog.

import {
  useId,
  useRef,
  useState,
  type ComponentProps,
  type CSSProperties,
  type ReactNode,
} from "react";

import * as DialogPrimitive from "@radix-ui/react-dialog";

import { useEscapeHandler } from "../../interaction/escape-arbiter";
import { Dialog, DialogContent } from "./dialog";

export interface ModalDialogProps extends Omit<
  ComponentProps<typeof DialogContent>,
  "closeButton"
> {
  /** The dialog asks to close: Escape no arbiter handler took, or a press
   *  outside it when `dismissOnOutside` is set. */
  onClose: () => void;
  /** A press on the backdrop closes the dialog. Off by default: a form
   *  ends through its buttons. */
  dismissOnOutside?: boolean;
}

/** What the shell dialog's classes would otherwise decide for the caller. */
const surfaceReset: CSSProperties = {
  display: "block",
  maxWidth: "none",
};

export function ModalDialog({
  onClose,
  dismissOnOutside = false,
  onInteractOutside,
  style,
  children,
  ...props
}: ModalDialogProps) {
  return (
    <Dialog
      open
      onOpenChange={(next) => {
        if (!next) onClose();
      }}
    >
      <DialogContent
        // A form with no description of its own: its fields are its content.
        aria-describedby={undefined}
        aria-modal="true"
        {...props}
        closeButton={false}
        style={{ ...surfaceReset, ...style }}
        onInteractOutside={(event) => {
          onInteractOutside?.(event);
          if (!dismissOnOutside) event.preventDefault();
        }}
      >
        {children}
      </DialogContent>
    </Dialog>
  );
}

/**
 * The dialog's heading, which names it (`aria-labelledby`); its look is the
 * caller's (`style`). `id` stays the
 * stable id of the heading's text that scripts and tests find it by; the
 * heading element's own id is the dialog's.
 */
export function ModalDialogTitle({
  id,
  style,
  children,
}: {
  id?: string;
  style?: CSSProperties;
  children?: ReactNode;
}) {
  return (
    <DialogPrimitive.Title style={style}>
      <span id={id}>{children}</span>
    </DialogPrimitive.Title>
  );
}

/**
 * A part of a modal dialog that its button opens in place: the button
 * (`label`, and `detail` beside it, such as a count) says what it shows and
 * whether it is open (`aria-expanded`); open, the preview is a region the
 * button names, and Escape closes it before the dialog.
 */
export function ModalDialogPreview({
  id,
  label,
  detail,
  buttonStyle,
  style,
  children,
  ...data
}: {
  /** The Escape handler's id (`<dialog>.<preview>`). */
  id: string;
  label: ReactNode;
  detail?: ReactNode;
  buttonStyle?: CSSProperties;
  style?: CSSProperties;
  children: ReactNode;
} & { [attribute: `data-${string}`]: string | undefined }) {
  const [open, setOpen] = useState(false);
  const button = useRef<HTMLButtonElement | null>(null);
  const region = useId();
  const named = useId();
  useEscapeHandler({
    id,
    tier: "menu",
    enabled: open,
    isActive: () => open,
    resolve: () => {
      setOpen(false);
      button.current?.focus();
    },
  });
  return (
    <div {...data} data-modal-preview={open ? "open" : "closed"}>
      <button
        ref={button}
        id={named}
        type="button"
        aria-expanded={open}
        aria-controls={open ? region : undefined}
        onClick={() => setOpen(!open)}
        style={{
          display: "flex",
          width: "100%",
          alignItems: "center",
          gap: 8,
          textAlign: "start",
          ...buttonStyle,
        }}
      >
        <span style={{ flex: 1 }}>{label}</span>
        {detail !== undefined && (
          <span style={{ fontVariantNumeric: "tabular-nums" }}>{detail}</span>
        )}
      </button>
      {open && (
        <div id={region} role="region" aria-labelledby={named} style={style}>
          {children}
        </div>
      )}
    </div>
  );
}
