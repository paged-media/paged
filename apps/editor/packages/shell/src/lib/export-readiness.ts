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

// The PDF export's readiness check and preview facts (editor ADR 1221,
// "Guided export"; the interaction specification's UXI-FIL-004; the UX
// strategy's §6.6). PURE: from the options the user chose and what the
// document says about itself — its meta (the print-output facts, ADR 266),
// its pages, fonts and links collections and its stats — before anything
// is sent to the engine.
//
//   · A BLOCKER refuses the export with its reason: no document, PDF/X-4
//     without an output intent profile (ADR 238: an impossible standard is
//     never written as if it were met), a page range outside the document,
//     a custom bleed that is no length.
//   · A WARNING is said and the export may go ahead: missing fonts (a
//     substitute is embedded), missing links, pictures too coarse to print,
//     overset text. Each names the panel that fixes it.
//   · The FACTS are what the file will be: pages, page size, bleed, colour
//     (standard, output intent, colour policy), fonts, transparency and
//     images — each worded as the exporter does it (`paged-export-pdf`:
//     fonts are embedded as subsets, transparency stays live, placed
//     images pass through unless downsampled).

import { defineMessages, t } from "@paged-media/strings";

import { PAGED_FILE_PUBLICATION_SETUP } from "../state/commands/new-document";

import type {
  ExportPdfWireOptions,
  FontSummary,
  LinkSummary,
} from "@paged-media/client";
import { LOW_PPI } from "@paged-media/helpers";

import {
  isPdfX,
  outputIntentLabel,
  printStandardLabel,
  type PdfStandard,
  type PrintOutputFacts,
} from "./print-output";

/** Which pages an export writes. */
export type PdfPageScope = "all" | "current" | "range";

/** The options of a PDF export that the check reads. */
export interface PdfExportPlan {
  standard: PdfStandard;
  /** A registered profile's name; "" = the document's working space. */
  outputIntentProfile: string;
  colorPolicy: "preserveNumbers" | "convertToDestination" | "convertToSrgb";
  pageScope: PdfPageScope;
  /** 1-based, as typed. */
  pageFrom: string;
  pageTo: string;
  useDocumentBleed: boolean;
  /** Custom bleed in points, as typed: one length, or four (top, inside,
   *  bottom, outside). */
  bleedPt: string;
  /** The resolution finer pictures are resampled to, in ppi, or "off". */
  downsample: string;
  /** What a preset sets beyond these. */
  more?: Partial<ExportPdfWireOptions>;
}

/** One page as the pages collection reports it. */
export interface PdfPageFacts {
  sizePt: readonly [number, number];
  /** Its printed label ("iv", "F–1"): what a page range names first. */
  label?: string | null;
  bleedTopPt?: number;
  bleedLeftPt?: number;
  bleedBottomPt?: number;
  bleedRightPt?: number;
}

/** What the document says about itself. */
export interface PdfDocumentFacts {
  loaded: boolean;
  pageCount: number;
  /** The page in view, 0-based. */
  currentPage: number;
  print: PrintOutputFacts;
  pages: readonly PdfPageFacts[] | null;
  fonts: ReadonlyArray<{ family: string; isMissing?: boolean }> | null;
  links: ReadonlyArray<{
    status?: string | null;
    belowPpi?: number | null;
  }> | null;
  oversetStories: number | null;
  /** Whether any text is set. The engine lists only the families the text
   *  names: text without one is set in the default font, which the list
   *  leaves out. Null or absent: not known. */
  hasText?: boolean | null;
  documentName: string;
  /** The profiles the engine holds, by name; absent: not known. */
  profiles?: readonly string[] | null;
}

export type ReadinessLevel = "blocker" | "warning" | "ok";

/** One line of the check. */
export interface ReadinessCheck {
  id: string;
  level: ReadinessLevel;
  text: string;
  /** What fixes it. */
  fix?: ReadinessFix;
}

