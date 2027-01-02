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

// The words paged.slide shows (editor plan E10): the Slides and Notes
// panels, the property panels, the object kinds and typed commands, the
// template fields' refusals and the import/export notices. English beside
// the code; the German in locales/de.json, registered here, which every
// entry point imports.
//
// What stays English: the manifest's titles, the engine's import and export
// diagnostics (it writes them), and the object model's refusals to scripts
// (they name addresses and paths, as the API's outcomes do).

import { defineMessages, defineTranslations } from "@paged-media/strings";

import de from "../locales/de.json" with { type: "json" };

export const SLIDES = defineMessages("slide.slides", {
  title: "Slides",
  layout: "Layout",
  newSlide: "New slide",
  empty: "No slides. Open a PowerPoint deck with File ▸ Open.",
  goTo: "Go to slide {number}",
  duplicateTitle: "Duplicate slide",
  duplicate: "Duplicate",
  deleteTitle: "Delete slide",
  delete: "Delete",
  show: "Show in slideshow",
  hide: "Hide from slideshow",
  unhideButton: "Unhide",
  hideButton: "Hide",
  // Direct Layout 28.01: Move to… by keyboard.
  moveTo: "Move to…",
  moveToTitle: "Move slide {number} to another position",
  position: "Position",
  positionRange: "of {count}",
  move: "Move",
  cancel: "Cancel",
  moveKeeps:
    "Moving slide {number} keeps its notes and animation sequence together.",
  moved: "Slide {from} moved to position {to} of {count}.",
  moveRefused: "The slide could not be moved.",
});

export const NOTES = defineMessages("slide.notes", {
  title: "Speaker notes",
  empty: "No slide selected.",
  heading: "Slide {number} · speaker notes",
  previous: "Previous slide",
  next: "Next slide",
  placeholder: "Click to add notes",
  // Direct Layout 28.02: drafts kept by slide, saved before leaving.
  saving: "Saving…",
  saved: "Saved",
  failed:
    "Couldn’t save these notes. Your draft is still attached to slide {number}.",
  otherFailed: "The notes of slide {number} are not saved yet.",
  goToFailed: "Go to slide {number}",
  retry: "Retry save",
  revert: "Revert",
  offAudience: "Speaker notes stay off the audience screen.",
});

export const COMMENTS = defineMessages("slide.comments", {
  title: "Comments",
  empty: "No slide selected.",
  heading: "Slide {number} · comments",
  none: "No comments on this slide.",
  newPlaceholder: "Add a comment",
  add: "Comment",
  replyPlaceholder: "Reply",
  reply: "Reply",
  resolve: "Resolve",
  reopen: "Reopen",
  resolved: "Resolved",
  delete: "Delete",
  deleteReply: "Delete reply",
  yourName: "Your name",
  defaultAuthor: "paged user",
  noDeck: "Comments are kept for decks opened from PowerPoint.",
  showResolved: "Show resolved",
});

export const PANELS = defineMessages("slide.panels", {
  slide: "Slide",
  chart: "Chart",
  transition: "Transition",
  notes: "Speaker notes",
  placeholder: "Placeholder",
  deck: "Deck",
});

