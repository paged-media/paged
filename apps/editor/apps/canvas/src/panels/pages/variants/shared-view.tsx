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

// What main changed since a variant was made, and what the variant decided
// itself (Direct Layout 18.10). Shared changes are picked one by one and
// reviewed property by property before anything is written; the variant's
// own crops, pictures, style properties, frames and words are listed as
// what stays.

import type { PropertyEntry } from "@paged-media/client";
import { Checkbox } from "@paged-media/panel-kit";
import { displayName, pathWords } from "@paged-media/shell";
import { useStrings, type Strings } from "@paged-media/strings";
import { formatLength, Icon } from "@paged-media/ui";

import type { SharedReview } from "../../../variants/variants";
import type {
  LocalDecision,
  SharedPlan,
  SharedStyle,
} from "../../../variants/shared-changes";
import { useSchemaRows } from "../../options/schema-sections";
import { sectionsIn } from "../../options/section-strings";
import { draftValueText, labelOfPath } from "../../styles/style-draft-lines";
import { STYLE_SECTIONS } from "../../styles/style-options-panel";
import { M, pictureName } from "./messages";
import { MUTED, Note } from "./parts";

/** A style property in words: its field's label, else its path's. */
const labelIn =
  (strings: Strings, collection: "paragraph" | "character") =>
  (path: string): string =>
    labelOfPath(sectionsIn(strings, STYLE_SECTIONS[collection]), path) ??
    pathWords(path);

const listOf = (strings: Strings, words: readonly string[]): string =>
  new Intl.ListFormat(strings.locale, { type: "unit" }).format([
    ...new Set(words),
  ]);

/** The shared changes to pick from, and what stays. */
export function SharedChanges({
  review,
  chosen,
  onToggle,
}: {
  review: SharedReview;
  chosen: ReadonlySet<string>;
  /** A style's id or a picture's frame, on or off. */
  onToggle: (key: string, on: boolean) => void;
}) {
  const strings = useStrings();
  const { plan, local, variant, mainUnsaved } = review;
  const empty = plan.styles.length === 0 && plan.pictures.length === 0;
  return (
    <div
      data-variant-shared={variant.slug}
      data-variant-plan-styles={plan.styles.length}
      data-variant-plan-pictures={plan.pictures.length}
      className="flex flex-col gap-2 pb-2"
    >
      {plan.styles.map((s) => (
        <Checkbox
          key={s.styleId}
          checked={chosen.has(s.styleId)}
          onChange={(on) => onToggle(s.styleId, on)}
          label={strings.t(M.styleChange, { name: displayName(s.name) })}
          description={listOf(
            strings,
            s.entries.map((e) => labelIn(strings, s.collection)(e.path)),
          )}
          inputProps={{ "data-variant-shared-style": s.name }}
        />
      ))}
      {plan.pictures.map((p) => (
        <Checkbox
          key={p.frame}
          checked={chosen.has(p.frame)}
          onChange={(on) => onToggle(p.frame, on)}
          label={strings.t(M.pictureChange, { name: pictureName(p.to) })}
          description={`${pictureName(p.from)} → ${pictureName(p.to)}`}
          inputProps={{ "data-variant-shared-picture": p.frame }}
        />
      ))}
      {empty && (
        <p
          data-variant-shared-nothing=""
          className="m-0 text-[11.5px]"
          style={MUTED}
        >
          {strings.t(M.nothingShared, { name: variant.name })}
        </p>
      )}
      <LocalDecisions local={local} />
      {!empty && (
        <Note>{strings.t(M.onlyAfterReview, { name: variant.name })}</Note>
      )}
      {mainUnsaved && (
        <div data-variant-main-unsaved="">
          <Note>{strings.t(M.mainUnsaved)}</Note>
        </div>
      )}
    </div>
  );
}

const DECISION_ICON: Record<LocalDecision["kind"], string> = {
  crop: "ui-frame",
  picture: "ui-image",
  style: "ui-family",
  frames: "ui-bounds",
  text: "ui-content",
};

