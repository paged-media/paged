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
// workbook's .xlsx, a Word file's .docx) offers that write-back once a file
// it opens was opened in this editor; every other exporter writes the
// publication, offered while a document is open.

import { useEffect, useSyncExternalStore } from "react";

import {
  createValueStore,
  onImported,
  documentScoped,
  useEditorScope,
  useRegistries,
  useRegistryView,
  useScoped,
  type EditorScope,
  type ExporterContribution,
  type ImporterContribution,
  type ShellRegistries,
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

/** The modules whose documents were opened in this editor. */
const SOURCES = documentScoped("exportSourceModules", () =>
  createValueStore<readonly string[]>([]),
);

/** Record that `name` was opened through `registries`' importer for it. */
export function recordOpenedSource(
  scope: EditorScope,
  registries: Pick<ShellRegistries, "importers">,
  name: string,
): void {
  const importer = registries.importers.resolve(name);
  if (!importer) return;
  const store = scope.get(SOURCES);
  const module = moduleOf(importer.id);
  if (!store.get().includes(module)) store.set([...store.get(), module]);
}

/** Hear every finished import of this editor, and keep its recent output
 *  jobs (mounted once, with the app's integration). */
export function useOutputWatch(): void {
  const scope = useEditorScope();
  const registries = useRegistries();
  useEffect(() => {
    watchRecentJobs(scope);
    return onImported(scope, (file) => {
      if (file.via === "importer")
        recordOpenedSource(scope, registries, file.name);
    });
  }, [scope, registries]);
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
