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

import { defineMessages } from "@paged-media/strings";

/** The words of the source panel (`@paged-media/strings`). */
export const SOURCE_TEXT = defineMessages("web.source", {
  title: "Web source",
  startFromTemplate: "Start from a template",
  threadInto:
    "{count, plural, one {Thread # selected frame into a flow:} other {Thread # selected frames into a flow:}}",
  primaryFlow: "{name} (primary)",
  unthreadSelected: "Unthread selected",
  overflowClip: "Clip",
  overflowShrink: "Shrink to fit",
  overflowGrow: "Grow frame",
  overflowThread: "Continue into thread",
  overflowClipNote: "Content past the frame is cut off.",
  overflowShrinkNote: "The content is scaled down until it fits the frame.",
  overflowGrowNote: "The frame's height follows the content.",
  overflowThreadNote:
    "Content continues into the frames threaded after this one.",
  emptyNote:
    "Insert a web frame, or select one frame to edit its HTML and CSS.",
  insertWebFrame: "Insert web frame",
  notMade: "Not made a web frame: {reason}",
  documentRefused: "the document refused the change",
  notWebFrameYet: "The selected {kind} is not a web frame yet.",
  makeWebFrame: "Make web frame",
  boundNotSaved: "not saved: {reason}",
  refused: "refused",
  fromDocumentAndData: "From the document and data",
  documentValue: "Document value {key}",
  set: "Set",
  noValue: "No value",
  boundAbout:
    "Names you can use: doc.title, doc.pages, doc.<key> (a document value you set here), frame.page, and data.<field> (the first record of a data source). The same document values are listed under Document values in Web frame properties.",
  notSaved: "Not saved: {reason}",
  pastedClean: "Pasted HTML — nothing to clean (no scripts or handlers).",
  clipboardClean: "Pasted from clipboard — nothing to clean.",
  paintsNoBox: "<{tag}> paints no box on the canvas",
  readClipboard: "Read HTML from the clipboard and sanitize it",
  pasteAndSanitize: "Paste HTML and sanitize it",
  pasteHtml: "Paste HTML",
  pastePlaceholder: "Paste HTML here — it is sanitized on insert",
  pasteAria: "Paste HTML to ingest",
  htmlAria: "Web frame HTML",
  cssAria: "Web frame CSS",
  lockedNote:
    "The frame is locked: its source is read-only. Unlock it to edit.",
  // `{count}` comes in its parentheses: the strings guard reads a message
  // that ends a parameter with ")" as the end of the call.
  tags: "Tags {count}",
  findInSource: "Find in source {count}",
  outlineOnCanvas: "Outline <{tag}> on the canvas (line {line} in the editor)",
  selectAtLine: "Select <{tag}> at line {line}",
  lineSuffix: " line {line}",
  outlineHint:
    "Each tag shows its line in the editor; click one to outline it on the canvas.",
  replaceWithTemplate: "Replace with template",
  options: "Options",
  media: "Media",
  print: "Print",
  screen: "Screen",
  mediaNote:
    "Adds the class media-{media} to the body; @media queries still match screen.",
  overflow: "Overflow",
  variables: "Variables",
  variableName: "Variable {n} name",
  variableValue: "Variable {n} value",
  removeVariable: "Remove variable {name}",
  addVariable: "Add variable",
  variableHint: "Write {example} in the HTML or CSS to insert a variable.",
  filterAbout:
    "A variable can pass through a filter, as in {example}. Filters: {filters}. Variables are plain text substitution; they run no scripts.",
  preview: "Preview",
  browserPreview: "Browser preview (sandboxed)",
  browserPreviewNote:
    "Your browser’s rendering of this source, with scripts blocked. The page on the canvas is the publication rendering, drawn natively by Paged’s engine; the two can differ (fonts, unsupported CSS).",
  publicationRendering: "Publication rendering",
  fontsShown: "The preview uses the document’s fonts.",
  fontsShownList: "The preview uses the document’s fonts: {families}.",
  fromDocument: "From the document: {families}",
  fontsSubstituted: "Some fonts are browser substitutes in the preview.",
  notInDocument: " Not in the document: {families}.",
  previewTitle: "Web frame preview",
  previewNote: "The canvas shows this preview once you save.",
  previewAbout:
    "The preview is the browser’s rendering at the frame’s size. The canvas lays text out in its bundled typeface, and “Shrink to fit” scales only on the canvas.",
  nothingToSave: "Nothing to save: the document has these edits",
  saveToDocument: "Save to document",
  unsavedEdits: "Unsaved edits show only in the preview",
  savedToDocument: "Saved to the document",
  diagnostics: "Diagnostics",
  opRenderFrame: "Render frame",
  opRenderFlow: "Render flow",
  opBake: "Bake to document",
  flowAndRender: "Flow & render",
  nativeItems: "{count, plural, one {# native item} other {# native items}}",
  frames: "{count, plural, one {# frame} other {# frames}}",
  engineNotLoaded: "engine not loaded",
  overset: "overset",
  fits: "fits",
  deferred: "deferred: {list}",
});
