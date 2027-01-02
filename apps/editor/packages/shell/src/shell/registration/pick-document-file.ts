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

// File ▸ Open's picker: the File System Access picker where it can be used,
// else the `<input type=file>` fallback. Resolved at click time, so the
// importers registered by then are offered.

import { t } from "@paged-media/strings";
import { chooseFiles } from "../../lib/file-chooser";
import { attachFileSource } from "../../state/document-source";
import { COMMANDS } from "../../state/messages";
import {
  pendWriteBackHandle,
  type WritableFileHandle,
} from "../../state/open-file-handle";
import {
  documentKindOf,
  openFormats,
} from "../../state/documents/document-kind";
import type { EditorScope } from "../../state/editor-scope";
import { kindPickerTypes, pickerTypes } from "../../state/picker-types";
import type { ShellRegistries } from "../../state/registries-context";

/** The file the user picked to open, or null when they cancelled.
 *  `startIn`: a file handle whose folder the picker opens in (Open
 *  recent's Locate file, Direct Layout 13.02), where the platform can. */
export async function pickDocumentFile(
  registries: ShellRegistries,
  options: { startIn?: unknown; scope?: EditorScope } = {},
): Promise<File | null> {
  // An application lists what its kind opens (editor ADR 1266).
  const kind =
    options.scope === undefined
      ? null
      : documentKindOf({ scope: options.scope, registries });
  return new Promise<File | null>((resolve) => {
    void (async () => {
      // A5 — prefer the File System Access picker, which hands
      // back a HANDLE, so Save can write to the file the user
      // opened instead of minting "document (1).paged" every
      // time. Falls back to `<input type=file>` when the platform
      // has no such picker, and when the user cancels — the API
      // throws on cancel rather than resolving empty.
      let handled = false;
      // WHEN THE NATIVE PICKER CANNOT BE USED AT ALL.
      //
      // `showOpenFilePicker` opens an OS dialog, and under
      // WebDriver there is nothing to drive it with: the promise
      // does not reject, it never settles, so `await` hangs
      // forever and the catch below is never reached. A try/catch
      // cannot rescue a promise that does not settle — the only
      // fix is not to call it.
      //
      // That is how File > Open died in CI. It timed out after
      // 300s waiting for a filechooser event that was never coming,
      // because the `<input type=file>` fallback — the only thing
      // that emits one — was never reached.
      //
      // Two things had to be measured rather than assumed. It is
      // NOT about user activation: `navigator.userActivation`
      // reads `isActive: true` in the test browser, because
      // opening the app involves real clicks. And it is not about
      // the API's absence: `typeof showOpenFilePicker` is
      // "function" there. The discriminator is `navigator.webdriver`
      // — automation, where a native dialog is unusable by
      // construction. Skipping it there is a capability check, not
      // a test accommodation.
      const underAutomation =
        (navigator as unknown as { webdriver?: boolean }).webdriver === true;
      const fsPicker = (
        globalThis as {
          showOpenFilePicker?: (o: unknown) => Promise<WritableFileHandle[]>;
        }
      ).showOpenFilePicker;
      if (typeof fsPicker === "function" && !underAutomation) {
        try {
          const [picked] = await fsPicker({
            multiple: false,
            ...(options.startIn ? { startIn: options.startIn } : {}),
            // F-10 (editor ADR 1205) — every format an importer
            // opens, not `.paged` and `.idml` alone; resolved at
            // click time so late-registered importers are listed.
            types: kind
              ? kindPickerTypes(
                  openFormats(kind),
                  t(COMMANDS.pickerKind, { kind: kind.title }),
                )
              : pickerTypes(registries.importers.list(), {
                  everything: t(COMMANDS.pickerEverything),
                  documents: t(COMMANDS.pickerDocuments),
                }),
          });
          if (picked) {
            const file = await (
              picked as unknown as { getFile(): Promise<File> }
            ).getFile();
            handled = true;
            // Editor ADR 264 — the handle rides with the file, so
            // the document it loads into can be recognised when
            // the same file is opened again. Save writes back to
            // it only once that load lands, and only to a
            // `.paged` (Direct Layout R01, ADR 1248): until then
            // the open document keeps its own file.
            resolve(
              pendWriteBackHandle(attachFileSource(file, picked), picked),
            );
            return;
          }
          // No handle and no throw: the platform answered with
          // nothing. Treat it as a cancel rather than falling
          // through to a second dialog.
          handled = true;
          resolve(null);
          return;
        } catch (err) {
          // TWO DIFFERENT FAILURES, and conflating them broke
          // File > Open outright.
          //
          // `AbortError` is the user cancelling the dialog. That
          // is an answer, not a fault: resolve null and stop.
          //
          // ANYTHING ELSE means the picker exists and could not
          // run — a sandboxed frame, a context without transient
          // activation, headless automation. Falling through to
          // the `<input type=file>` path is the whole point of
          // keeping it. The first version of this treated every
          // rejection as a cancel, so in exactly those contexts
          // Open silently did nothing: no dialog, no error, no
          // fallback. CI caught it as a 300s timeout waiting for
          // a filechooser that was never going to arrive.
          // Neither touches the open document's file: nothing
          // was opened (R01).
          const aborted = err instanceof Error && err.name === "AbortError";
          if (aborted) {
            resolve(null);
            return;
          }
          // fall through to the input below
        }
        if (handled) return;
      }

      // K-2 / S-06 — also offer the file types registered plugin
      // importers claim (e.g. paged.sheet's .xlsx), resolved at
      // click time so late-registered importers are included.
      //
      // `.paged` needs no importer and no separate load path: a
      // container IS a valid IDML package, so the same bytes go
      // through the same door, and the engine decides on the way
      // in — it sniffs `paged/core/model/document.pgm` and
      // reconstructs the native model, falling back to parsing
      // the IDML projection when that part is absent or was
      // written by an incompatible version. Listing it here is
      // the whole change; leaving it out only meant the picker
      // hid files it could already open.
      void chooseFiles({
        accept: kind
          ? openFormats(kind).flatMap((f) => f.extensions)
          : [
              ".idml",
              ".paged",
              "application/vnd.adobe.indesign-idml-package",
              "application/x-paged+zip",
              ...registries.importers.acceptExtensions(),
            ],
      }).then((files) => {
        if (files.length === 0) {
          resolve(null); // cancelled — as the handle path answers it
          return;
        }
        // The input fallback yields no handle: the document it
        // loads saves to no file, which the loader settles once
        // the load lands (R01). Until then the open document
        // keeps its own.
        resolve(files[0] ?? null);
      });
    })();
  });
}
