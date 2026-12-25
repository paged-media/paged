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

// The print check (editor ADR 1258): the open document held to what a
// printer asks for by the engine's `print` profile (engine ADR 1511), the
// one `paged preflight --profile print` runs. It reads the document as it
// is drawn and exports nothing. It separates every page into its inks, so
// it runs when asked, and an edit marks its answer as earlier.

import { useState, useSyncExternalStore } from "react";

import {
  CHECK,
  CockpitBtn,
  CockpitSection,
  createValueStore,
  documentScoped,
  useCanvasClient,
  useScoped,
  type CheckFinding,
} from "@paged-media/shell";
import { onDocumentChange } from "@paged-media/client";
import { defineMessages, useStrings } from "@paged-media/strings";

import {
  elementOfItem,
  preflightOnEngine,
  type EngineContractCheck,
  type EngineFinding,
} from "../../contract/engine-check";
import { FindingGroup } from "./finding-group";
import { useRevealFinding } from "./job-check";
import { useObjectNames } from "./object-names";

const M = defineMessages("app.printCheck", {
  title: "Print check",
  hint:
    "Checks the document against its publication contract; what that leaves " +
    "open is held to sheet-fed offset on coated paper (PSO Coated v3).",
  against:
    "Checked against {profile}: {bleed} mm bleed, {safety} mm safety margin, " +
    "{ppi} ppi, {ink} % ink.",
  run: "Check for print",
  ready: "Nothing stands in the way of printing.",
  earlier: "The document changed since this check.",
  failed: "The check failed: {reason}",
  source: "Print check",
  errors: "Errors",
  warnings: "Warnings",
  notes: "Not measured or for information",
  intentNone: "No output intent is loaded; {want} is needed.",
  intentOther: "The output intent is {have}, not {want}.",
  bleed: "The bleed is {have} mm; {want} mm is needed on every side.",
  bleedArt: "Art stops at the trim and does not fill the bleed: {sides}.",
  top: "top",
  left: "left",
  bottom: "bottom",
  right: "right",
  textNear: "Text is {mm} mm from the trim; {want} mm is needed.",
  pictureNear: "A picture ends {mm} mm from the trim; {want} mm is needed.",
  textCut: "Text is cut by the trim.",
  ppi: "{name} has {ppi} ppi; {min} ppi is needed.",
  ppiUnknown:
    "{count, plural, one {# picture has} other {# pictures have}} no measured resolution.",
  ink: "{area} % of the page holds more than {limit} % ink, {max} % at most.",
  inkUnseen:
    "{count, plural, one {On # page} other {On # pages}} the ink of pictures, gradients and RGB colors is not measured.",
  line: "{count, plural, one {A line is {width} pt wide} other {# objects have lines down to {width} pt wide}}; {min} pt is the least that prints.",
  spot: "The spot color {name} makes a plate of its own.",
  rgb: "{count, plural, one {# RGB picture is} other {# RGB pictures are}} converted to the output intent.",
  overprintWhite:
    "{count, plural, one {# white object overprints and vanishes} other {# white objects overprint and vanish}} in print.",
  fontEmbedding:
    "The license of {font} ({styles}) forbids embedding it in a PDF.",
});

type Strings = ReturnType<typeof useStrings>;

const mm = (pt: unknown) =>
  Math.round(((Number(pt ?? 0) * 25.4) / 72) * 100) / 100;
const oneDecimal = (n: unknown) => Math.round(Number(n ?? 0) * 10) / 10;
const count = (list: unknown) => (Array.isArray(list) ? list.length : 0);

/** A print finding in the editor's words, from its values; the engine's
 *  own message for a rule the editor does not know. */
export function printWords(strings: Strings, f: EngineFinding): string {
  const d = f.detail ?? {};
  switch (f.rule) {
    case "print.outputIntent":
      return d["have"]
        ? strings.t(M.intentOther, {
            have: String(d["have"]),
            want: String(d["want"] ?? ""),
          })
        : strings.t(M.intentNone, { want: String(d["want"] ?? "") });
    case "print.bleed":
      return strings.t(M.bleed, {
        have: mm(d["havePt"]),
        want: mm(d["wantPt"]),
      });
    case "print.bleedArt": {
      const names: Record<string, string> = {
        top: strings.t(M.top),
        left: strings.t(M.left),
        bottom: strings.t(M.bottom),
        right: strings.t(M.right),
      };
      const sides = (Array.isArray(d["sides"]) ? d["sides"] : [])
        .map((s) => names[String(s)] ?? String(s))
        .join(", ");
      return strings.t(M.bleedArt, { sides });
    }
    case "print.safety": {
      if (Number(d["distancePt"]) < 0) return strings.t(M.textCut);
      const values = { mm: mm(d["distancePt"]), want: mm(d["safetyPt"]) };
      return d["text"]
        ? strings.t(M.textNear, values)
        : strings.t(M.pictureNear, values);
    }
    case "print.ppi":
      return d["ppi"] === undefined
        ? strings.t(M.ppiUnknown, { count: Number(d["unknown"] ?? 0) })
        : strings.t(M.ppi, {
            name: (f.subject ?? "").split("/").pop() ?? "",
            ppi: Number(d["ppi"]),
            min: Number(d["min"] ?? 0),
          });
    case "print.inkLimit":
      return d["areaPct"] === undefined
        ? strings.t(M.inkUnseen, { count: count(d["pages"]) })
        : strings.t(M.ink, {
            area: oneDecimal(d["areaPct"]),
            max: Math.round(Number(d["maxPct"] ?? 0)),
            limit: Number(d["limitPct"] ?? 0),
          });
    case "print.lines":
      return strings.t(M.line, {
        count: Number(d["count"] ?? 1),
        width: Math.round(Number(d["widthPt"] ?? 0) * 1000) / 1000,
        min: Number(d["minPt"] ?? 0),
      });
    case "print.spots":
      return strings.t(M.spot, { name: f.subject ?? "" });
    case "print.rgb":
      return strings.t(M.rgb, { count: count(d["pictures"]) });
    case "print.overprintWhite":
      return strings.t(M.overprintWhite, { count: Number(d["count"] ?? 0) });
    case "print.fontEmbedding":
      return strings.t(M.fontEmbedding, {
        font: String(d["family"] ?? f.subject ?? ""),
        styles: (Array.isArray(d["styles"]) ? d["styles"] : []).join(", "),
      });
    default:
      return f.message;
  }
}

