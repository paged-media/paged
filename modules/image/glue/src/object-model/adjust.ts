// An adjustment layer's parameters as object-model paths, read from and
// written to the block the engine stores (`AdjustParams::to_wire`).
//
// Nothing here is a hand list: the rows come from
// `generated/image-schema.json`, which image-engine/tests/it/object_schema.rs
// emits from the kernels' `ParamsLayout` and the wire layout, and checks
// against both (every kernel field bound or internal, every wire slot
// covered once and live). Regenerate it there.

import type { PropertySchema, ValueType } from "@paged-media/plugin-api";

import generated from "./generated/image-schema.json";

export interface AdjustRow {
  path: string;
  kernel: string | null;
  field: string | null;
  component?: number;
  offset: number;
  type: "number" | "bool" | "lut";
  default: number | boolean | null;
  /** `lut`: how many 256-entry tables, and the slot that gates them. */
  tables?: number;
  gate?: number;
  /** A value the engine keeps only while this slot is 1. */
  gatedBy?: number;
}

export const IMAGE_SCHEMA = generated as {
  generatedBy: string;
  wireLength: number;
  kernels: string[];
  blendModes: string[];
  adjust: AdjustRow[];
};

export const ADJUST_ROWS: readonly AdjustRow[] = IMAGE_SCHEMA.adjust;

const LUT_TABLE: ValueType = {
  kind: "list",
  of: { kind: "number", integer: true },
  maxItems: 256,
};

/** The schema rows (ADR 132 shape) for the `adjustment` kind. */
export function adjustSchemaRows(): PropertySchema[] {
  return ADJUST_ROWS.map((r): PropertySchema => {
    const gate =
      r.gatedBy !== undefined
        ? ADJUST_ROWS.find((g) => g.offset === r.gatedBy)?.path
        : undefined;
    const source = r.kernel
      ? `kernel ${r.kernel}${r.field ? `.${r.field}${r.component !== undefined ? `[${r.component}]` : ""}` : " (stage gate)"}`
      : "the CPU curves pass";
    if (r.type === "lut") {
      return {
        path: r.path,
        type:
          r.tables === 1
            ? LUT_TABLE
            : { kind: "list", of: LUT_TABLE, maxItems: r.tables },
        nullable: true,
        default: null,
        summary: `${r.tables === 1 ? "A 256-entry tone table" : `${r.tables} tone tables (red, green, blue)`}; null = off. From ${source}.`,
      };
    }
    return {
      path: r.path,
      type: r.type === "bool" ? { kind: "bool" } : { kind: "number" },
      default: r.default,
      summary: `From ${source}${gate ? `; takes effect while ${gate} is true` : ""}.`,
    };
  });
}
