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

// A row of the host's menus, `contribute.menu`.

/** A menu entry a plugin places in the host's menu bar.
 *
 *  WHY THIS EXISTS. Until it did, the contract had eleven contribution
 *  types and no way to reach the menu bar, so a plugin command's only
 *  host-wide home was the command palette — where the row shows the raw
 *  command id where every other application puts the key, and where
 *  nobody ever sees two creation verbs side by side. That is how six
 *  content types came to teach six different creation idioms (Insert /
 *  Place / Import, plus a `lowerToFrame` that is compiler vocabulary for
 *  the step that puts the sheet on the page). The host had begun
 *  hand-curating entries on plugins' behalf, which works and does not
 *  scale: the host has to know each plugin by name.
 *
 *  TWO SCOPES, because there are two different problems and either one
 *  alone leaves the other standing.
 *
 *  `"document"` is the front door: the entry is in the bar whenever a
 *  document is open, which is what makes a content type discoverable to
 *  someone who has not met it yet.
 *
 *  `{ editContext }` is the in-context surface: the entry exists only
 *  while that edit context is active. This is the larger gap. Inside a
 *  `vectorGraphic` the draw plugin has ~92 relevant commands; inside a
 *  `sheet` the tool rail is deliberately EMPTY and the plugin still has
 *  sort, find-and-replace and cell-style verbs — and in both the menu
 *  bar shows the host's own menus, about the document the user stepped
 *  out of. The shell already scopes the tool rail (`toolIds`) and the
 *  Window menu (`panelIds`) to the active context; this is the same
 *  idea applied to the third surface, and it lands on machinery that
 *  already exists.
 */
export interface MenuContribution {
  /** Slash-separated path, as the host's own menu items use.
   *  `"Object/Insert web frame…"`, `"Sheet/Sort range…"`. A path whose
   *  first segment names an existing menu merges into it; a new first
   *  segment inserts a new top-level menu. Its last segment is the row's
   *  label, and the whole path is the row's public `menu:` id.
   *
   *  `Context/<label>` is a row of the active frame surface's right-click
   *  menu (extensions ADR 334). `Context/<target>/…`, where `<target>` is
   *  one of `text`, `picture`, `objects`, `cell`, `page` or `pasteboard`,
   *  is RESERVED for the target-typed context menus that come later
   *  (editor ADR 1248): a host that does not serve them leaves such a row
   *  out rather than showing it in the frame surface's menu. */
  path: string;
  /** Command id this entry invokes. Must be a command the bundle has
   *  registered — the host refuses an entry pointing at nothing, on the
   *  same principle the tool rail refuses a dead slot: an affordance
   *  that accepts a click and silently does nothing is worse than an
   *  absent one, because the user reads it as their own mistake. */
  command: string;
  /** Lower floats up within the group. Default 100. */
  order?: number;
  /** Separator group; items sharing one cluster together. */
  group?: string;
  /** When the entry is in the bar.
   *
   *  `"document"` — whenever a document is open.
   *  `{ editContext }` — only while that context is active.
   *
   *  Defaults to `"document"`, because an entry nobody can find is the
   *  problem this exists to solve. */
  scope?: "document" | { editContext: string };
  /** Is the entry for what the menu is opened on? Asked as the menu opens,
   *  beside the command's own `when`: false, or a throw, leaves a `Context/`
   *  row out (the command's leaves it out too) and greys a row of the bar.
   *  A right-click on a sheet's tab has other rows than one on its cells. */
  when?: () => boolean;
  /** How a context-scoped menu meets the host's own menus.
   *
   *  `"augment"` (the default) leaves every host menu live alongside it.
   *  `"replace"` hides the host's document-level menus that the context
   *  cannot serve.
   *
   *  paged.doc is the case that forces this to exist: it hands the tool
   *  rail back to the HOST's type and select tools, because a DOCX
   *  lowers to real text frames and real stories, so the host's Type and
   *  Edit menus genuinely still apply inside it. A door that only knew
   *  how to replace would be right for `sheet` and `webFrame` and wrong
   *  for precisely the one plugin whose content is native. */
  mode?: "augment" | "replace";
  /** A heading for this entry's `group`, shown above the group's first
   *  row when the menu has more than one group. Without it a group is
   *  divided from its neighbour by a separator only. */
  groupLabel?: string;
  /** Makes the row a toggle that shows its state: a tick (`true`), none
   *  (`false`), or a dash (`"mixed"`, where only part of the target has
   *  it). A function is read each time the menu renders; a throw shows
   *  the row unticked. Choosing the row still just runs `command`. */
  checked?: boolean | "mixed" | (() => boolean | "mixed");
  /** A label computed each time the menu renders ("Undo brush stroke");
   *  `null` shows the path's own label, and so does a throw. */
  labelFor?: () => string | null;
  /** More words search finds this entry by, in English, beside its label
   *  and its path ("Sheet" for a row the path calls "Spreadsheets"). */
  aliases?: readonly string[];
  /** The paths this entry had before it moved, slash-separated as `path`.
   *  Each stays a search alias, and for the deprecation window the host
   *  publishes, a profile naming the old `menu:` id means this entry. */
  formerPaths?: readonly string[];
}
