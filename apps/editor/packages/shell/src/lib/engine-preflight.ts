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

// The engine's preflight (engine ADRs 1352, 1384, 1511 and 1533), run in the
// worker: the one the command line, a script and a production run read. The
// editor words its findings from their `detail` and checks nothing itself
// (editor ADRs 1233, 1241, 1244 and 1258).

import type { CanvasClient, ElementId } from "@paged-media/client";

/** One finding of the engine's preflight. */
export interface EngineFinding {
  rule: string;
  severity: "error" | "warning" | "info";
  message: string;
  item?: string;
  /** The story it is about (overset text). */
  story?: string;
  page?: number;
  subject?: string;
  detail?: Record<string, unknown>;
  /** What an exception names it by (engine ADR 1519): its rule and what it
   *  measured, in no language. */
  key?: string;
  /** The contract's exception that lets it pass. */
  exception?: { by: string; reason: string };
}

/** What the `print` profile held the document to: its publication
 *  contract's bleed, output intent and resolution, else sheet-fed offset on
 *  coated paper (engine ADR 1511). */
export interface PrintSpec {
  outputIntent: string;
  bleedPt: number;
  safetyPt: number;
  minPpi: number;
  inkLimitPct: number;
}

/** What the engine answered: its findings, or why it could not. */
export type EngineContractCheck =
  { findings: EngineFinding[]; print?: PrintSpec } | { error: string };

/** What the `design` profile holds text to (engine ADR 1533); the engine's
 *  own values for what is left out. */
export interface DesignSpec {
  /** The smallest size allowed, pt. */
  minTextPt?: number;
  /** Only paragraphs whose style's name contains this. */
  styleContains?: string;
}

/** The engine's preflight profiles. */
export type PreflightProfile = "basic" | "contract" | "print" | "design";

/** What `paged.preflight` takes. */
export interface PreflightOptions {
  profile: PreflightProfile;
  design?: DesignSpec;
}

/** The source the worker runs: the engine's preflight with `options`. */
const checkSource = (options: PreflightOptions) =>
  `paged.preflight(${JSON.stringify(options)})`;

/** Ask the worker's engine to check the open document under a profile: its
 *  findings and the basic ones it includes. */
export async function preflightOnEngine(
  client: Pick<CanvasClient, "executeScript">,
  options: PreflightOptions = { profile: "contract" },
): Promise<EngineContractCheck> {
  const reply = await client.executeScript(checkSource(options));
  if (reply.error) return { error: reply.error };
  const raw = reply.output[0];
  try {
    const report = JSON.parse(typeof raw === "string" ? raw : "") as {
      findings?: EngineFinding[];
      print?: PrintSpec;
    };
    return {
      findings: report.findings ?? [],
      ...(report.print ? { print: report.print } : {}),
    };
  } catch {
    return { error: "the engine answered no preflight report" };
  }
}

const ITEM_KINDS = new Set([
  "textFrame",
  "rectangle",
  "oval",
  "polygon",
  "graphicLine",
  "group",
]);

/** A finding's item (`rectangle:u12`) as the editor names it, if it can. */
export function elementOfItem(item: string | undefined): ElementId | null {
  if (!item) return null;
  const at = item.indexOf(":");
  const kind = item.slice(0, at);
  return at > 0 && ITEM_KINDS.has(kind)
    ? ({ kind, id: item.slice(at + 1) } as ElementId)
    : null;
}
