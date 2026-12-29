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

// Whether the publication meets its contract (editor ADR 1236), assessed
// continuously from what the document says about itself. The export's own
// readiness check (`pdfReadiness`, editor ADR 1221) answers what it already
// answers — the standard can be met, fonts and links are found, no story
// runs over — and the contract adds only what it promises beyond that: the
// trim size, the bleed, the output intent and its profile, no RGB pictures,
// the allowed font families, its resolution floor, complete data, and the
// approval. One checker, not two. PURE.

import type { ElementId } from "@paged-media/client";
import {
  elementOfItem,
  outputIntentLabel,
  PAGED_FILE_PUBLICATION_SETUP,
  pdfReadiness,
  type EngineContractCheck,
  type EngineFinding,
  type PrintOutputFacts,
  type ReadinessFix,
  outputProblems,
} from "@paged-media/shell";
import { defineMessages, t } from "@paged-media/strings";

import {
  groupsToReview,
  type PublicationContract,
  type RuleGroup,
} from "./model";

export type ContractLevel = "blocker" | "warning" | "info" | "ok";

export interface ContractCheck {
  id: string;
  level: ContractLevel;
  text: string;
  /** What fixes it: a panel, or a command and its arguments. */
  fix?: ReadinessFix;
  /** Where it stands: pages (0-based) or items. */
  pages?: number[];
  items?: ElementId[];
  /** The publication's own issues (editor ADR 1223) report this already. */
  inHealth?: boolean;
  /** An exception the reviewers recorded lets it pass. */
  excepted?: boolean;
  /** The engine's findings it words, by key: what an exception of it lets
   *  pass on every surface. None for a check only the editor makes. */
  findings?: string[];
}

/** The engine rules each check words. */
const RULES_OF_CHECK: Readonly<
  Partial<Record<string, (f: EngineFinding) => boolean>>
> = {
  "page-size": (f) => f.rule === "contract.page",
  bleed: (f) => f.rule === "contract.bleed",
  "output-intent": (f) => f.rule === "contract.outputIntent",
  rgb: (f) => f.rule === "contract.rgb",
  "fonts-allowed": (f) =>
    f.rule === "contract.fonts" && Array.isArray(f.detail?.["outside"]),
  "image-ppi": (f) =>
    f.rule === "contract.ppi" && typeof f.detail?.["ppi"] === "number",
  "export-fonts": (f) =>
    f.rule === "fonts.missing" ||
    (f.rule === "contract.fonts" && Array.isArray(f.detail?.["missing"])),
  "export-links": (f) =>
    f.rule === "links.missing" || f.rule === "links.modified",
  "export-overset": (f) => f.rule === "text.overset",
};

/** The engine's findings `check` words. */
function findingsOf(
  engine: EngineContractCheck | null,
  check: string,
): EngineFinding[] {
  const words = RULES_OF_CHECK[check];
  return words && engine && "findings" in engine
    ? engine.findings.filter(words)
    : [];
}

/** The rule group a check belongs to (the brief's 21.10); null for the
 *  checks of no one group (the approval, the engine's state). */
export function groupOfCheck(id: string): RuleGroup | null {
  switch (id) {
    case "export-standard":
    case "export-range":
    case "export-bleed":
    case "page-size":
    case "bleed":
    case "output-intent":
      return "print";
    case "image-ppi":
    case "image-ppi-unknown":
    case "rgb":
    case "export-links":
    case "export-resolution":
      return "images";
    case "export-fonts":
    case "fonts-allowed":
      return "fonts";
    case "data":
    case "data-fields":
    case "data-issues":
      return "data";
    default:
      return null;
  }
}

export type Readiness = "blocked" | "attention" | "ready" | "approved";

export interface ContractAssessment {
  readiness: Readiness;
  checks: ContractCheck[];
}

/** What the document says about itself (the export check's facts and the
 *  rest the contract reads). */
