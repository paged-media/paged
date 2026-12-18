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

// The panel schema's types under the shell's own names (`Shell…`), as the
// package root exports them: a module of their own keeps the root barrel
// within its size.

export type {
  PanelSchema as ShellPanelSchema,
  PanelSchemaSection as ShellPanelSchemaSection,
  PanelSchemaRow as ShellPanelSchemaRow,
  SchemaGate as ShellSchemaGate,
  BindingsSurface as ShellBindingsSurface,
  SchemaPanelRendererProps as ShellSchemaPanelRendererProps,
  // B-01/G3 (schema v1.1, additive) — the list widget + applyEntity
  // vocabulary.
  WidgetCollectionBinding as ShellWidgetCollectionBinding,
  SchemaRowAction as ShellSchemaRowAction,
  SchemaListAction as ShellSchemaListAction,
  SchemaListSpec as ShellSchemaListSpec,
  // Schema v1.2 (additive) — tree rows / drag-reorder / inline rename.
  SchemaTreeSpec as ShellSchemaTreeSpec,
  SchemaListReorder as ShellSchemaListReorder,
  SchemaReorderAction as ShellSchemaReorderAction,
  SchemaReorderPayload as ShellSchemaReorderPayload,
  SchemaListRename as ShellSchemaListRename,
  SchemaRenameAction as ShellSchemaRenameAction,
  SchemaRenamePayload as ShellSchemaRenamePayload,
  // ADR 323 — the object-model property row (plugin-api panel schema).
  PanelSchemaWidgetRow as ShellPanelSchemaWidgetRow,
  PanelSchemaPropertyRow as ShellPanelSchemaPropertyRow,
  PropertyFieldAddress as ShellPropertyFieldAddress,
  // Schema v1.3 (additive) — renderer v2.
  SchemaText as ShellSchemaText,
  SchemaNumber as ShellSchemaNumber,
  SchemaListSearch as ShellSchemaListSearch,
  SchemaListFilter as ShellSchemaListFilter,
  SchemaCommandSpec as ShellSchemaCommandSpec,
  SchemaChoice as ShellSchemaChoice,
  PanelSchemaHeader as ShellPanelSchemaHeader,
  PanelSchemaArrange as ShellPanelSchemaArrange,
} from "./schema-panel-types";
export { isPropertyRow as isShellPropertyRow } from "./schema-panel-types";
