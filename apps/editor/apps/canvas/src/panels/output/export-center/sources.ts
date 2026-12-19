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

// The source documents an export can write back (the brief's 21.03:
// "Source lists exporters only for loaded documents of the corresponding
// type"). A module that opens a kind of document and writes it back (a
// workbook's .xlsx, a Word file's .docx, a picture's .psd) offers that
// write-back once it has one open in this editor: one of its importers
// brought a file in (File ▸ Open, a drop, a placed picture), or one of its
// editing contexts was entered (a picture or a workbook the publication
// already holds; a deck is its module's from the moment it opens). Every other exporter writes the publication, offered
// while a document is open.

import { useEffect, useSyncExternalStore } from "react";

import {
  createValueStore,
  documentScoped,
  scoped,
  useEditContextStack,
  useEditorScope,
  useRegistries,
  useRegistryView,
  useScoped,
  type EditorScope,
  type ExporterContribution,
  type ImporterContribution,
} from "@paged-media/shell";

import { watchRecentJobs } from "./recent-jobs";

/** The formats a publication itself is written as, whoever also reads
 *  them (paged.publish opens and writes IDML). */
const PUBLICATION_EXTENSIONS = new Set([
  ".pdf",
  ".idml",
  ".paged",
  ".svg",
  ".dxf",
  ".epub",
  ".html",
  ".zip",
]);

/** Whether `exporter` writes a source document back: its module opens
 *  files of the extension it writes, and that is no publication format. */
export function writesSource(
  exporter: Pick<ExporterContribution, "id" | "extension">,
  importers: readonly Pick<ImporterContribution, "id" | "extensions">[],
): boolean {
  const ext = exporter.extension.toLowerCase();
  if (PUBLICATION_EXTENSIONS.has(ext)) return false;
  const module = moduleOf(exporter.id);
  return importers.some(
    (i) =>
      moduleOf(i.id) === module &&
      i.extensions.some((e) => e.toLowerCase() === ext),
  );
}

/** The module a contribution id belongs to: `media.paged.sheet` of
 *  `media.paged.sheet.exporter.xlsx`. */
export function moduleOf(id: string): string {
  const at = id.search(/\.(importer|exporter)\./);
  return at > 0 ? id.slice(0, at) : id;
}

/** The modules whose documents each publication was made from or holds. */
const SOURCES = documentScoped("exportSourceModules", () =>
  createValueStore<readonly string[]>([]),
);

/** Record that `module` has one of its documents open in `scope`'s
 *  publication. */
function recordSource(scope: EditorScope, module: string): void {
  const store = scope.get(SOURCES);
  if (!store.get().includes(module)) store.set([...store.get(), module]);
}

/** The module that owns each editing context, by the context's type. */
const CONTEXT_OWNERS = scoped(
  "exportSourceContexts",
  () => new Map<string, string>(),
);

/** Note the editing contexts a module's manifest declares (the bundle
 *  loader calls it before the module starts). */
export function noteModuleContexts(
  scope: EditorScope,
  manifest: {
    id: string;
    contributes?: { editContexts?: readonly { type: string }[] };
  },
): void {
  const owners = scope.get(CONTEXT_OWNERS);
  for (const { type } of manifest.contributes?.editContexts ?? [])
    owners.set(type, manifest.id);
}

/** Hear every document a module opens in this editor, and keep its recent
 *  output jobs (mounted once, with the app's integration). */
export function useOutputWatch(): void {
  // The scope of the document on screen: each is recorded for itself.
  const scope = useEditorScope();
  const registries = useRegistries();
  const entered = useEditContextStack().active?.type;
  const ofDocument = useRegistryView(registries.documentContext).get()
    ?.pluginId;
  useEffect(() => {
    watchRecentJobs(scope);
    const sub = registries.importers.onImported((id) =>
      recordSource(scope, moduleOf(id)),
    );
    return () => sub.dispose();
  }, [scope, registries]);
  useEffect(() => {
    const owner = entered && scope.get(CONTEXT_OWNERS).get(entered);
    for (const module of [owner, ofDocument])
      if (module) recordSource(scope, module);
  }, [scope, entered, ofDocument]);
}

/** The modules whose documents are open, re-read when one is. */
export function useSourceModules(): readonly string[] {
  const store = useScoped(SOURCES);
  return useSyncExternalStore(store.subscribe, store.get, store.get);
}

/** The exporters an export surface offers: those that write the
 *  publication, and the source write-backs of documents opened here. */
export function useOfferedExporters(): {
  publication: readonly ExporterContribution[];
  sources: readonly ExporterContribution[];
} {
  const registries = useRegistries();
  const exporters = useRegistryView(registries.exporters).list();
  const importers = useRegistryView(registries.importers).list();
  const opened = useSourceModules();
  return {
    publication: exporters.filter((e) => !writesSource(e, importers)),
    sources: exporters.filter(
      (e) => writesSource(e, importers) && opened.includes(moduleOf(e.id)),
    ),
  };
}
