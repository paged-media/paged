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

// The host's one completion action waits for the template (Direct Layout
// PN-2, the brief's 22.19): an embedded editor's `paged.host.submit` is
// offered as soon as every required field holds a value and nothing
// oversets, and until then says what is left ("Fill the 2 required
// fields"). Optional fields left empty are not counted. The gate reads the
// engine's `templateFields` collection, re-read on every document change;
// a document without fields does not hold Submit back.

import { useEffect, useState } from "react";

import {
  changesTheDocument,
  type CanvasClient,
  type TemplateFieldSummary,
} from "@paged-media/client";
import type { CommandApplicability } from "@paged-media/shell";
import { defineMessages, t } from "@paged-media/strings";

import { formProgress } from "./progress";

const M = defineMessages("app.templateSubmitGate", {
  fillRequired:
    "Fill the {count, plural, one {# required field} other {# required fields}}",
  makeFit:
    "Make the text fit: {count, plural, one {# field runs} other {# fields run}} over its frame",
});

/** What still holds the completion action back; null: nothing (or a
 *  document without template fields). */
export interface SubmitGate {
  /** Required fields still empty. */
  missing: number;
  /** Fields whose text does not fit. */
  overset: number;
}

/** The gate of `rows` (the engine's template fields). */
export function submitGateOf(
  rows: readonly TemplateFieldSummary[],
): SubmitGate | null {
  if (rows.length === 0) return null;
  const p = formProgress(rows);
  return p.ready
    ? null
    : { missing: p.requiredMissing.length, overset: p.overset.length };
}

/** The completion action's applicability under `gate`. */
export function submitApplicability(
  gate: SubmitGate | null,
): CommandApplicability {
  if (!gate) return { state: "here" };
  return {
    state: "disabled",
    reason:
      gate.missing > 0
        ? t(M.fillRequired, { count: gate.missing })
        : t(M.makeFit, { count: gate.overset }),
  };
}

function sameGate(a: SubmitGate | null, b: SubmitGate | null): boolean {
  if (a === null || b === null) return a === b;
  return a.missing === b.missing && a.overset === b.overset;
}

/** The gate now, kept current; null before the first read and while
 *  nothing holds the action back. A failed read holds nothing back: the
 *  engine checks the fields again when the job is submitted. */
export function useSubmitGate(
  client: Pick<CanvasClient, "collection" | "subscribe"> | null,
): SubmitGate | null {
  const [gate, setGate] = useState<SubmitGate | null>(null);
  useEffect(() => {
    if (!client) return;
    let live = true;
    const read = () => {
      void client
        .collection<TemplateFieldSummary>("templateFields")
        .then((rows) => {
          if (!live) return;
          const next = submitGateOf(rows as TemplateFieldSummary[]);
          setGate((was) => (sameGate(was, next) ? was : next));
        })
        .catch(() => {
          if (live) setGate(null);
        });
    };
    read();
    const off = client.subscribe((msg) => {
      if (changesTheDocument(msg)) read();
    });
    return () => {
      live = false;
      off();
    };
  }, [client]);
  return gate;
}
