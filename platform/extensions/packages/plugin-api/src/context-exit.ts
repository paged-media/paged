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

// What `host.shell.exitEditContext` takes (extensions ADR 334), and the
// shapes of a draft context's answers (extensions ADR 1116, Direct Layout
// C3).

/** How a bundle leaves its active edit context. */
export interface ExitEditContextOptions {
  /** `true`: the context's `onCommit` runs first; `false`: its `onCancel`.
   *  `onExit` follows either way. */
  commit: boolean;
  /**
   * The context holds work the bundle has not handed to the document yet
   * (paged.image's unsaved pixel edits): what leaving does with it, a
   * sentence in the editor's language ("Your unsaved pixel edits are
   * committed to the picture."). The host asks first, through the question
   * every way out of a context asks (editor ADR 1214): the way out this
   * call names, and Cancel, which keeps the context and its work and makes
   * the call answer `false`. A host with no prompt surface leaves at once,
   * as one that predates the field does.
   */
  pending?: string;
}

/** Extensions ADR 1116 — what applying a draft (`onCommit`) or saving a
 *  copy of it (`onSaveCopy`) answers. */
export interface EditContextCommitResult {
  /** The work reached the document (or the copy was written). */
  ok: boolean;
  /** Why not, in the editor's language, when `ok` is false: the host says
   *  it beside the context that stays. */
  reason?: string;
}

/** Extensions ADR 1116 — one unfinished adjustment of a context
 *  (`pendingWork`): "Exposure", "+0.3 EV". */
export interface EditContextPendingWork {
  /** What was adjusted, in the editor's language. */
  label: string;
  /** Its value, as the user reads it; absent when there is none to show. */
  value?: string;
}

/** Extensions ADR 1116 — how an edit context starts (`entryMode`). */
export type EditContextEntryMode = "inspect" | "tool";

/** Extensions ADR 1116 — what `host.shell.enterEditContext` may ask for
 *  beyond the plain entry. */
export interface EnterEditContextOptions {
  /** Arm this tool on entry (one of the context's `toolIds`): an explicit
   *  request ("paint on this image") instead of the inspect-first start.
   *  A tool the context does not offer is ignored. */
  tool?: string;
  /** The open document IS what the context edits (a picture opened in the
   *  picture editor; editor ADR 1268): nothing but the document's own going
   *  leaves the context, its unfinished work is the document's unsaved work,
   *  and no way back to a layout is offered. Default false. */
  stays?: boolean;
}
