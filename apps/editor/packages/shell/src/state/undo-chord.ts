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

// The undo and redo chords, in one place: Cmd/Ctrl+Z, Cmd/Ctrl+Shift+Z and
// Ctrl+Y, which redoes on Windows and Linux. They are no registry bindings:
// the canvas's text handling and an edit context that owns undo each take
// them for their own history.

/** What the pressed keys mean, or null when they are no undo chord. */
export function undoChordOf(
  e: Pick<KeyboardEvent, "key"> &
    Partial<Pick<KeyboardEvent, "metaKey" | "ctrlKey" | "altKey" | "shiftKey">>,
): "undo" | "redo" | null {
  const key = e.key.toLowerCase();
  if (key === "z" && (e.metaKey || e.ctrlKey))
    return e.shiftKey ? "redo" : "undo";
  if (key === "y" && e.ctrlKey && !e.metaKey && !e.altKey && !e.shiftKey)
    return "redo";
  return null;
}
