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

// The Export PDF dialog's sections, named at its top (Direct Layout 13.19):
// Review, Options, Checks. Every section stays in the dialog, read top to
// bottom; a name scrolls its section into view.

import type { Strings } from "@paged-media/strings";
import { EXPORT_PDF } from "../messages";
import { linkStyle } from "./styles";

const SECTIONS = [
  ["review", EXPORT_PDF.tabReview],
  ["output", EXPORT_PDF.tabOptions],
  ["readiness", EXPORT_PDF.tabChecks],
] as const;

export function SectionNav({ strings }: { strings: Strings }) {
  return (
    <nav
      aria-label={strings.t(EXPORT_PDF.sections)}
      style={{ display: "flex", gap: 16 }}
    >
      {SECTIONS.map(([step, label]) => (
        <button
          key={step}
          type="button"
          data-export-section={step}
          onClick={(e) => {
            const section = e.currentTarget
              .closest("[data-export-dialog]")
              ?.querySelector<HTMLElement>(`[data-export-step="${step}"]`);
            section?.scrollIntoView?.({ block: "start", behavior: "smooth" });
          }}
          style={linkStyle}
        >
          {strings.t(label)}
        </button>
      ))}
    </nav>
  );
}
