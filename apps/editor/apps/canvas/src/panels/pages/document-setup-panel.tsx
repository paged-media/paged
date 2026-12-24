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

// ADR 323 — Document Setup and Margins and Columns as schema-driven
// forms over the object model's document and page addresses. Since Direct
// Layout 18.05 and 18.11 both are sections of File ▸ Publication setup…
// (no longer panels of their own), and both stage their edits:
//
//   · Document edits `doc`: facing pages (`setFacingPages`, engine ADR
//     1312), bleed and slug (core `setProperty`), the document defaults
//     (`setDocumentDefaults`) and the active condition set. Each is a
//     virtual path core's `Set` resolves to its dedicated op. Edits are
//     staged; Review changes lists them (facing pages names the pages
//     whose inside and outside edges trade places) and Apply writes them
//     as one batch, one undo step. Colour management is the Color
//     section's, one link away, so it has one editor.
//   · Margins and columns edits the page viewed when the dialog opened,
//     every page, or a range of pages; the target holds while values are
//     staged, and Apply writes them as one batch over every target page.
//
// Every field is a `PropertyField` ("Bind to data…", badge, the schema's
// type and range) over a draft of the object model (`draft-objects.ts`);
// rows the schema adds that no section names appear under "More".

import { useState } from "react";

import {
  CockpitPanelHeader,
  CockpitRow,
  ObjectModelProvider,
  useCollection,
  useCurrentPage,
  useObjectProperty,
} from "@paged-media/shell";
import { FieldSelect, Refusal, refusalText } from "@paged-media/panel-kit";
import { formatAddress } from "@paged-media/plugin-sdk";
import type { PageSummary } from "@paged-media/client";
import {
  DOCUMENT_UNITS,
  formatLength,
  NumberInput,
  useDocumentUnit,
  useDocumentUnitStore,
} from "@paged-media/ui";

import { defineMessages, useStrings, type Strings } from "@paged-media/strings";

import {
  useDraftObjects,
  type StagedValue,
} from "../../app/publication-setup/draft-objects";
import { SchemaSections, type SectionSpec } from "../options/schema-sections";
import { sectionsIn } from "../options/section-strings";

const M = defineMessages("app.documentSetupPanel", {
  bleed: "Bleed",
  top: "Top",
  bottom: "Bottom",
  inside: "Inside",
  outside: "Outside",
  slug: "Slug",
  defaults: "Defaults",
  fill: "Fill",
  stroke: "Stroke",
  weight: "Weight",
  conditions: "Conditions",
  activeSet: "Active set",
  targetGone:
    "The page these margins were for is no longer in the document. Choose a page.",
  margins: "Margins",
  columns: "Columns",
  number: "Number",
  gutter: "Gutter",
  documentSetup: "Document setup",
  units: "Units",
  marginsAndColumns: "Margins and columns",
  pages: "Pages",
  pageN: "Page {index}",
  allPages: "All pages",
  layout: "Layout",
  facingPages: "Facing pages",
  left: "Left",
  right: "Right",
  range: "Range of pages",
  from: "From page",
  to: "To page",
  affected:
    "{count, plural, one {Applies to # page} other {Applies to # pages}}",
  held: "Apply or cancel the staged values before changing the pages.",
  applyPage: "Apply to page {index}",
  applyPages: "Apply to {count} pages",
  applyLabel: "Margins and columns",
  cancel: "Cancel",
  review: "Review changes",
  back: "Back",
  applyChanges: "Apply changes",
  documentLabel: "Document setup",
  allPagesNote:
    "{count, plural, one {Changes affect the document and its # page.} other {Changes affect the document and all # pages.}}",
  reviewTitle: "Changes to apply",
  on: "On",
  off: "Off",
  remapped:
    "{count, plural, one {Facing pages: # page trades its inside and outside edges} other {Facing pages: # pages trade their inside and outside edges}}",
  remappedPage:
    "Page {index}: inside {insideBefore} → {insideAfter}, outside {outsideBefore} → {outsideAfter}",
  remappedNone:
    "Facing pages: no page's edges change (each keeps its side, or its left and right margins are the same).",
  bindingNote:
    "Pages are paired as in a left-to-right binding: page 1 alone on the right, then a left-hand and a right-hand page.",
  colorUnchanged: "Color settings stay as they are: {profile}.",
  colorDefault: "the default working space",
  colorSettings: "Color settings",
  colorLink: "Edit in Color…",
  colorLinkHint:
    "The working profiles, rendering intent and proofing are the Color section's.",
  yourPreferences: "Your preferences",
  unitsNote:
    "Units are this editor's preference, not the publication's: they are not saved with it.",
});