/** What fixes a check: a panel (its `paged.panel.show.<id>` command), or
 *  a command and its arguments (Publication setup at a section). */
export type ReadinessFix =
  | { label: string; panel: string }
  | { label: string; command: string; args?: unknown };

/** The command a fix runs, with its arguments, and the id it goes by. */
export function fixCommandOf(fix: ReadinessFix): {
  id: string;
  command: string;
  args?: unknown;
} {
  return "panel" in fix
    ? { id: fix.panel, command: `paged.panel.show.${fix.panel}` }
    : { id: fix.command, command: fix.command, args: fix.args };
}

/** One fact of the preview. */
export interface PreviewFact {
  id: string;
  label: string;
  value: string;
}

/** How many fonts, linked files and pictures the engine found missing or
 *  too coarse to print; null for a list that has not arrived. */
export function outputProblems(doc: {
  fonts?: readonly Pick<FontSummary, "isMissing">[] | null;
  links?: readonly Pick<LinkSummary, "status" | "belowPpi">[] | null;
}): {
  missingFonts: number | null;
  missingLinks: number | null;
  lowRes: number | null;
} {
  const count = <T>(
    list: readonly T[] | null | undefined,
    is: (item: T) => boolean,
  ) => (list ? list.filter(is).length : null);
  return {
    missingFonts: count(doc.fonts, (f) => f.isMissing === true),
    missingLinks: count(doc.links, (l) => l.status === "missing"),
    lowRes: count(doc.links, (l) => l.belowPpi != null),
  };
}

const M = defineMessages("shell.exportReadiness", {
  noDocument: "No document is open.",
  xNeedsProfile:
    "{standard} needs an output intent profile and this document has none: load one in Color settings, or export PDF 1.7.",
  profileNotLoaded:
    "The output intent profile {profile} is not loaded: load it in Color settings, or choose another.",
  xReady: "{standard} embeds {profile} as its output intent.",
  plainReady: "{standard} needs no output intent.",
  rangeInvalid: "The page range must lie within pages 1 to {count}.",
  bleedInvalid:
    "The custom bleed must be a length of 0 pt or more, or four: top, inside, bottom, outside.",
  fontsMissing:
    "{count, plural, one {# font is missing: text set in it is} other {# fonts are missing: text set in them is}} embedded in a substitute font.",
  linksMissing:
    "{count, plural, one {# linked picture is missing: the PDF shows what the canvas shows for it} other {# linked pictures are missing: the PDF shows what the canvas shows for them}}.",
  lowRes:
    "{count, plural, one {# picture is} other {# pictures are}} below {ppi} ppi at the placed size.",
  overset:
    "{count, plural, one {# story has} other {# stories have}} overset text: text that does not fit is not in the PDF.",
  fontsOk: "Every font is available.",
  linksOk: "Every linked picture is found.",
  colorSettings: "Color settings",
  fontsPanel: "Fonts",
  linksPanel: "Links",
  storiesPanel: "Stories",
  pages: "Pages",
  pagesAll: "{count, plural, one {# page} other {all # pages}}",
  pageOne: "page {from}",
  pagesSpan: "{count} pages, {from} to {to}",
  pagesInvalid: "No valid range",
  size: "Page size",
  sizeOne: "{w} × {h} pt ({wmm} × {hmm} mm)",
  sizeMixed: "{count} page sizes",
  bleed: "Bleed",
  bleedNone: "None",
  bleedEven: "{pt} pt on every side",
  bleedSides: "{top} / {left} / {bottom} / {right} pt",
  color: "Color",
  colorX: "{standard} · output intent {profile} · {policy}",
  colorPlain: "{standard} · no output intent · {policy}",
  preserve: "color numbers kept",
  convert: "converted to the output intent",
  convertSrgb: "converted to sRGB",
  fonts: "Fonts",
  fontsEmbedded:
    "{count, plural, one {# family} other {# families}} embedded as subsets",
  fontsEmbeddedMissing:
    "{count, plural, one {# family} other {# families}} embedded as subsets · {missing} substituted",
  fontsNone: "None, there is no text",
  fontsUnknown: "Listed once the document's fonts are read",
  transparency: "Transparency",
  transparencyLive: "Kept live, not flattened",
  transparencyFlat: "Flattened: {standard} allows none",
  images: "Images",
  imagesPass: "Placed images pass through unchanged",
  imagesDown: "Downsampled to {ppi} ppi where finer",
  imagesAbove: "Downsampled to {ppi} ppi above {above}",
  imagesJpeg: "{how} · JPEG quality {quality}",
  destination: "Destination",
  download: "Download: {file}",
});