/** What the variant decided itself, each kept. */
function LocalDecisions({ local }: { local: readonly LocalDecision[] }) {
  const strings = useStrings();
  const words = (d: LocalDecision): [name: string, detail: string] => {
    switch (d.kind) {
      case "crop":
        return [strings.t(M.localCrop), pictureName(d.picture)];
      case "picture":
        return [strings.t(M.localPicture), pictureName(d.picture)];
      case "style":
        return [
          strings.t(M.localStyle, { name: displayName(d.name) }),
          d.paths.length === 0
            ? strings.t(M.localNew)
            : listOf(strings, d.paths.map(labelIn(strings, d.collection))),
        ];
      case "frames":
        return [
          strings.t(M.localFrames, { count: d.count }),
          strings.t(M.localFramesHint),
        ];
      case "text":
        return [
          strings.t(M.localText, { count: d.count }),
          strings.t(M.localTextHint),
        ];
    }
  };
  return local.map((d) => {
    const [name, detail] = words(d);
    const key =
      d.kind === "style"
        ? d.styleId
        : d.kind === "crop" || d.kind === "picture"
          ? d.frame
          : "";
    return (
      <div
        key={`${d.kind}|${key}`}
        data-variant-local={d.kind}
        className="flex items-start gap-2 text-[12px]"
      >
        <span className="mt-[1px] shrink-0" style={MUTED}>
          <Icon name={DECISION_ICON[d.kind]} size={15} />
        </span>
        <span className="flex min-w-0 flex-1 flex-col">
          <span className="truncate">{name}</span>
          <span className="truncate text-[11px]" style={MUTED}>
            {detail}
          </span>
        </span>
        <span className="shrink-0" style={MUTED}>
          {strings.t(M.keep)}
        </span>
      </div>
    );
  });
}

/** The review: each chosen change with its value before and after, what
 *  stays in the variant, and where the changes go. */
export function SharedReviewStep({
  review,
  plan,
}: {
  review: SharedReview;
  /** The chosen part of the review's plan. */
  plan: SharedPlan;
}) {
  const strings = useStrings();
  const { name } = review.variant;
  return (
    <div
      data-variant-review={review.variant.slug}
      className="flex flex-col gap-2 px-3.5 pb-2 text-[12px]"
    >
      <h3 className="m-0 text-[12.5px] font-semibold">
        {strings.t(M.reviewTitle, { name })}
      </h3>
      {plan.styles.map((s) => (
        <StyleChange key={s.styleId} change={s} />
      ))}
      {plan.pictures.map((p) => (
        <div key={p.frame} data-variant-review-picture={p.frame}>
          <div className="font-medium">
            {strings.t(M.pictureChange, { name: pictureName(p.to) })}
          </div>
          <div className="text-[11.5px]" style={MUTED}>
            {pictureName(p.from)} → {pictureName(p.to)}
          </div>
        </div>
      ))}
      {review.local.length > 0 && (
        <section className="flex flex-col gap-2 pt-1">
          <h4 className="m-0 text-[11.5px] font-medium" style={MUTED}>
            {strings.t(M.stays, { name })}
          </h4>
          <LocalDecisions local={review.local} />
        </section>
      )}
      <div data-variant-review-goes={review.variantOpen ? "open" : "version"}>
        <Note>
          {strings.t(review.variantOpen ? M.intoOpen : M.intoVersion, { name })}
        </Note>
      </div>
    </div>
  );
}

/** One style's changed properties, what each is and what it becomes. */
function StyleChange({ change }: { change: SharedStyle }) {
  const strings = useStrings();
  const { collection, styleId } = change;
  const rows = useSchemaRows(`${collection}Style:${styleId}`);
  const label = labelIn(strings, collection);
  const value = (path: string, v: PropertyEntry["value"]) => {
    const row = rows.find((r) => r.path === path) ?? null;
    const raw = (v as { value?: unknown } | null | undefined)?.value;
    // The value says it is a length where no schema row does.
    return !row && v?.type === "length" && typeof raw === "number"
      ? formatLength(raw, "pt")
      : draftValueText(raw, row, strings);
  };
  return (
    <div data-variant-review-style={change.name}>
      <div className="font-medium">
        {strings.t(M.styleChange, { name: displayName(change.name) })}
      </div>
      <ul className="m-0 list-none p-0 text-[11.5px]" style={MUTED}>
        {change.entries.map((e) => (
          <li key={e.path} data-variant-review-property={e.path}>
            {strings.t(M.change, {
              property: label(e.path),
              before: value(e.path, change.was[e.path]),
              after: value(e.path, e.value),
            })}
          </li>
        ))}
      </ul>
    </div>
  );
}