// Direct Layout 28.03–28.06: the words of the arranged slide panels.
export const PANEL_TEXT = defineMessages("slide.panelText", {
  hideSlide: "Hide slide",
  speedSlow: "Slow",
  speedMed: "Medium",
  speedFast: "Fast",
  text: "Text",
  placeholderType: "Placeholder type",
  index: "Index",
  name: "Name",
  slideWidth: "Slide width",
  slideHeight: "Slide height",
  slideCount: "Slides",
  fontNames: "Fonts",
  notes: "Speaker notes",
  openDeckSlides: "Open a presentation to see its slides here.",
  openDeck: "Open a presentation to see its size, slides and fonts here.",
  selectSlide: "Select something on a slide to see its settings here.",
  selectPlaceholder: "Select a placeholder on a slide to edit it here.",
  position: "Position",
  positionOf: "Slide {position} of {count}",
  move: "Move",
  moveTo: "Move to position",
  moveRange:
    "Enter a position from {min} to {max}; the slide stays where it is.",
  layout: "Layout",
  visibility: "Slideshow",
  hiddenExplained:
    "A hidden slide is skipped in the slideshow. It is still printed and exported.",
  effect: "Effect",
  direction: "Direction",
  speed: "Speed",
  duration: "Duration",
  speedApproximates:
    "PowerPoint 2007 and earlier play the speed, an approximation of the duration.",
  advance: "Advance",
  onClick: "On click",
  after: "After",
  never: "Never",
  automatically: "Advance automatically",
  role: "Role",
  fromLayout: "From the layout {layout}",
  picture: "Picture",
  crop: "Crop",
  replaceImage: "Replace image…",
  details: "Details",
  size: "Size",
  ratio: "Aspect ratio",
  fonts: "Fonts…",
  entirePresentation: "Entire presentation",
  roleTitle: "Title",
  roleSubtitle: "Subtitle",
  roleBody: "Body text",
  rolePicture: "Picture",
  roleChart: "Chart",
  roleTable: "Table",
  moveSlideTo: "Move slide to position",
  showFonts: "Show the deck's fonts",
});

export const MODEL = defineMessages("slide.model", {
  kindSlide: "Slide",
  kindLayout: "Slide layout",
  kindPlaceholder: "Placeholder",
  kindDeck: "Deck",
  newSlide: "New slide",
  importPptx: "Open a PowerPoint deck",
  duplicateSlide: "Duplicate slide",
  exportPptx: "Export as a PowerPoint deck",
  addComment: "Add a comment",
  replyComment: "Reply to a comment",
  resolveComment: "Resolve or reopen a comment",
  deleteComment: "Delete a comment",
  previousSlide: "Previous slide",
  nextSlide: "Next slide",
  insertShape: "Insert a shape",
});

/** The Shapes panel (Insert ▸ Shapes) and its categories, PowerPoint's. */
export const ICONS_MSG = defineMessages("slide.icons", {
  title: "Icons",
  empty: "Go to a slide to insert icons.",
  insert: "Insert the {name} icon",
  fromFile: "From a file…",
  licence: "These icons are paged's own, dedicated to the public domain (CC0).",
  // Direct Layout 28.08: search, the focused icon, the placement target.
  find: "Find an icon",
  foundBy: "Also found by “{word}”",
  noMatch: "No icon matches “{query}”.",
  placeAt: "Place at",
  slideCenter: "Center of slide",
  selectionCenter: "Center of the selection",
  noSelection:
    "Nothing is selected on this slide; the icon goes to the center of the slide.",
  inserted: "Inserted the {name} icon.",
});

export const SHAPES = defineMessages("slide.shapes", {
  title: "Shapes",
  empty: "Go to a slide to insert shapes.",
  insert: "Insert {name}",
  lines: "Lines",
  rectangles: "Rectangles",
  basicShapes: "Basic shapes",
  blockArrows: "Block arrows",
  equation: "Equation shapes",
  flowchart: "Flowchart",
  starsAndBanners: "Stars and banners",
  callouts: "Callouts",
  actionButtons: "Action buttons",
  // Direct Layout 28.07: find by name, the focused shape, its placement.
  find: "Find a shape by name",
  noMatch: "No shape is called “{query}”.",
  placement: "Placement",
  position: "Position",
  center: "Center of slide",
  width: "Width",
  height: "Height",
  placementNote:
    "Insert puts the shape at the center of the slide. Inserting again steps the next one down and to the right, so each stays selectable.",
  inserted: "Inserted {name}.",
});

/** The palette commands (commands.ts). */
export const COMMANDS = defineMessages("slide.commands", {
  newSlide: "New slide",
  duplicateSlide: "Duplicate slide",
  deleteSlide: "Delete slide",
  moveSlideUp: "Move slide up",
  moveSlideDown: "Move slide down",
  importPptx: "Open PowerPoint deck…",
  exportPptx: "Export PowerPoint deck…",
  insertShapes: "Insert shape…",
  previousSlide: "Previous slide",
  nextSlide: "Next slide",
  addComment: "New comment",
  editText: "Edit text",
});