// Section titles and field labels are message keys (`sectionsIn`).

const DOCUMENT_SECTIONS: readonly SectionSpec[] = [
  // Engine ADR 1312 — Facing pages lays every page out again (page 1 on
  // the right, then left/right pairs) as one undo step.
  {
    title: M.layout,
    fields: [{ path: "facingPages", label: M.facingPages }],
  },
  {
    title: M.bleed,
    fields: [
      { path: "documentBleedTop", label: M.top },
      { path: "documentBleedBottom", label: M.bottom },
      { path: "documentBleedInsideOrLeft", label: M.inside },
      { path: "documentBleedOutsideOrRight", label: M.outside },
    ],
  },
  {
    title: M.slug,
    fields: [
      { path: "documentSlugTop", label: M.top },
      { path: "documentSlugBottom", label: M.bottom },
      { path: "documentSlugInsideOrLeft", label: M.inside },
      { path: "documentSlugRightOrOutside", label: M.outside },
    ],
  },
  {
    title: M.defaults,
    fields: [
      { path: "defaultFillColor", label: M.fill, collection: "swatches" },
      { path: "defaultStrokeColor", label: M.stroke, collection: "swatches" },
      { path: "defaultStrokeWeight", label: M.weight },
    ],
  },
  {
    title: M.conditions,
    fields: [
      {
        path: "activeConditionSet",
        label: M.activeSet,
        collection: "conditionSets",
      },
    ],
  },
];

/** Colour management's paths: the Color section lays them out. */
const COLOR_PATHS = [
  "cmykProfile",
  "rgbPolicy",
  "renderingIntent",
  "blackPointCompensation",
  "useStandardLabForSpots",
  "outputIntentProfile",
  "proofProfile",
  "proofIntent",
  "proofSimulatePaperWhite",
] as const;

/** Page size and master belong to their own tasks (Pages, master
 *  options), not to margins and columns. */
const PAGE_ELSEWHERE = ["pageBounds", "appliedMaster"] as const;

const PAGE_SECTIONS: readonly SectionSpec[] = [
  {
    title: M.margins,
    fields: [
      { path: "pageMarginTop", label: M.top },
      { path: "pageMarginBottom", label: M.bottom },
      { path: "pageMarginLeft", label: M.inside },
      { path: "pageMarginRight", label: M.outside },
    ],
  },
  {
    title: M.columns,
    fields: [
      { path: "pageColumnCount", label: M.number },
      { path: "pageColumnGutter", label: M.gutter },
    ],
  },
];

/** The margin labels a single-sided document shows: its pages bind on
 *  their left, so its edges are left and right, not inside and outside. */
const SINGLE_PAGE_SECTIONS: readonly SectionSpec[] = PAGE_SECTIONS.map(
  (section) => ({
    ...section,
    fields: section.fields.map((f) =>
      f.path === "pageMarginLeft"
        ? { ...f, label: M.left }
        : f.path === "pageMarginRight"
          ? { ...f, label: M.right }
          : f,
    ),
  }),
);

const DOC_TARGETS = ["doc"] as const;

