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

// The keyboard route to a tree row's actions (Direct Layout 15.06, 22.13):
// the trees that list page items (Objects, Layers) keep the focus and the
// arrows (panel-kit's VirtualTree) and add their own keys on the active
// row through one place.
//
//   · Shift+F10 or the Menu key opens the ROW MENU: the row's actions in a
//     list (`role="menu"`), Up and Down to move, Enter or Space to run one,
//     Escape (the arbiter's menu tier) or Tab to close. Focus goes back to
//     the tree, on the same row.
//   · F2 EDITS: a text frame's text (the caret at its start), a layer's
//     name. Leaving the text (Escape, or a click elsewhere that ends the
//     caret) gives the focus back to the tree, on the row that started it,
//     with the frame selected.
//   · Delete or Backspace REMOVES the row's object through the editor's
//     one Delete (`paged.object.delete`); the row that takes its place
//     becomes the active one, so the reader goes on where it was.

import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type RefObject,
} from "react";

import {
  focusCanvasViewport,
  useContentSelection,
  useEditorRoot,
  useEscapeHandler,
} from "@paged-media/shell";
import type { ElementId } from "@paged-media/client";
import { defineMessages, useStrings } from "@paged-media/strings";

const M = defineMessages("app.objectTreeActions", {
  menu: "Actions for {name}",
  editText: "Edit text",
  showParent: "Show parent",
  locate: "Locate on page",
  delete: "Delete",
  moveTo: "Move to {layer}",
});

export { M as ROW_ACTION_WORDS };

/** The command that deletes the selection (the editor's one Delete). */
export const DELETE_SELECTION_COMMAND = "paged.object.delete";

/** One action of a row's menu. */
export interface RowMenuItem {
  id: string;
  label: string;
  /** The key that runs it from the tree, as `aria-keyshortcuts` says it. */
  keys?: string;
  disabled?: boolean;
  /** A switch's state: the item is a `menuitemcheckbox`. */
  checked?: boolean;
  run: () => void;
}

/** Does `e` open a row's menu (Shift+F10, the Menu key)? */
export function opensRowMenu(e: { key: string; shiftKey: boolean }): boolean {
  return e.key === "ContextMenu" || (e.key === "F10" && e.shiftKey);
}

/** Does `e` delete the row's object (Delete, Backspace)? */
export function deletesRow(e: {
  key: string;
  altKey: boolean;
  metaKey: boolean;
  ctrlKey: boolean;
}): boolean {
  return (
    (e.key === "Delete" || e.key === "Backspace") &&
    !e.altKey &&
    !e.metaKey &&
    !e.ctrlKey
  );
}

/** A row's actions, as a menu over the tree. `onClose` hands the focus
 *  back (to the tree). */
export function RowMenu(props: {
  /** The row's name, for the menu's. */
  name: string;
  items: readonly RowMenuItem[];
  onClose: () => void;
}) {
  const strings = useStrings();
  const ref = useRef<HTMLDivElement | null>(null);
  const enabled = props.items.filter((i) => !i.disabled);
  const [at, setAt] = useState(0);
  const current = enabled[Math.min(at, enabled.length - 1)] ?? null;

  // The menu takes the focus on its current item.
  useEffect(() => {
    const el = ref.current?.querySelector<HTMLElement>(
      `[data-row-menu-item="${current?.id ?? ""}"]`,
    );
    el?.focus();
  }, [current?.id]);

  useEscapeHandler({
    id: "paged.objectTree.rowMenu",
    tier: "menu",
    isActive: (e) => {
      const el = ref.current;
      return Boolean(el && e.target instanceof Node && el.contains(e.target));
    },
    resolve: () => props.onClose(),
  });

  const run = (item: RowMenuItem) => {
    if (item.disabled) return;
    props.onClose();
    item.run();
  };

  return (
    <div
      ref={ref}
      role="menu"
      aria-label={strings.t(M.menu, { name: props.name })}
      data-row-menu=""
      className="absolute right-2 z-10 flex min-w-[160px] flex-col rounded border border-input bg-background py-1 shadow-md"
      style={{ top: 4 }}
      onKeyDown={(e) => {
        if (e.key === "ArrowDown" || e.key === "ArrowUp") {
          e.preventDefault();
          const step = e.key === "ArrowDown" ? 1 : -1;
          setAt((i) => (i + step + enabled.length) % enabled.length);
        } else if (e.key === "Home" || e.key === "End") {
          e.preventDefault();
          setAt(e.key === "Home" ? 0 : enabled.length - 1);
        } else if (e.key === "Tab") {
          e.preventDefault();
          props.onClose();
        }
      }}
    >
      {props.items.map((item) => (
        <button
          key={item.id}
          type="button"
          role={item.checked === undefined ? "menuitem" : "menuitemcheckbox"}
          aria-checked={item.checked}
          tabIndex={item.id === current?.id ? 0 : -1}
          aria-disabled={item.disabled || undefined}
          aria-keyshortcuts={item.keys}
          data-row-menu-item={item.id}
          className="flex items-center justify-between gap-3 px-3 py-1 text-left text-xs hover:bg-muted/60 aria-disabled:opacity-40"
          onClick={() => run(item)}
          onKeyDown={(e) => {
            if (e.key === "Enter" || e.key === " ") {
              e.preventDefault();
              run(item);
            }
          }}
        >
          <span>{item.label}</span>
          {item.keys ? (
            <span className="pg-mono-meta text-muted-foreground">
              {item.keys}
            </span>
          ) : null}
        </button>
      ))}
    </div>
  );
}

/**
 * Text editing started from a tree row, and the way back to it: `start`
 * puts the caret in the frame's story and remembers the row; when the
 * caret leaves that story, the frame is selected again (`select`), the row is asked
 * active (`onReturn`) and the tree (`treeBox`'s tree) takes the focus.
 */
export function useTextEditFromTree(
  treeBox: RefObject<HTMLElement | null>,
  onReturn: (key: string) => void,
  select: (id: ElementId) => void,
) {
  const root = useEditorRoot();
  const { contentSelection, setContentSelection } = useContentSelection();
  const [editing, setEditing] = useState<{
    key: string;
    id: ElementId;
    storyId: string;
    entered: boolean;
    left: boolean;
  } | null>(null);
  const caretStory = contentSelection?.storyId ?? null;
  // The caret arrived: the edit is under way; it went: the edit is over
  // (adjusted while rendering, as the caret changes).
  if (editing && !editing.entered && caretStory === editing.storyId)
    setEditing({ ...editing, entered: true });
  if (editing?.entered && !editing.left && caretStory !== editing.storyId)
    setEditing({ ...editing, left: true });

  // The latest callbacks, for the effect that runs once per edit's end.
  const latest = useRef({ onReturn, select });
  useLayoutEffect(() => {
    latest.current = { onReturn, select };
  });
  useEffect(() => {
    if (!editing?.left) return;
    latest.current.select(editing.id);
    latest.current.onReturn(editing.key);
    treeBox.current?.querySelector<HTMLElement>('[role="tree"]')?.focus();
  }, [editing, treeBox]);

  return {
    /** Whether an edit started here is under way. */
    editing: editing !== null && !editing.left,
    start(key: string, id: ElementId, storyId: string) {
      setEditing({ key, id, storyId, entered: false, left: false });
      setContentSelection({ storyId, start: 0, end: 0 });
      focusCanvasViewport({ root });
    },
  };
}