/** The slide show, the presenter view and the slide sorter (show/,
 *  views/; slide ADR 716). */
export const SHOW = defineMessages("slide.show", {
  fromBeginning: "Slide show from the beginning",
  fromCurrent: "Slide show from the current slide",
  presenterView: "Presenter view",
  rehearseTimings: "Rehearse timings",
  slideSorter: "Slide sorter",
  title: "Slide show",
  endOfShow: "End of slide show. Click or press a key to exit.",
  slideOf: "Slide {at} of {of}",
  goTo: "Go to slide {number}",
  next: "Next",
  nextSlide: "Next slide",
  previousSlide: "Previous slide",
  endPreview: "End of slide show",
  notes: "Notes",
  noNotes: "No notes for this slide.",
  zoomIn: "Make the notes larger",
  zoomOut: "Make the notes smaller",
  pause: "Pause the timer",
  resume: "Resume the timer",
  reset: "Reset the timer",
  black: "Black screen",
  grid: "See all slides",
  laser: "Laser pointer",
  pen: "Pen",
  erase: "Erase the ink",
  end: "End show",
  recording: "Recording · slide {time} · total {total}",
  noAudience:
    "The audience window did not open; the presenter view is on this screen.",
  hidden: "Hidden",
  normalView: "Normal",
  selected: "{count} selected",
  hide: "Hide",
  unhide: "Unhide",
  transition: "Transition",
  noTransition: "None",
  sorterEmpty: "No slides. Open a PowerPoint deck with File ▸ Open.",
  noWebGpu:
    "Transitions need WebGPU, which this browser does not offer: the show cuts between slides.",
});

/** Animations (slide ADR 714): the Animations pane, its timeline and its
 *  commands. Effect names are PowerPoint's and stay English. */
export const ANIM = defineMessages("slide.anim", {
  title: "Animations",
  empty: "Go to a slide to animate its shapes.",
  heading: "Slide {number} · {count} animations",
  none: "No animations on this slide. Select a shape and add an effect.",
  selectShape: "Select a shape to add an effect to it.",
  add: "Add effect",
  entrance: "Entrance",
  emphasis: "Emphasis",
  exit: "Exit",
  motion: "Motion paths",
  search: "Search effects",
  effectOptions: "Effect options",
  direction: "Direction",
  byParagraph: "By paragraph",
  start: "Start",
  onClick: "On Click",
  withPrevious: "With Previous",
  afterPrevious: "After Previous",
  duration: "Duration (s)",
  delay: "Delay (s)",
  repeat: "Repeat",
  repeatNone: "None",
  repeatUntilClick: "Until Next Click",
  rewind: "Rewind when done playing",
  autoReverse: "Auto-reverse",
  pathLocked: "Lock the path",
  pathHint: "Drag the path's points and handles on the slide.",
  trigger: "Trigger",
  triggerSequence: "As part of click sequence",
  triggerOn: "On click of {shape}",
  moveUp: "Move earlier",
  moveDown: "Move later",
  remove: "Remove",
  preview: "Preview",
  painter: "Animation Painter",
  painterArmed:
    "Click a shape to give it these animations (the command again cancels).",
  timeline: "Animation pane",
  seconds: "{s} s",
  readOnly:
    "This effect is kept as the deck wrote it; its timing cannot be changed here.",
  shape: "Shape {name}",
  paragraph: "paragraph {n}",
  previewAnimations: "Preview animations",
  animationPainter: "Animation Painter",
  animationPane: "Animation pane",
  // Direct Layout 28.10: the sequence by keyboard, the selected effect's
  // times in words.
  whenClick: "Starts {start} s after click {click} and ends at {end} s.",
  whenSlide: "Starts {start} s after the slide begins and ends at {end} s.",
  previousEffect: "Previous effect · {name}",
  firstEffect: "First effect of the slide",
  movedAfter: "{name} now plays after {previous}.",
  movedFirst: "{name} now plays first.",
  reorderHint: "Up and Down choose an effect; Alt+Up and Alt+Down move it.",
});

