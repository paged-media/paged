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

// Object > Insert barcode…: the data to encode and its symbology (EAN-13,
// UPC-A, Code-128, QR). OK runs `paged.insert.barcode` with those values: the
// symbol lands centred on the current page as ONE undo step. The values last
// used are kept for the session of this editor.

import { useSyncExternalStore } from "react";

import {
  createValueStore,
  documentScoped,
  useScoped,
  type EditorScope,
  Deferred,
  lazyPart,
  useWarm,
} from "@paged-media/shell";

import { type BarcodeSymbology } from "../../commands/barcode-commands";

/** What the dialog sets. */
export interface BarcodeOptions {
  symbology: BarcodeSymbology;
  data: string;
}

/** Whether the dialog is open, per editor. */
const OPEN = documentScoped("barcodeDialog", () =>
  createValueStore<boolean>(false),
);

export function openBarcodeDialog(scope: EditorScope): void {
  scope.get(OPEN).set(true);
}

const loadBarcodeForm = () => import("./barcode-form");
const BarcodeForm = lazyPart(loadBarcodeForm);

export function BarcodeDialog() {
  const store = useScoped(OPEN);
  const open = useSyncExternalStore(store.subscribe, store.get, store.get);
  useWarm(loadBarcodeForm);
  const close = () => store.set(false);
  return open ? (
    <Deferred onFailed={close}>
      <BarcodeForm close={close} />
    </Deferred>
  ) : null;
}
