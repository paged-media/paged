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

// ADR 323 — Layer Options: the current layer's properties as schema-driven
// fields on `layer:<id>` (each a `set` = one undo step, "Bind to data…"
// + badge), and the selection's layer (`itemLayer`, one batch over the
// selected items). Opened from a layer's row menu or the panel's own;
// bound to the layer row chosen while it is open, never to a second
// chooser.

import { Icon, PropertyField } from "@paged-media/shell";
import type { LayerSummary } from "@paged-media/client";
import { defineMessages, useStrings } from "@paged-media/strings";

import { layerAddress } from "../../document/object-model";

const M = defineMessages("app.layerOptions", {
  title: "Layer Options · {name}",
  close: "Close the layer options",
  name: "Name",
  showLayer: "Show layer",
  lockLayer: "Lock layer",
  printLayer: "Print layer",
  selectionOn: "Selection on",
});

const LAYER_OPTION_FIELDS: ReadonlyArray<{ path: string; label: string }> = [
  { path: "layerName", label: M.name },
  { path: "layerVisible", label: M.showLayer },
  { path: "layerLocked", label: M.lockLayer },
  { path: "layerPrintable", label: M.printLayer },
];

export function LayerOptions({
  row,
  onClose,
}: {
  row: LayerSummary;
  onClose: () => void;
}) {
  const strings = useStrings();
  const address = layerAddress(row.selfId);
  const targets = [address];
  return (
    <section
      className="pg-panel-drawer"
      aria-label={strings.t(M.title, { name: row.name ?? "" })}
    >
      <div className="pg-panel-section">
        <h4 className="pg-panel-heading">
          {strings.t(M.title, { name: row.name ?? "" })}
        </h4>
        <button
          type="button"
          className="pg-icon-button"
          data-layer-options-close=""
          aria-label={strings.t(M.close)}
          title={strings.t(M.close)}
          onClick={onClose}
        >
          <Icon name="ui-x" size={16} />
        </button>
      </div>
      <div
        className="flex flex-col gap-1.5 px-3 pb-3"
        data-layer-options={address}
      >
        {LAYER_OPTION_FIELDS.map((f) => (
          <PropertyField
            key={f.path}
            path={f.path}
            label={strings.t(f.label)}
            targets={targets}
            schemaKind={address}
          />
        ))}
        <PropertyField
          path="itemLayer"
          label={strings.t(M.selectionOn)}
          style="collection"
          collection="layers"
        />
      </div>
    </section>
  );
}