/** The typed twins' titles (anim/contribute.ts), worded as the manifest's
 *  objectModel commands are, like OUTPUT_MODEL's. */
export const ANIM_MODEL = defineMessages("slide.animModel", {
  addAnimation: "Add an animation",
  removeAnimation: "Remove an animation",
  setAnimationTiming: "Set an animation's timing",
  moveAnimation: "Move an animation",
  listAnimations: "List a slide's animations",
  previewAnimations: "Preview a slide's animations",
});

/** The menu items this bundle adds (menu.ts): the path stays English (it is
 *  the item's identity) and the shell shows each segment through this. */
defineMessages("menu", {
  Slide: "Slide",
  "Open PowerPoint deck…": "Open PowerPoint deck…",
  "Export PowerPoint deck…": "Export PowerPoint deck…",
  "New slide": "New slide",
  "Duplicate slide": "Duplicate slide",
  "Delete slide": "Delete slide",
  "Move slide up": "Move slide up",
  "Move slide down": "Move slide down",
  "Previous slide": "Previous slide",
  "Next slide": "Next slide",
  "New comment": "New comment",
  "Slide Show": "Slide Show",
  "From Beginning": "From Beginning",
  "From Current Slide": "From Current Slide",
  "Presenter View": "Presenter View",
  "Rehearse Timings": "Rehearse Timings",
  "Slide Sorter": "Slide Sorter",
  "Shapes…": "Shapes…",
  Animations: "Animations",
  "Animation Pane": "Animation Pane",
  "Preview Animations": "Preview Animations",
  "Animation Painter": "Animation Painter",
  "Export…": "Export…",
  "Save as template…": "Save as template…",
  "Custom Shows…": "Custom Shows…",
  "Add Section": "Add Section",
  Design: "Design",
  Themes: "Themes",
  "Browse for Themes…": "Browse for Themes…",
  // The Direct Layout routes (editor ADR 1248; menu-routes.ts): the
  // Presentations directory and its section headings, File ▸ Open by
  // format and Other formats, Insert ▸ Slide media. The former segments
  // above stay: search reads a moved row's old path through them.
  Presentations: "Presentations",
  "Slide editing": "Slide editing",
  Presenting: "Presenting",
  "Slide sorter": "Slide sorter",
  "Slide master": "Slide master",
  "Open by format": "Open by format",
  "Other formats": "Other formats",
  "PowerPoint deck…": "PowerPoint deck…",
  "Export presentation…": "Export presentation…",
  "Save as presentation template…": "Save as presentation template…",
  "Slide media": "Slide media",
  "Pictures…": "Pictures…",
  "Icons…": "Icons…",
  "Format Painter": "Format Painter",
  "Copy formatting": "Copy formatting",
  "Paste formatting": "Paste formatting",
  "SmartArt text pane": "SmartArt text pane",
  "Reset slide": "Reset slide",
});

/** The palette category of this bundle's commands (an identity, labelled
 *  through the shell). */
defineMessages("commandCategory", {
  Slide: "Slide",
});

export const DECK = defineMessages("slide.deck", {
  format: "PowerPoint presentation (.pptx)",
  templateFormat: "PowerPoint template (.potx)",
  untitled: "Presentation",
  fromTemplate:
    "Opened the template “{name}” as a new presentation. The template itself stays as it is.",
  cannotOpen:
    "This host cannot open a native document, so a PowerPoint deck cannot be opened.",
  unreadable: "the file is damaged or is not a PowerPoint presentation",
  cannotWrite:
    "This host cannot hand over the document, so the deck cannot be written.",
  notFromDeck:
    "This document was not opened from a PowerPoint deck, so it cannot be exported as one yet.",
  fontsUsed: "Fonts used: {fonts}",
  /** What a deck's pages are called, as the words read inside a sentence
   *  (extensions ADR 1111): the host says "Slide 3", "Go to slide 3". */
  pageNounOne: "slide",
  pageNounOther: "slides",
  // A ")" right after a "}" ends a message object for the strings guard,
  // which reads these calls as text: the parentheses close in a second
  // literal.
  fontRefused:
    "The embedded font “{family}” ({style}" +
    ") was not loaded: {reason}. Text set in it is drawn in a substitute.",
});

