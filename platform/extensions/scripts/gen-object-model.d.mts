// Types for gen-object-model.mjs, for the specs that import it.

/** The engine's description, `engine/core/docs/reference/object-model.json`. */
export declare const MODEL: string;
/** The vendored scripting catalog, `packages/plugin-api/src/catalog.json`. */
export declare const CATALOG: string;
/** The generated types, `packages/plugin-api/src/model.generated.ts`. */
export declare const TYPES: string;
/** The generated table, `packages/plugin-sdk/src/model-table.generated.ts`. */
export declare const TABLE: string;
/** Both files' text for the description's and the catalog's JSON text. */
export declare function generate(
  modelText: string,
  catalogText: string,
): { types: string; table: string };