/** The pages the plan writes, 0-based and inclusive; null when its range
 *  names no page of the document. A bound names a page by its printed
 *  label first ("F–1", a section's folio: Direct Layout 18.15), else by
 *  its position ("6", or "+6" whatever it is labelled), as Go to page
 *  reads it. */
export function pageSpan(
  plan: Pick<PdfExportPlan, "pageScope" | "pageFrom" | "pageTo">,
  pageCount: number,
  currentPage: number,
  pages?: readonly Pick<PdfPageFacts, "label">[] | null,
): { from: number; to: number } | null {
  if (pageCount <= 0) return null;
  if (plan.pageScope === "all") return { from: 0, to: pageCount - 1 };
  if (plan.pageScope === "current") {
    const at = Math.min(Math.max(currentPage, 0), pageCount - 1);
    return { from: at, to: at };
  }
  const from = pageNamed(plan.pageFrom, pageCount, pages);
  const to = pageNamed(plan.pageTo, pageCount, pages);
  if (from === null || to === null || to < from) return null;
  return { from, to };
}

/** The 0-based page a range bound names; null for none. */
function pageNamed(
  text: string,
  pageCount: number,
  pages: readonly Pick<PdfPageFacts, "label">[] | null | undefined,
): number | null {
  const bound = text.trim();
  if (bound === "") return null;
  const labelled = pages ? pages.findIndex((p) => p.label === bound) : -1;
  if (labelled >= 0 && labelled < pageCount) return labelled;
  const n = Number(bound.startsWith("+") ? bound.slice(1) : bound);
  if (!Number.isInteger(n) || n < 1 || n > pageCount) return null;
  return n - 1;
}

/** The custom bleed in points (top, inside, bottom, outside): one length
 *  typed is every side's. Null when it is no length. */
export function customBleedPt(
  plan: Pick<PdfExportPlan, "bleedPt">,
): [number, number, number, number] | null {
  const typed = plan.bleedPt.trim();
  if (typed === "") return null;
  const sides = typed.split(/\s+/).map(Number);
  if (!sides.every((n) => Number.isFinite(n) && n >= 0)) return null;
  const [top, inside = top, bottom = top, outside = top] = sides;
  return sides.length === 1 || sides.length === 4
    ? [top!, inside!, bottom!, outside!]
    : null;
}

/** Whether the standard the plan asks for can be met. */
export function standardBlocked(
  plan: Pick<PdfExportPlan, "standard" | "outputIntentProfile">,
  print: PrintOutputFacts,
): boolean {
  return (
    isPdfX(plan.standard) &&
    plan.outputIntentProfile === "" &&
    !print.intentActive
  );
}