/** What an empty placeholder asks for on screen (slide ADR 731):
 *  PowerPoint's words. */
export const PROMPTS = defineMessages("slide.prompts", {
  title: "Click to add title",
  subtitle: "Click to add subtitle",
  text: "Click to add text",
});

/** The PowerPoint file as the document of an application (slide ADR 730). */
export const KIND = defineMessages("slide.deckKind", {
  title: "PowerPoint presentation",
  blankName: "Untitled.pptx",
  pptx: "PowerPoint presentation",
  potx: "PowerPoint template",
  ppsx: "PowerPoint slide show",
  changesLost:
    "{count, plural, one {# change that could not be written into the PowerPoint file. Activity and errors names it.} other {# changes that could not be written into the PowerPoint file. Activity and errors names them.}}",
  exportOriginal: "Export the original file…",
  exportingOriginal: "export the original file",
  noOriginal: "This presentation was not opened from a PowerPoint file.",
});

export const CHARTS = defineMessages("slide.charts", {
  title: "Chart data",
  done: "Done",
  fullScreen: "Full screen",
  backToSlide: "Back to slide",
  noEditor:
    "Editing chart data needs paged.sheet's workbook editor, which this editor does not load.",
  failed: "The chart's workbook could not be opened.",
});

/** The typed twins' titles (output/commands.ts), worded as the manifest's
 *  objectModel commands are: what a script or the palette's typed list
 *  reads, not the Export view's button labels. */
export const OUTPUT_MODEL = defineMessages("slide.outputModel", {
  saveAsTemplate: "Save as template",
  customShows: "Custom shows",
  exportPdf: "Export PDF (slides, handouts, notes pages)",
  exportOutline: "Export the outline",
  exportVideo: "Create a video (MP4)",
  setCustomShow: "Set a custom show",
  renameCustomShow: "Rename a custom show",
  deleteCustomShow: "Delete a custom show",
  playCustomShow: "Play a custom show",
  sections: "List the sections",
  renameSection: "Rename a section",
  moveSection: "Move a section",
  deleteSection: "Remove a section",
});

/** File ▸ Export, custom shows and sections (output/, slide ADR 720). */
export const OUTPUT = defineMessages("slide.output", {
  title: "Export",
  export: "Export…",
  saveAsTemplate: "Save as template…",
  customShows: "Custom shows…",
  addSection: "Add section",
  untitledSection: "Untitled Section",
  pdf: "Create PDF",
  pdfLayout: "Layout",
  layoutSlides: "Full page slides",
  layoutHandouts: "Handouts",
  layoutNotes: "Notes pages",
  perPage: "Slides per page",
  paper: "Paper",
  includeHidden: "Include hidden slides",
  exportPdf: "Export PDF",
  outline: "Outline",
  outlineRtf: "Outline (.rtf)",
  outlineTxt: "Outline (.txt)",
  template: "PowerPoint template (.potx)",
  templateHint:
    "A template opens as a new, untitled presentation built on this one.",
  video: "Create a video",
  resolution: "Resolution",
  fps: "Frames per second",
  secondsPerSlide: "Seconds on each slide",
  recordedTimings: "Use recorded timings",
  exportVideo: "Create video",
  cancel: "Cancel",
  running: "{done} of {total}",
  saved: "Saved {file}",
  failed: "The export failed: {reason}",
  replaced:
    "{count} characters of the notes are not in the PDF's standard font and print as “?”.",
  busy: "An export is running.",
  noGpu: "Without WebGPU the video's transitions are cuts.",
  showsTitle: "Custom shows",
  showsEmpty: "No custom shows. Name one and pick its slides.",
  showName: "Name",
  newShow: "New show",
  play: "Show",
  rename: "Rename",
  delete: "Delete",
  inShow: "In the show",
  moveUp: "Move up",
  moveDown: "Move down",
  section: "Section",
  renameSection: "Rename section",
  removeSection: "Remove section",
  sectionUp: "Move section up",
  sectionDown: "Move section down",
  sectionSlides: "{count} slides",
  // Direct Layout 28.09: the Custom shows panel.
  show: "Show",
  playbackOrder: "Playback order",
  deckSlide: "Deck slide {number}",
  firstVisit: "first visit",
  secondVisit: "second visit",
  nthVisit: "visit {n}",
  untitledSlide: "Slide {number}",
  removeFromShow: "Remove from show",
  deleteShow: "Delete show",
  playShow: "Play show",
  addSlides: "Add slides",
  slideToAdd: "Slide to add",
  deckIntact: "Reordering here leaves the {count}-slide deck intact.",
  nameTaken: "Another show is already named “{name}”. Choose another name.",
  nameEmpty: "A show needs a name.",
});

