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

// File ▸ Open as template… (plan F5, engine ADR 1002): a document tagged for
// XML already says which of its parts are open. The dialog asks the engine
// which fields the tags describe, lists them (name, kind, what each one is)
// with the tags that cannot be fields and why, and, on confirmation, writes
// them as the template's policy in one undo step: each tagged range becomes
// a placeholder run its tag keeps wrapping. Writing a policy is the author's,
// so the dialog offers to take up authoring when the session is not.

import { useSyncExternalStore } from "react";
import type { ReactElement } from "react";

import type { DerivedField } from "@paged-media/client";
import {
  createValueStore,
  placed,
  scoped,
  scopeOf,
  useScoped,
  type EditorScope,
  Deferred,
  lazyPart,
  useWarm,
} from "@paged-media/shell";
import type {
  CommandContribution,
  RouteContribution,
} from "@paged-media/shell";
import { defineMessages, t } from "@paged-media/strings";

export const M = defineMessages("app.openAsTemplate", {
  command: "Open as template…",
  title: "Open as template",
  intro: "Selected tags become editable fields in this template.",
  toCreate: "Fields to create",
  loading: "Reading the tags…",
  empty: "Nothing in this document is tagged as a field.",
  kindText: "Text",
  kindTextRun: "Text in a story",
  kindImage: "Picture",
  targetItem: "frame {id}",
  targetStory: "story of frame {id}",
  targetRange: "“{text}” in story {story}",
  targetPlaceholder: "placeholder {key} in story {story}",
  skipped: "{tag}: {reason}",
  authorOnly: "Writing a template's fields is the author's.",
  author: "Author template",
  answered: "The template could not be read ({kind}).",
  cancel: "Cancel",
  apply: "{count, plural, one {Make # field} other {Make # fields}}",
  statusNew: "new",
  statusSame: "already a field",
  statusChanged: "now a {kind} field",
  retained: "Retained from the template",
  existing: "Existing field",
});

// The menu's segment and the command's category stay English (they are
// identities); the shell shows them through these messages.
defineMessages("menu", { "Open as template…": "Open as template…" });
defineMessages("commandCategory", { File: "File" });

export const OPEN_AS_TEMPLATE_COMMAND = "paged.template.openAsTemplate";

/** Whether the dialog is open, per editor (plan task E1). */
export const OPEN = scoped("openAsTemplateDialog", () =>
  createValueStore(false),
);

export function openAsTemplate(scope: EditorScope): void {
  scope.get(OPEN).set(true);
}

export const OPEN_AS_TEMPLATE_COMMANDS: CommandContribution[] = [
  {
    id: OPEN_AS_TEMPLATE_COMMAND,
    get title() {
      return t(M.command);
    },
    category: "File",
    handler: (paged) => openAsTemplate(scopeOf(paged)),
  },
];

export const OPEN_AS_TEMPLATE_MENU_ITEMS: RouteContribution[] = [
  placed(OPEN_AS_TEMPLATE_COMMAND),
];

/** What a derived field is, in words. */
export function targetText(
  f: DerivedField,
  tr: (key: string, params?: Record<string, string>) => string = t,
): string {
  const tg = f.target;
  switch (tg.kind) {
    case "item":
      return tr(M.targetItem, { id: tg.itemId });
    case "story":
      return tr(M.targetStory, { id: tg.frameId });
    case "range":
      return tr(M.targetRange, { text: tg.text, story: tg.storyId });
    case "placeholder":
      return tr(M.targetPlaceholder, { key: tg.key, story: tg.storyId });
  }
}

const loadOpenAsTemplateForm = () => import("./open-as-template-form");
const OpenAsTemplateForm = lazyPart(loadOpenAsTemplateForm);

export function OpenAsTemplateDialog(): ReactElement | null {
  const store = useScoped(OPEN);
  const open = useSyncExternalStore(store.subscribe, store.get, store.get);
  useWarm(loadOpenAsTemplateForm);
  return open ? (
    <Deferred onFailed={() => store.set(false)}>
      <OpenAsTemplateForm />
    </Deferred>
  ) : null;
}