/** The check, blockers first. */
export function pdfReadiness(
  plan: PdfExportPlan,
  doc: PdfDocumentFacts,
): ReadinessCheck[] {
  if (!doc.loaded)
    return [{ id: "document", level: "blocker", text: t(M.noDocument) }];
  const out: ReadinessCheck[] = [];
  const standard = printStandardLabel(plan.standard, plan.more?.pdfVersion);
  const profile = plan.outputIntentProfile;
  const colorSettings: ReadinessFix = {
    label: t(M.colorSettings),
    command: PAGED_FILE_PUBLICATION_SETUP,
    args: { section: "color" },
  };
  if (standardBlocked(plan, doc.print)) {
    out.push({
      id: "standard",
      level: "blocker",
      text: t(M.xNeedsProfile, { standard }),
      fix: colorSettings,
    });
  } else if (
    profile !== "" &&
    doc.profiles &&
    !doc.profiles.includes(profile)
  ) {
    out.push({
      id: "profile",
      level: "blocker",
      text: t(M.profileNotLoaded, { profile }),
      fix: colorSettings,
    });
  } else {
    out.push({
      id: "standard",
      level: "ok",
      text: isPdfX(plan.standard)
        ? t(M.xReady, {
            standard,
            profile: profile || outputIntentLabel(doc.print),
          })
        : t(M.plainReady, { standard }),
    });
  }
  if (!pageSpan(plan, doc.pageCount, doc.currentPage, doc.pages))
    out.push({
      id: "range",
      level: "blocker",
      text: t(M.rangeInvalid, { count: doc.pageCount }),
    });
  if (!plan.useDocumentBleed && customBleedPt(plan) === null)
    out.push({ id: "bleed", level: "blocker", text: t(M.bleedInvalid) });

  const problems = outputProblems(doc);
  const missingFonts = problems.missingFonts ?? 0;
  if (missingFonts > 0)
    out.push({
      id: "fonts",
      level: "warning",
      text: t(M.fontsMissing, { count: missingFonts }),
      fix: { label: t(M.fontsPanel), panel: "paged.fonts" },
    });
  else if (doc.fonts)
    out.push({ id: "fonts", level: "ok", text: t(M.fontsOk) });

  const links = doc.links ?? [];
  const missingLinks = problems.missingLinks ?? 0;
  if (missingLinks > 0)
    out.push({
      id: "links",
      level: "warning",
      text: t(M.linksMissing, { count: missingLinks }),
      fix: { label: t(M.linksPanel), panel: "paged.links" },
    });
  else if (doc.links && links.length > 0)
    out.push({ id: "links", level: "ok", text: t(M.linksOk) });
  const lowRes = problems.lowRes ?? 0;
  if (lowRes > 0)
    out.push({
      id: "resolution",
      level: "warning",
      text: t(M.lowRes, { count: lowRes, ppi: LOW_PPI }),
      fix: { label: t(M.linksPanel), panel: "paged.links" },
    });
  if ((doc.oversetStories ?? 0) > 0)
    out.push({
      id: "overset",
      level: "warning",
      text: t(M.overset, { count: doc.oversetStories ?? 0 }),
      fix: { label: t(M.storiesPanel), panel: "paged.stories" },
    });
  const rank = { blocker: 0, warning: 1, ok: 2 } as const;
  return out.sort((a, b) => rank[a.level] - rank[b.level]);
}

/** Whether the check lets the export start (no blocker). */
export function exportAllowed(checks: readonly ReadinessCheck[]): boolean {
  return !checks.some((c) => c.level === "blocker");
}

const round = (n: number, digits = 1) => {
  const f = 10 ** digits;
  return String(Math.round(n * f) / f);
};
const MM_PER_PT = 25.4 / 72;

/** What becomes of the placed pictures. */
function imagesFact(plan: PdfExportPlan): string {
  const { downsampleAbovePpi: above, jpegQuality } = plan.more ?? {};
  const ppi = Number(plan.downsample);
  const how =
    plan.downsample === "off"
      ? t(M.imagesPass)
      : above
        ? t(M.imagesAbove, { ppi, above })
        : t(M.imagesDown, { ppi });
  return jpegQuality ? t(M.imagesJpeg, { how, quality: jpegQuality }) : how;
}

