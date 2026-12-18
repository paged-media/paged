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

// The Shapes panel's names (Direct Layout 28.07): each DrawingML preset by
// the plain name PowerPoint gives it, for the gallery's search, tooltips
// and accessible names alike, with the words a user may look for it by
// (its look: "diamond" finds Flowchart: Decision). The preset identifier
// stays searchable too. A preset this table does not know is named from
// its identifier.

/** PowerPoint's names of the presets, by identifier. */
const NAMES: Record<string, string> = {
  // Lines
  line: "Line",
  lineInv: "Line",
  straightConnector1: "Arrow",
  bentConnector2: "Elbow Connector",
  bentConnector3: "Elbow Connector",
  bentConnector4: "Elbow Connector",
  bentConnector5: "Elbow Connector",
  curvedConnector2: "Curved Connector",
  curvedConnector3: "Curved Connector",
  curvedConnector4: "Curved Connector",
  curvedConnector5: "Curved Connector",
  // Rectangles
  rect: "Rectangle",
  roundRect: "Rectangle: Rounded Corners",
  snip1Rect: "Rectangle: Single Corner Snipped",
  snip2SameRect: "Rectangle: Top Corners Snipped",
  snip2DiagRect: "Rectangle: Diagonal Corners Snipped",
  snipRoundRect: "Rectangle: Top Corners One Rounded and One Snipped",
  round1Rect: "Rectangle: Single Corner Rounded",
  round2SameRect: "Rectangle: Top Corners Rounded",
  round2DiagRect: "Rectangle: Diagonal Corners Rounded",
  // Basic Shapes
  ellipse: "Oval",
  triangle: "Isosceles Triangle",
  rtTriangle: "Right Triangle",
  parallelogram: "Parallelogram",
  trapezoid: "Trapezoid",
  nonIsoscelesTrapezoid: "Trapezoid: Non-isosceles",
  diamond: "Diamond",
  pentagon: "Pentagon",
  hexagon: "Hexagon",
  heptagon: "Heptagon",
  octagon: "Octagon",
  decagon: "Decagon",
  dodecagon: "Dodecagon",
  pie: "Partial Circle",
  pieWedge: "Pie Wedge",
  chord: "Chord",
  teardrop: "Teardrop",
  frame: "Frame",
  halfFrame: "Half Frame",
  corner: "L-Shape",
  diagStripe: "Diagonal Stripe",
  plus: "Cross",
  plaque: "Plaque",
  can: "Cylinder",
  cube: "Cube",
  bevel: "Rectangle: Beveled",
  donut: "Circle: Hollow",
  noSmoking: '"No" Symbol',
  blockArc: "Block Arc",
  foldedCorner: "Rectangle: Folded Corner",
  smileyFace: "Smiley Face",
  heart: "Heart",
  lightningBolt: "Lightning Bolt",
  sun: "Sun",
  moon: "Moon",
  cloud: "Cloud",
  arc: "Arc",
  bracketPair: "Double Bracket",
  bracePair: "Double Brace",
  leftBracket: "Left Bracket",
  rightBracket: "Right Bracket",
  leftBrace: "Left Brace",
  rightBrace: "Right Brace",
  chartPlus: "Chart Plus",
  chartStar: "Chart Star",
  chartX: "Chart X",
  cornerTabs: "Corner Tabs",
  plaqueTabs: "Plaque Tabs",
  squareTabs: "Square Tabs",
  funnel: "Funnel",
  gear6: "Gear: 6 Teeth",
  gear9: "Gear: 9 Teeth",
  // Block Arrows
  rightArrow: "Arrow: Right",
  leftArrow: "Arrow: Left",
  upArrow: "Arrow: Up",
  downArrow: "Arrow: Down",
  leftRightArrow: "Arrow: Left-Right",
  upDownArrow: "Arrow: Up-Down",
  quadArrow: "Arrow: Quad",
  leftRightUpArrow: "Arrow: Left-Right-Up",
  bentArrow: "Arrow: Bent",
  uturnArrow: "Arrow: U-Turn",
  leftUpArrow: "Arrow: Left-Up",
  bentUpArrow: "Arrow: Bent-Up",
  curvedRightArrow: "Arrow: Curved Right",
  curvedLeftArrow: "Arrow: Curved Left",
  curvedUpArrow: "Arrow: Curved Up",
  curvedDownArrow: "Arrow: Curved Down",
  stripedRightArrow: "Arrow: Striped Right",
  notchedRightArrow: "Arrow: Notched Right",
  homePlate: "Arrow: Pentagon",
  chevron: "Arrow: Chevron",
  rightArrowCallout: "Callout: Right Arrow",
  downArrowCallout: "Callout: Down Arrow",
  leftArrowCallout: "Callout: Left Arrow",
  upArrowCallout: "Callout: Up Arrow",
  leftRightArrowCallout: "Callout: Left-Right Arrow",
  upDownArrowCallout: "Callout: Up-Down Arrow",
  quadArrowCallout: "Callout: Quad Arrow",
  circularArrow: "Arrow: Circular",
  leftCircularArrow: "Arrow: Circular Left",
  leftRightCircularArrow: "Arrow: Circular Left-Right",
  swooshArrow: "Arrow: Swoosh",
  // Equation Shapes
  mathPlus: "Plus Sign",
  mathMinus: "Minus Sign",
  mathMultiply: "Multiplication Sign",
  mathDivide: "Division Sign",
  mathEqual: "Equals",
  mathNotEqual: "Not Equal",
  // Flowchart
  flowChartProcess: "Flowchart: Process",
  flowChartAlternateProcess: "Flowchart: Alternate Process",
  flowChartDecision: "Flowchart: Decision",
  flowChartInputOutput: "Flowchart: Data",
  flowChartPredefinedProcess: "Flowchart: Predefined Process",
  flowChartInternalStorage: "Flowchart: Internal Storage",
  flowChartDocument: "Flowchart: Document",
  flowChartMultidocument: "Flowchart: Multidocument",
  flowChartTerminator: "Flowchart: Terminator",
  flowChartPreparation: "Flowchart: Preparation",
  flowChartManualInput: "Flowchart: Manual Input",
  flowChartManualOperation: "Flowchart: Manual Operation",
  flowChartConnector: "Flowchart: Connector",
  flowChartOffpageConnector: "Flowchart: Off-page Connector",
  flowChartPunchedCard: "Flowchart: Card",
  flowChartPunchedTape: "Flowchart: Punched Tape",
  flowChartSummingJunction: "Flowchart: Summing Junction",
  flowChartOr: "Flowchart: Or",
  flowChartCollate: "Flowchart: Collate",
  flowChartSort: "Flowchart: Sort",
  flowChartExtract: "Flowchart: Extract",
  flowChartMerge: "Flowchart: Merge",
  flowChartOfflineStorage: "Flowchart: Offline Storage",
  flowChartOnlineStorage: "Flowchart: Stored Data",
  flowChartDelay: "Flowchart: Delay",
  flowChartMagneticTape: "Flowchart: Sequential Access Storage",
  flowChartMagneticDisk: "Flowchart: Magnetic Disk",
  flowChartMagneticDrum: "Flowchart: Direct Access Storage",
  flowChartDisplay: "Flowchart: Display",
  // Stars and Banners
  irregularSeal1: "Explosion: 8 Points",
  irregularSeal2: "Explosion: 14 Points",
  star4: "Star: 4 Points",
  star5: "Star: 5 Points",
  star6: "Star: 6 Points",
  star7: "Star: 7 Points",
  star8: "Star: 8 Points",
  star10: "Star: 10 Points",
  star12: "Star: 12 Points",
  star16: "Star: 16 Points",
  star24: "Star: 24 Points",
  star32: "Star: 32 Points",
  ribbon2: "Ribbon: Tilted Up",
  ribbon: "Ribbon: Tilted Down",
  ellipseRibbon2: "Ribbon: Curved and Tilted Up",
  ellipseRibbon: "Ribbon: Curved and Tilted Down",
  leftRightRibbon: "Ribbon: Left-Right",
  verticalScroll: "Scroll: Vertical",
  horizontalScroll: "Scroll: Horizontal",
  wave: "Wave",
  doubleWave: "Double Wave",
  // Callouts
  wedgeRectCallout: "Speech Bubble: Rectangle",
  wedgeRoundRectCallout: "Speech Bubble: Rectangle with Corners Rounded",
  wedgeEllipseCallout: "Speech Bubble: Oval",
  cloudCallout: "Thought Bubble: Cloud",
  borderCallout1: "Callout: Line",
  borderCallout2: "Callout: Bent Line",
  borderCallout3: "Callout: Double Bent Line",
  accentCallout1: "Callout: Line with Accent Bar",
  accentCallout2: "Callout: Bent Line with Accent Bar",
  accentCallout3: "Callout: Double Bent Line with Accent Bar",
  callout1: "Callout: Line with No Border",
  callout2: "Callout: Bent Line with No Border",
  callout3: "Callout: Double Bent Line with No Border",
  accentBorderCallout1: "Callout: Line with Border and Accent Bar",
  accentBorderCallout2: "Callout: Bent Line with Border and Accent Bar",
  accentBorderCallout3: "Callout: Double Bent Line with Border and Accent Bar",
  // Action Buttons
  actionButtonBackPrevious: "Action Button: Go Back or Previous",
  actionButtonForwardNext: "Action Button: Go Forward or Next",
  actionButtonBeginning: "Action Button: Go to Beginning",
  actionButtonEnd: "Action Button: Go to End",
  actionButtonHome: "Action Button: Go Home",
  actionButtonInformation: "Action Button: Get Information",
  actionButtonReturn: "Action Button: Go Back",
  actionButtonMovie: "Action Button: Video",
  actionButtonDocument: "Action Button: Document",
  actionButtonSound: "Action Button: Sound",
  actionButtonHelp: "Action Button: Help",
  actionButtonBlank: "Action Button: Blank",
};

