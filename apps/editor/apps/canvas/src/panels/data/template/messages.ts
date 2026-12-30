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

// The words of filling in a template (plan E4, phase 1): the form, a module
// field's control, and the engine's reasons a value does not fit.

import { defineMessages, type Strings } from "@paged-media/strings";

export const FORM = defineMessages("templateForm", {
  empty: "This document has no fields to fill in.",
  didNotApply: "The change did not apply.",
  noPicture: "No picture",
  replace: "Replace…",
  cannotFill: "This field cannot be filled in here yet.",
  overset: "The text does not fit its frame.",
  showOnPage: "Show on page",
  noModuleReads: "No module reads this field.",
  moduleNotLoaded: "The module this field belongs to is not loaded.",
  noModuleWrites: "No module writes this field.",
  styles: "Character styles",
  writeIn: "Write in {style}",
  takePhoto: "Take photo",
  choosePicture: "Choose picture",
  tapAField: "Tap a field on the page to fill it in.",
  allFields: "All fields",
  hideFields: "Hide fields",
  done: "Done",
  // Editor ADR 1225 — the filler's progress, the field's status, Finish.
  required: "Required",
  optional: "Optional",
  missing: "Required: fill this in.",
  progress: "{filled} of {total} fields filled",
  progressRequired: "{filled} of {total} required fields filled",
  progressLabel: "Fields filled",
  requiredLeft:
    "{count, plural, one {# required field is empty} other {# required fields are empty}}",
  nextField: "Next field",
  nextFieldTitle: "Go to the next field that still needs a value",
  allFilled: "Every field is filled in.",
  finish: "Finish…",
  finishTitle: "Check the fields, then export or save",
  finishBlocked:
    "{count, plural, one {Fill in # required field first.} other {Fill in # required fields first.}}",
  refusedLeft:
    "{count, plural, one {# field needs correcting} other {# fields need correcting}}",
  finishRefused:
    "{count, plural, one {Correct # field first.} other {Correct # fields first.}}",
  finishOverset:
    "{count, plural, one {# field's text does not fit its frame.} other {# fields' text does not fit their frames.}}",
  ready:
    "All required fields are filled. The page shows what will be published.",
  exportPdf: "Export PDF",
  save: "Save",
  backToForm: "Back to the form",
});

/** The engine's reasons a value does not fit its field (paged-canvas
 *  `lower_template_fields`), by the engine's own words. */
const PROBLEMS = defineMessages("templateProblem", {
  noSuchField: "No field has this name.",
  required: "This field is required.",
  tooLong: "The text is longer than the field allows.",
  variableUnaddressable: "The field's variable cannot be found.",
  noStory: "The field's frame holds no text.",
  itemGone: "The field's item is no longer in the document.",
  notYet: "This kind of field cannot be filled in yet.",
  wrongKind: "The value does not fit the field.",
  throughModule: "This field is filled in through its module.",
  styleNotAllowed: "The field does not allow this character style.",
  noLineBreaks: "The field takes no line breaks.",
  noParagraphBreaks: "The field takes no paragraph breaks.",
  noSuchAlternate: "The field offers no alternate of this name.",
  alternateGone: "An alternate of the field is no longer in the document.",
});

const ENGINE_WORDS: Readonly<Record<string, string>> = {
  "no field has this name": PROBLEMS.noSuchField,
  required: PROBLEMS.required,
  "longer than the field allows": PROBLEMS.tooLong,
  "the field's variable cannot be addressed": PROBLEMS.variableUnaddressable,
  "the field's frame holds no story": PROBLEMS.noStory,
  "the field's item is not in the document": PROBLEMS.itemGone,
  "this kind of field cannot be set yet": PROBLEMS.notYet,
  "the value does not fit the field's kind": PROBLEMS.wrongKind,
  "a module field is set through its module": PROBLEMS.throughModule,
  "the field does not allow this character style": PROBLEMS.styleNotAllowed,
  "the field takes no line breaks": PROBLEMS.noLineBreaks,
  "the field takes no paragraph breaks": PROBLEMS.noParagraphBreaks,
  "no alternate has this name": PROBLEMS.noSuchAlternate,
  "an alternate is not in the document": PROBLEMS.alternateGone,
};

/** An engine problem in the reader's words; a module's own sentence stays
 *  as the module wrote it. */
export function problemText(strings: Strings, problem: string): string {
  const key = ENGINE_WORDS[problem];
  return key ? strings.t(key) : problem;
}

