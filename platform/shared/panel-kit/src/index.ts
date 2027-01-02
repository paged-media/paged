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

// @paged-media/panel-kit — the controls every panel of the editor and the
// built-in modules shares, one implementation each (docs/adr/PM-0002:
// internal; importable by the built-ins and the editor, never by
// platform/extensions). Record: docs/archive/migration/shared-foundations.md, C10.

export {
  chrome,
  color,
  font,
  paper,
  radius,
  space,
  status,
  type Tone,
} from "./tokens";
export {
  Checkbox,
  CHECKBOX,
  type CheckboxDifference,
  type CheckboxLabelProps,
  type CheckboxProps,
} from "./checkbox";
export {
  CONFIRM,
  ConfirmButton,
  ConfirmDialog,
  useConfirm,
  type Confirm,
  type ConfirmButtonProps,
  type ConfirmRequest,
} from "./confirm";
export {
  About,
  Disclosure,
  SectionValue,
  SectionValues,
  SectionValuesScope,
  useDisclosure,
  useSectionBrief,
  useSectionSummary,
  useSectionValues,
  type DisclosureProps,
  type DisclosureState,
} from "./disclosure";
export {
  createDebouncer,
  useDebouncedValue,
  type Debouncer,
  type Timers,
} from "./debounce";
export {
  Refusal,
  REFUSAL,
  StatusLine,
  statusLineStyle,
  useActionFeedback,
} from "./feedback";
export {
  EmptyCollection,
  isBrowseOnly,
  LoadFailed,
  NoResults,
  offersSearch,
  type CollectionRoute,
} from "./states";
export {
  FIELD_STATE,
  fieldStateReveal,
  fieldStateText,
  isFieldStateReadOnly,
  type FieldValueState,
} from "./field-state";
export {
  CollectionFilter,
  collectionChoices,
  groupPathOfSelf,
  useCollectionWords,
  type CollectionChoice,
  type CollectionChoices,
  type CollectionEntry,
} from "./collection";
export {
  buildTreeRows,
  ORPHAN_GROUP_ID,
  revealPath,
  scrollToShowRow,
  VirtualTree,
  visibleTreeRows,
  type TreeNode,
  type TreeRow,
  type TreeSelectMode,
  type VirtualTreeProps,
} from "./tree";
export {
  cellWidthFor,
  FieldGrid,
  fieldColumns,
  useContainerHeight,
  useContainerWidth,
  type FieldGridProps,
} from "./field-grid";
export { Slider, type SliderProps } from "./slider";
export { StickyBar } from "./sticky-bar";
export {
  DraftTextarea,
  type DraftCommitResult,
  type DraftTextareaProps,
} from "./draft-textarea";
export {
  ChoiceGroup,
  ChoiceRow,
  IconButton,
  Segment,
  SEGMENT_PRESSED_MARK,
  Segments,
  Tab,
  type ChoiceGroupProps,
  type ChoiceRowProps,
  type IconButtonProps,
  type SegmentProps,
  type SegmentsProps,
  type TabProps,
} from "./controls";
export { Switch, SwitchRow, type SwitchProps } from "./switch";
export { BarButton, BarReadout, BarSegments, BarStepper } from "./bar-parts";
export { AlignGlyph, BarJoined, BarToggle } from "./bar-toggles";
export { ZoomReadout } from "./zoom-readout";
export {
  TabList,
  TabPanel,
  type TabListProps,
  type TabPanelProps,
} from "./tabs";
export {
  FieldInput,
  FieldLabel,
  FieldScope,
  FieldSelect,
  FieldTextarea,
  focusLabelled,
  LabelledBy,
  NamedAs,
  useFieldName,
  useFieldWords,
  useRowLabelId,
  type FieldName,
} from "./labels";
export {
  fileNameOf,
  humanize,
  isInternalText,
  refusalReason,
  refusalText,
} from "./text";
export { enumMemberLabel, humaniseIdentifier } from "./enum-labels";
export {
  ColorInput,
  setHostColorPicker,
  type ColorInputProps,
} from "./color-input";
export {
  MenuButton,
  nextMenuIndex,
  type DataAttributes,
  type MenuButtonProps,
  type MenuItem,
} from "./menu";
export { keepFieldKeys } from "./field-keys";