/** More words a preset is found by: what it looks like. */
const LOOKS: Record<string, readonly string[]> = {
  flowChartDecision: ["diamond", "choice", "branch"],
  flowChartProcess: ["rectangle", "step"],
  flowChartAlternateProcess: ["rounded rectangle"],
  flowChartTerminator: ["pill", "start", "end"],
  flowChartConnector: ["circle"],
  flowChartInputOutput: ["parallelogram"],
  flowChartMagneticDisk: ["cylinder", "database"],
  flowChartPreparation: ["hexagon"],
  flowChartDocument: ["page", "file"],
  flowChartMultidocument: ["pages", "files"],
  ellipse: ["circle", "ellipse"],
  rect: ["square", "box"],
  roundRect: ["rounded rectangle", "rounded square"],
  can: ["cylinder", "database"],
  triangle: ["triangle"],
  plus: ["plus"],
  donut: ["ring", "donut"],
  noSmoking: ["prohibited", "not allowed"],
  wedgeRectCallout: ["speech", "comment"],
  wedgeRoundRectCallout: ["speech", "comment"],
  wedgeEllipseCallout: ["speech", "comment"],
  cloudCallout: ["thought"],
  rightArrow: ["next", "forward"],
  leftArrow: ["back", "previous"],
  homePlate: ["pentagon arrow", "tag"],
  chevron: ["chevron"],
  star5: ["star"],
  heart: ["love"],
  lightningBolt: ["flash", "lightning"],
  sun: ["weather"],
  gear6: ["settings", "cog"],
  gear9: ["settings", "cog"],
  mathEqual: ["equal"],
  mathMultiply: ["times", "cross"],
  straightConnector1: ["connector", "arrow line"],
};