/** A document value read through the app's model (not a draft). */
function useDocValue(path: string): unknown {
  const field = useObjectProperty({ path, targets: DOC_TARGETS });
  return "value" in field.state ? field.state.value : undefined;
}

/** The document's own settings, staged until Apply (Direct Layout 18.05).
 *  `onColor` opens the Color section, colour management's one editor. */
export function DocumentSetupPanel({ onColor }: { onColor?: () => void }) {
  const strings = useStrings();
  const { draft, staged } = useDraftObjects();
  const pages = useCollection<PageSummary>("pages");
  const profile = useDocValue("cmykProfile");
  const [reviewing, setReviewing] = useState(false);
  const [refusal, setRefusal] = useState<string | null>(null);
  // Nothing staged, nothing to review (set while rendering).
  if (reviewing && staged.length === 0) setReviewing(false);
  const apply = async () => {
    if (!draft) return;
    const r = await draft.apply(strings.t(M.documentLabel));
    if (r.applied) {
      setRefusal(null);
      setReviewing(false);
    } else setRefusal(refusalText(r.reason ?? r.code));
  };
  const cancel = () => {
    setRefusal(null);
    setReviewing(false);
    draft?.clear();
  };
  return (
    <div data-document-setup-panel="ready" data-staged={staged.length}>
      <CockpitPanelHeader title={strings.t(M.documentSetup)} />
      {reviewing ? (
        <DocumentReview staged={staged} pages={pages} profile={profile} />
      ) : (
        <>
          <ObjectModelProvider host={draft?.host ?? null}>
            <SchemaSections
              targets={DOC_TARGETS}
              sections={sectionsIn(strings, DOCUMENT_SECTIONS)}
              elsewhere={COLOR_PATHS}
              testId="doc"
            />
          </ObjectModelProvider>
          <div className="px-3.5 pb-2">
            <CockpitRow label={strings.t(M.colorSettings)}>
              <span className="flex min-w-0 items-center gap-2 text-[12px]">
                <span className="truncate" data-color-settings-profile="">
                  {typeof profile === "string" && profile !== ""
                    ? profile
                    : strings.t(M.colorDefault)}
                </span>
                {onColor && (
                  <button
                    type="button"
                    data-publication-color-link=""
                    title={strings.t(M.colorLinkHint)}
                    className="shrink-0 underline"
                    onClick={onColor}
                  >
                    {strings.t(M.colorLink)}
                  </button>
                )}
              </span>
            </CockpitRow>
          </div>
          <div data-your-preferences="">
            <div className="px-3.5 pt-2 text-[11px] font-medium">
              {strings.t(M.yourPreferences)}
            </div>
            <UnitsRow />
            <p className="px-3.5 pb-2 text-[11px] text-muted-foreground">
              {strings.t(M.unitsNote)}
            </p>
          </div>
        </>
      )}
      <Refusal text={refusal} attr="data-document-setup-refused" unchanged />
      <div
        className="flex items-center justify-end gap-2 px-3.5 py-2"
        data-staged-footer=""
      >
        {staged.length > 0 && (
          <span className="mr-auto text-[11px] text-muted-foreground">
            {strings.t(M.allPagesNote, { count: pages?.length ?? 0 })}
          </span>
        )}
        {reviewing ? (
          <>
            <button
              type="button"
              data-action="review-back"
              className="text-[12px]"
              onClick={() => setReviewing(false)}
            >
              {strings.t(M.back)}
            </button>
            <button
              type="button"
              data-action="apply-staged"
              className="rounded-[6px] border border-input px-2 py-0.5 text-[12px]"
              onClick={() => void apply()}
            >
              {strings.t(M.applyChanges)}
            </button>
          </>
        ) : (
          <>
            <button
              type="button"
              data-action="cancel-staged"
              className="text-[12px]"
              disabled={staged.length === 0}
              onClick={cancel}
            >
              {strings.t(M.cancel)}
            </button>
            <button
              type="button"
              data-action="review-staged"
              className="rounded-[6px] border border-input px-2 py-0.5 text-[12px]"
              disabled={staged.length === 0}
              onClick={() => setReviewing(true)}
            >
              {strings.t(M.review)}
            </button>
          </>
        )}
      </div>
    </div>
  );
}

