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

// The edit-context features a host vouches for (extensions ADRs 1106 and
// 1116, editor ADR 285, W-19). Each only makes its `supports()` flag true:
// the SDK hands every edit-context contribution to the host untouched, and
// it is the HOST that resolves exits, reads history and fills the entering
// point. Kept out of host-impl.ts, which holds its size record.

/** The options of `createBundleHost` that vouch for edit-context features. */
export interface EditContextFeatureOptions {
  /** W-19 — the host's shell fills `pageId` / `pagePoint` /
   *  `contentPoint` on the `EnteredEditContext` of a POINTER entry (the
   *  double-click, the Type-tool click on owned content). Makes
   *  `supports("editContext.enterPoint@1")` true. */
  editContextEnterPoint?: boolean;
  /** Editor ADR 285 — the host's History panel lists an active edit
   *  context's `historySteps` instead of the document's. Makes
   *  `supports("editContext.historySteps@1")` true. */
  editContextHistorySteps?: boolean;
  /** Extensions ADR 1106 — the host resolves every way out of an edit
   *  context by its `exitPolicy` (and shows its `label`). Makes
   *  `supports("editContext.exitPolicy@1")` true. */
  editContextExitPolicy?: boolean;
  /** Extensions ADR 1116 — the host resolves the `"draft"` policy: it awaits
   *  `onCommit`'s answer and keeps the context on a failed apply, offers
   *  `onSaveCopy`, and lists `pendingWork` where it asks. Makes
   *  `supports("editContext.draft@1")` true. */
  editContextDraft?: boolean;
  /** Extensions ADR 1116 — the host starts a context as its `entryMode`
   *  says (inspection by default) and arms the tool an
   *  `enterEditContext(type, id, { tool })` request names. Makes
   *  `supports("editContext.entryMode@1")` true. */
  editContextEntryMode?: boolean;
}

/** The `supports()` flags `options` vouch for. */
export function editContextFeatures(
  options: EditContextFeatureOptions | undefined,
): string[] {
  const out: string[] = [];
  if (options?.editContextEnterPoint === true)
    out.push("editContext.enterPoint@1");
  if (options?.editContextHistorySteps === true)
    out.push("editContext.historySteps@1");
  if (options?.editContextExitPolicy === true)
    out.push("editContext.exitPolicy@1");
  if (options?.editContextDraft === true) out.push("editContext.draft@1");
  if (options?.editContextEntryMode === true)
    out.push("editContext.entryMode@1");
  return out;
}
