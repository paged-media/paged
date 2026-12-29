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

import * as React from "react";
import * as DialogPrimitive from "@radix-ui/react-dialog";

import { useStrings } from "@paged-media/strings";

import { Icon } from "../../icons";
import { DIALOG } from "../messages";
import { cn } from "../../lib/utils";
import {
  useEditorEscapeGuard,
  usePortalContainer,
} from "../../state/editor-root";
import { useFocusReturn } from "../../focus/focus-return";
import { tabbableElements } from "../../focus/tabbable";

const Dialog = DialogPrimitive.Root;

const DialogTrigger = DialogPrimitive.Trigger;

const DialogPortal = DialogPrimitive.Portal;

const DialogClose = DialogPrimitive.Close;

function DialogOverlay({
  className,
  ...props
}: React.ComponentProps<typeof DialogPrimitive.Overlay>) {
  return (
    <DialogPrimitive.Overlay
      className={cn(
        "fixed inset-0 z-50 bg-black/80  data-[state=open]:animate-in data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=open]:fade-in-0",
        className,
      )}
      {...props}
    />
  );
}

function DialogContent({
  className,
  children,
  onOpenAutoFocus,
  onCloseAutoFocus,
  onEscapeKeyDown,
  onKeyDownCapture,
  closeButton = true,
  ...props
}: React.ComponentProps<typeof DialogPrimitive.Content> & {
  /** The corner's close button. A dialog whose own buttons say how it
   *  ends (OK and Cancel) goes without. */
  closeButton?: boolean;
}) {
  // An Escape typed in another editor on the page is not this dialog's.
  const escapeGuard = useEditorEscapeGuard(onEscapeKeyDown);
  // ADR 234, ADR 1206 — focus returns to whatever opened the dialog, and to
  // the canvas when that is gone (a menu item, `<body>`). Radix gives it
  // back to a Dialog TRIGGER only, and most of the editor's dialogs open
  // from a command (a menu item, a shortcut), so focus fell to <body>.
  // The opener is read as the dialog opens, before focus moves in.
  const surface = React.useId();
  const focusReturn = useFocusReturn();
  const strings = useStrings();
  return (
    <DialogPortal container={usePortalContainer()}>
      <DialogOverlay />
      <DialogPrimitive.Content
        onEscapeKeyDown={escapeGuard}
        onKeyDownCapture={(event) => {
          onKeyDownCapture?.(event);
          wrapTab(event);
        }}
        onOpenAutoFocus={(event) => {
          focusReturn.open(surface);
          onOpenAutoFocus?.(event);
        }}
        onCloseAutoFocus={(event) => {
          onCloseAutoFocus?.(event);
          if (event.defaultPrevented) return;
          event.preventDefault();
          focusReturn.close(surface);
        }}
        className={cn(
          "fixed left-[50%] top-[50%] z-50 grid w-full max-w-lg translate-x-[-50%] translate-y-[-50%] gap-4 border bg-background p-6 shadow-lg duration-200 data-[state=open]:animate-in data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=open]:fade-in-0 data-[state=closed]:zoom-out-95 data-[state=open]:zoom-in-95 data-[state=closed]:slide-out-to-left-1/2 data-[state=closed]:slide-out-to-top-[48%] data-[state=open]:slide-in-from-left-1/2 data-[state=open]:slide-in-from-top-[48%] sm:rounded-lg",
          className,
        )}
        {...props}
      >
        <OpenerProbe surface={surface} />
        {children}
        {closeButton && <CornerClose label={strings.t(DIALOG.close)} />}
      </DialogPrimitive.Content>
    </DialogPortal>
  );
}

/**
 * Records where focus was as the dialog's content mounts, read in the render
 * that mounts it. A control inside that takes focus as it mounts
 * (`autoFocus`, a dialog's Cancel) moves focus in before Radix's
 * open-autofocus event, which then never fires: without this the dialog
 * had no opener and focus fell to the canvas as it closed (Direct Layout
 * 11.38: focus returns to the invoker). When the event does fire it
 * records the same element.
 */
function OpenerProbe({ surface }: { surface: string }) {
  const focusReturn = useFocusReturn();
  const [opener] = React.useState(() =>
    typeof document === "undefined" ? null : document.activeElement,
  );
  React.useLayoutEffect(() => {
    focusReturn.open(surface, opener);
  }, [focusReturn, surface, opener]);
  return null;
}

/**
 * Tab at the dialog's last control goes to its first, and Shift+Tab at the
 * first to the last. Radix does this from a bubbling key handler, which a
 * field that keeps its keys to itself never reaches (a numeric field stops
 * them, so no tool shortcut fires while typing): focus then stayed on the
 * field instead of wrapping. In the capture phase the dialog sees the key
 * before the field does.
 */
function wrapTab(event: React.KeyboardEvent<HTMLElement>) {
  if (event.key !== "Tab" || event.altKey || event.ctrlKey || event.metaKey)
    return;
  const stops = tabbableElements(event.currentTarget);
  const first = stops[0];
  const last = stops[stops.length - 1];
  if (!first || !last) return;
  const active = document.activeElement;
  const edge = event.shiftKey ? first : last;
  if (active !== edge) return;
  event.preventDefault();
  (event.shiftKey ? last : first).focus({ preventScroll: true });
}

function CornerClose({ label }: { label: string }) {
  return (
    <DialogPrimitive.Close className="absolute right-3 top-3 flex h-6 w-6 items-center justify-center rounded-sm opacity-70 ring-offset-background transition-opacity hover:opacity-100 focus:outline-none focus:ring-2 focus:ring-ring focus:ring-offset-2 disabled:pointer-events-none data-[state=open]:bg-accent data-[state=open]:text-muted-foreground">
      <Icon name="ui-x" className="h-4 w-4" />
      <span className="sr-only">{label}</span>
    </DialogPrimitive.Close>
  );
}

const DialogHeader = ({
  className,
  ...props
}: React.HTMLAttributes<HTMLDivElement>) => (
  <div
    className={cn(
      "flex flex-col space-y-1.5 text-center sm:text-left",
      className,
    )}
    {...props}
  />
);
DialogHeader.displayName = "DialogHeader";

const DialogFooter = ({
  className,
  ...props
}: React.HTMLAttributes<HTMLDivElement>) => (
  <div
    className={cn(
      "flex flex-col-reverse sm:flex-row sm:justify-end sm:space-x-2",
      className,
    )}
    {...props}
  />
);
DialogFooter.displayName = "DialogFooter";

function DialogTitle({
  className,
  ...props
}: React.ComponentProps<typeof DialogPrimitive.Title>) {
  return (
    <DialogPrimitive.Title
      className={cn(
        "text-lg font-semibold leading-none tracking-tight",
        className,
      )}
      {...props}
    />
  );
}

function DialogDescription({
  className,
  ...props
}: React.ComponentProps<typeof DialogPrimitive.Description>) {
  return (
    <DialogPrimitive.Description
      className={cn("text-note text-muted-foreground", className)}
      {...props}
    />
  );
}

export {
  Dialog,
  DialogPortal,
  DialogOverlay,
  DialogTrigger,
  DialogClose,
  DialogContent,
  DialogHeader,
  DialogFooter,
  DialogTitle,
  DialogDescription,
};