export interface ContractFacts {
  loaded: boolean;
  print: PrintOutputFacts;
  pages: ReadonlyArray<{
    sizePt: readonly [number, number];
    bleedTopPt?: number;
    bleedLeftPt?: number;
    bleedBottomPt?: number;
    bleedRightPt?: number;
  }> | null;
  fonts: ReadonlyArray<{ family: string; isMissing?: boolean }> | null;
  links: ReadonlyArray<{
    status?: string;
    belowPpi?: number;
    effectivePpi?: number | null;
    colorspace?: string | null;
    element?: ElementId | null;
  }> | null;
  oversetStories: number | null;
  /** Required template fields with no value. */
  emptyRequiredFields: number;
  /** paged.data's open issues. */
  dataIssues: number;
  documentName: string;
  /** The document changed after it was approved (in this session). */
  editedSinceApproval?: boolean;
}

export const CONTRACT_WORDS = defineMessages("app.contractCheck", {
  noDocument: "No document is open.",
  pageSize:
    "{count, plural, one {Page {pages} is not} other {Pages {pages} are not}} {w} × {h} pt.",
  pageSizeOk: "Every page is {w} × {h} pt.",
  bleed:
    "The bleed is {have} pt; the contract asks for {want} pt on every side.",
  bleedOk: "The bleed is at least {want} pt on every side.",
  intentMissing: "The contract needs an output intent and none is loaded.",
  intentWrong: "The output intent is {have}; the contract asks for {want}.",
  intentOk: "The output intent is {have}.",
  rgb: "{count, plural, one {# picture is} other {# pictures are}} RGB; the contract allows none.",
  rgbOk: "No RGB pictures.",
  fontsNotAllowed: "Fonts outside the contract: {families}.",
  fontsAllowedOk: "Every font is one the contract allows.",
  fontsMissing:
    "{count, plural, one {# font is} other {# fonts are}} missing; the contract needs every font.",
  ppi: "{count, plural, one {# picture is} other {# pictures are}} below {ppi} ppi.",
  ppiOk: "Every picture is {ppi} ppi or more.",
  ppiUnknown:
    "{count, plural, one {# picture has} other {# pictures have}} no measured resolution.",
  data: "{count, plural, one {# required field is} other {# required fields are}} empty.",
  dataIssues:
    "{count, plural, one {The data has # issue} other {The data has # issues}}.",
  dataOk: "The data is complete.",
  approved: "Approved by {by}.",
  approvedNoName: "Approved.",
  editedSince: "Approved, then edited: the approval is for an earlier state.",
  inReview: "In review.",
  inReviewBy: "In review by {reviewers}.",
  changesRequested: "Changes requested.",
  draft: "Not approved yet.",
  colorSettings: "Color settings",
  fontsPanel: "Fonts",
  linksPanel: "Links",
  documentSetup: "Document setup",
  dataPanel: "Data",
  templatePanel: "Template",
  contractPanel: "Publication contract",
  checking: "Checking the document against its contract…",
  engineFailed: "The contract could not be checked: {error}",
  rulesToReview:
    "{count, plural, one {# rule group is} other {# rule groups are}} still to review.",
  excepted: "Exception by {by}: {reason}. {text}",
});

const W = CONTRACT_WORDS;

const round2 = (n: number) => Math.round(n * 100) / 100;

/** A detail value as a list (of numbers, names). */
function list(v: unknown): unknown[] {
  return Array.isArray(v) ? v : [];
}

/** The engine's findings of `rule`, none while it has not answered. */
function engineFindings(
  engine: EngineContractCheck | null,
  rule: string,
): EngineFinding[] {
  return engine && "findings" in engine
    ? engine.findings.filter((f) => f.rule === rule)
    : [];
}