/** Each document field's label, by path ("Bleed · Top"). */
function labelOf(strings: Strings, path: string): string {
  for (const section of DOCUMENT_SECTIONS)
    for (const f of section.fields)
      if (f.path === path)
        return `${strings.t(section.title)} · ${strings.t(f.label)}`;
  return path;
}

/** Whether page `p` binds on its right (a left-hand page) once the
 *  document is facing (`facing`) or single-sided. Facing pages pair as
 *  engine ADR 1312 lays them out in a left-to-right binding: page 1 alone
 *  as a right-hand page, then a left-hand and a right-hand page. */
function versoOnceApplied(p: PageSummary, facing: boolean): boolean {
  return facing && p.index % 2 === 0;
}

/** The staged changes, read back before Apply: what each field becomes,
 *  the pages whose inside and outside trade places when facing pages
 *  turns on or off, and that the colour settings stay as they are. */
function DocumentReview({
  staged,
  pages,
  profile,
}: {
  staged: readonly StagedValue[];
  pages: readonly PageSummary[] | null;
  profile: unknown;
}) {
  const strings = useStrings();
  const unit = useDocumentUnit();
  const length = (pt: number) => formatLength(pt, unit);
  const show = (v: unknown): string =>
    v === true
      ? strings.t(M.on)
      : v === false
        ? strings.t(M.off)
        : typeof v === "number"
          ? length(v)
          : v == null || v === ""
            ? "—"
            : String(v);
  const facingStaged = staged.find((s) => s.path === "facingPages");
  const remapped =
    facingStaged === undefined
      ? []
      : (pages ?? []).flatMap((p) => {
          const left = p.marginLeftPt ?? 0;
          const right = p.marginRightPt ?? 0;
          const before = p.bindingEdge === "right";
          const after = versoOnceApplied(p, facingStaged.value === true);
          if (Math.abs(left - right) < 0.005 || before === after) return [];
          return [
            {
              p,
              insideBefore: before ? right : left,
              insideAfter: after ? right : left,
              outsideBefore: before ? left : right,
              outsideAfter: after ? left : right,
            },
          ];
        });
  return (
    <div className="flex flex-col gap-2 px-3.5 pb-2" data-document-review="">
      <div className="text-[12px] font-medium">{strings.t(M.reviewTitle)}</div>
      <ul className="flex flex-col gap-1 text-[12px]">
        {staged
          .filter((s) => s.path !== "facingPages")
          .map((s) => (
            <li key={s.path} data-review-change={s.path}>
              {labelOf(strings, s.path)}: {show(s.value)}
            </li>
          ))}
        {facingStaged && (
          <li data-review-change="facingPages">
            {labelOf(strings, "facingPages")}: {show(facingStaged.value)}
          </li>
        )}
      </ul>
      {facingStaged && (
        <div data-review-remapped={remapped.length}>
          <div className="text-[12px]">
            {remapped.length > 0
              ? strings.t(M.remapped, { count: remapped.length })
              : strings.t(M.remappedNone)}
          </div>
          {remapped.length > 0 && (
            <ul className="flex flex-col gap-0.5 pl-3 text-[11px]">
              {remapped.map((r) => (
                <li key={r.p.selfId} data-remapped-page={r.p.index}>
                  {strings.t(M.remappedPage, {
                    index: r.p.index,
                    insideBefore: length(r.insideBefore),
                    insideAfter: length(r.insideAfter),
                    outsideBefore: length(r.outsideBefore),
                    outsideAfter: length(r.outsideAfter),
                  })}
                </li>
              ))}
            </ul>
          )}
          {facingStaged.value === true && (
            <p className="text-[11px] text-muted-foreground">
              {strings.t(M.bindingNote)}
            </p>
          )}
        </div>
      )}
      <p className="text-[11px]" data-review-color-unchanged="">
        {strings.t(M.colorUnchanged, {
          profile:
            typeof profile === "string" && profile !== ""
              ? profile
              : strings.t(M.colorDefault),
        })}
      </p>
    </div>
  );
}

