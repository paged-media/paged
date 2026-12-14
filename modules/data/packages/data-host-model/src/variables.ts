// Pure translators for the §9.8 visibility lane and the §9.9 data-set apply
// (the Illustrator "Variables / data sets" feature set). ZERO binding/data-set
// semantics live here (CLAUDE.md hard rule): the Rust engine has ALREADY decided
// every shown/hidden verdict, captured value and applicability note.
//
// A data set's rows are written by the engine's one data set writer
// (`paged_merge::data_set`, PM-0023 D9): every variable in ONE batch, one undo
// step however many variables move. The types of the handover live here.

import type { ElementId } from "@paged-media/plugin-api";

import type { LoweredProperty } from "./property";

// ── §9.8 — the visibility variable ──────────────────────────────────────────

/** The element kinds a visibility variable can address. `setElementProperty`
 *  carries a typed `ElementId`, so the bundle must know the bound element's
 *  KIND — it reads it from the live scene tree (`host.document.tree()`) or from
 *  the selection that created the binding. There is no "id only" form of the op
 *  and inventing one here would be a lie about the wire. */
export type VisibilityTargetKind =
  "textFrame" | "rectangle" | "oval" | "polygon" | "graphicLine" | "group";

/** Address a raw Self id as a typed `ElementId` of a known kind. */
export function visibilityTarget(
  kind: VisibilityTargetKind,
  id: string,
): ElementId {
  return { kind, id } as ElementId;
}

// ── §9.9 — applying a data set ──────────────────────────────────────────────

/** One planned write from the engine's `apply_data_set` (mirrors the Rust
 *  `DataSetApply`). `applicable: false` rows carry the reason and are NEVER
 *  turned into a mutation — an honest skip beats a fabricated write. */
export interface DataSetApply {
  variable: string;
  kind: "text" | "image" | "visibility" | "graphData" | "property";
  text?: string;
  href?: string;
  visible?: boolean;
  /** The captured property write (`property` rows, ADR 558). */
  property?: LoweredProperty;
  applicable: boolean;
  note?: string;
}

/** Where each applicable variable's value has to land in the document. The
 *  engine knows WHAT to write; only the host knows WHERE, so the bundle resolves
 *  these addresses (placeholder offsets from `placeholders()`, element ids from
 *  the scene tree) and hands them in. Keyed by variable name (= binding id). */
export interface DataSetTargets {
  /** `variable → {storyId, offset}` of its placeholder field (text variables),
   *  or, from protocol 71, its custom text variable (`variable` = its `Self`). */
  fields?: Record<
    string,
    { storyId: string; offset: number; variable?: string }
  >;
  /** `variable → the bound rectangle's raw Self id` (image variables). */
  frames?: Record<string, string>;
  /** `variable → the bound element` (visibility variables). */
  elements?: Record<string, ElementId>;
  /** The IDML fitting to apply on an image swap (default `Proportionally`). */
  fit?: string;
}