export const TEMPLATE = defineMessages("slide.template", {
  noSlide: "The deck has no slide {slide}.",
  onNoSlide: "The field's item is on no slide of this deck.",
  notPlaceholder:
    "The field's item is not a placeholder, and the field names none.",
  noPlaceholder: "Slide {slide} has no {type} placeholder.",
  noPlaceholderAt:
    "Slide {slide} has no {type} placeholder with index {index}.",
  deniedDocument:
    "The template does not permit {permission} on the document, which this field needs.",
  deniedTarget:
    "The template does not permit {permission} on {target}, which is outside this field.",
  refused: "the deck refused the value",
  placeholderTextTitle: "Slide placeholder text",
  mustBeText: "A placeholder's text must be text.",
  oneLine: "A title is one line and cannot hold a line break.",
  noText: "The placeholder holds no text (a picture or a chart).",
  shownTitle: "Slide shown",
  yesOrNo: "Whether a slide is shown is yes or no.",
  cannotHide:
    "The template does not let a filler show or hide slides: it must grant document.metadata to the whole document.",
});

/** Slide W4's content verbs: pictures and icons, the format painter, the
 *  SmartArt text pane (content-commands.ts). */
export const CONTENT = defineMessages("slide.content", {
  insertPicture: "Insert picture…",
  insertIcon: "Insert icon…",
  formatPainter: "Format Painter",
  formatPainterOff: "Put the Format Painter down",
  formatPainterArmed:
    "Click a shape to give it this formatting (twice quickly: keep painting; Esc stops).",
  insertVideo: "Insert video…",
  insertAudio: "Insert audio…",
  copyFormat: "Copy formatting",
  pasteFormat: "Paste formatting",
  smartArtText: "SmartArt text pane",
  smartArtPoints: "Read a SmartArt diagram's text",
  setSmartArtText: "Set a SmartArt point's text",
});

/** The SmartArt text pane (panels/smartart-panel.tsx). */
export const SMARTART = defineMessages("slide.smartart", {
  title: "SmartArt text",
  empty: "Select a SmartArt graphic to edit its text.",
  heading: "Type your text here",
  point: "Point {number}",
  hint: "Enter writes the text; Shift+Enter breaks the line within the point. Points are edited, not added: the diagram keeps its layout.",
  // Direct Layout 28.11: the active point's keys, a hidden point's reason.
  editing: "Enter saves · Shift+Enter adds a line · Escape cancels",
  savePoint: "Save point",
  cancel: "Cancel",
  hidden: "Read-only · this layout shows no shape for it",
  saved: "Point {number} saved.",
});

/** Presentations ▸ Themes and the deck's document styles (slide ADRs 713, 719;
 *  panels/design-panel.tsx). */
