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

// Control (`paged.control`, study 22.05).
//
// Under Direct Layout it is Customize the toolbar: the bar's own Customize
// (editor ADR 1254) in a panel, for the current context: the controls on
// the bar, their order, pinning from search and Reset, the same rows the
// bar's Customize… shows. A pinned control is the bar's field: the same
// door, target, units, reference point and draft as the inspector's.
//
// In the cockpit, until the flip (ADR 1247), it stays the horizontal strip
// of the sections the Properties panel routes (Object and Stroke for a
// selection, Character and Paragraph for text), in a scrolling row for a
// thin dock. Its Stroke section is the Stroke panel's body, as the
// inspector's is: weight, type, the one dash editor, the gap's colour
// while the line is dashed and the arrowheads on an open path.

import {
  CatalogRegistryProvider,
  CompositionRenderer,
  isDirectLayout,
  useContentSelection,
  useEditorScope,
  useSelection,
} from "@paged-media/shell";
import { CustomizeBar } from "@paged-media/shell/control-bar-ui";

import { appCatalogRegistry } from "../catalog-registry";
import { characterComposition } from "../type/character.composition";
import { objectTransformComposition } from "../geometry/object-transform.composition";
import { paragraphComposition } from "../type/paragraph.composition";
import { StrokeBody } from "../appearance/stroke-body";
import { defineMessages, useStrings } from "@paged-media/strings";

const M = defineMessages("app.controlPanel", {
  empty: "Select a frame or place a text caret.",
});

/** The cockpit's Control: the Properties sections in one scrolling row. */
function ControlStrip() {
  const strings = useStrings();
  const { elementSelection } = useSelection();
  const { contentSelection } = useContentSelection();
  const hasElement = elementSelection.length > 0;
  const hasContent = !!contentSelection;

  return (
    <CatalogRegistryProvider registry={appCatalogRegistry()}>
      <div
        className="p-2 flex gap-3 overflow-x-auto"
        data-control-panel="ready"
        data-has-element={hasElement ? "true" : "false"}
        data-has-content={hasContent ? "true" : "false"}
      >
        {!hasElement && !hasContent ? (
          <div
            className="text-xs text-muted-foreground self-center"
            data-control-empty
          >
            {strings.t(M.empty)}
          </div>
        ) : null}
        {hasElement ? (
          <div
            className="shrink-0 min-w-[14rem] border-r border-input pr-3"
            data-control-section="object"
          >
            <CompositionRenderer
              composition={objectTransformComposition(strings)}
            />
          </div>
        ) : null}
        {hasElement ? (
          <div
            className="shrink-0 min-w-[14rem] border-r border-input pr-3"
            data-control-section="stroke"
          >
            <StrokeBody />
          </div>
        ) : null}
        {hasContent ? (
          <div
            className="shrink-0 min-w-[14rem] border-r border-input pr-3"
            data-control-section="character"
          >
            <CompositionRenderer composition={characterComposition(strings)} />
          </div>
        ) : null}
        {hasContent ? (
          <div
            className="shrink-0 min-w-[14rem]"
            data-control-section="paragraph"
          >
            <CompositionRenderer composition={paragraphComposition(strings)} />
          </div>
        ) : null}
      </div>
    </CatalogRegistryProvider>
  );
}

export function ControlPanel() {
  const direct = isDirectLayout(useEditorScope());
  if (!direct) return <ControlStrip />;
  return (
    <div data-control-panel="ready">
      <CustomizeBar />
    </div>
  );
}
