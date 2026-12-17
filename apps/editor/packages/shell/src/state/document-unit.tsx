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

// The document unit is each editor's own (editor ADR 245): a store in the
// editor's scope over its stored setting (`paged.units`), handed to the
// fields through @paged-media/ui's provider, which cannot reach the shell
// itself.

import type { ReactNode } from "react";

import {
  createDocumentUnitStore,
  DocumentUnitProvider,
  isLengthUnit,
  type DocumentUnitStore,
  type LengthUnit,
} from "@paged-media/ui";

import { scoped, useScoped, type EditorScope } from "./editor-scope";
import { storedSetting, TEXT_CODEC } from "./stored-setting";
import { bindSetting } from "../settings/bindings";

/** The unit lengths are shown in, kept as its text (`mm`); a text that is
 *  not a unit reads as points. */
export const DOCUMENT_UNIT_SETTING = storedSetting<LengthUnit>(
  "paged.units",
  "pt",
  isLengthUnit,
  { codec: TEXT_CODEC },
);

const DOCUMENT_UNIT = scoped("documentUnit", (scope) =>
  createDocumentUnitStore({
    read: () => DOCUMENT_UNIT_SETTING.peek(scope),
    write: (unit) => {
      DOCUMENT_UNIT_SETTING.write(scope, unit);
    },
  }),
);

/** `scope`'s document-unit store (for a command or a test). */
export function documentUnitStore(scope: EditorScope): DocumentUnitStore {
  return scope.get(DOCUMENT_UNIT);
}

/** The fields below show this editor's document unit. */
export function EditorDocumentUnitProvider({
  children,
}: {
  children?: ReactNode;
}): ReactNode {
  return (
    <DocumentUnitProvider store={useScoped(DOCUMENT_UNIT)}>
      {children}
    </DocumentUnitProvider>
  );
}

// The Settings directory's binding (Units and measurement, 12.13): a
// display choice only; no document length changes with it.
bindSetting<LengthUnit>("paged.units", {
  get: (scope) => scope.get(DOCUMENT_UNIT).get(),
  set: (scope, unit) => scope.get(DOCUMENT_UNIT).set(unit),
  isSet: (scope) => DOCUMENT_UNIT_SETTING.peek(scope) !== undefined,
  reset: (scope) => {
    scope.get(DOCUMENT_UNIT).set("pt");
    DOCUMENT_UNIT_SETTING.clear(scope);
  },
  subscribe: (scope, listener) => scope.get(DOCUMENT_UNIT).subscribe(listener),
  defaults: "pt",
});