/** The template's preflight findings (plan F3), by the engine's code. */
export const PREFLIGHT = defineMessages("templatePreflight", {
  heading: "Problems",
  none: "No problems: the template is ready to hand to a filler.",
  policyUnreadable: "A template label cannot be read.",
  fieldUnnamed: "A field has no name, so no form or data can address it.",
  fieldDuplicate:
    "Several fields are named “{field}”; a value would reach only one of them.",
  imageNotReplaceable:
    "“{field}” is a picture field on an item that holds no picture.",
  textHasNoStory: "“{field}” is a text field on an item that holds no text.",
  requiredHidden:
    "“{field}” is required but its item is hidden, so a filler cannot see it.",
  fieldOnParentPage:
    "“{field}” is on a master page, where no filler reaches it.",
  linkMissing: "“{field}” shows a picture that is not in the package.",
  marker: "This field has a problem: {message}",
  styleUnknown:
    "“{field}” allows a character style the document does not define.",
  stylesOnNonText:
    "“{field}” lists character styles, but only a text field is written in styles.",
  alternatesTooFew:
    "“{field}” offers fewer than two alternates, so there is nothing to choose.",
  alternateMissing:
    "“{field}” offers an alternate that no item on a document page is named after.",
  alternateNotOne: "“{field}” does not show exactly one of its alternates.",
});

/** A finding in the reader's words: its code's message, else the engine's. */
export function findingText(
  strings: Strings,
  finding: { code: string; field?: string | null; message: string },
): string {
  const key = (PREFLIGHT as Readonly<Record<string, string>>)[finding.code];
  return key &&
    finding.code !== "heading" &&
    finding.code !== "none" &&
    finding.code !== "marker"
    ? strings.t(key, { field: finding.field ?? "" })
    : finding.message;
}

/** The Template panel (plan F1, F2). */
export const PANEL = defineMessages("templatePanel", {
  allowFormat: "Format the text",
  allowCrop: "Move and scale the picture in its frame",
  allowMove: "Move",
  allowResize: "Resize",
  allowRotate: "Rotate",
  allowDelete: "Delete",
  allowShowHide: "Show or hide",
  allowFill: "Change the fill",
  allowStroke: "Change the stroke",
  everywhereSelect: "Select any item",
  everywherePages: "Add and remove pages",
  everywhereAdd: "Add new items",
  lineAuthor: "You are authoring this template.",
  lineFiller: "You see the template as the person filling it in.",
  lineEditor:
    "Select text or a picture to make it a field. The first change you make here takes up authoring.",
  backToAuthoring: "Back to authoring",
  stopAuthoring: "Stop authoring",
  makeTextEditable: "Make selected text editable",
  addPictureField: "Add picture field",
  sample:
    "Sample text: {count, plural, one {# character} other {# characters}}",
  sampleOf: "Sample text: {count} of {max} characters",
  previewHeading: "Preview as customer",
  previewWidth: "Embed width",
  widthPhone: "{px} px · phone",
  widthTablet: "{px} px · tablet",
  widthDesktop: "{px} px · desktop",
  preview: "Preview",
  previewing:
    "Customer preview at {px} px: the template's rules hold here. Back undoes what you did in the preview.",
  previewBack: "Back",
  needsName: "A field needs a name.",
  badDefinition: "The module definition is not JSON.",
  name: "Name",
  label: "Label",
  kind: "Kind",
  kindText: "Text",
  kindPicture: "Picture",
  kindVisibility: "Shown or hidden",
  kindModule: "Module content",
  longestText: "Longest text",
  moduleField: "Module field",
  definition: "Definition (JSON)",
  group: "Group",
  help: "Help",
  required: "Required",
  fillerMayAlso: "A filler may also",
  saveField: "Save field",
  makeField: "Create field",
  removeField: "Remove field",
  everywhere: "Everywhere, a filler may",
  fields: "Fields",
  noFields: "No fields yet. Select an item and make it a field.",
  selectedItem: "Selected item",
  field: "Field",
  selectOne: "Select one item to make it a field.",
  thisPage: "This page",
  pageCopies:
    "A filler may copy this page and remove its copies (the pages of a catalog)",
  allowedStyles: "Character styles a filler may use",
  noCharacterStyles: "The document defines no character styles.",
  breaks: "Breaks",
  breaksAny: "Any",
  breaksNone: "None: one line",
  breaksLine: "Line breaks",
  breaksParagraph: "Line and paragraph breaks",
  alternates: "Alternates",
  alternatesHint:
    "Select two or more items to offer them as alternates: a filler shows one and the others are hidden.",
  alternatesName: "Field name",
  makeAlternates: "Make alternates field",
  removeAlternates: "Remove",
  kindAlternates: "Alternates",
});