/** What the file will be. */
export function pdfPreviewFacts(
  plan: PdfExportPlan,
  doc: PdfDocumentFacts,
): PreviewFact[] {
  const span = pageSpan(plan, doc.pageCount, doc.currentPage, doc.pages);
  const facts: PreviewFact[] = [];
  facts.push({
    id: "pages",
    label: t(M.pages),
    value: !span
      ? t(M.pagesInvalid)
      : plan.pageScope === "all"
        ? t(M.pagesAll, { count: doc.pageCount })
        : span.from === span.to
          ? t(M.pageOne, { from: span.from + 1 })
          : t(M.pagesSpan, {
              count: span.to - span.from + 1,
              from: span.from + 1,
              to: span.to + 1,
            }),
  });
  const pages =
    span && doc.pages ? doc.pages.slice(span.from, span.to + 1) : [];
  if (pages.length > 0) {
    const sizes = new Set(
      pages.map((p) => `${round(p.sizePt[0], 2)}x${round(p.sizePt[1], 2)}`),
    );
    const [w, h] = pages[0]!.sizePt;
    facts.push({
      id: "size",
      label: t(M.size),
      value:
        sizes.size > 1
          ? t(M.sizeMixed, { count: sizes.size })
          : t(M.sizeOne, {
              w: round(w),
              h: round(h),
              wmm: round(w * MM_PER_PT),
              hmm: round(h * MM_PER_PT),
            }),
    });
  }
  const first = pages[0];
  const sides = plan.useDocumentBleed
    ? [
        first?.bleedTopPt ?? 0,
        first?.bleedLeftPt ?? 0,
        first?.bleedBottomPt ?? 0,
        first?.bleedRightPt ?? 0,
      ]
    : customBleedPt(plan);
  const bleed = !sides
    ? "—"
    : sides.every((s) => s === 0)
      ? t(M.bleedNone)
      : sides.every((s) => s === sides[0])
        ? t(M.bleedEven, { pt: round(sides[0]!) })
        : t(M.bleedSides, {
            top: round(sides[0]!),
            left: round(sides[1]!),
            bottom: round(sides[2]!),
            right: round(sides[3]!),
          });
  facts.push({ id: "bleed", label: t(M.bleed), value: bleed });
  const standard = printStandardLabel(plan.standard, plan.more?.pdfVersion);
  const policy = t(
    plan.colorPolicy === "preserveNumbers"
      ? M.preserve
      : plan.colorPolicy === "convertToSrgb"
        ? M.convertSrgb
        : M.convert,
  );
  facts.push({
    id: "color",
    label: t(M.color),
    value: isPdfX(plan.standard)
      ? t(M.colorX, {
          standard,
          profile: plan.outputIntentProfile || outputIntentLabel(doc.print),
          policy,
        })
      : t(M.colorPlain, { standard, policy }),
  });
  const fonts = doc.fonts;
  const missing = (fonts ?? []).filter((f) => f.isMissing).length;
  facts.push({
    id: "fonts",
    label: t(M.fonts),
    value:
      !fonts || (fonts.length === 0 && doc.hasText == null)
        ? t(M.fontsUnknown)
        : fonts.length === 0
          ? doc.hasText
            ? t(M.fontsEmbedded, { count: 1 })
            : t(M.fontsNone)
          : missing > 0
            ? t(M.fontsEmbeddedMissing, { count: fonts.length, missing })
            : t(M.fontsEmbedded, { count: fonts.length }),
  });
  facts.push({
    id: "transparency",
    label: t(M.transparency),
    value:
      plan.standard === "pdfx1a" || plan.standard === "pdfx3"
        ? t(M.transparencyFlat, { standard })
        : t(M.transparencyLive),
  });
  facts.push({ id: "images", label: t(M.images), value: imagesFact(plan) });
  facts.push({
    id: "destination",
    label: t(M.destination),
    value: t(M.download, { file: `${doc.documentName || "document"}.pdf` }),
  });
  return facts;
}
