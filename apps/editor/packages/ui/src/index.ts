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

// @paged-media/ui — composite components and design-system primitives

import "./translations";
// shared across the canvas app and (eventually) third-party
// bundles: inputs, the colour mixer, the code editor, the icon registry
// and the scrub gesture. The shell composes them; nothing here imports the
// shell (the lint boundary in /bunfig.toml).

// The engine client's React context (the shell re-exports it).
export {
  CanvasClientProvider,
  useCanvasClient,
  useOptionalCanvasClient,
} from "./canvas-client-context";

// The icon resolver, the three glyph registries and the Direct Layout
// catalogue's icon map (the shell re-exports them).
export {
  Icon,
  hasIcon,
  type IconProps,
  TOOL_GLYPHS,
  PANEL_GLYPHS,
  UI_GLYPHS,
  CATALOGUE_ICONS,
  catalogueIcon,
} from "./icons";

// Drag-to-scrub, and the seam through which the shell's Escape arbiter
// reaches it.
export {
  useScrubGesture,
  type ScrubGesture,
  type ScrubGestureOptions,
  type ScrubPhase,
} from "./gestures/use-scrub-gesture";
export {
  GestureEscapeProvider,
  useGestureEscape,
  type GestureEscape,
  type GestureEscapeHandler,
} from "./gestures/gesture-escape";

export {
  adaptiveDigits,
  asRelativeEntry,
  formatNumber,
  NumericField,
  numericErrorText,
  previewTargets,
  STEP_BURST_MS,
  type NumericCommitMeta,
  type NumericFieldProps,
  type NumericTarget,
  type TargetPreview,
} from "./inputs/NumericField";
export {
  Slider,
  SliderField,
  type SliderFieldProps,
  type SliderProps,
} from "./inputs/SliderField";
export {
  ambiguousReadings,
  applyRelative,
  decimalSeparator,
  parseNumericExpression,
  type ExpressionOptions,
  type ExpressionResult,
  type NumericParseError,
  type RelativeEdit,
} from "./inputs/expression";
export { NumberInput, type NumberInputProps } from "./inputs/NumberInput";
export { LengthInput, type LengthInputProps } from "./inputs/LengthInput";
export { BoundsInput, type BoundsInputProps } from "./inputs/BoundsInput";
export { ColorPicker, type ColorPickerProps } from "./inputs/ColorPicker";
export { KitSelect, type KitSelectProps } from "./inputs/KitSelect";
export {
  ChoiceSelect,
  type ChoiceOption,
  type ChoiceSelectProps,
} from "./inputs/ChoiceSelect";
export {
  KitCheckbox,
  type KitCheckboxLabelProps,
  type KitCheckboxProps,
} from "./inputs/KitCheckbox";
export {
  SmartDialMicro,
  type SmartDialMicroProps,
} from "./inputs/SmartDialMicro";

export type { LengthUnit } from "./inputs/units";
export { convertLength, POINTS_PER_UNIT } from "./inputs/units";
export {
  createDocumentUnitStore,
  DOCUMENT_UNITS,
  DocumentUnitProvider,
  formatLength,
  formatLengthPair,
  isLengthUnit,
  lengthIn,
  parseLengthText,
  unitDigits,
  useDocumentUnit,
  useDocumentUnitStore,
  type DocumentUnitStore,
  type UnitPersistence,
} from "./inputs/document-unit";

// Concept 2 — the colour mixer + its helpers.
export { ColorMixer, type ColorMixerProps } from "./color/ColorMixer";
export {
  defaultValue as defaultMixerValue,
  hexToRgb,
  rgbToHex,
  rgbToCmyk,
  cmykToRgb,
  rgbToHsl,
  luminance,
  valueToSwatchSpec,
  SPACE_CHANNELS,
  type MixerValue,
} from "./color/color-space";
export { rgbToHsb, hsbToRgb } from "./color/hsb";
export { useColorCompute } from "./color/use-color-compute";

// Panel-gallery pass — the colour wheel + harmonies.
export { ColorWheel, type ColorWheelProps } from "./color/ColorWheel";

// paged.web W-04 — the host code-editor widget (line numbers, light
// HTML/CSS highlighting, diagnostics gutter) injected into bundles via
// `host.widgets.CodeEditor`.
export {
  CodeEditor,
  type CodeEditorProps,
  type CodeEditorDiagnostic,
} from "./code/CodeEditor";
export {
  highlight,
  escapeHtml,
  tokenizeJs,
  type CodeLanguage,
  type Token as CodeToken,
} from "./code/highlight";
export { holdCursor, writeCursor } from "./cursor-write";
