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

// @paged-media/client — the framework-agnostic canvas client.
//
// Public surface: CanvasClient + the wire types + SAB primitives.
// No React, no DOM dependencies beyond Worker + SharedArrayBuffer.
// The package is shared verbatim between the editor UI and the
// embedded Boa script bridge (which sees the same types via tsify).

export {
  CanvasClient,
  changesTheDocument,
  documentChangeOf,
  onDocumentChange,
  type DocumentChange,
  GestureInProgressError,
  gestureInProgressOf,
  TYPING_HOLD_MAX_MS,
  TYPING_SETTLE_MS,
  type CanvasClientOptions,
  type EditScope,
  type GesturePressResult,
  type IdmlExport,
  type PdfExportResult,
  type UndoGroupResult,
  type DefaultFontFace,
  type StandInsWanted,
  type HostObjectAnswerWire,
  type HostObjectCallWire,
  type HostObjectsAnswerer,
  type HostObjectsRound,
  type JournalDrain,
  type ReplyGate,
  type SnapshotBackendInfo,
  type SnapshotOptions,
  type UndoLog,
} from "./client";

export type { PackageContents, PackageReport } from "./client-impl/api";
export type { ClientViewSurface, ViewSurfaceOptions } from "./client-impl/view";
export type { ClientViewPdf, ViewPdfOptions } from "./client-impl/view-pdf";
export type {
  GestureGeometryNotice,
  GesturePush,
} from "./client-impl/gestures";

// Several documents in one editor (editor ADR 1250).
export {
  activateDocument,
  closeDocument,
  DocumentClient,
  documentClientOf,
  engineAnswers,
  setBeforePdfExport,
  listDocuments,
  newDocumentClient,
  openBlankDocument,
  openDocument,
} from "./document-client";

// Wire-format types — re-exports of the tsify-generated types from
// `crates/paged-canvas/src/channel.rs`. See `./protocol.ts`.
export * from "./protocol";

// SAB primitives.
export {
  CameraBuffer,
  CAMERA_SAB_BYTES,
  OFFSET_SCALE,
  OFFSET_TX,
  OFFSET_TY,
  OFFSET_ROTATION,
  OFFSET_GEN_LO,
  OFFSET_GEN_HI,
  IDENTITY_CAMERA,
  supportsSharedArrayBuffer,
  docToViewport,
  viewportToDoc,
  cameraMatrix,
  rotateCameraAbout,
  normaliseRotation,
  type Camera,
} from "./sab/camera";
export {
  GestureBuffer,
  GESTURE_SAB_BYTES,
  GESTURE_SAB_OFFSETS,
  GESTURE_MODIFIER_SHIFT,
  GESTURE_MODIFIER_ALT,
  GESTURE_MODIFIER_DISABLE_SNAP,
  supportsGestureSab,
  type GestureUpdateRecord,
} from "./sab/gesture";
export {
  DataBridgeHost,
  DATA_BRIDGE_CAPACITY,
  DATA_BRIDGE_HEADER_BYTES,
  DATA_CALL_TIMEOUT_MS,
  allocateDataBridge,
  createDataBridgeCaller,
  isDataBridgeMessage,
  type DataBridgeMessage,
  type DataCallAnswerer,
  type DataCallMessage,
  type DataMoreMessage,
} from "./sab/data-bridge";

// The journal (ADR 025) — the local flight recorder. Lives here because
// `packages/client` is the only package BOTH the render worker and the React
// shell may import (eslint zones (a) and (b)): the worker may not reach the
// shell barrel, and this package may not reach React.
export {
  IDENT_RE,
  FORBIDDEN_KEYS,
  MAX_DATA_KEYS,
  SEVERITY_RANK,
  sanitizeData,
  errorIdent,
  identOf,
  siteHash,
  type JournalEntry,
  type JournalInput,
  type JournalOrigin,
  type JournalSeverity,
  type JournalValue,
  type SanitizeResult,
} from "./journal/entry";
export { journal } from "./journal/instance";
export {
  JournalBuffer,
  recordThrow,
  type CodePolicy,
  type JournalBufferOptions,
} from "./journal/buffer";
export {
  CODES,
  policyFor,
  textFor,
  isRegistered,
  type CodeSpec,
} from "./journal/codes";
export {
  KNOWN_BLIND_SPOTS,
  emptyLedger,
  mergeLedger,
  ledgerIsClean,
  type BlindSpot,
  type UncapturedLedger,
} from "./journal/uncaptured";
export {
  JOURNAL_BUNDLE_VERSION,
  buildJournalBundle,
  serializeJournalBundle,
  journalBundleFilename,
  reduceUserAgent,
  roundToHour,
  type BuildBundleOptions,
  type BundleApp,
  type BundleClocks,
  type BundleCrash,
  type BundleDocumentShape,
  type BundleEnv,
  type BundlePlugin,
  type JournalBundle,
} from "./journal/export";

// A surface a module draws itself (engine ADR 1584).
export type * from "./view-messages";