export const DESIGN = defineMessages("slide.design", {
  title: "Presentation themes",
  openDesign: "Design",
  themes: "Themes",
  variants: "Variants",
  thisPresentation: "This presentation",
  browse: "Browse for Themes…",
  listThemes: "List the themes",
  applyTheme: "Apply a theme",
  variant: "Variant: {name}",
  current: "{name}",
  fonts: "{major} / {minor}",
  empty: "Open a PowerPoint deck to change its theme.",
  missing: "{count} references missing",
  remap: "Remap",
  remapReference: "Remap a theme reference",
  remapTo: "Replace {id} with",
  none: "(none)",
  refused: "The theme could not be applied.",
  note: "A theme recolors every theme color of the deck and sets its heading and body fonts, in one undo step.",
  // Direct Layout 28.12: scope and fonts first, a local preview, one apply.
  scope: "Applies to all {count} slides and their layouts.",
  themeFonts: "Headings {major} · Body {minor}",
  substituted: "{family} is not available here; another font stands in.",
  previewTheme: "Preview {name}",
  previewing: "Preview · {name}",
  previewAlt: "The current slide under {name}",
  previewNote: "Nothing changes until you apply it.",
  noPreview: "This host cannot draw a preview.",
  applyDeck: "Apply to all {count} slides",
  cancel: "Cancel",
  applied: "{name} applied to all {count} slides.",
});

defineTranslations("de", de);

/** The Slide Master view and the layout verbs (slide ADR 712). */
export const MASTERS = defineMessages("slide.masters", {
  slideMaster: "Slide master",
  closeMaster: "Close master view",
  empty: "This deck has no slide masters.",
  master: "Slide master",
  layout: "Layout",
  usedBy: "{count, plural, one {Used by # slide} other {Used by # slides}}",
  unused: "Not used",
  rename: "Rename",
  preserve: "Preserve",
  deleteLayout: "Delete layout",
  insertPlaceholder: "Insert placeholder",
  placeholders: "Placeholders",
  deletePlaceholder: "Delete placeholder",
  textSize: "Text size",
  textStyle: "Font style",
  apply: "Apply",
  changeLayout: "Change layout",
  resetSlide: "Reset slide",
  newSlideFrom: "New slide from layout",
  listLayouts: "List the masters and layouts",
  renameLayout: "Rename a master or layout",
  setPreserve: "Preserve a master or layout",
  deleteLayoutTyped: "Delete a layout no slide uses",
  insertPlaceholderTyped: "Insert a placeholder on a layout",
  setPlaceholderStyle: "Set a layout placeholder's text style",
  phBody: "Content",
  phTitle: "Title",
  phPic: "Picture",
  phChart: "Chart",
  phTbl: "Table",
  phMedia: "Media",
  phDt: "Date",
  phFtr: "Footer",
  phSldNum: "Slide number",
});

/** The deck's control bar (Direct Layout 09.67, slide ADR 727). */
export const TEXT_BAR = defineMessages("slide.textBar", {
  steps: "Size step",
  larger: "Larger",
  smaller: "Smaller",
  emphasis: "Emphasis",
  bold: "Bold",
  italic: "Italic",
  underline: "Underline",
  lists: "Lists",
  bullets: "Bullets",
  numbering: "Numbering",
  lineSpacing: "Line spacing",
});

export const DECK_BAR = defineMessages("slide.deckBar", {
  slide: "Slide",
  slideOf: "{at} of {of}",
  previous: "Previous slide",
  next: "Next slide",
  layout: "Layout",
  insert: "Insert",
  picture: "Picture",
  shapes: "Shapes",
  transition: "Transition",
  none: "None",
  duration: "Duration",
  preview: "Preview",
  previewTitle:
    "Preview the transition: slide {at}, then this slide {of}; back on this slide when the preview ends",
  previewFirst: "The first slide has no slide before it to preview from",
  notes: "Notes",
  openNotes: "Open notes",
  show: "Slide show",
  fromSlide: "From slide {at}",
  showTitle:
    "Start the slide show on this slide; the editor comes back to the slide it ends on",
  placeholder: "Placeholder",
  noPlaceholder: "No placeholder selected",
  fit: "Fit",
  focus: "Focus",
  replaceHere: "Replace on this slide",
  viewMaster: "View master",
  needsPicture: "Select a picture placeholder",
  needsNothing: "Select nothing to set the slide itself",
  newSlide: "New slide",
  position: "Slide {at} of {of}",
  zoom: "{percent} %",
});