/** The contract's requirements on the document, from the engine's findings. */
function engineChecks(
  contract: PublicationContract,
  facts: ContractFacts,
  findings: readonly EngineFinding[],
): ContractCheck[] {
  const of = (rule: string) => findings.filter((f) => f.rule === rule);
  const items = (fs: readonly EngineFinding[]) =>
    fs.flatMap((f) => {
      const el = elementOfItem(f.item);
      return el ? [el] : [];
    });
  const setup: ReadinessFix = {
    label: t(W.documentSetup),
    command: PAGED_FILE_PUBLICATION_SETUP,
    args: { section: "document" },
  };
  const linksFix = { label: t(W.linksPanel), panel: "paged.links" };
  const checks: ContractCheck[] = [];
  if (contract.page) {
    const w = round2(contract.page.widthPt);
    const h = round2(contract.page.heightPt);
    const off = of("contract.page")
      .flatMap((f) => list(f.detail?.["pages"]))
      .filter((n): n is number => typeof n === "number")
      .map((n) => n - 1);
    checks.push(
      off.length
        ? {
            id: "page-size",
            level: "blocker",
            text: t(W.pageSize, {
              count: off.length,
              pages: off
                .slice(0, 6)
                .map((i) => i + 1)
                .join(", "),
              w,
              h,
            }),
            fix: setup,
            pages: off,
          }
        : { id: "page-size", level: "ok", text: t(W.pageSizeOk, { w, h }) },
    );
  }
  if (contract.bleedPt !== undefined && contract.bleedPt > 0) {
    const want = contract.bleedPt;
    const short = of("contract.bleed")[0];
    checks.push(
      short
        ? {
            id: "bleed",
            level: "blocker",
            text: t(W.bleed, {
              have: round2(Number(short.detail?.["havePt"] ?? 0)),
              want,
            }),
            fix: setup,
          }
        : { id: "bleed", level: "ok", text: t(W.bleedOk, { want }) },
    );
  }
  if (contract.outputIntent?.required || contract.outputIntent?.profile) {
    const wrong = of("contract.outputIntent")[0];
    const have = wrong?.detail?.["have"];
    const fix: ReadinessFix = {
      label: t(W.colorSettings),
      command: PAGED_FILE_PUBLICATION_SETUP,
      args: { section: "color" },
    };
    checks.push(
      !wrong
        ? {
            id: "output-intent",
            level: "ok",
            text: t(W.intentOk, { have: outputIntentLabel(facts.print) }),
          }
        : typeof have === "string"
          ? {
              id: "output-intent",
              level: "blocker",
              text: t(W.intentWrong, {
                have,
                want: String(wrong.detail?.["want"] ?? ""),
              }),
              fix,
            }
          : {
              id: "output-intent",
              level: "blocker",
              text: t(W.intentMissing),
              fix,
            },
    );
  }
  if (contract.noRgbImages) {
    const rgb = of("contract.rgb");
    checks.push(
      rgb.length
        ? {
            id: "rgb",
            level: "blocker",
            text: t(W.rgb, { count: rgb.length }),
            fix: linksFix,
            items: items(rgb),
          }
        : { id: "rgb", level: "ok", text: t(W.rgbOk) },
    );
  }
  if (contract.fonts?.allowed?.length) {
    const outside = of("contract.fonts").flatMap((f) =>
      list(f.detail?.["outside"]),
    );
    checks.push(
      outside.length
        ? {
            id: "fonts-allowed",
            level: "blocker",
            text: t(W.fontsNotAllowed, { families: outside.join(", ") }),
            fix: { label: t(W.fontsPanel), panel: "paged.fonts" },
          }
        : { id: "fonts-allowed", level: "ok", text: t(W.fontsAllowedOk) },
    );
  }
  const minPpi = contract.minImagePpi;
  if (minPpi !== undefined) {
    const ppi = of("contract.ppi");
    const low = ppi.filter((f) => typeof f.detail?.["ppi"] === "number");
    const unknown = ppi.reduce(
      (n, f) => n + Number(f.detail?.["unknown"] ?? 0),
      0,
    );
    checks.push(
      low.length
        ? {
            id: "image-ppi",
            level: "blocker",
            text: t(W.ppi, { count: low.length, ppi: minPpi }),
            fix: linksFix,
            // Below 150 ppi Publication health says so already.
            items: items(low.filter((f) => Number(f.detail?.["ppi"]) >= 150)),
          }
        : { id: "image-ppi", level: "ok", text: t(W.ppiOk, { ppi: minPpi }) },
    );
    if (unknown > 0)
      checks.push({
        id: "image-ppi-unknown",
        level: "info",
        text: t(W.ppiUnknown, { count: unknown }),
      });
  }
  return checks;
}

/** What the document is, as a proposed contract's groups show it beside
 *  what they require (the brief's 21.10: detected values apart from
 *  required ones). Null where the document does not say. */
export interface DetectedValues {
  standard: "pdfx4" | "pdf17";
  outputIntent: string | null;
  /** The first page's size, pt, and how many pages differ from it. */
  page: { widthPt: number; heightPt: number; others: number } | null;
  /** The least bleed of any page, pt. */
  bleedPt: number | null;
  /** The lowest measured resolution of a placed picture, ppi; null when
   *  none was measured. */
  lowestPpi: number | null;
  /** The engine measured every picture against the contract's floor and
   *  found none below it. */
  ppiAtFloor: boolean;
  missingLinks: number;
  rgbImages: number;
  missingFonts: number;
  emptyRequiredFields: number;
  dataIssues: number;
}

