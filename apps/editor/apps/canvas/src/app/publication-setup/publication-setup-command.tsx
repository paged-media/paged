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

// File ▸ Publication setup… (Direct Layout 18.05, 18.11, 19.04, 19.11): the
// command and the dialog's open state, which the first load holds. The
// dialog (`publication-setup-dialog.tsx`) loads the first time it opens.
// The document's name in the breadcrumb opens it too (shell DocumentRow).

import { lazy, Suspense, useSyncExternalStore } from "react";

import {
  commandNeeds,
  createValueStore,
  PAGED_FILE_PUBLICATION_SETUP,
  scoped,
  scopeOf,
  useScoped,
  whenNeeds,
  type CommandContribution,
  type EditorScope,
} from "@paged-media/shell";
import { defineMessages, t } from "@paged-media/strings";

const M = defineMessages("app.publicationSetupCommand", {
  command: "Publication setup…",
});

export { PAGED_FILE_PUBLICATION_SETUP };

/** The dialog's sections. */
export type PublicationSection = "document" | "margins" | "color" | "theme";

const OPEN = scoped("publicationSetup", () =>
  createValueStore<PublicationSection | null>(null),
);

/** Show `scope`'s Publication setup, at `section`. */
export function openPublicationSetup(
  scope: EditorScope,
  section: PublicationSection = "document",
): void {
  scope.get(OPEN).set(section);
}

export function buildPublicationSetupCommands(): CommandContribution[] {
  return [
    {
      id: PAGED_FILE_PUBLICATION_SETUP,
      get title() {
        return t(M.command);
      },
      category: "File",
      when: whenNeeds("document"),
      applicability: commandNeeds("document"),
      handler: (paged, args) =>
        openPublicationSetup(
          scopeOf(paged),
          (args as { section?: PublicationSection } | undefined)?.section,
        ),
    },
  ];
}

const PublicationSetup = lazy(() =>
  import("./publication-setup-dialog").then((m) => ({
    default: m.PublicationSetup,
  })),
);

/** The Publication setup dialog, while it is open. */
export function PublicationSetupDialog() {
  const store = useScoped(OPEN);
  const section = useSyncExternalStore(store.subscribe, store.get, store.get);
  return section !== null ? (
    <Suspense fallback={null}>
      <PublicationSetup
        section={section}
        onSection={(next) => store.set(next)}
        onClose={() => store.set(null)}
      />
    </Suspense>
  ) : null;
}
