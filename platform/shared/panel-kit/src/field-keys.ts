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

/** `onKeyDown` of a field: its keys stay its own, so a letter typed there is
 *  no tool shortcut and Escape closes what the field is in. A Cmd or Ctrl
 *  chord goes on: Save, Search and Find work with focus in a field, and the
 *  chords a field answers itself (copy, paste, undo) are kept from the
 *  document by the shell (`targetOwnsKey`). */
export function keepFieldKeys(event: {
  metaKey: boolean;
  ctrlKey: boolean;
  stopPropagation(): void;
}): void {
  if (!event.metaKey && !event.ctrlKey) event.stopPropagation();
}