export function detectedValues(
  facts: ContractFacts,
  engine: EngineContractCheck | null = null,
): DetectedValues {
  const pages = facts.pages ?? [];
  const first = pages[0];
  const bleeds = pages.map((p) =>
    Math.min(
      p.bleedTopPt ?? 0,
      p.bleedLeftPt ?? 0,
      p.bleedBottomPt ?? 0,
      p.bleedRightPt ?? 0,
    ),
  );
  // The engine measures what a link does not record (a picture's pixels
  // against its scale on the page): its findings below the floor count.
  const ppiFindings = engineFindings(engine, "contract.ppi");
  const ppis = [
    ...(facts.links ?? []).map((l) => l.effectivePpi),
    ...ppiFindings.map((f) => f.detail?.["ppi"]),
  ].filter((n): n is number => typeof n === "number" && n > 0);
  const unmeasured = ppiFindings.reduce(
    (n, f) => n + Number(f.detail?.["unknown"] ?? 0),
    0,
  );
  return {
    standard: facts.print.standard,
    outputIntent: facts.print.outputIntent,
    page: first
      ? {
          widthPt: first.sizePt[0],
          heightPt: first.sizePt[1],
          others: pages.filter(
            (p) =>
              Math.abs(p.sizePt[0] - first.sizePt[0]) > 0.01 ||
              Math.abs(p.sizePt[1] - first.sizePt[1]) > 0.01,
          ).length,
        }
      : null,
    bleedPt: bleeds.length ? Math.min(...bleeds) : null,
    lowestPpi: ppis.length ? Math.round(Math.min(...ppis)) : null,
    ppiAtFloor:
      engine !== null &&
      "findings" in engine &&
      ppiFindings.every((f) => typeof f.detail?.["ppi"] !== "number") &&
      unmeasured === 0,
    missingLinks: (facts.links ?? []).filter((l) => l.status === "missing")
      .length,
    rgbImages: (facts.links ?? []).filter((l) =>
      /rgb/i.test(l.colorspace ?? ""),
    ).length,
    missingFonts: outputProblems({ fonts: facts.fonts }).missingFonts ?? 0,
    emptyRequiredFields: facts.emptyRequiredFields,
    dataIssues: facts.dataIssues,
  };
}

