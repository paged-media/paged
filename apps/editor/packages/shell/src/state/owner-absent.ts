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

// "Owner absent" (Direct Layout C3; the brief's ch02 table, "A module is
// absent"; editor ADR 1259). A frame can hold content a module made — a
// spreadsheet, a web frame, a Word story — marked with that module's
// metadata (`x-paged:<module id>`). Where the module is not loaded (a
// profile leaves it out, a host does not ship it, it failed to start), a
// double-click on the frame used to do nothing and say nothing. Now the
// editor says which capability is missing and what still works, and keeps
// the content: the metadata and the native items stay in the document and
// are saved as they are.

import { defineMessages, t } from "@paged-media/strings";

import type { EditorScope } from "./editor-scope";
import { operationFeedbackOf } from "./operation-feedback";
import { OWNER_ABSENT } from "../chrome/messages";

/** The metadata key prefix every module's envelope carries. */
const PREFIX = "x-paged:";

/** The capability each built-in module's content needs, by module id. */
const CAPABILITY = defineMessages("shell.ownerAbsent.capability", {
  sheet: "the spreadsheet",
  web: "the web frame",
  doc: "the Word story",
  slide: "the slide",
  data: "the data binding",
  image: "the image layers",
  draw: "the vector artwork",
});

const BUILT_IN: Readonly<Record<string, keyof typeof CAPABILITY>> = {
  "media.paged.sheet": "sheet",
  "media.paged.web": "web",
  "media.paged.doc": "doc",
  "media.paged.slide": "slide",
  "media.paged.data": "data",
  "media.paged.image": "image",
  "media.paged.draw": "draw",
};

/** The module ids whose metadata `entries` carry (`x-paged:<id>`, a dotted
 *  id: the host's own keys, such as `x-paged:oid`, are not modules). */
export function metadataOwners(
  entries: ReadonlyArray<{ value?: unknown }>,
): string[] {
  const out: string[] = [];
  for (const entry of entries) {
    const v = entry.value as
      { type?: string; value?: { key?: string } } | undefined;
    const key = v?.type === "pluginMetadata" ? v.value?.key : undefined;
    if (typeof key !== "string" || !key.startsWith(PREFIX)) continue;
    const id = key.slice(PREFIX.length);
    if (id.includes(".") && !out.includes(id)) out.push(id);
  }
  return out;
}

/** The first owner of `owners` that is not here: no context or object
 *  type claims its metadata key and it registered nothing. Null when every
 *  owner is present. */
export function absentOwner(
  owners: readonly string[],
  present: (id: string) => boolean,
): string | null {
  return owners.find((id) => !present(id)) ?? null;
}

/** The capability `owner`'s content needs, in the editor's language. */
export function capabilityOf(owner: string): string {
  const key = BUILT_IN[owner];
  return key ? t(CAPABILITY[key]) : t(OWNER_ABSENT.unknownCapability);
}

/** Say that `owner` is absent, once per frame and owner (a repeated
 *  double-click updates the one toast). */
export function reportOwnerAbsent(scope: EditorScope, owner: string): void {
  operationFeedbackOf(scope).report({
    action: t(OWNER_ABSENT.action),
    outcome: "unsupported",
    reason: t(OWNER_ABSENT.reason, { owner, capability: capabilityOf(owner) }),
    document: "unchanged",
    source: "paged.editContext",
    key: `paged.editContext.ownerAbsent:${owner}`,
    channel: "toast",
  });
}
