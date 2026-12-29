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

import { Segment, Segments } from "@paged-media/panel-kit";
import type { Strings } from "@paged-media/strings";
import { useEffect, useRef, useState } from "react";
import { EXPORT_PDF } from "../messages";

const SECTIONS = [
  ["review", EXPORT_PDF.tabReview],
  ["output", EXPORT_PDF.tabOptions],
  ["readiness", EXPORT_PDF.tabChecks],
] as const;
type Step = (typeof SECTIONS)[number][0];

const sectionOf = (root: Element | null | undefined, step: Step) =>
  root?.querySelector<HTMLElement>(`[data-export-step="${step}"]`) ?? null;

export function SectionNav({ strings }: { strings: Strings }) {
  const nav = useRef<HTMLElement>(null);
  const [at, setAt] = useState<Step>("review");
  // The name of the section at the top of what is scrolled is the one on.
  useEffect(() => {
    const dialog = nav.current?.closest("[data-export-dialog]");
    const pane = dialog?.querySelector<HTMLElement>("[data-export-sections]");
    if (!pane) return;
    const follow = () => {
      const top = pane.getBoundingClientRect().top + 24;
      const end = pane.scrollTop + pane.clientHeight >= pane.scrollHeight - 1;
      const passed = SECTIONS.map(([step]) => step).filter((step) => {
        const section = sectionOf(pane, step);
        return section && section.getBoundingClientRect().top <= top;
      });
      setAt((end ? "readiness" : passed.at(-1)) ?? "review");
    };
    pane.addEventListener("scroll", follow, { passive: true });
    return () => pane.removeEventListener("scroll", follow);
  }, []);
  return (
    <nav ref={nav}>
      <Segments look="views" label={strings.t(EXPORT_PDF.sections)}>
        {SECTIONS.map(([step, label]) => (
          <Segment
            key={step}
            pressed={at === step}
            data-export-section={step}
            onClick={(e) =>
              sectionOf(
                e.currentTarget.closest("[data-export-dialog]"),
                step,
              )?.scrollIntoView?.({ block: "start", behavior: "smooth" })
            }
          >
            {strings.t(label)}
          </Segment>
        ))}
      </Segments>
    </nav>
  );
}
