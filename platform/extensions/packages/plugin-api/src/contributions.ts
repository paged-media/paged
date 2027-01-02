/*
 * This file is part of paged (https://paged.media).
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

// The contribution surface a bundle registers against — OWNED by
// this package since the M1.1(a) vendoring pass (2026-06-06): the
// shapes live in ./editor (hand-written narrow handles, and the one
// definition of each contribution type, which the editor's shell
// registries use or extend — editor ADR 226; the handles are asserted
// in apps/canvas/src/plugin-api-compat.ts).
// Nothing enters this surface speculatively — additions cite a real
// bundle's need and get API review.

export type {
  // Registries handed to bundles via BundleHost.
  ShellRegistries,
  ToolRegistry,
  PanelRegistry,
  CommandRegistry,
  KeybindingRegistry,
  OverlayRegistry,
  EditContextRegistry,
  ObjectTypeRegistry,
  ImporterRegistry,
  ExporterRegistry,
  // Tools — the rail + gesture spine.
  ToolContribution,
  ToolId,
  ToolGroupId,
  ToolSectionId,
  ToolOptionsSpec,
  ToolOptionField,
  ToolOptionFieldBase,
  ToolOptionValue,
  ToolOptionCondition,
  ToolOptionPreset,
  CursorSpec,
  CssCursorToken,
  // Gesture handler contract.
  GestureHandler,
  ModifierHint,
  GesturePhase,
  GestureHintState,
  GestureHint,
  CanvasPointerEvent,
  OverlayContext,
  OverlayPrimitive,
  ActivateReason,
  DeactivateReason,
  // Panels — expert-leaf React components in v0.
  PanelContribution,
  PanelHome,
  PanelProps,
  PanelApi,
  // Overlays.
  OverlayContribution,
  OverlayProps,
  OverlayPageRect,
  // Frame surfaces (extensions ADR 334).
  FrameSurfaceContribution,
  FrameSurfaceProps,
  FrameSurfaceRegistry,
  // Commands + keybindings.
  CommandContribution,
  CommandApplicability,
  CommandApplicabilityState,
  KeybindingContribution,
  // Control bar + status bar (extensions ADR 348).
  ControlBarGroupContribution,
  ControlBarGroupProps,
  ControlBarGroupRegistry,
  // Control-bar controls (extensions ADR 348, amendment 2).
  ControlGroupLayout,
  ControlExpandedSurface,
  ControlType,
  ControlUnitPolicy,
  ControlAvailabilityState,
  ControlAvailability,
  ControlContribution,
  ControlProps,
  ControlGroupContribution,
  ControlRegistry,
  ControlGroupRegistry,
  StatusItemContribution,
  StatusItemProps,
  StatusItemRegistry,
  // Presentations and module views (extensions ADR 345).
  PresentationTarget,
  PresentationRole,
  PresentationChannel,
  PresentationContext,
  PresentationContribution,
  PresentRequest,
  PresentResult,
  PresentationState,
  PresentationRegistry,
  ViewContribution,
  ViewProps,
  ViewRegistry,
  // Sub-contexts: headers, footers and notes edited in place (ADR 349).
  SubContextKind,
  SubContextSpec,
  SubContextState,
  SubContextHit,
  SubContextProviderContribution,
  SubContextRegistry,
  // Markup margin bands (ADR 349 amendment 1, C5).
  MarginBandAnchor,
  MarginBandItem,
  MarginBalloonProps,
  MarginBandContribution,
  MarginBandRegistry,
  // Document IO — importers + exporters (K-2 / S-06).
  ImporterContribution,
  ImportRequest,
  ExporterContribution,
  ExportResult,
  // Shared base types.
  DockEdge,
  VisibilityPredicate,
  // The editor handle a bundle works against.
  PagedEditor,
  PagedClient,
  // C-6 (I-06) — the renderer resource-provider channel shapes.
  ImageResourceClaim,
  ResourceTilesNeeded,
  // Tool-preview signal shapes (the v0 overlay surface).
  ToolPreviewShape,
  ToolPreviewPolyline,
  ToolPreviewPath,
  ToolPreviewFill,
  ToolPreviewText,
  ToolPreviewHandle,
  // Extensions ADR 1103 — the host Selection tools' handle router.
  HostHandleRouter,
  MarqueeRectPageLocal,
} from "./editor.js";

// Document kinds (editor ADR 1266).
export type {
  DocumentFile,
  DocumentFormat,
  DocumentKindContribution,
  DocumentKindRegistration,
  DocumentKindRegistry,
  DocumentStartProps,
  NewDocumentAnswers,
  NewDocumentField,
  NewDocumentForm,
  SerializedDocument,
} from "./host-files.js";