interface Answer {
  readonly check: EngineContractCheck;
  /** The document's revision when it was asked. */
  readonly revision: number | null;
}

/** The last answer, kept with the document. */
const ANSWER = documentScoped("printCheck", () =>
  createValueStore<Answer | null>(null),
);

/** The last check's errors and warnings in the editor's words, whether it
 *  answered at all, and whether the document changed since: what Publication
 *  health and Output readiness list. */
export function usePrintFindings(): {
  answered: boolean;
  findings: readonly CheckFinding[];
  recheck: boolean;
} {
  const strings = useStrings();
  const client = useCanvasClient();
  const store = useScoped(ANSWER);
  const answer = useSyncExternalStore(store.subscribe, store.get, store.get);
  const revision = useSyncExternalStore(
    (changed) => onDocumentChange(client, changed),
    () => client.documentRevision?.revision ?? null,
  );
  return {
    answered: answer != null && "findings" in answer.check,
    findings: answer
      ? worded(strings, answer.check).filter((f) => f.severity !== "info")
      : [],
    recheck: answer !== null && answer.revision !== revision,
  };
}

function worded(
  strings: Strings,
  check: EngineContractCheck | undefined,
): CheckFinding[] {
  if (!check || "error" in check) return [];
  return check.findings
    .filter((f) => f.rule.startsWith("print."))
    .map((f) => ({
      code: f.rule,
      severity: f.severity,
      message: printWords(strings, f),
      pageIndex: f.page === undefined ? null : f.page - 1,
      item: elementOfItem(f.item),
    }));
}

export function PrintCheck({ loaded }: { loaded: boolean }) {
  const strings = useStrings();
  const client = useCanvasClient();
  const store = useScoped(ANSWER);
  const answer = useSyncExternalStore(store.subscribe, store.get, store.get);
  const revision = useSyncExternalStore(
    (changed) => onDocumentChange(client, changed),
    () => client.documentRevision?.revision ?? null,
  );
  const reveal = useRevealFinding();
  const [running, setRunning] = useState(false);
  const [cursor, setCursor] = useState(-1);
  const check = answer?.check;
  const spec = check && "findings" in check ? check.print : undefined;
  const findings = worded(strings, check);
  const names = useObjectNames(findings.map((f) => f.item));
  const run = async () => {
    setRunning(true);
    setCursor(-1);
    const asked = client.documentRevision?.revision ?? null;
    const next = await preflightOnEngine(client, "print").catch(
      (e: unknown) => ({ error: String(e) }),
    );
    store.set({ check: next, revision: asked });
    setRunning(false);
  };
  const open = (index: number) => {
    const f = findings[index];
    if (!f) return;
    setCursor(index);
    reveal(f);
  };
  const group = (
    severity: CheckFinding["severity"],
    label: string,
    tone: string,
  ) => {
    const list = findings.filter((f) => f.severity === severity);
    return list.length === 0 ? null : (
      <FindingGroup
        groupKey={`print-${severity}`}
        label={label}
        tone={tone}
        findings={list}
        all={findings}
        names={names}
        cursor={cursor}
        onOpen={open}
        source={strings.t(M.source)}
      />
    );
  };
  return (
    <CockpitSection title={strings.t(M.title)}>
      <div
        data-print-check={answer ? "answered" : "unchecked"}
        style={{ display: "flex", flexDirection: "column", gap: 6 }}
      >
        <div>
          <CockpitBtn
            sm
            disabled={!loaded || running}
            testId="run-print-check"
            onClick={() => void run()}
          >
            {running ? strings.t(CHECK.checking) : strings.t(M.run)}
          </CockpitBtn>
        </div>
        <span className="pg-ui-xs" data-print-check-spec="">
          {spec
            ? strings.t(M.against, {
                profile: spec.outputIntent,
                bleed: mm(spec.bleedPt),
                safety: mm(spec.safetyPt),
                ppi: Math.round(spec.minPpi),
                ink: Math.round(spec.inkLimitPct),
              })
            : strings.t(M.hint)}
        </span>
        {answer && answer.revision !== revision && (
          <span
            className="pg-ui-xs"
            data-print-check-earlier=""
            style={{ color: "var(--pg-warning-fg)" }}
          >
            {strings.t(M.earlier)}
          </span>
        )}
        {check && "error" in check && (
          <span
            className="pg-ui-xs"
            data-print-check-failed=""
            style={{ color: "var(--status-error)" }}
          >
            {strings.t(M.failed, { reason: check.error })}
          </span>
        )}
        {check &&
          "findings" in check &&
          findings.every((f) => f.severity === "info") && (
            <span className="pg-ui-xs" data-print-check-ready="">
              {strings.t(M.ready)}
            </span>
          )}
        {group("error", strings.t(M.errors), "var(--status-error)")}
        {group("warning", strings.t(M.warnings), "var(--status-review)")}
        {group("info", strings.t(M.notes), "var(--pg-text-secondary)")}
      </div>
    </CockpitSection>
  );
}
