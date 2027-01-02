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

// What New asks before it makes a document (editor ADR 1268): the fields an
// application's kind names (`newForm`), its common answers above them, and a
// line that says what they make. The last answers given are the next ones
// offered, for as long as the editor lives.

import type {
  NewDocumentAnswers,
  NewDocumentField,
  NewDocumentForm,
} from "@paged-media/plugin-api";
import { Segment, Segments } from "@paged-media/panel-kit";
import { defineMessages, useStrings } from "@paged-media/strings";
import {
  DOCUMENT_UNITS,
  formatLength,
  isLengthUnit,
  KitSelect,
  LengthInput,
  NumberInput,
  useDocumentUnitStore,
  type DocumentUnitStore,
  type LengthUnit,
} from "@paged-media/ui";
import { useState } from "react";

import { Button } from "../../components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "../../components/ui/dialog";
import { Row } from "../../components/cockpit/kit";
import { scoped, useScoped } from "../../state/editor-scope";
import type { NewRequest } from "../../state/kind-save-questions";
import { columnStyle, problemStyle } from "./styles";

const M = defineMessages("shell.kindNew", {
  between: "{label}: between {min} and {max}.",
  betweenUnit: "{label}: between {min} and {max} {unit}.",
  cancel: "Cancel",
  create: "Create",
});

/** The last answers given to each kind's form. */
const LAST = scoped(
  "kindNewAnswers",
  () => new Map<string, NewDocumentAnswers>(),
);

/** The form's answers as it opens: the last ones given that it still has
 *  fields for, else its own. */
function firstAnswers(
  form: NewDocumentForm,
  last: NewDocumentAnswers | undefined,
  unit: LengthUnit,
): NewDocumentAnswers {
  return Object.fromEntries(
    form.fields.map((field) => {
      if (field.kind === "unit") return [field.id, unit];
      const before = last?.[field.id];
      const fits =
        field.kind === "choice"
          ? field.options.some((o) => o.value === before)
          : typeof before === "number";
      return [field.id, fits ? before! : field.value];
    }),
  );
}

type Measured = NewDocumentField & { kind: "number" | "length" };

/** A field whose answer is not between its least and its most. */
const isOutside =
  (answers: NewDocumentAnswers) =>
  (field: NewDocumentField): field is Measured => {
    if (field.kind !== "number" && field.kind !== "length") return false;
    const value = answers[field.id];
    return !(
      typeof value === "number" &&
      value >= field.min &&
      value <= field.max
    );
  };

export function KindNewQuestion({
  request,
  answer,
}: {
  request: NewRequest;
  answer: (a: NewDocumentAnswers | null) => void;
}) {
  const strings = useStrings();
  const last = useScoped(LAST);
  const units: DocumentUnitStore = useDocumentUnitStore();
  const { form, kindId } = request;
  const [answers, setAnswers] = useState(() =>
    firstAnswers(form, last.get(kindId), units.get()),
  );
  const asked = form.fields.find((f) => f.kind === "unit");
  const said = asked && answers[asked.id];
  const unit = isLengthUnit(said) ? said : units.get();

  const between = (field: Measured) => {
    const { label, min, max } = field;
    if (field.kind === "length")
      return strings.t(M.between, {
        label,
        min: formatLength(min, unit),
        max: formatLength(max, unit),
      });
    return strings.t(field.unit ? M.betweenUnit : M.between, {
      label,
      min,
      max,
      unit: field.unit ?? "",
    });
  };
  const outside = form.fields.find(isOutside(answers));
  const checked = outside ? {} : (form.check?.(answers) ?? {});
  const problem = outside ? between(outside) : checked.problem;

  const set = (field: string, value: number | string) =>
    setAnswers((before) => ({ ...before, [field]: value }));
  const isPreset = (preset: NewDocumentAnswers) =>
    Object.entries(preset).every(([field, v]) => answers[field] === v);

  const control = (field: NewDocumentField) => {
    // No min / max: the field would refuse a typed value outside them
    // before the form sees it, and the form says the range itself.
    if (field.kind === "number")
      return (
        <NumberInput
          value={Number(answers[field.id])}
          precision={field.decimals ?? 0}
          suffix={field.unit}
          onChange={(n) => set(field.id, n)}
        />
      );
    if (field.kind === "length")
      return (
        <LengthInput
          aria-label={field.label}
          valuePt={Number(answers[field.id])}
          defaultUnit={unit}
          onChangePt={(pt) => set(field.id, pt)}
        />
      );
    const options =
      field.kind === "unit"
        ? DOCUMENT_UNITS.map(([value, name]) => [value, strings.t(name)])
        : field.options.map((o) => [o.value, o.label]);
    return (
      <KitSelect
        value={String(answers[field.id])}
        onChange={(e) => set(field.id, e.target.value)}
      >
        {options.map(([value, label]) => (
          <option key={value} value={value}>
            {label}
          </option>
        ))}
      </KitSelect>
    );
  };

  return (
    <Dialog open onOpenChange={(open) => !open && answer(null)}>
      <DialogContent
        data-testid="kind-new-dialog"
        className="max-w-md"
        closeButton={false}
        onKeyDown={(e) => e.stopPropagation()}
      >
        <form
          style={columnStyle}
          onSubmit={(e) => {
            e.preventDefault();
            if (problem) return;
            last.set(kindId, answers);
            if (asked) units.set(unit);
            answer(answers);
          }}
        >
          <DialogHeader>
            <DialogTitle>{form.title}</DialogTitle>
            <DialogDescription data-testid="kind-new-note">
              {checked.note ?? " "}
            </DialogDescription>
          </DialogHeader>
          {form.presets && form.presets.length > 0 ? (
            <Segments className="flex-wrap">
              {form.presets.map((p) => (
                <Segment
                  key={p.id}
                  pressed={isPreset(p.answers)}
                  data-kind-new-preset={p.id}
                  onClick={() => setAnswers((a) => ({ ...a, ...p.answers }))}
                >
                  {p.label}
                </Segment>
              ))}
            </Segments>
          ) : null}
          <div style={pairStyle}>
            {form.fields.map((field) => (
              <Row key={field.id} label={field.label}>
                <span data-kind-new-field={field.id} className="grid min-w-0">
                  {control(field)}
                </span>
              </Row>
            ))}
          </div>
          {problem ? (
            <p role="alert" data-testid="kind-new-problem" style={problemStyle}>
              {problem}
            </p>
          ) : null}
          <DialogFooter className="gap-2">
            <Button
              type="button"
              variant="outline"
              data-testid="kind-new-cancel"
              onClick={() => answer(null)}
            >
              {strings.t(M.cancel)}
            </Button>
            <Button
              type="submit"
              data-testid="kind-new-create"
              disabled={problem !== undefined}
            >
              {strings.t(M.create)}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

const pairStyle: React.CSSProperties = {
  display: "grid",
  gridTemplateColumns: "1fr 1fr",
  gap: "0 12px",
};
