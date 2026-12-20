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

import { useEditorScope } from "@paged-media/shell";
import { useStrings } from "@paged-media/strings";

import { openStyleOptions, type StyleFamily } from "./style-options-target";
import { STYLE_OPTION_WORDS as M } from "./style-sections";

/** A row's "Options…" affordance in the cell / table style lists. */
export function StyleOptionsButton({
  family,
  selfId,
}: {
  family: StyleFamily;
  selfId: string;
}) {
  const strings = useStrings();
  const scope = useEditorScope();
  return (
    <button
      type="button"
      data-style-options-open={selfId}
      title={strings.t(M.openOptions)}
      onClick={() => openStyleOptions(scope, family, selfId)}
      className="shrink-0 rounded-[4px] px-1.5 text-[10px] hover:bg-[var(--pg-muted)]"
      style={{ color: "var(--pg-muted-fg)" }}
    >
      {strings.t(M.options)}
    </button>
  );
}
