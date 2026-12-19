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

// Layout ▸ Create guides… (Direct Layout DG; the menu row was a "soon"
// seam until now): rows and columns of ruler guides on the current page in
// one step, with gutters, fitted to the margins or to the page. The dialog
// draws the guides it will make on a picture of the page before anything
// is written; Create writes them as ONE batch of `insertGuide` operations,
// so one undo takes them all away. Cancel and Escape write nothing.
// The command and the open state load with the editor, the form
// (`create-guides-form.tsx`) the first time it opens.

import { useSyncExternalStore } from "react";

import {
  commandNeeds,
  createValueStore,
  Deferred,
  documentScoped,
  lazyPart,
  scopeOf,
  useScoped,
  whenNeeds,
  type CommandContribution,
  type EditorScope,
} from "@paged-media/shell";
import { defineMessages, t } from "@paged-media/strings";

export const M = defineMessages("app.createGuidesDialog", {
  command: "Create guides…",
  title: "Create guides",
  rows: "Rows",
  columns: "Columns",
  number: "Number",
  gutter: "Gutter",
  fitTo: "Fit guides to",
  margins: "Margins",
  page: "Page",
  preview: "Preview",
  previewCount: "{guides} on page {page}",
  guides: "{count, plural, one {One guide} other {# guides}}",
  noGuides: "No guides: add a row or a column",
  tooNarrow:
    "The gutters leave no room: make them smaller or use fewer rows or columns",
  create: "Create",
  cancel: "Cancel",
  action: "Create guides",
  created: "{count, plural, one {One guide created} other {# guides created}}",
  failed: "The guides were not created",
});

/** Opens the dialog (Layout ▸ Create guides…). */
export const CREATE_GUIDES_COMMAND = "paged.layout.createGuides";

const OPEN = documentScoped("createGuidesDialog", () =>
  createValueStore(false),
);

/** Show `scope`'s Create guides dialog. */
export function openCreateGuides(scope: EditorScope): void {
  scope.get(OPEN).set(true);
}

export function buildCreateGuidesCommands(): CommandContribution[] {
  return [
    {
      id: CREATE_GUIDES_COMMAND,
      get title() {
        return t(M.command);
      },
      category: "Layout",
      when: whenNeeds("document"),
      applicability: commandNeeds("document"),
      handler: (paged) => openCreateGuides(scopeOf(paged)),
    },
  ];
}

const CreateGuidesForm = lazyPart(() =>
  import("./create-guides-form").then((m) => ({
    default: m.CreateGuidesForm,
  })),
);

export function CreateGuidesDialog() {
  const store = useScoped(OPEN);
  const open = useSyncExternalStore(store.subscribe, store.get, store.get);
  return open ? (
    <Deferred onFailed={() => store.set(false)}>
      <CreateGuidesForm onClose={() => store.set(false)} />
    </Deferred>
  ) : null;
}
