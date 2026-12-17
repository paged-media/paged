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

// Step 3 of the Export PDF dialog, PREVIEW: the facts of the file (pages,
// page size, bleed, colour, fonts, transparency, images, destination).

import type { Strings } from "@paged-media/strings";
import type { PreviewFact } from "../../lib/export-readiness";
import { EXPORT_PDF } from "../messages";
import { factsStyle, kickerStyle, sectionStyle } from "./styles";

export function PreviewSection({
  strings,
  facts,
}: {
  strings: Strings;
  facts: readonly PreviewFact[];
}) {
  return (
    <section data-export-step="preview" style={sectionStyle}>
      <h3 style={kickerStyle}>{strings.t(EXPORT_PDF.stepPreview)}</h3>
      <dl style={factsStyle}>
        {facts.map((f) => (
          <div
            key={f.id}
            data-export-fact={f.id}
            style={{ display: "contents" }}
          >
            <dt style={{ color: "var(--pg-muted-fg)" }}>{f.label}</dt>
            <dd style={{ margin: 0 }}>{f.value}</dd>
          </div>
        ))}
      </dl>
    </section>
  );
}
