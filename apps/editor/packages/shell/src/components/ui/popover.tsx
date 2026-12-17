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
import * as PopoverPrimitive from "@radix-ui/react-popover";

import {
  inDialogLayer,
  layerOf,
  uppermostLayerIn,
  useEscapeHandler,
} from "../../interaction/escape-arbiter";
import { cn } from "../../lib/utils";
import {
  useEditorEscapeGuard,
  useEditorOutsideGuard,
  usePortalContainer,
} from "../../state/editor-root";
import { useEditorScope } from "../../state/editor-scope";

// Escape for a popover is its editor's (Direct Layout DL-11.35). Radix
// hands a press to the page's newest layer only, so with a popover open in
// each of two editors on the page, the one opened last took every Escape
// and refused the other editor's: that editor's popover could not be
// closed from the keyboard. The popover answers its editor's Escape
// arbiter instead (the "menu" tier, ADR 1207), when it is the uppermost
// layer of its own editor; the arbiter hears only that editor's keys.

/** Close the popover (the content's Escape). */
const CloseContext = React.createContext<(() => void) | null>(null);

function Popover({
  open: openProp,
  defaultOpen = false,
  onOpenChange,
  ...props
}: React.ComponentProps<typeof PopoverPrimitive.Root>) {
  const [own, setOwn] = React.useState(defaultOpen);
  const open = openProp ?? own;
  const setOpen = (next: boolean) => {
    if (openProp === undefined) setOwn(next);
    onOpenChange?.(next);
  };
  return (
    <CloseContext.Provider value={() => setOpen(false)}>
      <PopoverPrimitive.Root open={open} onOpenChange={setOpen} {...props} />
    </CloseContext.Provider>
  );
}

const PopoverTrigger = PopoverPrimitive.Trigger;

const PopoverAnchor = PopoverPrimitive.Anchor;

function PopoverContent({
  className,
  align = "center",
  sideOffset = 4,
  onEscapeKeyDown,
  onInteractOutside,
  ref,
  ...props
}: React.ComponentProps<typeof PopoverPrimitive.Content>) {
  // An Escape typed, or a press or focus, in another editor on the page is
  // not this popover's.
  const escapeGuard = useEditorEscapeGuard(onEscapeKeyDown);
  const outsideGuard = useEditorOutsideGuard(onInteractOutside);
  const scope = useEditorScope();
  const close = React.useContext(CloseContext);
  const content = React.useRef<HTMLDivElement | null>(null);
  useEscapeHandler({
    id: "paged.popover",
    tier: "menu",
    enabled: close !== null,
    // The uppermost layer of its editor, for a press not typed in a dialog
    // (the palette's own Escape stays the palette's, UXI-T23), nor in a
    // field holding a draft: that Escape restores the draft and leaves the
    // popover open (Direct Layout 11.16).
    isActive: (event) =>
      content.current !== null &&
      uppermostLayerIn(scope) === layerOf(content.current) &&
      !inDialogLayer(event.target) &&
      !(event.target as Element | null)?.closest?.("[data-field-draft]"),
    resolve: () => close?.(),
  });
  return (
    <PopoverPrimitive.Portal container={usePortalContainer()}>
      <PopoverPrimitive.Content
        ref={(el) => {
          content.current = el;
          if (typeof ref === "function") ref(el);
          else if (ref) ref.current = el;
        }}
        align={align}
        onEscapeKeyDown={escapeGuard}
        onInteractOutside={outsideGuard}
        sideOffset={sideOffset}
        className={cn(
          "z-50 w-72 rounded-md border bg-popover p-4 text-popover-foreground shadow-md outline-none data-[state=open]:animate-in data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=open]:fade-in-0 data-[state=closed]:zoom-out-95 data-[state=open]:zoom-in-95 data-[side=bottom]:slide-in-from-top-2 data-[side=left]:slide-in-from-right-2 data-[side=right]:slide-in-from-left-2 data-[side=top]:slide-in-from-bottom-2 origin-[--radix-popover-content-transform-origin]",
          className,
        )}
        {...props}
      />
    </PopoverPrimitive.Portal>
  );
}

export { Popover, PopoverTrigger, PopoverContent, PopoverAnchor };