/** Assess `facts` against `contract`: blockers first. */
export function assessContract(
  contract: PublicationContract,
  facts: ContractFacts,
  engine: EngineContractCheck | null,
): ContractAssessment {
  if (!facts.loaded)
    return {
      readiness: "blocked",
      checks: [{ id: "document", level: "blocker", text: t(W.noDocument) }],
    };
  const checks: ContractCheck[] = [];
  const missingFonts = engineFindings(engine, "contract.fonts").reduce(
    (n, f) => n + list(f.detail?.["missing"]).length,
    0,
  );
  // The export's own check, on the contract's standard and the document's
  // bleed: its blockers and warnings, as it words them.
  const minPpi = contract.minImagePpi;
  for (const c of pdfReadiness(
    {
      standard: contract.standard,
      outputIntentProfile: "",
      colorPolicy: "preserveNumbers",
      pageScope: "all",
      pageFrom: "1",
      pageTo: "1",
      useDocumentBleed: true,
      bleedPt: "0",
      downsample: "off",
    },
    {
      loaded: facts.loaded,
      pageCount: facts.pages?.length ?? 0,
      currentPage: 0,
      print: facts.print,
      pages: facts.pages,
      fonts: facts.fonts,
      links: facts.links,
      oversetStories: facts.oversetStories,
      documentName: facts.documentName,
    },
  )) {
    // The contract's own resolution floor replaces the export's 150 ppi.
    if (c.id === "resolution" && minPpi !== undefined) continue;
    // Missing fonts: a blocker when the engine says the contract needs
    // every font and one is missing.
    const level =
      c.id === "fonts" && c.level === "warning" && missingFonts > 0
        ? "blocker"
        : c.level;
    checks.push({
      id: `export-${c.id}`,
      level,
      text:
        c.id === "fonts" && level === "blocker"
          ? t(W.fontsMissing, { count: missingFonts })
          : c.text,
      ...(c.fix ? { fix: c.fix } : {}),
      // Fonts, links, resolution and overset are Publication health's own.
      inHealth: c.id !== "standard" && c.id !== "range" && c.id !== "bleed",
    });
  }

  // The document's own requirements are the engine's to check (editor ADR
  // 1244): its findings, worded here; nothing below re-checks the facts.
  if (engine === null) {
    checks.push({ id: "engine", level: "info", text: t(W.checking) });
  } else if ("error" in engine) {
    checks.push({
      id: "engine",
      level: "warning",
      text: t(W.engineFailed, { error: engine.error }),
    });
  } else {
    checks.push(...engineChecks(contract, facts, engine.findings));
  }
  if (contract.dataComplete) {
    if (facts.emptyRequiredFields > 0)
      checks.push({
        id: "data-fields",
        level: "blocker",
        text: t(W.data, { count: facts.emptyRequiredFields }),
        fix: { label: t(W.templatePanel), panel: "paged.template.form" },
      });
    if (facts.dataIssues > 0)
      checks.push({
        id: "data-issues",
        level: "blocker",
        text: t(W.dataIssues, { count: facts.dataIssues }),
        fix: { label: t(W.dataPanel), panel: "paged.data" },
        inHealth: true,
      });
    if (facts.emptyRequiredFields === 0 && facts.dataIssues === 0)
      checks.push({ id: "data", level: "ok", text: t(W.dataOk) });
  }
  // An exception lets one finding pass, as it was when the reviewer
  // decided: a different finding of the same check stays open. Which it lets
  // pass is the engine's to say (engine ADR 1519); by its words, only for a
  // check the engine does not make, and for an exception recorded before
  // findings had a key (`upgradedExceptions`).
  for (const c of checks) {
    if (c.level !== "blocker" && c.level !== "warning") continue;
    const behind = findingsOf(engine, c.id);
    const keys = behind.flatMap((f) => (f.key ? [f.key] : []));
    if (keys.length) c.findings = keys;
    const passed = behind.every((f) => f.exception)
      ? behind[0]?.exception
      : undefined;
    const e =
      passed ??
      contract.exceptions?.find(
        (x) =>
          x.check === c.id &&
          x.text === c.text &&
          (x.findings === undefined || keys.length === 0),
      );
    if (!e) continue;
    c.level = "info";
    c.text = t(W.excepted, { by: e.by, reason: e.reason, text: c.text });
    c.excepted = true;
  }
  // A proposed contract is reviewed group by group before approval.
  const toReview = contract.review ? groupsToReview(contract).length : 0;
  if (toReview > 0)
    checks.push({
      id: "rules-review",
      level: "warning",
      text: t(W.rulesToReview, { count: toReview }),
      fix: { label: t(W.contractPanel), panel: "paged.publication-contract" },
    });
  const a = contract.approval;
  const approvedFresh = a.status === "approved" && !facts.editedSinceApproval;
  checks.push({
    id: "approval",
    level: approvedFresh ? "ok" : a.status === "approved" ? "warning" : "info",
    text:
      a.status === "approved"
        ? facts.editedSinceApproval
          ? t(W.editedSince)
          : a.by
            ? t(W.approved, { by: a.by })
            : t(W.approvedNoName)
        : a.status === "in-review"
          ? a.reviewers.length
            ? t(W.inReviewBy, { reviewers: a.reviewers.join(", ") })
            : t(W.inReview)
          : a.status === "changes-requested"
            ? t(W.changesRequested)
            : t(W.draft),
    fix: { label: t(W.contractPanel), panel: "paged.publication-contract" },
  });
  const rank: Record<ContractLevel, number> = {
    blocker: 0,
    warning: 1,
    info: 2,
    ok: 3,
  };
  checks.sort((x, y) => rank[x.level] - rank[y.level]);
  const readiness: Readiness = checks.some((c) => c.level === "blocker")
    ? "blocked"
    : checks.some((c) => c.level === "warning") || engine === null
      ? "attention"
      : approvedFresh
        ? "approved"
        : "ready";
  return { readiness, checks };
}