/** The unit every geometry field shows (ADR 245; InDesign's Preferences ▸
 *  Units & Increments). An editor preference: the document model keeps
 *  points, and a typed unit converts whatever is chosen here. */
export function UnitsRow() {
  const strings = useStrings();
  const unit = useDocumentUnit();
  const units = useDocumentUnitStore();
  return (
    <div className="px-3.5 pb-2">
      <CockpitRow label={strings.t(M.units)}>
        <FieldSelect
          data-units-select=""
          className="h-[28px] w-full rounded-[6px] border border-input bg-background px-2 text-[12px]"
          value={unit}
          onChange={(e) => units.set(e.target.value)}
        >
          {DOCUMENT_UNITS.map(([value, name]) => (
            <option key={value} value={value}>
              {strings.t(name)}
            </option>
          ))}
        </FieldSelect>
      </CockpitRow>
    </div>
  );
}

const ALL = "__all__";
const RANGE = "__range__";

/** The page address the object model resolves (`page:<self id>`). */
export function pageAddress(selfId: string): string {
  return formatAddress({ kind: "page", id: selfId });
}

/** Margins and columns (Direct Layout 18.11): of the page viewed when the
 *  section opened, pinned so scrolling meanwhile does not move the edit;
 *  of every page; or of a range, with the count it affects. Values are
 *  staged and the target holds while any are; Apply writes them all as
 *  one batch over every target page. A pinned page that is gone takes the
 *  fields away, disables Apply and asks for a new target (Direct Layout
 *  12.25): the page list opens again, and the staged values move to the
 *  page or pages chosen, so no edit reaches the page that took the gone
 *  one's place unless the user chooses it. A facing document's margins
 *  are inside and outside, a single-sided one's left and right. */
