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
// engine's `templateFields` collection, re-read on every document change,
// and what the form shows and the engine refused (form-state.ts);
// a document without fields does not hold Submit back.

import { useEffect, useState } from "react";

import {
  changesTheDocument,
  type CanvasClient,
  type TemplateFieldSummary,
} from "@paged-media/client";
import type { CommandApplicability } from "@paged-media/shell";
import { defineMessages, t } from "@paged-media/strings";

import { EMPTY_FORM, useFormStore, type FormState } from "./form-state";
import { formProgress } from "./progress";

const M = defineMessages("app.templateSubmitGate", {
  notOpen: "The document is not open yet",
  fillOne: "Fill in “{field}”",
  correctOne: "Correct “{field}”",
  correct: "Correct {count, plural, one {# field} other {# fields}}",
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
  /** Fields that show a value the document did not take. */
  refused: number;
  /** Fields whose text does not fit. */
  overset: number;
  /** The first of them, as the form names it. */
  field: string;
}

/** The gate of `rows` (the engine's template fields). */
export function submitGateOf(
  rows: readonly TemplateFieldSummary[],
  form: FormState = EMPTY_FORM,
): SubmitGate | null {
  if (rows.length === 0) return null;
  const p = formProgress(rows, form);
  if (p.ready) return null;
  const first = p.requiredMissing[0] ?? p.refused[0] ?? p.overset[0];
  const { field } = rows.find((r) => r.field.name === first)!;
  return {
    missing: p.requiredMissing.length,
    refused: p.refused.length,
    overset: p.overset.length,
    field: field.label ?? field.name,
  };
}

/** The completion action's applicability under `gate`; without an open
 *  document there is nothing to complete. */
export function submitApplicability(
  gate: SubmitGate | null,
  open = true,
): CommandApplicability {
  if (!open) return { state: "disabled", reason: t(M.notOpen) };
  if (!gate) return { state: "here" };
  const { missing, refused, overset, field } = gate;
  return {
    state: "disabled",
    reason:
      missing > 0
        ? missing === 1
          ? t(M.fillOne, { field })
          : t(M.fillRequired, { count: missing })
        : refused > 0
          ? refused === 1
            ? t(M.correctOne, { field })
            : t(M.correct, { count: refused })
          : t(M.makeFit, { count: overset }),
  };
}

function sameGate(a: SubmitGate | null, b: SubmitGate | null): boolean {
  if (a === null || b === null) return a === b;
  return (
    a.missing === b.missing &&
    a.refused === b.refused &&
    a.overset === b.overset &&
    a.field === b.field
  );
}

/** The gate now, kept current; null before the first read and while
 *  nothing holds the action back. A failed read holds nothing back: the
 *  engine checks the fields again when the job is submitted. */
export function useSubmitGate(
  client: Pick<CanvasClient, "collection" | "subscribe"> | null,
): SubmitGate | null {
  const [gate, setGate] = useState<SubmitGate | null>(null);
  const form = useFormStore();
  useEffect(() => {
    if (!client) return;
    let live = true;
    let rows: readonly TemplateFieldSummary[] = [];
    const judge = () => {
      const next = submitGateOf(rows, form.get());
      setGate((was) => (sameGate(was, next) ? was : next));
    };
    const read = () => {
      void client
        .collection<TemplateFieldSummary>("templateFields")
        .then((now) => {
          if (!live) return;
          rows = now as TemplateFieldSummary[];
          judge();
        })
        .catch(() => {
          if (live) setGate(null);
        });
    };
    read();
    const off = client.subscribe((msg) => {
      if (changesTheDocument(msg)) read();
    });
    // What the engine refused changes nothing in the document.
    const offForm = form.subscribe(judge);
    return () => {
      live = false;
      off();
      offForm();
    };
  }, [client, form]);
  return gate;
}