/** The name a preset is shown and announced by. */
export function shapeName(prst: string): string {
  return NAMES[prst] ?? humanise(prst);
}

/** The short name, without the family PowerPoint puts before the colon
 *  ("Decision" of "Flowchart: Decision"). */
export function shortShapeName(prst: string): string {
  const name = shapeName(prst);
  const at = name.indexOf(": ");
  return at < 0 ? name : name.slice(at + 2);
}

/** The family before the colon, or null ("Flowchart"). */
export function shapeFamily(prst: string): string | null {
  const name = shapeName(prst);
  const at = name.indexOf(": ");
  return at < 0 ? null : name.slice(0, at);
}

/** The words a preset is found by, besides its name. */
export function shapeLooks(prst: string): readonly string[] {
  return LOOKS[prst] ?? [];
}

/** Whether `prst` answers `query` (its name, its look, its identifier). */
export function shapeMatches(prst: string, query: string): boolean {
  const q = query.trim().toLowerCase();
  if (q === "") return true;
  const words = [shapeName(prst), prst, ...shapeLooks(prst)].map((w) =>
    w.toLowerCase(),
  );
  return q.split(/\s+/).every((part) => words.some((w) => w.includes(part)));
}

/** A name from an identifier: "nonIsoscelesTrapezoid" → "Non isosceles trapezoid". */
function humanise(prst: string): string {
  const words = prst
    .replace(/([a-z])([A-Z0-9])/g, "$1 $2")
    .toLowerCase()
    .trim();
  return words.charAt(0).toUpperCase() + words.slice(1);
}