export function MarginsColumns() {
  const strings = useStrings();
  const pages = useCollection<PageSummary>("pages");
  const viewed = useCurrentPage().pageId;
  const [pinned] = useState(viewed === null ? "" : String(viewed));
  const [pick, setPick] = useState<string>("");
  const [range, setRange] = useState<readonly [number, number]>([1, 1]);
  const [refusal, setRefusal] = useState<string | null>(null);
  const { draft, staged } = useDraftObjects();
  const facing = useDocValue("facingPages") === true;
  const chosen = pick || pinned || pages?.[0]?.selfId || "";
  const gone =
    pages !== null &&
    chosen !== ALL &&
    chosen !== RANGE &&
    chosen !== "" &&
    !pages.some((p) => p.selfId === chosen);
  const count = pages?.length ?? 0;
  const lo = Math.max(1, Math.min(range[0], range[1]));
  const hi = Math.min(count, Math.max(range[0], range[1]));
  const pagesFor = (choice: string): PageSummary[] =>
    !pages
      ? []
      : choice === ALL
        ? pages
        : choice === RANGE
          ? pages.filter((p) => p.index >= lo && p.index <= hi)
          : pages.filter((p) => p.selfId === choice);
  const targetPages = gone ? [] : pagesFor(chosen);
  const targets = targetPages.map((p) => pageAddress(p.selfId));
  const held = staged.length > 0;
  // A new target for values staged for a page that has left: they move
  // there, and the edit waits for Apply as before.
  const choose = (next: string) => {
    if (gone && held && draft)
      draft.retarget(
        [pageAddress(chosen)],
        pagesFor(next).map((p) => pageAddress(p.selfId)),
      );
    setPick(next);
  };
  const one = targetPages.length === 1 ? targetPages[0]! : null;
  const apply = async () => {
    if (!draft || gone || targets.length === 0) return;
    const r = await draft.apply(strings.t(M.applyLabel));
    setRefusal(r.applied ? null : refusalText(r.reason ?? r.code));
  };
  const cancel = () => {
    setRefusal(null);
    draft?.clear();
  };
  return (
    <div
      data-margins-columns-panel={pages ? "ready" : "loading"}
      data-page-targets={targets.length}
      data-margins-target={chosen}
      data-staged={staged.length}
    >
      <CockpitPanelHeader title={strings.t(M.marginsAndColumns)} />
      <div className="px-3.5 pb-2">
        <CockpitRow label={strings.t(M.pages)}>
          <FieldSelect
            data-page-select=""
            className="h-[28px] w-full rounded-[6px] border border-input bg-background px-2 text-[12px]"
            value={gone ? "" : chosen}
            disabled={held && !gone}
            title={held && !gone ? strings.t(M.held) : undefined}
            onChange={(e) => choose(e.target.value)}
          >
            {gone && <option value="" disabled />}
            {(pages ?? []).map((p) => (
              <option key={p.selfId} value={p.selfId}>
                {strings.t(M.pageN, { index: p.index })}
              </option>
            ))}
            {count > 1 && <option value={RANGE}>{strings.t(M.range)}</option>}
            {count > 1 && <option value={ALL}>{strings.t(M.allPages)}</option>}
          </FieldSelect>
        </CockpitRow>
        {chosen === RANGE && (
          <div className="flex gap-2" data-page-range="">
            <CockpitRow label={strings.t(M.from)}>
              <NumberInput
                data-range-from=""
                label={strings.t(M.from)}
                value={range[0]}
                min={1}
                max={count}
                step={1}
                precision={0}
                disabled={held}
                onChange={(v) => setRange([Math.round(v), range[1]])}
              />
            </CockpitRow>
            <CockpitRow label={strings.t(M.to)}>
              <NumberInput
                data-range-to=""
                label={strings.t(M.to)}
                value={range[1]}
                min={1}
                max={count}
                step={1}
                precision={0}
                disabled={held}
                onChange={(v) => setRange([range[0], Math.round(v)])}
              />
            </CockpitRow>
          </div>
        )}
        {!gone && targets.length > 0 && (
          <p
            className="text-[11px] text-muted-foreground"
            data-margins-affected={targets.length}
          >
            {strings.t(M.affected, { count: targets.length })}
          </p>
        )}
        {gone && (
          <p
            role="alert"
            data-margins-target-gone=""
            className="text-[12px] text-muted-foreground"
          >
            {strings.t(M.targetGone)}
          </p>
        )}
      </div>
      {targets.length > 0 && (
        <ObjectModelProvider host={draft?.host ?? null}>
          <SchemaSections
            key={targets.join(" ")}
            targets={targets}
            sections={sectionsIn(
              strings,
              facing ? PAGE_SECTIONS : SINGLE_PAGE_SECTIONS,
            )}
            elsewhere={PAGE_ELSEWHERE}
            testId="page"
          />
        </ObjectModelProvider>
      )}
      <Refusal text={refusal} attr="data-margins-refused" unchanged />
      <div
        className="flex items-center justify-end gap-2 px-3.5 py-2"
        data-staged-footer=""
      >
        <button
          type="button"
          data-action="cancel-staged"
          className="text-[12px]"
          disabled={!held}
          onClick={cancel}
        >
          {strings.t(M.cancel)}
        </button>
        <button
          type="button"
          data-action="apply-staged"
          className="rounded-[6px] border border-input px-2 py-0.5 text-[12px]"
          disabled={!held || gone || targets.length === 0}
          title={gone ? strings.t(M.targetGone) : undefined}
          onClick={() => void apply()}
        >
          {one
            ? strings.t(M.applyPage, { index: one.index })
            : strings.t(M.applyPages, { count: targets.length })}
        </button>
      </div>
    </div>
  );
}
