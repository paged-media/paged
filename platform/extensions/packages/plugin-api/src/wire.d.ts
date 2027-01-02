// GENERATED — do not edit. Vendored verbatim from the published
// @paged-media/canvas-wasm .d.ts (tsify output from paged-media/core,
// AGPL-3.0-only OR PMEL). Sync: node scripts/sync-wire.mjs · Check: --check.
// Synced from @paged-media/canvas-wasm@0.93.0-dev
/// <reference lib="esnext.disposable" />
/* tslint:disable */
/* eslint-disable */

export type MainToWorker = MainToWorkerKind & {
    seq: number;
    protocol: ProtocolVersion;
    doc?: string;
};

export type WorkerToMain = WorkerToMainKind & {
    seq: number | null;
    protocol: ProtocolVersion;
    doc?: string;
};



export type TableLineRestoreJson = string;

export interface FlowGrowRule {
    max_pages?: number | null;
    copy_frame_options?: boolean;
    master?: string | null;
    first_master?: string | null;
    even_master?: string | null;
    section_start?: "newPage" | "oddPage" | "evenPage";
}


/**
 * A bezier path segment in frame-content coordinates (points).
 */
export type ScenePathSeg = { op: "moveTo"; x: number; y: number } | { op: "lineTo"; x: number; y: number } | { op: "cubicTo"; cx1: number; cy1: number; cx2: number; cy2: number; x: number; y: number } | { op: "close" };

/**
 * A break between the runs of a styled value.
 */
export type RunBreak = "line" | "paragraph";

/**
 * A brush of the program or of the document.
 */
export interface BrushInfo {
    id: string;
    /**
     * In English for one of the program.
     */
    name: string;
    /**
     * `basic`, `artistic` and `decorative` are the program\'s; `document`.
     */
    library: string;
    type: BrushType;
    /**
     * All of them.
     */
    settings: BrushSettings;
    /**
     * None for the outline of its type.
     */
    art?: BrushOutline;
}

/**
 * A byte buffer that crosses the message channel. Wraps `Vec<u8>`
 * so transferable-via-`postMessage` semantics are explicit at call
 * sites; the wasm crate decides whether to clone or transfer based
 * on whether the value is the JS-side `Uint8Array` or a Rust-side
 * `Vec`. The wire form is whatever serde produces for `Vec<u8>` —
 * JSON renders an array of numbers; future binary protocols (CBOR
 * / messagepack) render a real bytes blob without code change.
 */
export type ByteBuf = number[];

/**
 * A change of one property of a style.
 */
export interface StyleChange {
    path: string;
    value: unknown;
}

/**
 * A colour of some artwork.
 */
export interface ArtworkColor {
    swatch: string;
    name: string;
    /**
     * `#rrggbb`, as the page shows it.
     */
    rgb: string;
    /**
     * `process`, `spot`, …
     */
    model: string;
    uses: number;
    /**
     * The items it paints, a gradient\'s stops among them.
     */
    items: ElementId[];
    /**
     * The tints under 100 it is used at.
     */
    tints?: number[];
    /**
     * What it becomes: a swatch, or `#rrggbb`.
     */
    to?: string;
}

/**
 * A colour stop of a [`RasterOp::GradientMap`]: where (0..=1) and which
 * colour (RGB 0..=1).
 */
export interface GradientMapStop {
    at: number;
    color: [number, number, number];
}

/**
 * A compositing blend mode for [`SceneItem::FillPathBlend`] (C-1.4).
 * Mirrors the CSS-relevant subset of the display list\'s
 * [`BlendMode`] — `Normal` is intentionally absent (a normal fill is
 * just [`SceneItem::FillPath`]). Maps 1:1 to [`BlendMode`] at
 * lowering, so a plugin\'s `mix-blend-mode` composites identically to
 * a native IDML transparency blend.
 */
export type SceneBlendMode = "multiply" | "screen" | "overlay" | "darken" | "lighten" | "colorDodge" | "colorBurn" | "hardLight" | "softLight" | "difference" | "exclusion" | "hue" | "saturation" | "color" | "luminosity";

/**
 * A condition on text.
 */
export interface ConditionFact {
    id: string;
    name: string;
    visible: boolean;
}

/**
 * A content-space mutation.
 *
 * Behind the default `mutations` feature: its payload types come from
 * `paged-mutate`, which the read-only viewer must not link (the crate docs).
 */
export type Mutation = { op: "insertText"; args: { storyId: string; offset: number; text: string; cell?: TextCellAddr | null } } | { op: "deleteRange"; args: { storyId: string; start: number; end: number; cell?: TextCellAddr | null } } | { op: "formatInsertedText"; args: { storyId: string; offset: number; formatting: string; cell?: TextCellAddr | null } } | { op: "applyStyle"; args: { storyId: string; start: number; end: number; style: string; scope: StyleScope; cell?: TextCellAddr | null; paragraph?: number | null } } | { op: "insertField"; args: { storyId: string; offset: number; field: FieldKind; contentOffset?: number } } | { op: "insertAnchoredFrame"; args: { storyId: string; offset: number; width: number; height: number; imageUri?: string | null; paragraph?: number | null; kind?: AnchoredFrameInsertKind | null; layout?: AnchoredLayoutSpec | null; cell?: TextCellAddr | null } } | { op: "insertHyperlink"; args: { storyId: string; start: number; end: number; url: string; page?: PageId | null; anchor?: string | null } } | { op: "insertFootnote"; args: { storyId: string; offset: number; paragraph?: number | null; text?: string } } | { op: "deleteFootnote"; args: { storyId: string; footnoteId: string } } | { op: "deleteHyperlink"; args: { hyperlinkId: string } } | { op: "insertItemHyperlink"; args: { item: string; url?: string; page?: PageId | null; name?: string | null } } | { op: "editHyperlink"; args: { hyperlinkId: string; name?: string | null; url?: string | null; page?: PageId | null; anchor?: string | null } } | { op: "updateTableOfContents"; args: { storyId: string } } | { op: "generateIndex"; args: { storyId: string } } | { op: "updateCrossReferences"; args: { sourceId?: string | null } } | { op: "insertNote"; args: { storyId: string; offset: number; paragraph?: number | null; text?: string; user?: string | null; date?: string | null } } | { op: "editNote"; args: { noteId: string; text: string; date?: string | null } } | { op: "deleteNote"; args: { noteId: string } } | { op: "acceptTrackedChange"; args: { storyId: string; offset: number } } | { op: "rejectTrackedChange"; args: { storyId: string; offset: number } } | { op: "convertNoteToText"; args: { noteId: string } } | { op: "createBookmark"; args: { name: string; page?: PageId | null; destination?: string | null; parent?: string | null; index?: number | null } } | { op: "deleteBookmark"; args: { bookmarkId: string } } | { op: "renameBookmark"; args: { bookmarkId: string; name: string } } | { op: "insertEndnote"; args: { storyId: string; offset: number; paragraph?: number | null; text?: string } } | { op: "deleteEndnote"; args: { endnoteId: string } } | { op: "convertFootnoteToEndnote"; args: { storyId: string; footnoteId: string } } | { op: "moveBookmark"; args: { bookmarkId: string; parent?: string | null; index?: number | null } } | { op: "setFieldValue"; args: { storyId: string; offset: number; value?: string | null } } | { op: "placeImage"; args: { elementId: string; uri: string; fit?: string | null } } | { op: "replaceImageBytes"; args: { elementId: string; bytes?: number[] | null } } | { op: "relinkImage"; args: { elementId: string; uri: string; bytes?: number[] | null } } | { op: "moveFrame"; args: { frameId: string; transform: [number, number, number, number, number, number] } } | { op: "resizeFrame"; args: { frameId: string; bounds: [number, number, number, number] } } | { op: "linkFrames"; args: { from: string; to: string } } | { op: "unlinkFrames"; args: { frame: string } } | { op: "insertPage"; args: { afterPageId: PageId | null; masterId: string | null } } | { op: "deletePage"; args: { pageId: PageId } } | { op: "setFacingPages"; args: { facing: boolean } } | { op: "resizePage"; args: { pageId: PageId; bounds: [number, number, number, number] } } | { op: "insertFrame"; args: { pageId: PageId; bounds: [number, number, number, number] } } | { op: "insertTextFrame"; args: { pageId: PageId; bounds: [number, number, number, number] } } | { op: "deleteFrame"; args: { frameId: string; withStory?: boolean } } | { op: "insertLine"; args: { pageId: PageId; start: [number, number]; end: [number, number] } } | { op: "insertPath"; args: { pageId: PageId; anchors: PathAnchorSpec[]; open: boolean; smooth?: boolean } } | { op: "setDocumentDefaults"; args: { fillColor: string | null; strokeColor: string | null; strokeWeight: number | null } } | { op: "setTextDefaults"; args: { paragraphStyle?: string | null; characterStyle?: string | null; fontFamily?: string | null; fontStyle?: string | null; pointSize?: number | null; leading?: number | null; textColumnCount?: number | null } } | { op: "setColorSettings"; args: { cmykProfileName: string | null; rgbPolicy: string | null; intent: string | null; bpc: boolean | null; outputIntentProfileName?: string } } | { op: "setProofSetup"; args: { profileName: string | null; simulatePaperWhite?: boolean; intent: string | null } } | { op: "importSwatchLibrary"; args: { bytes: number[]; groupName?: string | null } } | { op: "setInkSetting"; args: { spotId: string; convertToProcess?: boolean; aliasTo?: string | null } } | { op: "setUseStandardLabForSpots"; args: { enabled: boolean } } | { op: "pathPointInsert"; args: { elementId: ElementId; index: number; anchor: PathAnchorSpec; prevSubpathStarts?: number[] | null } } | { op: "pathPointRemove"; args: { elementId: ElementId; index: number } } | { op: "pathOpenAt"; args: { elementId: ElementId; index: number } } | { op: "outlineStroke"; args: { elementId: ElementId; width: number; cap: string; join: string; miterLimit: number } } | { op: "offsetPath"; args: { elementId: ElementId; delta: number; join: string; miterLimit: number; side?: string | null } } | { op: "simplifyPath"; args: { elementId: ElementId; tolerance: number; cornerAngle?: number } } | { op: "closePath"; args: { elementId: ElementId; subpath?: number | null } } | { op: "joinPaths"; args: { elementId: ElementId; otherId: ElementId } } | { op: "pasteInto"; args: { containerId: ElementId; childId: ElementId } } | { op: "releaseFrom"; args: { childId: ElementId } } | { op: "reorderElement"; args: { elementId: ElementId; to: ZOrderTarget } } | { op: "applyOpacityMask"; args: { targetId: ElementId; maskId: ElementId; maskType?: string | null; invert?: boolean | null; clip?: boolean | null } } | { op: "releaseOpacityMask"; args: { targetId: ElementId } } | { op: "attachTextToPath"; args: { elementId: ElementId; storyId: string; pathTypeAlignment?: string | null; flipPathEffect?: string | null; startBracket?: number | null; endBracket?: number | null } } | { op: "detachTextFromPath"; args: { elementId: ElementId } } | { op: "createGroup"; args: { memberIds: ElementId[]; clip?: boolean } } | { op: "dissolveGroup"; args: { groupId: string } } | { op: "duplicateElements"; args: { elementIds: ElementId[]; offset: [number, number] } } | { op: "pasteElements"; args: { snippet: string; pageId: PageId; center?: [number, number] | null } } | { op: "setGroupTransform"; args: { groupId: string; transform?: [number, number, number, number, number, number] | null } } | { op: "setPluginMetadata"; args: { elementId: ElementId; key: string; value?: string | null; caller?: string | null } } | { op: "setPageMetadata"; args: { page: PageId; key: string; value?: string | null; caller?: string | null } } | { op: "setDocumentMetadata"; args: { key: string; value?: string | null; caller?: string | null } } | { op: "pathPointCurveType"; args: { elementId: ElementId; index: number; smooth: boolean } } | { op: "pathPointSet"; args: { elementId: ElementId; index: number; role: PathPointRole; position: [number, number] } } | { op: "batch"; args: { ops: Mutation[]; label?: string } } | { op: "bindCreated"; args: { handle: string } } | { op: "layerSetVisible"; args: { layerId: string; visible: boolean } } | { op: "layerSetLocked"; args: { layerId: string; locked: boolean } } | { op: "layerSetPrintable"; args: { layerId: string; printable: boolean } } | { op: "layerSetName"; args: { layerId: string; name: string } } | { op: "layerMove"; args: { layerId: string; newIndex: number } } | { op: "layerInsert"; args: { position: number; name: string } } | { op: "layerRemove"; args: { layerId: string } } | { op: "setElementProperty"; args: { elementId: ElementId; path: PropertyPath; value: Value } } | { op: "set"; args: { address: string; path: string; value: Value } } | { op: "clearProperty"; args: { address: string; path: string } } | { op: "pathfinderBoolean"; args: { kept: ElementId; others: ElementId[]; kind: PathfinderKind } } | { op: "pathfinderDivide"; args: { elementIds: ElementId[] } } | { op: "pathfinderTrim"; args: { elementIds: ElementId[] } } | { op: "pathfinderMerge"; args: { elementIds: ElementId[] } } | { op: "pathfinderCrop"; args: { elementIds: ElementId[] } } | { op: "pathfinderOutline"; args: { elementIds: ElementId[] } } | { op: "pathfinderMinusBack"; args: { elementIds: ElementId[] } } | { op: "pathfinderFaces"; args: { elementIds: ElementId[]; faces: string[]; mode: FaceSelectMode } } | { op: "splitPath"; args: { elementId: ElementId; pieces: PathPieceSpec[] } } | { op: "createSwatch"; args: { spec: SwatchSpec } } | { op: "editSwatch"; args: { swatchId: string; spec: SwatchSpec } } | { op: "deleteSwatch"; args: { swatchId: string } } | { op: "createGradient"; args: { spec: GradientSpec } } | { op: "editGradient"; args: { gradientId: string; spec: GradientSpec } } | { op: "deleteGradient"; args: { gradientId: string } } | { op: "createColorGroup"; args: { spec: ColorGroupSpec } } | { op: "editColorGroup"; args: { groupId: string; spec: ColorGroupSpec } } | { op: "deleteColorGroup"; args: { groupId: string } } | { op: "createNumberingList"; args: { spec: NumberingListSpec } } | { op: "editNumberingList"; args: { listId: string; spec: NumberingListSpec } } | { op: "deleteNumberingList"; args: { listId: string } } | { op: "createParagraphStyle"; args: { selfId?: string | null; name?: string | null; basedOn?: string | null } } | { op: "renameParagraphStyle"; args: { styleId: string; name: string } } | { op: "deleteParagraphStyle"; args: { styleId: string } } | { op: "createCharacterStyle"; args: { selfId?: string | null; name?: string | null; basedOn?: string | null } } | { op: "renameCharacterStyle"; args: { styleId: string; name: string } } | { op: "deleteCharacterStyle"; args: { styleId: string } } | { op: "createObjectStyle"; args: { selfId?: string | null; name?: string | null; basedOn?: string | null } } | { op: "renameObjectStyle"; args: { styleId: string; name: string } } | { op: "deleteObjectStyle"; args: { styleId: string } } | { op: "createCellStyle"; args: { selfId?: string | null; name?: string | null; basedOn?: string | null } } | { op: "renameCellStyle"; args: { styleId: string; name: string } } | { op: "deleteCellStyle"; args: { styleId: string } } | { op: "createTableStyle"; args: { selfId?: string | null; name?: string | null; basedOn?: string | null } } | { op: "renameTableStyle"; args: { styleId: string; name: string } } | { op: "deleteTableStyle"; args: { styleId: string } } | { op: "setStyleProperty"; args: { collection: StyleCollection; styleId: string; path: PropertyPath; value: Value } } | { op: "setStyleBasedOn"; args: { collection: StyleCollection; styleId: string; basedOn?: string | null } } | { op: "setListLevel"; args: { storyId: string; start: number; end: number; level?: number | null; delta?: number | null } } | { op: "restartNumbering"; args: { storyId: string; start: number; end: number; startAt?: number | null; continueNumbering?: boolean } } | { op: "findReplace"; args: FindReplace } | { op: "updateFields"; args: { storyId?: string | null; offset?: number | null; now?: string | null } } | { op: "insertTextAnchor"; args: { storyId: string; offset: number; contentOffset?: number | null; name: string } } | { op: "deleteTextAnchor"; args: { anchorId: string } } | { op: "insertCrossReference"; args: { storyId: string; offset: number; contentOffset?: number | null; target: CrossReferenceTarget; referTo?: CrossReferenceKind; hyperlink?: boolean | null } } | { op: "insertTableOfContents"; args: { storyId: string; offset: number; contentOffset?: number | null; levels: TocLevelSpec[]; title?: string | null; tocStyleName?: string | null; pageNumbers?: boolean | null; leader?: string | null; tabPosition?: number | null } } | { op: "insertIndexMarker"; args: { storyId: string; offset: number; contentOffset?: number | null; topic: string[]; sortOrder?: string | null } } | { op: "recordChange"; args: { storyId: string; start: number; end: number; cell?: TextCellAddr | null; paragraph?: number | null; change: ChangeSpec } } | { op: "acceptChange"; args: { storyId?: string | null; id?: string | null; author?: string | null } } | { op: "rejectChange"; args: { storyId?: string | null; id?: string | null; author?: string | null } } | { op: "insertComment"; args: { storyId: string; start: number; end: number; cell?: TextCellAddr | null; comment: CommentSpec } } | { op: "replyComment"; args: { parentId: string; comment: CommentSpec } } | { op: "resolveComment"; args: { commentId: string; resolved: boolean } } | { op: "deleteComment"; args: { commentId: string } } | { op: "editComment"; args: { commentId: string; text: string; date?: string | null } } | { op: "insertCommentThread"; args: { anchor: CommentAnchorSpec; threadKind?: string | null; comment: CommentSpec } } | { op: "setCommentAnchor"; args: { threadId: string; anchor: CommentAnchorSpec } } | { op: "setPerson"; args: { person: PersonSpec } } | { op: "setTheme"; args: { theme: ThemeSpec } } | { op: "setThemeColor"; args: { slot: string; value: string } } | { op: "setThemeFonts"; args: { which: string; fonts: ThemeFontsSpec } } | { op: "createThemeFromSwatches"; args: { name?: string; slots: ThemeSlotSwatchSpec[]; relink?: boolean } } | { op: "setStyleThemeFont"; args: { collection: StyleCollection; styleId: string; which?: string | null } } | { op: "insertOval"; args: { pageId: PageId; bounds: [number, number, number, number] } } | { op: "insertGuide"; args: { spreadId: string; orientation: GuideOrientationSpec; position: number; pageIndex?: number; spread?: boolean } } | { op: "moveGuide"; args: { guideId: string; position: number; page?: PageId } } | { op: "deleteGuide"; args: { guideId: string } } | { op: "setConditionVisible"; args: { condition: string; visible: boolean } } | { op: "setFlowGrowRule"; args: { storyId: string; grow: boolean; maxPages?: number | null; copyFrameOptions?: boolean | null; master?: string | null; firstMaster?: string | null; evenMaster?: string | null; sectionStart?: SectionStartSpec | null } } | { op: "createTextVariable"; args: { name: string; contents?: string | null; textBefore?: string | null; textAfter?: string | null } } | { op: "deleteTextVariable"; args: { variableId: string } } | { op: "createXmlTag"; args: { name: string; color?: string | null } } | { op: "deleteXmlTag"; args: { name: string } } | { op: "tagItem"; args: { item: string; tag: string; selfId?: string | null } } | { op: "untagItem"; args: { item: string } } | { op: "tagRange"; args: { storyId: string; start: number; end: number; tag: string; selfId?: string | null } } | { op: "untagRange"; args: { element: string } } | { op: "setXmlAttribute"; args: { element: string; name: string; value?: string | null } } | { op: "activateConditionSet"; args: { set: string } } | { op: "applyMasterToPage"; args: { page: PageId; master?: string | null } } | { op: "duplicatePage"; args: { page: PageId } } | { op: "onMaster"; args: { master: string; mutation: Mutation } } | { op: "createMaster"; args: { master: string; name?: string | null; widthPt?: number; heightPt?: number; duplicateOf?: string | null } } | { op: "deleteMaster"; args: { master: string } } | { op: "renameMaster"; args: { master: string; name?: string | null } } | { op: "setPageOverrides"; args: { page: PageId; overrides: string[] } } | { op: "overrideMasterItems"; args: { page: PageId; items: string[]; emptyText?: boolean } } | { op: "movePage"; args: { page: PageId; after?: PageId | null } } | { op: "placePage"; args: { page: PageId; originPt?: [number, number] | null } } | { op: "createSymbol"; args: { name: string; elementIds: ElementId[]; symbolId?: string | null; replace?: boolean | null; nineSlice?: [number, number, number, number] | null } } | { op: "redefineSymbol"; args: { symbolId: string; elementIds?: ElementId[]; name?: string | null; nineSlice?: number[] | null; replace?: boolean | null } } | { op: "placeSymbolInstance"; args: { symbolId: string; pageId: PageId; at?: [number, number] | null; linear?: [number, number, number, number] | null; nineSlice?: [number, number, number, number] | null } } | { op: "breakSymbolLink"; args: { elementId: ElementId } } | { op: "deleteSymbol"; args: { symbolId: string } } | { op: "expandAppearance"; args: { elementId: ElementId } } | { op: "insertSection"; args: { atPage: PageId; prefix?: string | null; numberingStyle?: string | null; startAt?: number | null } } | { op: "editSection"; args: { sectionId: string; prefix?: string | null | null; numberingStyle?: string | null; startAt?: number | null | null } } | { op: "deleteSection"; args: { sectionId: string } } | { op: "setRowHeight"; args: { storyId: string; tableId: string; row: number; height?: number | null; autoGrow?: boolean | null } } | { op: "setColumnWidth"; args: { storyId: string; tableId: string; col: number; width?: number | null } } | { op: "insertTableRow"; args: { storyId: string; tableId: string; at: number } } | { op: "deleteTableRow"; args: { storyId: string; tableId: string; at: number } } | { op: "insertTableColumn"; args: { storyId: string; tableId: string; at: number } } | { op: "deleteTableColumn"; args: { storyId: string; tableId: string; at: number } } | { op: "insertHeaderRow"; args: { storyId: string; tableId: string } } | { op: "removeHeaderRow"; args: { storyId: string; tableId: string } } | { op: "insertFooterRow"; args: { storyId: string; tableId: string } } | { op: "removeFooterRow"; args: { storyId: string; tableId: string } } | { op: "setCellSpan"; args: { storyId: string; tableId: string; row: number; col: number; rowSpan: number; columnSpan: number } } | { op: "insertTable"; args: { storyId: string; rows: number; cols: number; headerRows?: number; footerRows?: number; columnWidths?: number[]; rowHeights?: number[]; cell?: TextCellAddr | null; paragraph?: number | null; word?: WordTableSpec | null } } | { op: "deleteTable"; args: { storyId: string; tableId: string } } | { op: "setContentControlValue"; args: { storyId: string; controlId: string; value: string } } | { op: "toggleContentControl"; args: { storyId: string; controlId: string } } | { op: "chooseContentControlItem"; args: { storyId: string; controlId: string; index: number } } | { op: "replaceFont"; args: { family: string; style?: string | null; withFamily: string; withStyle?: string | null } } | { op: "setBookmarkDestination"; args: { bookmarkId: string; page?: PageId | null; destination?: string | null } } | { op: "createArticle"; args: { name: string; members?: string[]; index?: number | null } } | { op: "renameArticle"; args: { articleId: string; name: string } } | { op: "deleteArticle"; args: { articleId: string } } | { op: "addArticleMember"; args: { articleId: string; item: string; index?: number | null } } | { op: "removeArticleMember"; args: { articleId: string; item: string } } | { op: "moveArticleMember"; args: { articleId: string; item: string; index: number } } | { op: "anchorFrame"; args: { frameId: string; storyId: string; offset: number; paragraph?: number | null; position?: string | null; xOffset?: number; yOffset?: number } } | { op: "releaseAnchoredFrame"; args: { frameId: string } } | { op: "setStyleExportTag"; args: { styleId: string; exportType: string; tag?: string | null; class?: string | null } } | { op: "removePicture"; args: { elementId: string } } | { op: "fitFrame"; args: { elementId: string; fit: string } } | { op: "setHiddenTextView"; args: { show?: boolean | null } } | { op: "duplicateSpread"; args: { spread: string } } | { op: "setTargetEffectProperty"; args: { elementId: ElementId; target: EffectTargetName; path: PropertyPath; value: Value } } | { op: "setGuideLocked"; args: { guideId: string; locked: boolean } } | { op: "moveFrameToPage"; args: { frameId: string; pageId: PageId; transform: [number, number, number, number, number, number] } } | { op: "applyFieldRemedy"; args: { field: string; frameId: string; remedy?: OverflowRemedy | null } } | { op: "alignItems"; args: AlignItems } | { op: "transformItems"; args: TransformItems } | { op: "resizeItems"; args: ResizeItems } | { op: "arrangeItems"; args: { items: ElementId[]; to: ZOrderTarget } } | { op: "deleteItems"; args: { items: ElementId[] } } | { op: "mergeCells"; args: MergeCells } | { op: "distributeColumns"; args: { tableId: string } } | { op: "repairConstraint"; args: { constraintId: string } } | { op: "createCellStyleFrom"; args: CreateCellStyleFrom } | { op: "createGuides"; args: CreateGuides } | { op: "moveSwatchesToGroup"; args: MoveSwatchesToGroup } | { op: "replaceMaster"; args: ReplaceMaster } | { op: "makeClippingMask"; args: { items: ElementId[] } } | { op: "releaseClippingMask"; args: { items: ElementId[] } } | { op: "clearOverrides"; args: { address: string } } | { op: "insertPolygon"; args: InsertPolygon } | { op: "editAnchors"; args: EditAnchors } | { op: "arrangeArtboards"; args: ArrangeArtboards } | { op: "resizeArtboard"; args: ResizeArtboard } | { op: "nameArtboard"; args: NameArtboard } | { op: "addArtboard"; args: AddArtboard } | { op: "orderArtboard"; args: OrderArtboard } | { op: "setTemplateField"; args: SetTemplateField } | { op: "makeAlternates"; args: MakeAlternates } | { op: "cutPathAt"; args: CutPathAt } | { op: "insertBarcode"; args: InsertBarcode } | { op: "redefineStyle"; args: RedefineStyle } | { op: "createParagraphStyleFrom"; args: CreateParagraphStyleFrom } | { op: "formatText"; args: FormatText } | { op: "insertSlide"; args: InsertSlide } | { op: "deleteSlides"; args: { slides: PageId[] } } | { op: "setSlideLayout"; args: SetSlideLayout } | { op: "resetSlides"; args: { slides: PageId[] } } | { op: "setSlideSection"; args: SetSlideSection } | { op: "insertPlaceholder"; args: InsertPlaceholder } | { op: "deletePlaceholder"; args: { item: ElementId } } | { op: "setPlaceholderStyle"; args: SetPlaceholderStyle } | { op: "applySlideTheme"; args: { theme: SlideTheme } } | { op: "setSmartArtText"; args: SetSmartArtText } | { op: "insertBreak"; args: InsertBreak } | { op: "setPageSetup"; args: SetPageSetup } | { op: "setSectionHeaders"; args: SetSectionHeaders } | { op: "insertMedia"; args: InsertMedia } | { op: "replaceItem"; args: ReplaceItem } | { op: "reversePath"; args: { items: ElementId[] } } | { op: "averageEndpoints"; args: { items: ElementId[] } } | { op: "makeCompoundPath"; args: { items: ElementId[] } } | { op: "releaseCompoundPath"; args: { items: ElementId[] } } | { op: "convertToPath"; args: { items: ElementId[] } } | { op: "createOutlines"; args: { items: ElementId[] } } | { op: "cutPathsAlong"; args: CutPathsAlong } | { op: "erasePathsAlong"; args: ErasePathsAlong } | { op: "joinPathsAlong"; args: JoinPathsAlong } | { op: "buildShapes"; args: BuildShapes } | { op: "reshapePath"; args: ReshapePath } | { op: "makeRepeat"; args: MakeRepeat } | { op: "makePattern"; args: MakePattern } | { op: "makeBlend"; args: MakeBlend } | { op: "putObjectsOnPath"; args: PutObjectsOnPath } | { op: "updateRecipe"; args: UpdateRecipe } | { op: "updateRecipes"; args: UpdateRecipes } | { op: "releaseRecipe"; args: ReleaseRecipe } | { op: "savePatternSwatch"; args: SavePatternSwatch } | { op: "makeLivePaint"; args: MakeLivePaint } | { op: "paintLivePaint"; args: PaintLivePaint } | { op: "closeLivePaintGap"; args: CloseLivePaintGap } | { op: "makeEnvelope"; args: MakeEnvelope } | { op: "expandEnvelope"; args: { items: ElementId[] } } | { op: "setPerspectiveGrid"; args: SetPerspectiveGrid } | { op: "putOnPerspective"; args: PutOnPerspective } | { op: "moveOnPerspective"; args: MoveOnPerspective } | { op: "drawOnPerspective"; args: DrawOnPerspective } | { op: "releaseFromPerspective"; args: { items: ElementId[] } } | { op: "insertArc"; args: InsertArc } | { op: "insertSpiral"; args: InsertSpiral } | { op: "insertRectGrid"; args: InsertRectGrid } | { op: "insertPolarGrid"; args: InsertPolarGrid } | { op: "insertFlare"; args: InsertFlare } | { op: "paintStroke"; args: PaintStroke } | { op: "eraseStroke"; args: EraseStroke } | { op: "liquifyPaths"; args: LiquifyPaths } | { op: "puppetWarp"; args: PuppetWarp } | { op: "replaceSymbol"; args: ReplaceSymbol } | { op: "spraySymbol"; args: SpraySymbol } | { op: "brushSymbols"; args: BrushSymbols } | { op: "recolorArtwork"; args: RecolorArtwork } | { op: "replaceWithPicture"; args: ReplaceWithPicture } | { op: "saveGraphicStyle"; args: SaveGraphicStyle } | { op: "applyGraphicStyle"; args: ApplyGraphicStyle } | { op: "redefineGraphicStyle"; args: RedefineGraphicStyle } | { op: "breakGraphicStyleLink"; args: { items: ElementId[] } } | { op: "renameGraphicStyle"; args: RenameGraphicStyle } | { op: "deleteGraphicStyle"; args: DeleteGraphicStyle } | { op: "mergeGraphicStyles"; args: MergeGraphicStyles } | { op: "importGraphicStyles"; args: ImportGraphicStyles } | { op: "setAppearance"; args: SetAppearance } | { op: "convertAppearances"; args: ConvertAppearances } | { op: "traceImage"; args: TraceImage } | { op: "setTraceLive"; args: SetTraceLive } | { op: "convertSymbols"; args: ConvertSymbols } | { op: "applyBrush"; args: ApplyBrush } | { op: "removeBrush"; args: { items: ElementId[] } } | { op: "applyWidthProfile"; args: ApplyWidthProfile } | { op: "saveBrush"; args: SaveBrush };

/**
 * A data or template binding on the item or its text.
 */
export interface BindingFacts {
    /**
     * `data` (a paged.data binding), `template` (a template field),
     * `placeholder` (a module\'s placeholder in the text) or `variable`
     * (a text variable).
     */
    origin: string;
    /**
     * The binding\'s kind (`variable`, `image`, `table`, `recordFlow`, …),
     * a template field\'s kind, or the placeholder\'s module.
     */
    kind: string;
    /**
     * The binding\'s id, when it has one.
     */
    id: string | null;
    /**
     * What supplies the value: the binding expression, the field\'s name,
     * the placeholder\'s key, the variable\'s name.
     */
    field: string | null;
    /**
     * The query the expression reads.
     */
    query: string | null;
    /**
     * The data source the query reads (its name, else its location).
     */
    source: string | null;
}

/**
 * A face the host offers a package.
 */
export interface PackageFace {
    family: string;
    style?: string | null;
    /**
     * Its file name. Absent: one is made from the family and style.
     */
    file?: string | null;
    /**
     * Where it came from, as the report says it.
     */
    from?: string | null;
    bytes: number[];
}

/**
 * A fact the model cannot answer, and why.
 */
export interface UnknownFact {
    /**
     * Which fact (`binding.record`, `text.cell`, …).
     */
    fact: string;
    reason: string;
}

/**
 * A field: an open part of the template.
 */
export interface FieldDef {
    /**
     * The field\'s name; for an item field, the item\'s IDML `Name`.
     */
    name: string;
    kind: TemplateFieldKind;
    label?: string;
    help?: string;
    group?: string;
    required?: boolean;
    constraints?: Constraints;
    /**
     * A module field\'s kind and definition (`kind` is `module`).
     */
    module?: ModuleField;
    /**
     * An alternates field\'s members, by item name (`kind` is
     * `alternates`): the filler shows one of them and the others are
     * hidden.
     */
    members?: string[];
    /**
     * The further items the value goes to (engine ADR 1399): a text,
     * picture or visibility field set in several places, each checked on
     * its own. The field\'s own item is its first target.
     */
    targets?: FieldTarget[];
    /**
     * The author\'s name for where the field\'s own item is (`Front`), when
     * it has further targets.
     */
    place?: string;
}

/**
 * A file the host can copy for a link, named by the link\'s URI.
 */
export interface PackageLinkSource {
    sourceUri: string;
    /**
     * The file, as the host names it and the report says it.
     */
    from: string;
}

/**
 * A frame\'s medium and how it plays (engine ADR 1027). Times are in
 * milliseconds of the medium\'s own timeline.
 */
export interface MediaItem {
    /**
     * Movie or sound.
     */
    kind?: MediaKind;
    /**
     * Where the bytes are.
     */
    source: MediaSource;
    /**
     * The medium\'s type (`video/mp4`, `audio/mpeg`, …), when known.
     */
    mime?: string;
    /**
     * The medium\'s file name, as the user or the source document named it.
     */
    name?: string;
    /**
     * The medium\'s length, when known.
     */
    durationMs?: number;
    /**
     * Trimmed off the start: playing starts here.
     */
    trimStartMs?: number;
    /**
     * Trimmed off the end: playing stops this long before the end.
     */
    trimEndMs?: number;
    /**
     * Fade in from silence over this long (PowerPoint\'s `p14:fade`).
     */
    fadeInMs?: number;
    /**
     * Fade out to silence over this long.
     */
    fadeOutMs?: number;
    /**
     * When it starts.
     */
    play?: MediaPlay;
    /**
     * Plays again from the start until it is stopped.
     */
    loop?: boolean;
    /**
     * Its volume, 0 (muted) to 1 (as recorded).
     */
    volume?: number;
    /**
     * The frame is not shown in a presentation while the medium is not
     * playing (PowerPoint\'s \"Hide While Not Playing\"). Print and PDF show
     * the poster all the same.
     */
    hideWhileNotPlaying?: boolean;
    /**
     * Goes back to its first frame once it has played.
     */
    rewind?: boolean;
    /**
     * Plays filling the screen.
     */
    fullScreen?: boolean;
    /**
     * Shows the player\'s controls while it plays.
     */
    showControls?: boolean;
}

/**
 * A further item a field\'s value goes to (engine ADR 1399): the same
 * value, with its own fit check.
 */
export interface FieldTarget {
    /**
     * The item, by its IDML `Name` (as an alternates member is named).
     */
    item: string;
    /**
     * The author\'s name for where it is (`Back`).
     */
    place?: string;
}

/**
 * A graphic style of the document.
 */
export interface GraphicStyleInfo {
    id: string;
    name: string;
    look: GraphicLook;
    /**
     * The fills of the look, the lowest first, the item\'s own among them.
     */
    fills: FillPaint[];
    strokes: StrokePaint[];
    usedBy: GraphicStyleUse[];
}

/**
 * A guide `createGuides` would make: where it stands on its page.
 */
export interface PlannedGuide {
    orientation: GuideOrientationSpec;
    position: number;
}

/**
 * A header\'s or a footer\'s text on its master.
 */
export interface HeaderFrame {
    frameId: string;
    storyId: string;
    /**
     * `[top, left, bottom, right]`, the page\'s corner the origin.
     */
    bounds: [number, number, number, number];
}

/**
 * A host\'s decision about one permission for this session.
 */
export type Override = "allow" | "deny" | "defer";

/**
 * A lookup\'s answer: `kind` names the query\'s.
 */
export type LookupAnswer = { kind: "glyphCoverage"; answer: GlyphCoverage } | { kind: "numbering"; answer: ParagraphNumbering[] } | { kind: "table"; answer: TableFacts | null } | { kind: "conditionUsage"; answer: ConditionUse[] } | { kind: "swatchUsage"; answer: SwatchUse[] } | { kind: "textFields"; answer: TextFieldOccurrence[] } | { kind: "crossReferences"; answer: CrossReferenceResult[] } | { kind: "wrapContour"; answer: WrapContour | null } | { kind: "exportTags"; answer: StyleExportTag[] } | { kind: "masterItems"; answer: MasterItemOnPage[] } | { kind: "declaredFonts"; answer: DeclaredFont[] } | { kind: "alignMoves"; answer: ItemMove[] } | { kind: "guideGrid"; answer: PlannedGuide[] | null } | { kind: "artboardGrid"; answer: PlacedPage[] } | { kind: "pathCut"; answer: [number, number] | null } | { kind: "outlines"; answer: PlannedOutlines } | { kind: "recipes"; answer: RecipeInfo[] } | { kind: "livePaint"; answer: LivePaintFacts } | { kind: "perspectiveGrids"; answer: PerspectiveFacts[] } | { kind: "artworkColors"; answer: ArtworkColors } | { kind: "appearances"; answer: ItemAppearance[] } | { kind: "graphicStyles"; answer: GraphicStyles } | { kind: "brushes"; answer: BrushLibrary } | { kind: "imageTraces"; answer: ImageTrace[] } | { kind: "tracePlan"; answer: TracePlan } | { kind: "constraints"; answer: ConstraintResult[] } | { kind: "sectionHeaders"; answer: SectionHeaders[] };

/**
 * A malformed address or selector, with the byte offset the problem
 * starts at — user input, so an answer, never a panic.
 */
export interface GrammarError {
    /**
     * Byte offset into the input.
     */
    position: number;
    message: string;
}

/**
 * A master as a section\'s headers and footers.
 */
export interface HeaderMaster {
    masterId: string;
    name: string | null;
    header: HeaderFrame | null;
    footer: HeaderFrame | null;
}

/**
 * A mesh or freeform point\'s colour.
 */
export interface MeshColorSpec {
    /**
     * `\"CMYK\"` | `\"RGB\"` | `\"LAB\"` | `\"Gray\"`, as a swatch\'s `space`.
     */
    space: string;
    value: number[];
    /**
     * 0..=100; absent is 100 (clamped on apply).
     */
    opacityPct?: number;
}

/**
 * A module field\'s own part of its definition. The engine lists the field
 * and grants its permissions; the module reads and writes its value.
 */
export interface ModuleField {
    /**
     * The module\'s field kind, `<module id>.<name>`
     * (`media.paged.sheet.cell`).
     */
    kind: string;
    /**
     * What filling the field takes beyond selecting the item and writing
     * the module\'s label on it (`text.edit` for a cell\'s text). The
     * template\'s own permission is never granted this way.
     */
    grants?: Permission[];
    /**
     * The module\'s definition: which part of its content is open (a cell
     * reference, a block anchor, a layer name).
     */
    def?: unknown;
}

/**
 * A named set of options.
 */
export type TracePreset = "default" | "highFidelityPhoto" | "lowFidelityPhoto" | "colors3" | "colors6" | "colors16" | "shadesOfGray" | "blackAndWhiteLogo" | "sketchedArt" | "silhouettes" | "lineArt" | "technicalDrawing";

/**
 * A pattern item\'s colour: a palette swatch (`swatch`), or its own
 * colour (`space` + `value`, as a swatch\'s).
 */
export interface PatternColorSpec {
    swatch?: string;
    space?: string;
    value?: number[];
}

/**
 * A per-run script budget on the wire (v63). Every field is optional
 * and falls back to the engine\'s default, so a caller overrides only
 * what it means to.
 *
 * `wall_clock_ms: Some(0)` DISABLES the deadline — the loop, recursion
 * and stack guards still apply. Absent keeps the default 2 s. The zero
 * sentinel exists because a nested `Option<Option<u64>>` on the wire
 * distinguishes \"unset\" from \"explicitly none\" only by JSON `null`
 * nesting, which is not worth the ambiguity in a hand-written payload.
 */
export interface ScriptBudgetWire {
    loopIterations?: number | null;
    recursionDepth?: number | null;
    stackSize?: number | null;
    /**
     * Milliseconds; `0` disables the wall clock.
     */
    wallClockMs?: number | null;
}

/**
 * A picture in its frame.
 */
export interface ShownPicture {
    /**
     * In pixels.
     */
    size: [number, number];
    /**
     * `[top, left, bottom, right]` in the frame\'s own space.
     */
    frame: [number, number, number, number];
    /**
     * From the pixels to that space; none for a picture that fills its frame.
     */
    place?: [number, number, number, number, number, number];
    /**
     * What clips it, as rings; none for the box.
     */
    outline?: [number, number][][];
}

/**
 * A picture traced beforehand, off the document, as the lookup `tracePlan`
 * said.
 */
export interface TracedPicture {
    /**
     * The `of` of that answer. The picture has to be the same still.
     */
    of: string;
    /**
     * The pixels that were traced.
     */
    size: [number, number];
    /**
     * Below 1 when the picture was read smaller.
     */
    scale: number;
    /**
     * Areas left out.
     */
    truncated?: number;
    shapes: TracedShape[];
}

/**
 * A pin of a puppet warp.
 */
export interface PuppetPin {
    /**
     * Where it is put, on the page.
     */
    at: [number, number];
    /**
     * Where it is moved; it holds its place without.
     */
    to?: [number, number];
    /**
     * How far the artwork is turned about it, in degrees.
     */
    angle?: number;
}

/**
 * A placed picture the removal deletes.
 */
export interface PictureOnPage {
    /**
     * Its address (`rectangle:<id>`), as scripts and the CLI name it.
     */
    elementId: string;
    /**
     * The item\'s name, else its link\'s file name, else \"\".
     */
    name: string;
}

/**
 * A plane of a perspective grid.
 */
export type PerspectivePlane = "left" | "right" | "floor" | "none";

/**
 * A plugin gradient paint for [`SceneItem::FillPathGradient`] (C-1.3).
 * Coordinates are frame-content points (mapped by the frame transform
 * like the filled path). Colours are sRGB, linearised at lowering to
 * composite identically to document colours.
 */
export type SceneGradient = { type: "linear"; x0: number; y0: number; x1: number; y1: number; stops: SceneGradientStop[] } | { type: "radial"; cx: number; cy: number; radius: number; stops: SceneGradientStop[] } | { type: "sweep"; cx: number; cy: number; start_angle: number; stops: SceneGradientStop[] };

/**
 * A plugin-submitted pixel layer: a set of independently-positioned RGBA8
 * tiles to composite INSIDE a frame during an interactive gesture. All
 * coordinates are frame-content points (the same space as
 * [`SceneLayer`]); core applies the frame transform + content-box clip at
 * compose time. Ephemeral — re-streamed per drag, never a document
 * mutation.
 */
export interface PixelLayer {
    tiles: PixelTile[];
}

/**
 * A plugin-submitted vector layer in frame-content coordinates. Keyed
 * (on the wire) by the host element id of the frame it renders into.
 */
export interface SceneLayer {
    items: SceneItem[];
}

/**
 * A point of a perspective grid that can be moved.
 */
export type PerspectiveHandle = "origin" | "horizon" | "vpLeft" | "vpRight" | "vpCenter" | "vpVertical" | "extentLeft" | "extentRight" | "extentHeight" | "cell";

/**
 * A point of an item\'s own box: the bounds of its path, grown by the stroke
 * outside it with `stroke`.
 */
export interface OwnAnchor {
    anchor?: BoxAnchor;
    /**
     * Always `true`: what tells this from a point of the upright box.
     */
    own: boolean;
    stroke?: boolean;
}

/**
 * A point target the query landed on.
 */
export interface SnapPointHit {
    source: SnapSource;
    at: [number, number];
    element?: ElementId | null;
    /**
     * Flat anchor index when `source` is `anchor` on a path.
     */
    anchorIndex?: number | null;
}

/**
 * A recipe of the document, with every setting as it is used.
 */
export interface RecipeInfo {
    id: string;
    kind: RecipeKind;
    name: string;
    /**
     * What it is made from, in its order.
     */
    sources: ElementId[];
    /**
     * What it made: copies, tiles or steps.
     */
    made: ElementId[];
    /**
     * The path a blend follows or objects stand on; the frame that clips a
     * repeat.
     */
    aside: ElementId | null;
    /**
     * Its settings, in the field of its kind.
     */
    repeat: RepeatSettings | null;
    pattern: PatternSettings | null;
    blend: BlendSettings | null;
    onPath: OnPathSettings | null;
    livePaint: LivePaintInfo | null;
    /**
     * The length of the line a blend or objects on a path follow, in points.
     */
    length: number | null;
    /**
     * The swatch a pattern was last saved as.
     */
    swatch: string | null;
    /**
     * Another one when an item it is made from has changed.
     */
    state: string;
}

/**
 * A remedy the author approves for a text field whose value does not fit
 * one of its targets (engine ADR 1399). Nothing applies one unasked: the
 * filler chooses it for the target that does not fit, and the value stays
 * whole.
 */
export type OverflowRemedy = { kind: "lines"; lines: number };

/**
 * A row of the `templateFields` collection.
 */
export interface TemplateFieldSummary {
    /**
     * The field\'s definition, from its policy.
     */
    field: FieldDef;
    /**
     * The page item it is (`Self` id), or the text variable.
     */
    targetId: string;
    /**
     * The page item, when the field is one.
     */
    elementId: ElementId | null;
    /**
     * The story a text field edits.
     */
    storyId: string | null;
    /**
     * The current value, where one can be read.
     */
    value: FieldValue | null;
    /**
     * The story overflows its frames.
     */
    overset: boolean;
    /**
     * An alternates field\'s members, in its order (engine ADR 1017).
     */
    members?: AlternateMember[];
    /**
     * Engine ADR 1399 — where the value goes: the field\'s own item, then
     * its further targets, each with its own fit. Empty for a field whose
     * value is not an item\'s own (a variable, a run, alternates, a
     * module\'s part).
     */
    targets?: FieldTargetSummary[];
    /**
     * Engine ADR 1399 — the value fits every target: no story overflows
     * and none sets more lines than it may, and a picture\'s zoom is
     * within its bounds.
     */
    fits: boolean;
}

/**
 * A shape drawn on a plane.
 */
export type PerspectiveShape = "rectangle" | "ellipse";

/**
 * A shape found in a picture, in the space of its frame.
 */
export interface TracedShape {
    color: [number, number, number];
    /**
     * Six numbers a point: the anchor, the handle before it and the one after.
     * The first contour is the outer one, the others are holes.
     */
    contours: number[][];
    /**
     * The width of a centre line; none for a filled area.
     */
    width?: number;
    /**
     * A centre line that does not close.
     */
    open?: boolean;
}

/**
 * A single-line text run in frame-content coordinates (C-1.1).
 */
export interface SceneTextItem {
    /**
     * Baseline origin x in frame-content points.
     */
    x: number;
    /**
     * Baseline origin y in frame-content points (the text baseline).
     */
    y: number;
    /**
     * The run\'s text (single line — newlines are not laid out).
     */
    text: string;
    /**
     * Point size.
     */
    size: number;
    paint: ScenePaint;
    /**
     * v68 — the run\'s font family. Resolved through the renderer\'s font
     * resolver (the faces the host registered for the document); the
     * document default font draws the run only when the family does not
     * resolve, and that fallback is reported (a `FontSubstituted`
     * diagnostic carrying the frame id, and `SceneLayerApplied.
     * fontFallbacks`). Absent ⇒ the default font, as before v68.
     */
    family?: string;
    /**
     * v68 — the face within `family`, spelled like IDML\'s `FontStyle`
     * (`\"Bold\"`, `\"Italic\"`, `\"Bold Italic\"`, `\"Light\"`). When absent it
     * is derived from `weight` / `italic`.
     */
    style?: string;
    /**
     * v68 — numeric weight (CSS scale, `100..=900`). Sets the `wght`
     * axis of a variable face; when `style` is absent it also picks the
     * style name (`700` ⇒ `\"Bold\"`).
     */
    weight?: number;
    /**
     * v68 — italic. Only consulted when `style` is absent.
     */
    italic?: boolean;
}

/**
 * A solid paint in **sRGB** (0..=1 per channel; alpha is linear). Core
 * converts to the display list\'s linear-light [`Color`] so plugin
 * colours composite identically to document colours.
 */
export interface ScenePaint {
    r: number;
    g: number;
    b: number;
    a: number;
}

/**
 * A spread\'s place in the document: its id and transform.
 */
export interface SpreadPlacement {
    selfId: string;
    itemTransform?: [number, number, number, number, number, number] | null;
}

/**
 * A style family — which of the document\'s five style tables a
 * `style:` address names.
 */
export type StyleFamily = "paragraph" | "character" | "object" | "cell" | "table";

/**
 * A style, named.
 */
export interface StyleRef {
    /**
     * `paragraph`, `character` or `object`.
     */
    collection: string;
    /**
     * The style\'s `Self` id.
     */
    id: string;
    /**
     * Its name as the user sees it (`$ID/` dropped).
     */
    name: string;
}

/**
 * A tag that did not become a field, and why.
 */
export interface SkippedTag {
    elementId: string;
    /**
     * The tag\'s name.
     */
    tag: string;
    reason: string;
}

/**
 * A theme as a deck keeps it: the twelve slots and the Latin faces.
 */
export interface SlideTheme {
    name: string;
    /**
     * `[slot, RRGGBB]`, each slot from `dk1` to `folHlink`.
     */
    colors: [string, string][];
    /**
     * The face of the titles.
     */
    major: string;
    /**
     * The face of everything else.
     */
    minor: string;
    /**
     * Which of the theme\'s variants it is.
     */
    variant?: string;
}

/**
 * A thread the removal interrupts.
 */
export interface BrokenThread {
    storyId: string;
    /**
     * Its frames on the pages.
     */
    framesRemoved: number;
    /**
     * Its frames elsewhere.
     */
    framesLeft: number;
    /**
     * Where its text goes on: the page, as its 1-based position in the
     * document as it stands, of the first frame left after the first one
     * removed in thread order, else of the last one left before it (the
     * thread\'s tail goes; its text runs on there, overset). `None` when no
     * frame of the story stays.
     */
    continuesOnPage: number | null;
    /**
     * The text where the story resumes: from the start of the first
     * frame removed, as it is laid out now (the frames left take it on),
     * its first words; the story\'s first words when that frame holds no
     * laid-out text.
     */
    excerpt: string;
}

/**
 * A traced picture.
 */
export interface ImageTrace {
    /**
     * The frame of the picture.
     */
    item: ElementId;
    /**
     * The link that was read.
     */
    uri: string;
    settings: TraceSettings;
    preset?: TracePreset;
    live: boolean;
    /**
     * The picture is another one since, or shown otherwise.
     */
    changed?: boolean;
    /**
     * Names the picture as it is now.
     */
    of?: string;
    /**
     * The size of the picture in pixels.
     */
    source: [number, number];
    /**
     * The pixels that were traced.
     */
    size: [number, number];
    scale: number;
    /**
     * Areas left out.
     */
    truncated: number;
    /**
     * How many paths it made; none for one made before this was kept.
     */
    made?: number;
    /**
     * Its paths.
     */
    regions: ElementId[];
    /**
     * What holds them.
     */
    group?: ElementId;
    /**
     * Paths edited by hand since.
     */
    edited: number;
    /**
     * Paths deleted by hand.
     */
    removed: number;
    /**
     * Paths made before this was kept, which may have been edited.
     */
    unknown: number;
    /**
     * The group has a look of its own.
     */
    groupEdited?: boolean;
}

/**
 * A transparency target other than the object: what a per-target effect
 * path names after `frame`.
 */
export type EffectTargetName = "fill" | "stroke" | "content";

/**
 * A value and its source, one level of the cascade.
 */
export interface SourcedValue {
    value: unknown;
    source: ValueSource;
}

/**
 * A value for one field.
 */
export type FieldValue = { kind: "text"; text: string } | { kind: "image"; uri: string } | { kind: "visible"; visible: boolean } | { kind: "runs"; runs: StyledRun[] } | { kind: "alternate"; member: string };

/**
 * A width profile of the program.
 */
export interface WidthProfileInfo {
    id: string;
    /**
     * In English.
     */
    name: string;
    points: [number, number][];
}

/**
 * ADR 132 — the RESOLVED target of a `Mutation::Set` / a property
 * read: every object kind a property can live on, named by the ids the
 * dedicated operations take.
 *
 * The wire names a target by [`Address`] (ADR 131); the engine resolves
 * that against the document into this enum ([`crate::query::Index::to_virtual_target`],
 * total over every core address kind) — `frame:` finds its kind,
 * `page:#n` its page id, a style\'s display name its `Self`, and a
 * `table:`/`cell:` the story that owns the table. `Element` carries the
 * six page-item kinds plus `storyRange:` through the existing `ElementId`.
 *
 * This enum\'s JSON (`{ \"kind\": \"layer\", \"layerId\": \"ua\" }`) was the
 * `Set` target at protocol 70 before addresses landed; it is still
 * accepted in that position as a DEPRECATED alias (see
 * [`From<VirtualTarget> for Address`](Address)). The id fields are spelled
 * `…Id` so batch handle substitution (`$h:`) reaches them.
 */
export type VirtualTarget = { kind: "doc" } | { kind: "page"; pageId: string } | { kind: "layer"; layerId: string } | { kind: "master"; masterId: string } | { kind: "story"; storyId: string } | { kind: "field"; storyId: string; offset: number } | { kind: "swatch"; swatchId: string } | { kind: "gradient"; gradientId: string } | { kind: "colorGroup"; groupId: string } | { kind: "numberingList"; listId: string } | { kind: "style"; family: StyleFamily; styleId: string } | { kind: "section"; sectionId: string } | { kind: "guide"; guideId: string } | { kind: "condition"; conditionId: string } | { kind: "textVariable"; variableId: string } | { kind: "spread"; spreadId: string } | { kind: "conditionSet"; setId: string } | { kind: "hyperlink"; hyperlinkId: string } | { kind: "table"; storyId: string; tableId: string } | { kind: "cell"; storyId: string; tableId: string; row: number; col: number } | { kind: "element"; elementId: ElementId };

/**
 * ADR 172 — one editorial note. Backs `documentCollection:notes`.
 */
export interface NoteSummary {
    /**
     * The note\'s id (`EditNote.noteId` and the rest).
     */
    id: string;
    storyId: string;
    /**
     * The story char offset (contiguous) of its place.
     */
    offset: number;
    /**
     * Its text, paragraphs separated by U+000D.
     */
    text: string;
    userName: string | null;
    creationDate: string | null;
    modificationDate: string | null;
    collapsed: boolean;
}

/**
 * ADR 174 — one endnote. Backs `documentCollection:endnotes`.
 */
export interface EndnoteSummary {
    /**
     * The `<Endnote>` `Self` id (`DeleteEndnote.endnoteId`).
     */
    id: string;
    storyId: string;
    /**
     * The story char offset (contiguous) of its reference.
     */
    offset: number;
    /**
     * Its `<EndnoteRange>` in the endnote story.
     */
    rangeId: string | null;
    /**
     * What its reference prints (`3`, `iv`, …).
     */
    label: string | null;
    /**
     * Its text, without its number and separator.
     */
    text: string;
}

/**
 * Aftercare-A — `RequestWordBounds` reply payload. Story-local byte
 * offsets of the `[start, end)` span the word (or whitespace run)
 * containing the requested offset covers. Same address space as
 * [`LineBounds`] and `HitResult.offset_within_story`.
 */
export interface WordBounds {
    /**
     * Story byte offset of the word\'s first character.
     */
    start: number;
    /**
     * Story byte offset just past the word\'s last character.
     */
    end: number;
    /**
     * Letters or digits, not a run of spaces or a mark (engine ADR 1530).
     */
    word: boolean;
}

/**
 * An alignment line the query was pulled onto (one per axis).
 */
export interface SnapAxisHit {
    source: SnapSource;
    /**
     * x for the vertical line, y for the horizontal one (page-local).
     */
    position: number;
    /**
     * The element whose point the line runs through, for smart guides.
     */
    element?: ElementId | null;
    /**
     * That point, so a host can draw the guide from it to the pointer.
     */
    through?: [number, number] | null;
}

/**
 * An applied style and the styles it is based on, nearest first.
 */
export interface StyleChain {
    /**
     * The applied style first, then its `BasedOn`, then that one\'s.
     */
    chain: StyleRef[];
    /**
     * A `BasedOn` names a style the document does not define.
     */
    broken: boolean;
}

/**
 * An axis of the page.
 */
export type LineUp = "horizontal" | "vertical";

/**
 * An effect on the item.
 */
export interface EffectFact {
    /**
     * `object`, `fill`, `stroke` or `content`.
     */
    target: string;
    /**
     * The effect (`dropShadow`, `feather`, `innerGlow`, …).
     */
    effect: string;
    enabled: boolean;
}

/**
 * An item that follows a graphic style.
 */
export interface GraphicStyleUse {
    item: ElementId;
    /**
     * It has been changed since.
     */
    changed?: boolean;
}

/**
 * An item\'s own paint; a swatch, a weight in points, percents.
 */
export interface LookPaint {
    fill?: string;
    fillTint?: number;
    stroke?: string;
    strokeWeight?: number;
    opacity?: number;
    blendMode?: string;
}

/**
 * An outline as it was before a puppet warp.
 */
export interface PuppetOutline {
    item: ElementId;
    /**
     * On the page.
     */
    anchors: PathAnchorSpec[];
    subpathStarts?: number[];
    subpathOpen?: boolean[];
}

/**
 * An upright box on its page: `[x, y, width, height]`, in points.
 */
export interface ConstraintBox {
    pageId: string;
    box: [number, number, number, number];
}

/**
 * Axis the snap line guides. `X` is a vertical guide (snaps the x
 * coordinate); `Y` is a horizontal guide (snaps the y coordinate).
 */
export type SnapAxis = "x" | "y";

/**
 * B-04 — creation spec for a page-item group. Members are NodeIds
 * of page items: leaf shapes OR (v2 / W1.20) existing `Group`s, so
 * `createGroup` can nest a group-of-groups. The apply layer resolves
 * them to `FrameRef`s, orders them by current document order, and
 * performs the `frames_in_order` surgery so z-order is provably
 * unchanged (the new group takes the slot of its topmost member —
 * the InDesign semantic, identical to the flat v1 rule). `self_id`
 * follows the page-item `u<hex>` convention (minted when absent;
 * echoed resolved in the applied op so the wire reports `createdId`).
 */
export interface GroupSpec {
    selfId?: string | null;
    members: NodeId[];
    /**
     * W1.20 inverse-only — when the group being (re)created is NESTED
     * inside a parent group, this carries `(parent_group_id,
     * index_in_parent_members)` so `apply_create_group` re-nests it
     * into the parent\'s `members` at the exact slot (rather than the
     * default top-level `frames_in_order` placement). Wire callers
     * creating a fresh top-level group omit it; it is filled by the
     * `DissolveGroup` inverse so undo of a nested ungroup restores the
     * parent→child link bytewise. `members` is likewise the captured
     * `Group`\'s own member NodeIds, so the group\'s transform + member
     * order survive the round-trip.
     */
    parent?: NestedParent | null;
    /**
     * W1.20 inverse-only — the group\'s own `ItemTransform` to restore
     * on re-creation (a nested group carries its own transform, which
     * a fresh top-level create never has). `None` ⇒ identity.
     */
    itemTransform?: [number, number, number, number, number, number] | null;
    /**
     * C-63 inverse-only — the group\'s own `<BlendingSetting Opacity>`
     * to restore on re-creation. Group opacity became settable
     * (`FrameOpacity` on a `NodeId::Group`), and ungrouping drops the
     * wrapper that carried it; without this an undo of that ungroup
     * brought the group back fully opaque. A fresh create omits it.
     */
    opacity?: number | null;
    /**
     * C-63 inverse-only — the group\'s own `<BlendingSetting
     * BlendMode>`; see [`GroupSpec::opacity`].
     */
    blendMode?: string | null;
    /**
     * Engine ADR 1010 — make the group a CLIP GROUP (Illustrator\'s
     * Make Clipping Mask): the top-most member clips the others and is
     * not painted itself. The top-most member must be a Rectangle, Oval
     * or Polygon that hosts no pasted-in content; anything else is
     * refused. Also what the `DissolveGroup` inverse carries, so undo of
     * an ungroup brings the clip back.
     */
    clip?: boolean;
}

/**
 * B-06 — `RequestNearestPathPoint` reply payload. Coordinates are
 * in the element\'s local space (the `PathAnchors` space).
 */
export interface NearestPathPointResult {
    /**
     * Flat index of the segment\'s START anchor.
     */
    segStart: number;
    /**
     * Flat index of the segment\'s END anchor (wraps to the subpath
     * start on a closing segment).
     */
    segEnd: number;
    /**
     * Curve parameter on that segment, 0..=1.
     */
    t: number;
    point: [number, number];
    distance: number;
}

/**
 * B-22 (protocol v57) — `RequestPlanarRegions` reply.
 */
export interface PlanarRegionsResult {
    /**
     * `false` when the request could not be answered at all — no
     * document, an id that doesn\'t resolve, or more inputs than the
     * kernel\'s cap. `reason` says which. Never a truncated answer.
     */
    found: boolean;
    /**
     * Populated when `found`. With a `point` in the request this holds
     * at most one face (empty means the point is outside every input).
     */
    faces: PlanarFaceWire[];
    /**
     * How many inputs the arrangement was built from.
     */
    inputCount: number;
    /**
     * `true` when the resolved faces tile the union of the inputs.
     * `false` flags that the enumeration missed a sliver — the faces
     * listed are all real, the list just isn\'t exhaustive. Always
     * `true` for a point query (one face is not a tiling claim).
     */
    complete: boolean;
    /**
     * Why `found` is false. `None` on success.
     */
    reason?: string | null;
    /**
     * Engine ADR 1395 — where an open input leaves the boundary unclosed,
     * in input order. With a `point`, the gaps that open the face under
     * it. Absent when there is none.
     */
    gaps?: PlanarGapWire[];
    /**
     * Engine ADR 1508 — every edge, when the request asked for `edges`.
     */
    edges?: PlanarEdgeWire[];
}

/**
 * B-22 (protocol v57) — one face of a planar arrangement: a connected
 * region of the plane whose containment signature is constant.
 *
 * Coordinates are in the FIRST named element\'s own space, the one
 * `PathAnchors` reports for it; the others are brought into it through
 * their transforms (engine ADR 1504), as `pathfinderBoolean` does.
 */
export interface PlanarFaceWire {
    /**
     * Stable id — `\"<signature>#<component>\"`, e.g. `\"0-1#0\"`. Stable
     * across calls with the same inputs, which is what lets a hover
     * query\'s id ride straight into `pathfinderFaces`.
     */
    id: string;
    /**
     * Indices into the REQUEST\'s `element_ids` whose interior contains
     * this face.
     */
    signature: number[];
    /**
     * The face outline (closed). A face with holes carries them as
     * extra contours.
     */
    anchors: PathAnchorTriple[];
    /**
     * Per-contour boundaries into `anchors`.
     */
    subpathStarts: number[];
    /**
     * Unsigned area, outer contour minus holes.
     */
    area: number;
    /**
     * A point strictly inside the face — what a hover highlight or a
     * fill drop can key off without re-deriving containment.
     */
    inside: [number, number];
    /**
     * Engine ADR 1395 — the ids of the edges round the face, each once:
     * `\"<inputs>~<n>\"`, the inputs the edge separates and its place among
     * their edges. Stable for the same inputs, like the face id.
     */
    edgeIds?: string[];
    /**
     * Engine ADR 1395 — the gaps (`PlanarRegionsResult::gaps`) that open
     * this face: its outline is closed only by a segment no input draws.
     * Absent for a closed face.
     */
    gapIds?: string[];
}

/**
 * B-22 — the region-level Pathfinder verbs, all resolved over one
 * planar arrangement (Illustrator\'s Pathfinder row, as opposed to the
 * Shape Modes row that [`PathfinderKind`] covers).
 *
 * Every verb reads the arrangement\'s faces and decides, per face,
 * WHICH input owns it. Ownership defaults to the TOPMOST input
 * covering the face — `min(signature)`, since `elements` arrives
 * top-to-bottom — which is what makes the results carry the fill you
 * see on screen at that spot.
 */
export type PathfinderRegionVerb = "divide" | "trim" | "merge" | "crop" | "outline" | "minusBack";

/**
 * B-22 — whether `PathfinderFaces` keeps the named faces or removes
 * them (Shape Builder\'s drag vs alt-drag).
 */
export type FaceSelectMode = "keep" | "remove";

/**
 * C-28 — wire mirror of [`paged_model::OpacityMaskType`] (the same
 * mirror convention [`PathAnchorSpec`] follows: `paged-model` carries
 * no `tsify` dependency, so wire-visible enums are declared here and
 * converted at the boundary).
 */
export type OpacityMaskMode = "luminosity" | "alpha";

/**
 * C-29 — the `<TextPath>` knobs [`Operation::AttachTextToPath`]
 * exposes. Grouped into one struct so the op, its inverse and the
 * wire all name the same thing.
 *
 * Every field maps to an attribute the RENDERER ALREADY HONOURS
 * (verified against `paged_renderer::pipeline::text_path`):
 *
 *   * `path_type_alignment` → `PathTypeAlignment`: the glyph\'s
 *     vertical seat — `BaselinePathType` (default) / `CenterPathType`
 *     / `AscenderPathType` / `DescenderPathType`.
 *   * `flip_path_effect` → `FlipPathEffect`: `Flipped` reverses the
 *     path direction so the text reads the other way round.
 *   * `start_bracket` / `end_bracket` → `StartBracket` /
 *     `EndBracket`: the arc-length window the text flows within. The
 *     renderer clamps both to the tessellated path length, centres
 *     the run in the window when it fits, and drops glyphs past
 *     `EndBracket` while reporting `OversetTextDropped`.
 *
 * **Deliberately NOT exposed: `PathEffect`.** Only
 * `RainbowPathEffect` actually renders; `SkewPathEffect`,
 * `Path3DRibbonEffect`, `StairStepPathEffect` and
 * `GravityPathEffect` parse but draw as Rainbow. A knob whose value
 * is silently ignored is worse than no knob, so the op does not take
 * one and the created `TextPath` leaves the attribute absent — which
 * IS Rainbow, the IDML default.
 */
export interface TextPathSpec {
    pathTypeAlignment?: string | null;
    flipPathEffect?: string | null;
    startBracket?: number | null;
    endBracket?: number | null;
}

/**
 * C-65 — one plugin-metadata Label entry on a scene-tree node.
 */
export interface PluginMetadataEntry {
    key: string;
    value: string;
}

/**
 * Canonical selection / caret. `start == end` is a caret;
 * `start < end` is a range. Endpoints are normalised so `start ≤
 * end` always holds (use `Side` to recover direction information
 * elsewhere if needed).
 */
export interface ContentSelection {
    storyId: string;
    start: number;
    end: number;
    /**
     * Downstream affinity bit. See module docs.
     */
    affinity?: boolean;
    /**
     * W1.13 — cell qualifier. `None` (default) ⇒ `start`/`end` are
     * story-local body offsets. `Some(addr)` ⇒ they are cell-local
     * offsets into `addr`\'s cell. Rides v35 additively. See
     * [`TextCellAddr`].
     */
    cell?: TextCellAddr | null;
}

/**
 * Coarse LOD tiers requested by the navigator + canvas (per spec §4.4).
 */
export type LodTier = "snapshot" | "midRes" | "live";

/**
 * Concept 2 — full gradient detail: the stop table the ramp
 * editor mutates and the chips render. Stops carry the swatch REF
 * (edits to a component swatch propagate, spot stops survive to
 * Separation at export) or, since engine ADR 1007, an inline colour,
 * plus a display-resolved hex for painting the ramp and the stop\'s
 * opacity.
 */
export interface GradientDetail {
    selfId: string;
    name: string;
    /**
     * \"linear\" | \"radial\" | \"conic\" | \"unknown\".
     */
    kind: string;
    stops: GradientStopWire[];
}

/**
 * Concept 2 — one ink row for the Ink Manager: a spot swatch\'s
 * identity + its OUTPUT-TIME settings. Converting to process or
 * aliasing never edits the swatch itself (AC-8) — these are
 * separations decisions consumed by Concept 3\'s export encoding
 * (and, for `useStandardLabForSpots`, by the preview resolver).
 */
export interface InkSummary {
    /**
     * The spot swatch\'s `Color/<id>`.
     */
    spotId: string;
    /**
     * The ink/colourant name (the swatch name — for spots this IS
     * the colourant identity).
     */
    name: string;
    convertToProcess: boolean;
    /**
     * Output as another ink\'s plate (`Color/<id>` of the alias
     * target). `None` = own plate.
     */
    aliasTo: string | null;
}

/**
 * Concept 2 — one resolved gradient stop.
 */
export interface GradientStopWire {
    /**
     * `Color/<id>` reference — the model identity.
     */
    stopColorRef: string;
    /**
     * Display-resolved `#rrggbb` via the active CMM (ramp render).
     */
    resolvedRgbHex: string;
    /**
     * 0..=100 position along the ramp.
     */
    locationPct: number;
    /**
     * 0..=100 blend midpoint toward the NEXT stop; `None` = 50.
     */
    midpointPct: number | null;
    /**
     * Engine ADR 1007 — the stop\'s opacity, 0..=100; `None` = 100.
     */
    opacityPct?: number | null;
    /**
     * Engine ADR 1007 — the stop\'s own colour, when it names no
     * swatch (`stop_color_ref` is then `\"\"`).
     */
    color?: StopColorSpec | null;
}

/**
 * D-01 — one tracked change. Backs `documentCollection:trackedChanges`.
 */
export interface TrackedChangeSummary {
    storyId: string;
    /**
     * The story char offset (contiguous) of its place.
     */
    offset: number;
    /**
     * `InsertedText`, `DeletedText` or `MovedText`.
     */
    changeType: string;
    userName: string | null;
    date: string | null;
    /**
     * The text it inserted or deleted, paragraphs separated by U+000D.
     */
    text: string;
    /**
     * Engine ADR 1040 — the change\'s id (absent for an InDesign deletion,
     * which is addressed by its offset). Additive on 77.
     */
    id?: string;
    /**
     * Engine ADR 1040 — `insert`, `delete`, `format`, `paraProps`,
     * `insertMark` or `deleteMark`.
     */
    kind?: string;
    /**
     * Engine ADR 1040 — the story char offset past the change\'s last
     * character (`offset` is its first).
     */
    end?: number;
    /**
     * Engine ADR 1040 — the paragraph a paragraph or mark change is on.
     */
    paragraph?: number;
}

/**
 * D-02 — one XML element of the document\'s structure. Backs
 * `documentCollection:xmlElements`.
 */
export interface XmlElementSummary {
    selfId: string;
    /**
     * The tag\'s name (`Article`).
     */
    tag: string;
    /**
     * 0 for the root.
     */
    depth: number;
    /**
     * The story or page item it tags, when it tags one.
     */
    content: string | null;
    /**
     * The story its text range stands in, when it tags a range.
     */
    storyId: string | null;
    attributes: [string, string][];
    /**
     * v76 — where its range stands, `[start, end)` in story characters,
     * when it tags a range.
     */
    range: [number, number] | null;
}

/**
 * DOC-03 (v54) — a story\'s full CONTENT: its paragraphs, each with its runs\'
 * text + applied styles + direct character overrides. Where `StorySummary` gives
 * counts, this gives the text and formatting a content plugin needs to read an
 * edited document back (e.g. paged.doc diffs it against its import baseline to
 * drive edited save-back). Surfaced by `CanvasModel::story_content()`; read via
 * `RequestStoryContent { story_id }` → `StoryContentResult`.
 */
export interface StoryContent {
    /**
     * IDML `Self` id (`Story/u123`).
     */
    selfId: string;
    /**
     * Paragraphs in body order.
     */
    paragraphs: ParagraphContent[];
    /**
     * Engine ADR 1022 — the story\'s named text anchors (Word\'s
     * bookmarks), each at its paragraph and character offset in it. A
     * content plugin writes them back as its own format\'s bookmarks.
     * Additive on 77.
     */
    textAnchors?: TextAnchorContent[];
    /**
     * Engine ADR 1020 — the story\'s comments (`storyId` is this story).
     * Additive on 77.
     */
    comments?: CommentSummary[];
}

/**
 * DOC-03 — one paragraph\'s applied style + its runs.
 */
export interface ParagraphContent {
    /**
     * The applied paragraph style id, if any (`w:pStyle` equivalent).
     */
    paragraphStyle?: string;
    runs: RunContent[];
    /**
     * Engine ADR 1022 — the table of contents style this paragraph is an
     * entry of (`Paragraph.toc`), when it is one. Additive on 77.
     */
    toc?: string;
    /**
     * Engine ADR 1040 — the paragraph mark\'s tracked insertion or
     * deletion. Additive on 77.
     */
    markChange?: ChangeContent;
    /**
     * Engine ADR 1040 — the paragraph\'s tracked formatting change.
     */
    propsChange?: PropsChangeContent;
    /**
     * Engine ADR 1051 — the paragraph\'s own base direction (`ltr`, `rtl`,
     * `auto`), when it sets one. Additive on 78.
     */
    direction?: string;
    /**
     * Engine ADR 1045 (amendment 2026-11-02) — the pictures anchored in this
     * paragraph (anchored frames that hold an image), in the order of their
     * anchor characters, each with the placement of its image in the frame. A
     * content plugin reads a crop back from it. Additive on 78.
     */
    pictures?: PictureContent[];
}

/**
 * DOC-03 — one run\'s text + its applied character style + its DIRECT character
 * overrides (each `None` = inherit). A run styled only through an applied style
 * carries just `character_style`; direct editor formatting shows in the override
 * fields. Field names mirror `paged_model::CharacterRun`.
 */
export interface RunContent {
    text: string;
    characterStyle?: string;
    font?: string;
    fontStyle?: string;
    pointSize?: number;
    fillColor?: string;
    underline?: boolean;
    strikethru?: boolean;
    capitalization?: string;
    baselineShift?: number;
    position?: string;
    tracking?: number;
    /**
     * The text variable this run is an instance of (`TextVariable/<id>`),
     * when it is one; the run\'s `text` is the variable\'s current value.
     * Additive on 76 (governance rule 1): data ADR 564 finds every story a
     * data field\'s text variable is in, a copy pasted by hand included.
     */
    textVariable?: string;
    /**
     * Engine ADR 1022 — the Word field this run is the result of (its
     * instruction, `PAGEREF _Ref1 \\h`), when it is one; the run\'s `text`
     * is the field\'s result. Additive on 77.
     */
    fieldCode?: string;
    /**
     * Engine ADR 1040 — the tracked insertion or deletion this run is.
     * Additive on 77.
     */
    change?: ChangeContent;
    /**
     * Engine ADR 1040 — the run\'s tracked formatting change.
     */
    formatChange?: FormatChangeContent;
    /**
     * Engine ADR 1020 — the comment threads whose range covers the run.
     */
    comments?: string[];
    /**
     * Engine ADR 1051 — the run\'s own script slots and direction, when it
     * sets any. Additive on 78.
     */
    script?: RunScriptContent;
    /**
     * Engine ADR 1052 — the content control this run is text of. Additive
     * on 78.
     */
    control?: ContentControlContent;
}

/**
 * Description of a node about to be inserted. The per-kind variants
 * carry what a CREATION names — geometry, the fill/stroke triple, the
 * path tables, a transform — and everything else takes its default.
 *
 * They used to double as what `RemoveNode` captured for its inverse,
 * which is how a delete → undo brought back a bare frame: opacity,
 * effects, corners, a placed image, every field outside this short
 * list re-defaulted (RFI C-75; the transform had been added for the
 * same reason one field at a time). A removed node is now captured
 * WHOLE, as [`NodeSpec::Captured`], and these variants describe new
 * nodes only.
 */
export type NodeSpec = { kind: "textFrame"; self_id: string; bounds: [number, number, number, number]; fill_color?: string | null; stroke_color?: string | null; stroke_weight?: number | null; item_transform?: [number, number, number, number, number, number] | null; parent_story?: string | null } | { kind: "rectangle"; self_id: string; bounds: [number, number, number, number]; fill_color?: string | null; stroke_color?: string | null; stroke_weight?: number | null; item_transform?: [number, number, number, number, number, number] | null } | { kind: "oval"; self_id: string; bounds: [number, number, number, number]; fill_color?: string | null; stroke_color?: string | null; stroke_weight?: number | null; item_transform?: [number, number, number, number, number, number] | null } | { kind: "graphicLine"; self_id: string; bounds: [number, number, number, number]; anchors?: PathAnchorSpec[]; subpath_starts?: number[]; subpath_open?: boolean[]; stroke_color?: string | null; stroke_weight?: number | null; item_transform?: [number, number, number, number, number, number] | null } | { kind: "polygon"; self_id: string; bounds: [number, number, number, number]; anchors?: PathAnchorSpec[]; subpath_starts?: number[]; subpath_open?: boolean[]; fill_color?: string | null; stroke_color?: string | null; stroke_weight?: number | null; item_transform?: [number, number, number, number, number, number] | null } | { kind: "cloneTranslate"; self_id: string; source: NodeId; dx: number; dy: number; destination_spread_id?: string | null } | { kind: "captured"; node: NodeId; json: string; image_bytes?: number[] | null } | { kind: "table"; self_id: string; rows: number; cols: number; header_rows?: number; footer_rows?: number; column_widths?: number[]; row_heights?: number[]; cell?: CellAddr | null; cell_paragraph?: number | null; word?: WordTableSpec | null };

/**
 * Discriminated payload of a `WorkerToMain` message.
 */
export type WorkerToMainKind = { kind: "ready"; payload: { protocol: ProtocolVersion } } | { kind: "documentLoaded"; payload: DocumentHandle } | { kind: "loadFailed"; payload: { error: LoadError } } | { kind: "mutationFailed"; payload: { error: WorkerError } } | { kind: "displayListReady"; payload: { pageId: PageId; lod: LodTier; commands: number; layoutGeneration: number; numberingGeneration: number } } | { kind: "hitResult"; payload: HitResult } | { kind: "pagesDirty"; payload: { pageIds: PageId[] } } | { kind: "storyDirty"; payload: { storyId: string } } | { kind: "warning"; payload: { kind: string; details: string } } | { kind: "stats"; payload: DocumentStats } | { kind: "snapshotReady"; payload: SnapshotPng } | { kind: "svgImportPlanned"; payload: SvgImportPlan } | { kind: "psdLayersPlanned"; payload: PsdPlacePlan } | { kind: "svgExported"; payload: { svg: string; report: SvgReport } } | { kind: "exportSvgFailed"; payload: { error: string } } | { kind: "snapshotFailed"; payload: { error: SnapshotError } } | { kind: "mutationApplied"; payload: { clientSeq: number; appliedSeq: number; pageIds: PageId[]; cacheStats: LayoutCacheStats; createdId?: ElementId | null; minted?: MintedElement[]; createdPages?: PageId[]; changedIds?: ElementId[]; pageStructureChanged?: boolean; pageSizesPt?: [number, number][] | null; pageOriginsPt?: [number, number][]; reflow?: FrameReflowInfo | null; docId?: string; revision?: number } } | { kind: "selectionGeometry"; payload: { rects: SelectionRect[] } } | { kind: "caretGeometry"; payload: { caret: CaretGeometry | null } } | { kind: "caretNavResult"; payload: { offset?: number | null } } | { kind: "lineBoundsResult"; payload: { bounds?: LineBounds | null } } | { kind: "wordBoundsResult"; payload: { bounds?: WordBounds | null } } | { kind: "paragraphBoundsResult"; payload: { bounds?: ParagraphBounds | null } } | { kind: "storyContentResult"; payload: { content?: StoryContent | null } } | { kind: "textExported"; payload: { text: string; formatting?: string | null } } | { kind: "elementsExported"; payload: { snippet?: string | null; text?: string; count?: number; refused?: string | null } } | { kind: "undoApplied"; payload: { undoneSeq: number; appliedSeq: number; textSelection?: ContentSelection; pageIds: PageId[]; cacheStats: LayoutCacheStats; docId?: string; revision?: number; steps?: number; pageStructureChanged?: boolean; pageSizesPt?: [number, number][] | null; pageOriginsPt?: [number, number][] } } | { kind: "undoLog"; payload: { undo: UndoLogEntryWire[]; redo: UndoLogEntryWire[]; undoLen: number; redoLen: number; depth: number; evicted: number } } | { kind: "historyDepthApplied"; payload: { depth: number } } | { kind: "stepLabeled"; payload: { appliedSeq: number; labeled: boolean } } | { kind: "redoApplied"; payload: { redoneSeq: number; appliedSeq: number; textSelection?: ContentSelection; pageIds: PageId[]; cacheStats: LayoutCacheStats; docId?: string; revision?: number; steps?: number; pageStructureChanged?: boolean; pageSizesPt?: [number, number][] | null; pageOriginsPt?: [number, number][] } } | { kind: "fontRegistered"; payload: { family: string; pageIds?: PageId[]; pageStructureChanged?: boolean; pageSizesPt?: [number, number][] | null; pageOriginsPt?: [number, number][]; documents?: DocumentRelayout[] } } | { kind: "fontRegistryCleared"; payload: { pageIds?: PageId[]; pageStructureChanged?: boolean; pageSizesPt?: [number, number][] | null; pageOriginsPt?: [number, number][]; documents?: DocumentRelayout[] } } | { kind: "colorProfileRegistered"; payload: { name: string } } | { kind: "elementSelectionApplied"; payload: { ids: ElementId[] } } | { kind: "marqueeHits"; payload: { ids: ElementId[] } } | { kind: "elementGeometry"; payload: { items: ElementGeometryItem[] } } | { kind: "groupLeaves"; payload: { ids: ElementId[] } } | { kind: "pathAnchors"; payload: { result: PathAnchorsResult | null } } | { kind: "textOutlines"; payload: { result: TextOutlinesResult | null } } | { kind: "snapPoint"; payload: { result: SnapPointResult } } | { kind: "snapSettingsApplied"; payload: { settings: SnapSettings } } | { kind: "viewSettingsApplied"; payload: { settings: ViewSettings; rebuilt?: boolean } } | { kind: "sessionPolicyApplied"; payload: { policy: SessionPolicy } } | { kind: "templateFieldsRefused"; payload: { problems: TemplateFieldProblem[] } } | { kind: "foundText"; payload: { hits: FindHit[]; error?: string } } | { kind: "derivedTemplateFields"; payload: { derivation: Derivation } } | { kind: "planarRegions"; payload: { result: PlanarRegionsResult } } | { kind: "nearestPathPoint"; payload: { result: NearestPathPointResult | null } } | { kind: "layers"; payload: { items: LayerSummary[] } } | { kind: "collectionReply"; payload: { name: CollectionName; items: any } } | { kind: "frameChainResult"; payload: { links: FrameChainLink[] } } | { kind: "documentPlaceholders"; payload: { items: PlaceholderItem[] } } | { kind: "queryResult"; payload: { addresses: string[]; error: GrammarError | null } } | { kind: "propertyValue"; payload: { address: string; path: string; value: Value | null; error: string | null; code?: string | null; mixed?: boolean } } | { kind: "placedAssetBytes"; payload: { elementId: string; found: boolean; uri: string; width: number; height: number; encoded: number[] } } | { kind: "fontFaceBytes"; payload: { found: boolean; family: string; style: string | null; postscriptName: string | null; format: string; bytes: number[] } } | { kind: "measureTextResult"; payload: { advance: number; ascender: number; descender: number } } | { kind: "sceneLayerApplied"; payload: { elementId: string; applied: boolean; pageIds?: PageId[]; fontFallbacks?: string[] } } | { kind: "resourceClaimApplied"; payload: { imageId: string; applied: boolean; needed?: ResourceTilesNeededWire[] } } | { kind: "resourceTilesNeeded"; payload: ResourceTilesNeededWire } | { kind: "frameReflow"; payload: { frameId: string; contentBox: [number, number, number, number] } } | { kind: "documentMetaReply"; payload: { meta: DocumentMeta } } | { kind: "colorPreviewReply"; payload: { result: ColorPreview | null } } | { kind: "colorComputeReply"; payload: { rgbHex: string; cmyk: [number, number, number, number] | null; outOfGamut: boolean } } | { kind: "gradientDetailReply"; payload: { result: GradientDetail | null } } | { kind: "swatchLibraryExported"; payload: { aseBytes: number[] } } | { kind: "exportPdfBegun"; payload: { session: number; pageCount: number; docId?: string; revision?: number } } | { kind: "exportPdfProgress"; payload: { session: number; done: number; total: number } } | { kind: "pdfExported"; payload: { pdfBytes: number[]; diagnostics: string[]; findings?: PreflightFinding[]; docId?: string; revision?: number; job?: CheckJob } } | { kind: "exportPdfCancelled"; payload: { session: number } } | { kind: "exportPdfFailed"; payload: { error: string } } | { kind: "idmlExported"; payload: { idmlBytes: number[]; lost?: LossEntry[]; links?: ExportedLinkWire[] } } | { kind: "exportIdmlFailed"; payload: { error: string } } | { kind: "pagedPartWritten"; payload: {} } | { kind: "pagedPartRead"; payload: { found: boolean; bytes: number[] } } | { kind: "pagedPartList"; payload: { paths: string[] } } | { kind: "pagedPartDeleted"; payload: { existed: boolean } } | { kind: "pagedExported"; payload: { bytes: number[] } } | { kind: "pagedPartFailed"; payload: { error: string } } | { kind: "elementProperties"; payload: { result: ElementProperties | null } } | { kind: "styleProperties"; payload: { result: StyleProperties | null } } | { kind: "sceneTree"; payload: { roots: SceneTreeNode[] } } | { kind: "scriptResult"; payload: { output: string[]; error: string | null; budgetKind?: ScriptBudgetKind; stats?: DocumentStats; writes?: number; pageIds?: PageId[]; appliedSeq?: number; selection?: ElementId[]; docId?: string; revision?: number } } | { kind: "requestHostObjects"; payload: { session: number; calls: HostObjectCall[]; selection?: ElementId[] } } | { kind: "gestureBegun"; payload: { handle: GestureHandle } } | { kind: "gestureUpdated"; payload: { handle: GestureHandle; pageIds: PageId[]; snapLines?: SnapLine[]; duplicateRefused?: DuplicateRefusal } } | { kind: "gestureCommitted"; payload: { handle: GestureHandle; appliedSeq: number; pageIds: PageId[]; cacheStats: LayoutCacheStats; reflow?: FrameReflowInfo; docId?: string; revision?: number } } | { kind: "gestureCancelled"; payload: { handle: GestureHandle; pageIds: PageId[] } } | { kind: "gestureFailed"; payload: { error: GestureFailure } } | { kind: "attachReady"; payload: { gpuActive: boolean; sceneCacheBudget: number } } | { kind: "gestureSnapLines"; payload: { snapLines: SnapLine[]; duplicateRefused?: DuplicateRefusal } } | { kind: "resolutionDone"; payload: ResolutionResult } | { kind: "gestureBegunAt"; payload: { hit: HitResult; target: ElementId | null; selection: ElementId[]; selectionChanged: boolean; handle: GestureHandle | null; marquee: boolean; outOfScope: boolean; refused: GestureFailure | null } } | { kind: "scopeContains"; payload: { root: ElementId; found: boolean; contains: boolean[]; members: ElementId[] | null; stories: string[] | null; revision: number } } | { kind: "coalesceEnded"; payload: { appliedSeq: number | null } } | { kind: "compositionProgress"; payload: { pageIds: PageId[]; composed: number; pageCount: number; done: boolean; pageStructureChanged?: boolean; pageSizesPt?: [number, number][]; pageOriginsPt?: [number, number][]; docId?: string; fontAlerts?: FontAlert[] } } | { kind: "hiddenCharacters"; payload: { pages: PageHiddenCharacters[]; revision: number } } | { kind: "frameBaselineGrids"; payload: { grids: FrameBaselineGrid[]; revision: number } } | { kind: "explained"; payload: Explanation } | { kind: "lineEvidence"; payload: LineEvidenceReport } | { kind: "previewed"; payload: PreviewReport } | { kind: "provenance"; payload: ProvenanceReport } | { kind: "styleImpact"; payload: StyleImpactReport } | { kind: "inkAt"; payload: InkAtReading | null } | { kind: "lookup"; payload: LookupAnswer } | { kind: "pageDeleteConsequences"; payload: PageDeleteConsequences } | { kind: "loadCancelled"; payload: { cancelled: boolean; docId: string | null } } | { kind: "packagePlan"; payload: PackagePlan } | { kind: "documentClosed"; payload: { doc: string; active: string | null } } | { kind: "documentActivated"; payload: { doc: string } } | { kind: "documents"; payload: { docs: DocumentEntry[]; active: string | null } };

/**
 * Editor-ops — wire mirror of `paged_model::GradientFeatherParams`.
 * Whole-struct authoring (kind + axis + stop LIST change together;
 * `Value` has no generic list form, so the drop-shadow per-field
 * shape doesn\'t fit). The renderer already draws this effect; only
 * authoring was missing. `stop_color` round-trips faithfully but the
 * rasterizer currently consumes `alpha_pct` only.
 */
export interface GradientFeatherSpec {
    /**
     * `\"Linear\"` or `\"Radial\"`.
     */
    gradientType?: string | null;
    startPoint?: [number, number] | null;
    endPoint?: [number, number] | null;
    angleDeg?: number | null;
    stops?: GradientFeatherStopSpec[];
}

/**
 * Editor-ops — wire mirror of `paged_model::GradientFeatherStop`
 * (the AST type predates `PartialEq`/`Tsify`; the mirror keeps the
 * op wire-shaped, the `PathAnchorSpec` precedent).
 */
export interface GradientFeatherStopSpec {
    stopColor?: string | null;
    locationPct: number;
    alphaPct: number;
    midpointPct?: number;
}

/**
 * Element address the user can select OR a `SetElementProperty`
 * mutation can target. The first six variants are page items
 * (selection state holds these); `StoryRange` is the half-open
 * character range that character / paragraph property writes
 * address. Selection state today never holds `StoryRange` (the
 * text-side caret + range live in `ContentSelection`); the
 * variant exists so the apply layer can be reached via the
 * existing `Mutation::SetElementProperty` wire shape — see
 * the editor\'s client-SDK implementation plan §3c.1 (not published).
 */
export type ElementId = { kind: "textFrame"; id: string } | { kind: "rectangle"; id: string } | { kind: "oval"; id: string } | { kind: "polygon"; id: string } | { kind: "graphicLine"; id: string } | { kind: "group"; id: string } | { kind: "instance"; id: string } | { kind: "storyRange"; id: { story_id: string; start: number; end: number; cell?: TextCellAddr; paragraph?: number } } | { kind: "table"; id: { story_id: string; table_id: string } } | { kind: "tableCell"; id: { story_id: string; table_id: string; row: number; col: number } };

/**
 * Engine ADR 1007 — a gradient stop\'s inline colour on the wire.
 */
export interface StopColorSpec {
    /**
     * `\"CMYK\"` | `\"RGB\"` | `\"LAB\"` | `\"Gray\"`, as a swatch\'s `space`.
     */
    space: string;
    /**
     * Channel values in `space` (CMYK percent, RGB 0..=255, Lab
     * `L* a* b*`, Gray percent).
     */
    value: number[];
}

/**
 * Engine ADR 1008 — an effect kind on the stack: InDesign\'s nine, then
 * the stack-only ones, then (engine ADR 1042) the live vector effects.
 */
export type EffectKind = "dropShadow" | "innerShadow" | "outerGlow" | "innerGlow" | "bevelEmboss" | "satin" | "feather" | "directionalFeather" | "gradientFeather" | "gaussianBlur" | "outlineStroke" | "colorOverlay" | "gradientOverlay" | "reflection" | "softEdge" | "noise" | "colorAdjust" | "patternOverlay" | "roughen" | "zigZag" | "puckerBloat" | "twist" | "tweak" | "transformCopies" | "freeDistort" | "warp" | "offsetPath" | "outlinePath" | "roundCorners" | "scribble" | "convertToShape" | "pathfinder" | "envelope" | "widthProfile" | "brush";

/**
 * Engine ADR 1008 — one entry of an effect stack on the wire. Every
 * entry has `kind`, `enabled`, and — for a stack-only kind — `blendMode`
 * and `opacityPct`. The parameter fields are flat and optional; each
 * kind reads its own and an absent one takes the kind\'s default:
 *
 * | kind | fields |
 * | --- | --- |
 * | `gaussianBlur` | `radiusPt` (σ, pt) |
 * | `outlineStroke` | `sizePt`, `position` (`Outside` / `Inside` / `Center`), `color` |
 * | `colorOverlay` | `color` |
 * | `gradientOverlay` | `gradient`, `angleDeg`, `reverse` |
 * | `reflection` | `distancePt`, `sizePct`, `startOpacityPct`, `endOpacityPct`, `blurPt` |
 * | `softEdge` | `sizePt` |
 * | `noise` | `amountPct`, `monochromatic` |
 * | `colorAdjust` | `brightness`, `contrast`, `saturation` (−100..100), `hueDeg` |
 * | `patternOverlay` | — (engine ADR 1099: a layer style\'s; its pattern stays on the model) |
 *
 * Engine ADR 1099 — an entry drawn by the layer-style convention keeps
 * what this form cannot carry (the convention, a further instance\'s
 * parameters, a gradient overlay\'s or stroke\'s layer-style fill, a pattern
 * overlay\'s pattern) from the same occurrence of its kind on the stack it
 * replaces.
 *
 * The live vector effects (engine ADR 1042) and their fields:
 *
 * | kind | fields |
 * | --- | --- |
 * | `roughen` | `size`, `relative`, `detailPerInch`, `smooth`, `seed` |
 * | `zigZag` | `size`, `relative`, `ridges`, `smooth` |
 * | `puckerBloat` | `amountPct` (−200..200; positive bloats) |
 * | `twist` | `angleDeg` |
 * | `tweak` | `amountH`, `amountV`, `relative`, `anchors`, `inHandles`, `outHandles`, `seed` |
 * | `transformCopies` | `scaleHPct`, `scaleVPct`, `moveH`, `moveV`, `rotateDeg`, `reflectX`, `reflectY`, `copies`, `origin` |
 * | `freeDistort` | `corners` (four `[x, y]` in the box\'s unit square) |
 * | `warp` | `style`, `horizontal`, `bendPct`, `distortHPct`, `distortVPct` |
 * | `offsetPath` | `offset`, `join`, `miterLimit` |
 * | `outlinePath` | — (the item\'s own stroke) |
 * | `roundCorners` | `radius` |
 * | `scribble` | `angleDeg`, `pathOverlap`, `pathOverlapVariation`, `strokeWidth`, `curvinessPct`, `curvinessVariationPct`, `spacing`, `spacingVariation`, `seed` |
 * | `convertToShape` | `shape`, `relative`, `extraWidth`, `extraHeight`, `width`, `height`, `cornerRadius` |
 * | `pathfinder` | `op` (on a group\'s stack only) |
 * | `envelope` | `rows`, `columns`, `mesh` (the patches\' control net, `(3·rows+1) × (3·columns+1)` `[x, y]` in the box\'s unit square, row-major) |
 *
 * The stroke styles (engine ADR 1053), on a page item\'s object stack
 * only:
 *
 * | kind | fields |
 * | --- | --- |
 * | `widthProfile` | `widthPoints` (`[t, width]`: arc-length fraction 0..1, width × the stroke weight) |
 * | `brush` | `brushType` (`art` / `scatter` / `pattern` / `bristle`), `artNodes` (`[x, y, inX, inY, outX, outY]` in the brush frame), `artStarts`, `artClosed`, `scalePct`, `spacingPct`, `scatterPct`, `rotateDeg`, `rotateVariationDeg`, `sizeMinPct`, `flipAlong`, `flipAcross`, `tileAspect`, `bristles`, `bristleThicknessPct`, `seed` |
 *
 * InDesign\'s kinds carry no parameters here: theirs are the per-field
 * paths (`frameInnerShadowSize`, …), and the stack keeps them.
 */
export interface EffectEntrySpec {
    kind: EffectKind;
    enabled?: boolean;
    blendMode?: string | null;
    opacityPct?: number | null;
    radiusPt?: number | null;
    sizePt?: number | null;
    position?: string | null;
    color?: string | null;
    gradient?: string | null;
    angleDeg?: number | null;
    reverse?: boolean | null;
    distancePt?: number | null;
    sizePct?: number | null;
    startOpacityPct?: number | null;
    endOpacityPct?: number | null;
    blurPt?: number | null;
    amountPct?: number | null;
    monochromatic?: boolean | null;
    brightness?: number | null;
    contrast?: number | null;
    saturation?: number | null;
    hueDeg?: number | null;
    size?: number | null;
    relative?: boolean | null;
    detailPerInch?: number | null;
    smooth?: boolean | null;
    seed?: number | null;
    ridges?: number | null;
    amountH?: number | null;
    amountV?: number | null;
    anchors?: boolean | null;
    inHandles?: boolean | null;
    outHandles?: boolean | null;
    scaleHPct?: number | null;
    scaleVPct?: number | null;
    moveH?: number | null;
    moveV?: number | null;
    rotateDeg?: number | null;
    reflectX?: boolean | null;
    reflectY?: boolean | null;
    copies?: number | null;
    origin?: string | null;
    corners?: [number, number][] | null;
    style?: string | null;
    horizontal?: boolean | null;
    bendPct?: number | null;
    distortHPct?: number | null;
    distortVPct?: number | null;
    offset?: number | null;
    join?: string | null;
    miterLimit?: number | null;
    radius?: number | null;
    pathOverlap?: number | null;
    pathOverlapVariation?: number | null;
    strokeWidth?: number | null;
    curvinessPct?: number | null;
    curvinessVariationPct?: number | null;
    spacing?: number | null;
    spacingVariation?: number | null;
    shape?: string | null;
    extraWidth?: number | null;
    extraHeight?: number | null;
    width?: number | null;
    height?: number | null;
    cornerRadius?: number | null;
    op?: string | null;
    widthPoints?: [number, number][] | null;
    brushType?: string | null;
    artNodes?: [number, number, number, number, number, number][] | null;
    artStarts?: number[] | null;
    artClosed?: boolean[] | null;
    scalePct?: number | null;
    spacingPct?: number | null;
    scatterPct?: number | null;
    rotateVariationDeg?: number | null;
    sizeMinPct?: number | null;
    flipAlong?: boolean | null;
    flipAcross?: boolean | null;
    tileAspect?: number | null;
    bristles?: number | null;
    bristleThicknessPct?: number | null;
    rows?: number | null;
    columns?: number | null;
    mesh?: [number, number][] | null;
}

/**
 * Engine ADR 1018 — one level of a Word list on the wire, mirroring
 * `paged_model::NumberingLevelDef`. Every field but `level` optional.
 */
export interface NumberingLevelSpec {
    /**
     * 1 to 9.
     */
    level: number;
    /**
     * `NumberedList`, `BulletList` or `NoList`.
     */
    listType?: string | null;
    /**
     * An InDesign sample string (`\"1, 2, 3, 4...\"`) or Word\'s numFmt name
     * (`decimal`, `lowerRoman`, `upperLetter`, …).
     */
    format?: string | null;
    /**
     * The marker: `^1.^2.` (InDesign) or `%1.%2.` (Word).
     */
    expression?: string | null;
    /**
     * `tab`, `space` or `nothing`: what follows the marker.
     */
    suffix?: string | null;
    startAt?: number | null;
    /**
     * Word\'s lvlRestart: restart after a paragraph at level `1..=k`; 0 never.
     */
    restartAfter?: number | null;
    leftIndent?: number | null;
    firstLineIndent?: number | null;
    tabPosition?: number | null;
    /**
     * The bullet as a one-character string.
     */
    bulletCharacter?: string | null;
    bulletFont?: string | null;
    markerCharacterStyle?: string | null;
}

/**
 * Engine ADR 1018 — one paragraph\'s list state, exactly as the model
 * holds it (`None` is \"inherit\"), for `SetParagraphListState`.
 */
export interface ParagraphListState {
    /**
     * The paragraph\'s index in the story.
     */
    paragraph: number;
    level?: number | null;
    numberingContinue?: boolean | null;
    numberingStartAt?: number | null;
}

/**
 * Engine ADR 1020 — one comment of a thread on the wire. `parentId` makes
 * it a reply; `id` absent: the engine mints one.
 */
export interface CommentSpec {
    id?: string | null;
    author?: string | null;
    initials?: string | null;
    date?: string | null;
    /**
     * Paragraphs separated by `\\n`.
     */
    text?: string;
    resolved?: boolean;
    parentId?: string | null;
    /**
     * Engine ADR 1055 — when the comment was last edited (ISO 8601).
     */
    modified?: string | null;
    /**
     * The author as an id of the people list.
     */
    person?: string | null;
    mentions?: MentionSpec[];
    task?: CommentTaskSpec | null;
    reactions?: ReactionSpec[];
    /**
     * A PDF review state: `accepted`, `rejected`, `cancelled`, `completed`.
     */
    reviewState?: string | null;
    /**
     * What the format this comment was read from wrote for it, kept so the
     * writer can give it back unchanged (engine ADR 1055). Only a thread\'s
     * comments keep one.
     */
    source?: SourceBlobSpec | null;
}

/**
 * Engine ADR 1020 — one comment. Backs `documentCollection:comments`.
 */
export interface CommentSummary {
    id: string;
    storyId: string;
    /**
     * The thread\'s root, for a reply.
     */
    parentId?: string;
    /**
     * The story char range the thread covers (a root\'s; a reply reports
     * its root\'s). Absent when the commented text is gone.
     */
    start?: number;
    end?: number;
    /**
     * The commented text.
     */
    anchorText: string;
    /**
     * The comment\'s text, paragraphs separated by `\\n`.
     */
    text: string;
    author?: string;
    initials?: string;
    date?: string;
    resolved: boolean;
    /**
     * Engine ADR 1055 — the thread this comment belongs to, when the thread
     * is not on a text range (then `storyId` is empty and `anchor` says
     * what it is attached to).
     */
    threadId?: string;
    anchor?: CommentAnchorSpec;
    /**
     * `\"comment\"` or `\"note\"` (document threads).
     */
    threadKind?: string;
    /**
     * The author\'s id in the people list.
     */
    person?: string;
    modified?: string;
    /**
     * True while the thread\'s anchor target is gone and the thread waits to
     * be re-anchored or deleted.
     */
    orphaned?: boolean;
    /**
     * What the format this comment was read from wrote for it (engine ADR
     * 1055), when it kept one.
     */
    source?: SourceBlobSpec;
    /**
     * The page a document thread is on and the point of it on that page
     * (points from the page\'s top-left), resolved from the anchor: a page
     * point as given, an item at its top-left (or the anchor\'s own point in
     * the item), a page id used as an address at the page\'s origin. A text
     * thread (v93, engine ADR 1398) is on the page its first character is
     * laid out on, at the caret\'s top-left; overset text has no page.
     */
    page?: string;
    at?: [number, number];
}

/**
 * Engine ADR 1021 — how a find pattern reads.
 */
export type FindMode = "literal" | "wildcards" | "regex" | "pattern";

/**
 * Engine ADR 1021 — one find hit.
 */
export interface FindHit {
    storyId: string;
    /**
     * `[start, end)` in caret offsets: UTF-8 bytes, one per paragraph
     * break (what `insertText` / `deleteRange` take).
     */
    start: number;
    end: number;
    /**
     * The same hit in story characters (what `applyStyle` and the
     * story-range paths take).
     */
    charStart: number;
    charEnd: number;
    /**
     * The paragraph the hit starts in.
     */
    paragraph: number;
    /**
     * The matched text.
     */
    text: string;
    /**
     * Up to 30 characters either side, within the paragraph.
     */
    context: string;
    /**
     * Where the hit starts in `context`, in bytes.
     */
    contextOffset: number;
    /**
     * The regex groups `$1`…, `None` for one that did not take part.
     */
    groups?: (string | null)[];
    /**
     * v92 (engine ADR 1390) — the page the hit starts on; `None` when it
     * is not set (overset, or its story is on no page).
     */
    pageId?: string | null;
    /**
     * v92 — the frame it starts in.
     */
    frameId?: string | null;
    /**
     * v92 — why a change would pass it by; `None`: it is eligible.
     */
    skip?: FindSkip | null;
    /**
     * What `spec.replace` puts in for this hit (engine ADR 1530); `None`
     * without one, or when it cannot be put in (`^m`).
     */
    replacement?: string;
}

/**
 * Engine ADR 1021 — what to find.
 */
export interface FindSpec {
    find: string;
    /**
     * One story; every story when absent.
     */
    storyId?: string | null;
    mode?: FindMode;
    matchCase?: boolean;
    wholeWord?: boolean;
    /**
     * Only hits in paragraphs of this style (`ParagraphStyle/<id>`).
     */
    paragraphStyle?: string | null;
    /**
     * Only hits whose runs all carry this character style.
     */
    characterStyle?: string | null;
    /**
     * At most this many hits.
     */
    limit?: number | null;
    /**
     * Only hits inside these story characters `[start, end]` of
     * `story_id` (engine ADR 1346): the text searched is the range\'s.
     */
    range?: [number, number];
    /**
     * A replacement to spell out per hit (engine ADR 1530): each hit\'s
     * `replacement` says what `findReplace` would put there.
     */
    replace?: string;
}

/**
 * Engine ADR 1022 — one level of a table of contents: paragraphs in
 * `style` (a `ParagraphStyle/…` id) become entries at `level` (1 = top).
 */
export interface TocLevelSpec {
    style: string;
    level: number;
}

/**
 * Engine ADR 1022 — one named text anchor of a story (a
 * `HyperlinkTextDestination` in its text).
 */
export interface TextAnchorContent {
    selfId: string;
    name: string;
    /**
     * Index of the paragraph it stands in.
     */
    paragraph: number;
    /**
     * Its character offset in that paragraph.
     */
    offset: number;
}

/**
 * Engine ADR 1022 — what a cross-reference points at: a bookmark (a text
 * destination, by its name or `Self`), or a paragraph of a story (a
 * heading), which gets a hidden `_Ref` bookmark of its own as Word gives it.
 */
export interface CrossReferenceTarget {
    bookmark?: string | null;
    storyId?: string | null;
    paragraph?: number | null;
}

/**
 * Engine ADR 1022 — what a cross-reference says (Word\'s \"Insert reference
 * to\").
 */
export type CrossReferenceKind = "text" | "pageNumber" | "aboveBelow";

/**
 * Engine ADR 1022 — where a growing chain\'s first page must fall (Word\'s
 * section break type).
 */
export type SectionStartSpec = "newPage" | "oddPage" | "evenPage";

/**
 * Engine ADR 1025 — a preferred width as Word states it (`w:tblW`, `w:tcW`).
 */
export type TableWidthSpec = { unit: "auto" } | { unit: "points"; value: number } | { unit: "percent"; value: number };

/**
 * Engine ADR 1025 — a table laid out by Word\'s rules
 * (`paged_model::WordTableLayout` on the wire): rows split across frames
 * unless listed in `cant_split_rows`, columns autofit their content when
 * `autofit`, the table indented by `indent` pt.
 */
export interface WordTableSpec {
    indent?: number;
    autofit?: boolean;
    width?: TableWidthSpec | null;
    cellWidths?: CellWidthSpec[];
    cantSplitRows?: number[];
}

/**
 * Engine ADR 1025 — one cell\'s preferred width.
 */
export interface CellWidthSpec {
    row: number;
    col: number;
    width: TableWidthSpec;
}

/**
 * Engine ADR 1035 — a story the document does not hold, drawn by the
 * snapshot alone: laid out by the engine\'s text stack (the composer,
 * justification, hyphenation and the document\'s fonts) in a frame at
 * `bounds` on the snapshot\'s page, in a copy of the document. The
 * document is not changed; no undo step, no id is minted in it.
 *
 * What paged.image\'s type layers are made of: their text lives in the
 * image, and the engine draws it at the image\'s resolution.
 */
export interface SnapshotStory {
    /**
     * The text frame, page pt: `[top, left, bottom, right]`.
     */
    bounds: [number, number, number, number];
    /**
     * The paragraphs, in order. An empty list draws nothing.
     */
    paragraphs?: SnapshotParagraph[];
    /**
     * `\"top\"` (the default), `\"center\"`, `\"bottom\"` or `\"justify\"`.
     */
    verticalJustification?: string;
    /**
     * The first line\'s baseline this far (pt) below the frame\'s top
     * (InDesign\'s Fixed first baseline offset): what places point type
     * exactly on its anchor. Absent: one ascent, InDesign\'s default.
     */
    firstBaseline?: number;
}

/**
 * Engine ADR 1040 — a paragraph\'s tracked formatting change: the change
 * and the paragraph style it had before.
 */
export interface PropsChangeContent {
    change: ChangeContent;
    beforeParagraphStyle?: string;
}

/**
 * Engine ADR 1040 — a run\'s tracked formatting change: the change and the
 * run\'s formatting before it (`before.text` is empty).
 */
export interface FormatChangeContent {
    change: ChangeContent;
    before: RunContent;
}

/**
 * Engine ADR 1040 — a tracked change as the content read names it.
 */
export interface ChangeContent {
    id: string;
    /**
     * `insert`, `delete`, `format` or `paraProps`.
     */
    kind: string;
    author?: string;
    date?: string;
}

/**
 * Engine ADR 1040 — one tracked change to record over a range or on a
 * paragraph. `id` absent: the change joins an adjacent change of the same
 * kind and author, else the engine mints one.
 */
export interface ChangeSpec {
    kind: ChangeSpecKind;
    id?: string | null;
    author?: string | null;
    /**
     * ISO 8601, as Word\'s `w:date`.
     */
    date?: string | null;
    /**
     * `format`: the run\'s applied character style before the change (its
     * other properties are taken as they are now, unless
     * `before_character_properties` describes them).
     */
    beforeCharacterStyle?: string | null;
    /**
     * `paraProps`: the paragraph\'s applied style before the change.
     */
    beforeParagraphStyle?: string | null;
    /**
     * Engine ADR 1098, amendment — `format`: the run\'s direct character
     * properties before the change. Present, the look before is
     * `before_character_style` and these properties alone (a look a
     * format records in full, as Word\'s `w:rPrChange` does), not the run\'s
     * properties now.
     */
    beforeCharacterProperties?: LookProperty[];
    /**
     * `paraProps`: the paragraph\'s direct properties before the change,
     * as `before_character_properties` for a paragraph.
     */
    beforeParagraphProperties?: LookProperty[];
}

/**
 * Engine ADR 1040 — what [`Operation::RecordChange`] records.
 */
export type ChangeSpecKind = "insert" | "delete" | "format" | "paraProps" | "insertMark" | "deleteMark";

/**
 * Engine ADR 1041 — a pattern swatch on the wire, the mirror of
 * `paged_model::PatternEntry`: the tile rectangle `0..width × 0..height`
 * in pattern units, its items (paths in the same space), the lattice and
 * the placement. Carried by `SwatchSpec::pattern`.
 */
export interface PatternSpec {
    width: number;
    height: number;
    items: PatternItemSpec[];
    /**
     * `\"Grid\"` (default) | `\"BrickByRow\"` | `\"BrickByColumn\"` |
     * `\"HexByColumn\"` | `\"HexByRow\"`.
     */
    tileType?: string;
    /**
     * A brick row\'s (column\'s) shift as a fraction of the pitch, 0..1;
     * absent is 0.5.
     */
    brickOffset?: number;
    /**
     * Extra space between columns / rows; negative overlaps.
     */
    hSpacing?: number;
    vSpacing?: number;
    /**
     * `\"LeftInFront\"` (default) | `\"RightInFront\"`.
     */
    hOverlap?: string;
    /**
     * `\"TopInFront\"` (default) | `\"BottomInFront\"`.
     */
    vOverlap?: string;
    /**
     * Placement on the frame\'s box: offset `[x, y]`, scale `[sx, sy]`,
     * rotation in degrees (clockwise on the page).
     */
    offset?: [number, number];
    scale?: [number, number];
    rotationDeg?: number;
}

/**
 * Engine ADR 1043 — one layer of an appearance on the wire. Every field
 * but `kind` is optional; a fill reads the paint fields, a stroke the
 * paint fields (no `tint`, no `gradientStart`) and the stroke fields, a
 * placeholder only `enabled`.
 *
 * | field | meaning |
 * | --- | --- |
 * | `color` | swatch, colour or gradient reference (`Color/…`, `Gradient/…`, `Swatch/None`) |
 * | `tint` | a fill\'s tint, 0..100 |
 * | `gradientAngle`, `gradientLength`, `gradientStart` | a gradient paint\'s geometry |
 * | `opacityPct` | the layer\'s opacity, 0..100 |
 * | `blendMode` | IDML blend mode name (`Multiply`, `Screen`, …) |
 * | `effects` | the layer\'s effect stack (the stack-only kinds of `EffectEntrySpec`) |
 * | `weight` | stroke weight in pt (default 1) |
 * | `alignment` | `CenterAlignment`, `InsideAlignment`, `OutsideAlignment` |
 * | `endCap`, `endJoin`, `miterLimit` | stroke caps and joins |
 * | `strokeType` | `StrokeStyle/…` reference |
 * | `dash` | dash and gap lengths in pt |
 */
export interface PaintLayerSpec {
    kind: PaintLayerKind;
    enabled?: boolean;
    color?: string | null;
    tint?: number | null;
    gradientAngle?: number | null;
    gradientLength?: number | null;
    gradientStart?: [number, number] | null;
    opacityPct?: number | null;
    blendMode?: string | null;
    effects?: EffectEntrySpec[];
    weight?: number | null;
    alignment?: string | null;
    endCap?: string | null;
    endJoin?: string | null;
    miterLimit?: number | null;
    strokeType?: string | null;
    dash?: number[];
}

/**
 * Engine ADR 1045 (amendment 2026-11-02) — one picture anchored in a
 * paragraph, as the content read gives it.
 */
export interface PictureContent {
    /**
     * The anchored frame\'s own id (the id `imageContentTransform` and the
     * anchored-object paths address it by).
     */
    frameId: string;
    /**
     * The character offset of its anchor in the paragraph (Unicode scalars,
     * counted contiguously over the paragraph\'s runs).
     */
    offset: number;
    /**
     * The inner image transform `[a, b, c, d, e, f]` of the frame
     * (`imageContentTransform`), in the frame\'s own box; absent while the
     * picture fills its frame.
     */
    placement?: [number, number, number, number, number, number];
    /**
     * Engine ADR 1037 (amendment 2026-11-11) — the picture\'s filter stack
     * (`frameImageAdjustments`), always listed, so a save path tells a
     * cleared stack from a host that does not read one.
     */
    adjustments?: RasterOp[];
}

/**
 * Engine ADR 1048 — a frame\'s native mesh fill on the wire: the
 * mirror of `paged_model::MeshFill` (points in the frame\'s inner
 * coordinates; colours inline, `space` as a swatch\'s).
 */
export type MeshFillSpec = { kind: "mesh"; grids: MeshGridSpec[] } | { kind: "freeform"; points: FreeformPointSpec[]; lines?: number[][] };

/**
 * Engine ADR 1050 — how an anchored object stands among its story\'s
 * text (`paged_model::AnchoredLayout` on the wire).
 */
export interface AnchoredLayoutSpec {
    /**
     * The wrap the object makes; a custom-positioned object only.
     */
    wrap?: AnchoredWrapSpec | null;
    /**
     * Drawn under its story\'s text (Word\'s `behindDoc`).
     */
    behindText?: boolean;
    /**
     * `false`: moved down clear of the story\'s objects already on the
     * page (Word\'s `allowOverlap=\"0\"`). Absent: may overlap.
     */
    allowOverlap?: boolean | null;
    /**
     * A text frame\'s insets, `[top, left, bottom, right]` pt.
     */
    insets?: [number, number, number, number] | null;
    /**
     * A text frame\'s `VerticalJustification` (`TopAlign`,
     * `CenterAlign`, `BottomAlign`).
     */
    verticalJustification?: string | null;
}

/**
 * Engine ADR 1050 — the text wrap an anchored object makes.
 */
export interface AnchoredWrapSpec {
    /**
     * IDML\'s `TextWrapMode`: `BoundingBoxTextWrap`, `ContourTextWrap`,
     * `JumpObjectTextWrap`, `NextColumnTextWrap` or `None`.
     */
    mode: string;
    /**
     * `[top, left, bottom, right]` in pt: how far the text keeps away.
     */
    offsets?: [number, number, number, number];
    /**
     * IDML\'s `TextWrapSide` (`BothSides`, `LeftSide`, `RightSide`,
     * `LargestArea`, …); absent: both sides.
     */
    side?: string | null;
    /**
     * A contour wrap\'s outline, points in pt from the frame\'s top-left
     * (Word\'s `wp:wrapPolygon`); empty: the frame\'s box.
     */
    polygon?: [number, number][];
}

/**
 * Engine ADR 1050 — what [`Operation::InsertAnchoredFrame`] makes.
 */
export type AnchoredFrameInsertKind = "graphic" | "text";

/**
 * Engine ADR 1051 — a run\'s own script slots and direction, as the
 * property paths spell them. Each field absent = inherit.
 */
export interface RunScriptContent {
    /**
     * `ltr` or `rtl`.
     */
    direction?: string;
    eastAsianFont?: string;
    complexFont?: string;
    complexPointSize?: number;
    complexBold?: boolean;
    complexItalic?: boolean;
    complex?: boolean;
    /**
     * `default`, `eastAsia` or `cs`.
     */
    hint?: string;
}

/**
 * Engine ADR 1052 — a content control as the story read gives it.
 */
export interface ContentControlContent {
    id: string;
    /**
     * `plainText`, `richText`, `checkbox`, `dropDown`, `comboBox`, `date`.
     */
    kind: string;
    tag?: string;
    alias?: string;
    lock?: string;
    showingPlaceholder?: boolean;
    /**
     * A checkbox\'s state.
     */
    checked?: boolean;
    /**
     * A drop-down\'s or combo box\'s items.
     */
    items?: ContentControlItem[];
    /**
     * The chosen item\'s value, or a date\'s `YYYY-MM-DD`.
     */
    value?: string;
    /**
     * A date\'s Word picture.
     */
    dateFormat?: string;
}

/**
 * Engine ADR 1052 — one item of a drop-down or combo box.
 */
export interface ContentControlItem {
    display: string;
    value: string;
}

/**
 * Engine ADR 1055 — a mention of a person inside a comment\'s text.
 */
export interface MentionSpec {
    person: string;
    start: number;
    end: number;
}

/**
 * Engine ADR 1055 — a reaction to a comment.
 */
export interface ReactionSpec {
    person: string;
    emoji: string;
}

/**
 * Engine ADR 1055 — a task attached to a comment.
 */
export interface CommentTaskSpec {
    assignee?: string | null;
    due?: string | null;
    priority?: number | null;
    title?: string | null;
}

/**
 * Engine ADR 1055 — an author of the people list.
 */
export interface PersonSpec {
    id: string;
    name?: string;
    initials?: string | null;
    userId?: string | null;
    providerId?: string | null;
}

/**
 * Engine ADR 1055 — the element a format wrote a comment as: `format` names
 * the family (`docx`, `xlsx`, `pptx`, `pdf`, `idml`, `odf`), `data` is its XML
 * (or the annotation dictionary as text, or the module\'s JSON).
 */
export interface SourceBlobSpec {
    format: string;
    data: string;
}

/**
 * Engine ADR 1055 — what a comment thread is attached to, on the wire.
 */
export type CommentAnchorSpec = { kind: "item"; item: string; at?: [number, number] | null } | { kind: "page"; page: string; at: [number, number] } | { kind: "region"; item: string; rect: [number, number, number, number] } | { kind: "cell"; item: string; address: string };

/**
 * Engine ADR 1056 — a theme, on the wire (`SetTheme`).
 */
export interface ThemeSpec {
    name?: string;
    colorSchemeName?: string | null;
    colors?: ThemeColorSpec[];
    fontSchemeName?: string | null;
    major?: ThemeFontsSpec;
    minor?: ThemeFontsSpec;
    /**
     * The theme part as the file wrote it (OOXML text). Given, the theme
     * is that file read in: the part is kept and the theme is not marked
     * edited, so a writer re-emits it byte for byte. Absent, the document\'s
     * own source is kept and the theme is marked edited.
     */
    source?: string;
}

/**
 * Engine ADR 1056 — one colour slot of a theme, on the wire.
 */
export interface ThemeColorSpec {
    slot: string;
    /**
     * `RRGGBB`, with or without `#`.
     */
    value: string;
    system?: string | null;
}

/**
 * Engine ADR 1056 — one half of a theme\'s font scheme, on the wire.
 */
export interface ThemeFontsSpec {
    latin?: string | null;
    eastAsian?: string | null;
    complex?: string | null;
    scripts?: ScriptFontSpec[];
}

/**
 * Engine ADR 1056 — the face a theme font set gives one script.
 */
export interface ScriptFontSpec {
    script: string;
    typeface: string;
}

/**
 * Engine ADR 1056 — the slot a swatch follows, on the wire.
 */
export interface ThemeRefSpec {
    /**
     * One of `dk1` … `folHlink`.
     */
    slot: string;
    /**
     * The transforms after the slot, in order: `[\"lumMod\", 60000]`.
     */
    transforms?: [string, number][];
}

/**
 * Engine ADR 1057 — a theme slot and the swatch (self id or name) it takes
 * its colour from.
 */
export interface ThemeSlotSwatchSpec {
    slot: string;
    swatch: string;
}

/**
 * Engine ADR 1098, amendment — one direct property of a look a tracked
 * change records ([`ChangeSpec`]): the path and value `SetProperty` on a
 * story range takes.
 */
export interface LookProperty {
    path: PropertyPath;
    value: Value;
}

/**
 * Engine ADR 1395 — a gap in the arrangement\'s boundary: an open subpath
 * whose closing segment (last anchor back to the first, which the
 * arrangement adds) no input draws, with at least one end that meets no
 * other edge.
 */
export interface PlanarGapWire {
    /**
     * `\"<input>/<subpath>\"` — the open subpath the gap belongs to.
     */
    id: string;
    /**
     * Index into the REQUEST\'s `element_ids` of the open path.
     */
    input: number;
    /**
     * The subpath\'s index within that path.
     */
    subpath: number;
    /**
     * Where the drawn path stops (its last anchor), raw path space.
     */
    from: [number, number];
    /**
     * Where it starts (its first anchor): the gap spans `from` → `to`.
     */
    to: [number, number];
    /**
     * Whether `from` / `to` meet no other edge.
     */
    dangling: [boolean, boolean];
    /**
     * The drawn edges of the open path that end at the gap.
     */
    edgeIds: string[];
    /**
     * The edges only the closing segment makes.
     */
    chordEdgeIds: string[];
    /**
     * The faces the gap opens: the closing segment completes their
     * outline, and without it they reach the outside.
     */
    faceIds: string[];
}

/**
 * Engine ADR 1506 — one piece of a split item: a whole outline, in the
 * item\'s own coordinates.
 */
export interface PathPieceSpec {
    anchors: PathAnchorSpec[];
    /**
     * Where each contour starts; empty: one contour.
     */
    subpathStarts?: number[];
    /**
     * Which contours are open; empty: all closed.
     */
    subpathOpen?: boolean[];
}

/**
 * Engine ADR 1508 — one edge of the arrangement: the part of a path
 * between two places where paths meet, in the faces\' space.
 */
export interface PlanarEdgeWire {
    /**
     * The id of its first piece (a face\'s `edgeIds`); stable for the same
     * inputs, like a face\'s id.
     */
    id: string;
    /**
     * Indices into the REQUEST\'s `element_ids` of the paths that draw it
     * (more than one where they coincide).
     */
    inputs: number[];
    /**
     * The curve, open unless `closed`.
     */
    anchors: PathAnchorTriple[];
    /**
     * The path meets nothing: the edge is its whole outline.
     */
    closed: boolean;
    /**
     * `false` for the segment that only closes an open path.
     */
    drawn: boolean;
    /**
     * Its pieces, as a face\'s `edgeIds` name them.
     */
    edgeIds: string[];
    /**
     * The faces beside it: none, one or two.
     */
    faceIds: string[];
}

/**
 * Engine ADR 1530 — one hit of a find, by where it starts.
 */
export interface FoundAt {
    storyId: string;
    /**
     * The hit\'s `start`, in caret offsets.
     */
    start: number;
}

/**
 * Every object in a document, by one name. See the module docs for the
 * string grammar, which is the canonical form; this enum is its typed
 * mirror on the wire.
 */
export type Address = { kind: "doc" } | { kind: "textFrame"; id: string } | { kind: "rectangle"; id: string } | { kind: "oval"; id: string } | { kind: "polygon"; id: string } | { kind: "graphicLine"; id: string } | { kind: "group"; id: string } | { kind: "instance"; id: string } | { kind: "frame"; id: string } | { kind: "page"; id: string } | { kind: "pageNumber"; n: number } | { kind: "spread"; id: string } | { kind: "layer"; id: string } | { kind: "master"; id: string } | { kind: "story"; id: string } | { kind: "storyRange"; storyId: string; start: number; end: number; cell?: TextCellAddr; paragraph?: number } | { kind: "field"; storyId: string; offset: number } | { kind: "table"; id: string } | { kind: "cell"; tableId: string; row: number; col: number } | { kind: "style"; family: StyleFamily; id: string } | { kind: "swatch"; id: string } | { kind: "gradient"; id: string } | { kind: "colorGroup"; id: string } | { kind: "numberingList"; id: string } | { kind: "guide"; id: string } | { kind: "condition"; id: string } | { kind: "conditionSet"; id: string } | { kind: "section"; id: string } | { kind: "hyperlink"; id: string } | { kind: "textVariable"; id: string } | { kind: "onMaster"; master: string; item: Address } | { kind: "plugin"; pluginId: string; objectKind: string; id: string } | { kind: "handle"; name: string };

/**
 * Everything an item is painted with.
 */
export interface GraphicLook {
    base?: LookPaint;
    targets?: LookTargets;
    /**
     * The layers of its fills and strokes, the lowest first; its own fill
     * under its own stroke when there are none.
     */
    layers?: PaintLayerSpec[];
    effects?: EffectEntrySpec[];
    /**
     * Instead of the fills among the layers and the own one: the lowest first.
     */
    fills?: FillPaint[];
    /**
     * Instead of the strokes among the layers and the own one.
     */
    strokes?: StrokePaint[];
}

/**
 * Extensions ADR 338 — a rectangle in page pt (`(0, 0)` is the page\'s
 * top-left corner; it may reach past the page, onto the pasteboard).
 */
export interface SnapshotClip {
    x: number;
    y: number;
    width: number;
    height: number;
}

/**
 * Extensions ADR 338 — the encoding of a snapshot\'s pixels.
 */
export type SnapshotFormat = "png" | "rgba" | "jpeg" | "webp" | "tiff" | "gif" | "bmp" | "tga" | "jxl";

/**
 * Extensions ADR 338 — what lies under a snapshot\'s content.
 */
export type SnapshotBackground = "paper" | "transparent";

/**
 * Hint to downstream caches about what the apply touched. Lists
 * instead of a single enum so a Batch aggregates by union without
 * losing per-node detail. Consumers (renderer, glyph cache, layout
 * cache) decide which lists to honour. Stays advisory — nothing in
 * `paged-mutate` invalidates anything itself.
 */
export interface InvalidationHint {
    frameGeometry: NodeId[];
    frameStyle: NodeId[];
    textReflow: NodeId[];
    /**
     * Set when the tree shape changed (any Insert/Remove/Move).
     */
    structural: boolean;
}

/**
 * Hit-test result.
 */
export interface HitResult {
    frameId: string | null;
    storyId: string | null;
    offsetWithinStory: number | null;
    /**
     * Selected frame\'s bounding box in page-local coordinates.
     * AABB of the transformed corners. Returned for back-compat with
     * callers that only want a quick rectangle.
     */
    frameBounds: FrameBounds | null;
    /**
     * Phase A — typed element identifier, the new canonical handle.
     * `frame_id` is kept as the raw-id alias for back-compat with
     * callers that haven\'t migrated.
     */
    element?: ElementId | null;
    /**
     * Phase A — the element\'s raw `GeometricBounds` (content-box
     * space). Combine with `item_transform` to draw an oriented
     * selection chrome on the main thread without re-deriving the
     * math. `[top, left, bottom, right]`.
     */
    bounds?: [number, number, number, number] | null;
    /**
     * Phase A — composed affine `[a, b, c, d, tx, ty]` on the hit
     * element, into the hit page\'s space like `frame_bounds` (the
     * page\'s origin inside its spread folded in). `None` for an item
     * with no `ItemTransform` on a page at its spread\'s origin.
     */
    itemTransform?: [number, number, number, number, number, number] | null;
    /**
     * Phase A — containing group ancestry, outer-most first. Empty
     * when the hit element is not nested in any group.
     */
    groupChain?: string[];
    /**
     * W3.A1 — table cell context when the point landed inside a cell
     * of the hit frame\'s story. `None` for non-table hits. Carries
     * `(tableId, row, col)` so the canvas can select / mutate the cell
     * without a second query.
     */
    tableContext?: TableHitContext | null;
}

/**
 * How `alignItems` places the items: by an edge or centre (`left` …
 * `bottom`), an edge or centre spread evenly (`distribute…`), or equal gaps
 * between them (`spaceH`, `spaceV`).
 */
export type AlignKind = "left" | "centerH" | "right" | "top" | "centerV" | "bottom" | "distributeLeft" | "distributeH" | "distributeRight" | "distributeTop" | "distributeV" | "distributeBottom" | "spaceH" | "spaceV";

/**
 * How a `SetElementSelection` request combines with the current set.
 * Mirrors the canonical macOS / industry convention:
 * - `Replace` — plain click; selection becomes the request.
 * - `Add` — Shift-click; union (already-selected ids stay).
 * - `Toggle` — Cmd/Ctrl-click; ids already in the set are removed,
 *   ids not in the set are added.
 */
export type SelectionMode = "replace" | "add" | "toggle";

/**
 * How a brush draws: its artwork stretched along the path, scattered around
 * it or repeated as tiles, or a band of bristles.
 */
export type BrushType = "art" | "scatter" | "pattern" | "bristle";

/**
 * How a construct fared.
 */
export type LossSeverity = "info" | "approximated" | "dropped";

/**
 * How a new document\'s pages are set up; what is left out it does not have.
 * Lengths are points.
 */
export interface PageSetup {
    /**
     * Every page\'s `[top, inside, bottom, outside]`. Inside is the left of a
     * single or right-hand page and the right of a left-hand one (engine ADR
     * 1307).
     */
    margins?: [number, number, number, number];
    /**
     * Every page\'s columns, and the gap between two.
     */
    columns?: number;
    gutter?: number;
    /**
     * The document\'s bleed and slug, `[top, inside or left, bottom, outside
     * or right]`.
     */
    bleed?: [number, number, number, number];
    slug?: [number, number, number, number];
}

/**
 * How a picture is traced. What is not given is as `preset` has it; without
 * a preset as the picture was traced before, else as the default preset.
 */
export interface TraceSettings {
    preset?: TracePreset;
    mode?: TraceMode;
    pathMode?: TracePaths;
    /**
     * Bits of colour that tell two colours apart, 1 to 8.
     */
    colorPrecision?: number;
    /**
     * Areas of fewer pixels are left out.
     */
    filterSpeckle?: number;
    /**
     * How far a colour is from its neighbour to be a layer of its own.
     */
    layerDifference?: number;
    /**
     * The luminance that splits black from white, 0 to 255.
     */
    bwThreshold?: number;
    /**
     * Leave the paper out.
     */
    ignoreWhite?: boolean;
    /**
     * A sharper turn stays a corner, in degrees.
     */
    cornerThresholdDeg?: number;
    /**
     * The shortest piece of a curve, in pixels.
     */
    segmentLength?: number;
    /**
     * A sharper turn starts another curve, in degrees.
     */
    spliceThresholdDeg?: number;
    maxIterations?: number;
    /**
     * The smallest areas over this number are left out.
     */
    maxRegions?: number;
    /**
     * Areas lie on each other instead of being cut out of each other.
     */
    stacked?: boolean;
    /**
     * Bring the picture to so many colours first; 0 for all.
     */
    maxColors?: number;
    grayscale?: boolean;
    /**
     * A larger picture is read smaller; about a million.
     */
    maxTracePixels?: number;
}

/**
 * How a press changes the selection.
 */
export type PressSelect = "replace" | "toggle" | "keep";

/**
 * How a repeat lays its copies out.
 */
export type RepeatKind = "radial" | "grid" | "mirror";

/**
 * How a warp bends.
 */
export interface WarpSettings {
    /**
     * `arc`, `arcLower`, `arcUpper`, `arch`, `bulge`, `shellLower`,
     * `shellUpper`, `flag`, `wave`, `fish`, `rise`, `fisheye`, `inflate`,
     * `squeeze` or `twist`; `arc`.
     */
    style?: string;
    /**
     * Along the horizontal axis; true.
     */
    horizontal?: boolean;
    /**
     * -100 to 100; 50.
     */
    bendPct?: number;
    /**
     * -100 to 100; 0.
     */
    distortHPct?: number;
    /**
     * -100 to 100; 0.
     */
    distortVPct?: number;
}

/**
 * How an SVG lands on the page. Every field is optional.
 */
export interface SvgImportOptions {
    /**
     * The page-local point (pt) the SVG\'s top-left corner lands on.
     * Absent: the drawing is centred on the page.
     */
    origin?: [number, number] | null;
    /**
     * Points per SVG user unit (a CSS pixel). Absent: 1, the convention
     * Illustrator and paged.draw read SVG by.
     */
    scale?: number | null;
    /**
     * What text becomes. Absent: [`SvgImportText::Auto`].
     */
    text?: SvgImportText | null;
    /**
     * Wrap the import in one group when it makes more than one item.
     * Absent: true.
     */
    group?: boolean | null;
}

/**
 * How an item\'s own fill and stroke are laid over what is under them.
 */
export interface LookTargets {
    fillOpacity?: number;
    fillBlendMode?: string;
    strokeOpacity?: number;
    strokeBlendMode?: string;
}

/**
 * How an outline is drawn.
 */
export type TracePaths = "spline" | "polygon";

/**
 * How artwork is recoloured.
 */
export interface RecolorSettings {
    /**
     * `map` when `map` names colours, else `harmony`.
     */
    way?: RecolorWay;
    rule?: HarmonyRule;
    /**
     * The harmony\'s first colour, `#rrggbb`; the artwork\'s most used one.
     */
    base?: string;
    /**
     * Degrees the harmony is turned round the wheel; 0.
     */
    rotate?: number;
    /**
     * Recolour black, white and greys too.
     */
    neutrals?: boolean;
    /**
     * How many colours `reduce` leaves; 3.
     */
    count?: number;
    /**
     * The group `library` takes the nearest of; every swatch of the document.
     */
    colorGroup?: string;
    map?: RecolorRow[];
    /**
     * Swatches that stay.
     */
    locked?: string[];
    /**
     * Recolour spot colours too, into process colours.
     */
    spots?: boolean;
}

/**
 * How far a filler may zoom a picture field\'s picture inside its frame
 * (engine ADR 1399): its scale against the scale at which it fills the
 * frame, in percent (100: the picture just covers the frame).
 */
export interface ZoomBounds {
    min: number;
    max: number;
}

/**
 * How far an `alignItems` would move one item, in the spread\'s points.
 */
export interface ItemMove {
    item: ElementId;
    dx: number;
    dy: number;
}

/**
 * How fine the mesh of a puppet warp is.
 */
export type PuppetDensity = "fewer" | "normal" | "more";

/**
 * How freely a puppet warp bends.
 */
export type PuppetMode = "rigid" | "normal" | "distort";

/**
 * How much a finding matters: an error makes the template unfit to hand
 * to a filler; a warning is worth a look.
 */
export type FindingSeverity = "error" | "warning";

/**
 * How objects are spread over a path.
 */
export type PathDistribution = "count" | "spacing";

/**
 * How the Symbol Sprayer scatters.
 */
export interface SpraySettings {
    /**
     * 100 when it is not given.
     */
    diameter?: number;
    /**
     * 1 to 10; 8.
     */
    intensity?: number;
    /**
     * Puffs for every diameter the brush moves, 1 to 10; 5.
     */
    density?: number;
    /**
     * In percent; 0.
     */
    sizeScatter?: number;
    /**
     * In degrees, up to 180; 0.
     */
    rotationScatter?: number;
    /**
     * Turn them along the line.
     */
    follow?: boolean;
    /**
     * Another number, another scatter.
     */
    seed?: number;
}

/**
 * How the export is written. Every field is optional.
 */
export interface SvgExportOptions {
    /**
     * Absent: [`SvgTextMode::Outlines`].
     */
    text?: SvgTextMode | null;
    /**
     * No line breaks and no indentation. Absent: false.
     */
    minify?: boolean | null;
    /**
     * Decimal places of coordinates (0–6). Absent: 3 (2 when minified).
     */
    precision?: number | null;
    /**
     * The page region written, `[x, y, width, height]` page-local pt.
     * Absent: the whole page (or, for an export of some items, the box
     * around what they draw).
     */
    region?: [number, number, number, number] | null;
}

/**
 * How the lookup `appearances` answers an item.
 */
export interface ItemAppearance {
    item: ElementId;
    /**
     * The lowest first, the item\'s own among them.
     */
    fills: FillPaint[];
    strokes: StrokePaint[];
    /**
     * Items with the same one are painted alike, effects and transparency
     * too.
     */
    look: string;
    /**
     * The graphic style it follows.
     */
    style?: string;
    /**
     * It has been changed since it was given that style.
     */
    changed?: boolean;
}

/**
 * How the steps of a blend are spread from one end to the other.
 */
export type RecipeEasing = "linear" | "easeIn" | "easeOut" | "easeInOut";

/**
 * How the tiles of a pattern lie.
 */
export type PatternLayout = "grid" | "brick" | "hex";

/**
 * How tightly a line is set, against the paragraph\'s word spacing.
 */
export type Tightness = "veryTight" | "tight" | "normal" | "loose" | "veryLoose";

/**
 * Illustrator\'s four screen modes.
 */
export type ViewMode = "preview" | "outline" | "overprintPreview" | "pixelPreview";

/**
 * Inspector P1 — one node in the scene tree. Children are nested
 * (Spread → Page → Group? → frame leaf). `kind` is a short label
 * the panel renders (\"Spread\", \"Page\", \"TextFrame\", \"Group\", …).
 */
export interface SceneTreeNode {
    /**
     * Element id when the node is selectable (frames, groups). For
     * Spread / Page rows that don\'t address into the gesture spine,
     * `None`.
     */
    id?: ElementId | null;
    kind: string;
    /**
     * Human-readable label. For frames falls back to the kind + raw
     * id; for pages uses the parsed `<Page Name>`.
     */
    label: string;
    /**
     * A group\'s members, bottom first. Engine ADR 1010: a container
     * frame\'s pasted-in (B-18) children too, so every page item of the
     * document is reachable from the tree.
     */
    children?: SceneTreeNode[];
    /**
     * C-65 — the item\'s plugin metadata (its reserved-namespace
     * `x-paged:` Label entries, the same rows `RequestElementProperties`
     * reports as `pluginMetadata`), so one tree read answers what used to
     * take one property read PER LEAF: paged.draw\'s link discovery cost
     * 1 403 round trips on a 1 403-leaf document. PRESENT on every page
     * ITEM row — empty when the item carries none — and omitted only for
     * spread / page rows, so a reader can tell \"this engine reports
     * metadata here and there is none\" from \"this engine predates the
     * field\" (an older engine omits it everywhere). Additive.
     */
    pluginMetadata?: PluginMetadataEntry[];
    /**
     * Engine ADR 1010 — `true` on a CLIP GROUP\'s row: its last child
     * (the top-most member) is the clipping path and paints nothing of
     * its own. Absent everywhere else. Additive.
     */
    clip?: boolean;
    /**
     * Engine ADR 1583 — the layer the item is on, so a list of the layers\'
     * objects takes one tree read and no property read per item. Absent
     * where the item names none, and on a group: its members have one each.
     * Additive, as the four fields below.
     */
    layerId?: string;
    /**
     * The name the user gave the item (`itemName`).
     */
    name?: string;
    /**
     * `true` where the item is locked by itself (`elementLocked`), not by
     * its layer. Absent elsewhere.
     */
    locked?: boolean;
    /**
     * `true` where the item is hidden by itself (`elementVisible`), not by
     * its layer. Absent elsewhere.
     */
    hidden?: boolean;
    /**
     * `true` where the item has an opacity below 100, a blend mode or an
     * effect of its own. Absent elsewhere.
     */
    effects?: boolean;
}

/**
 * Inspector P1 — one row of the inspector. `path` is the
 * `PropertyPath` discriminant (camelCase). `value` mirrors the
 * `Value` wire shape so the panel can pass it through to
 * `Mutation::SetElementProperty` without re-encoding.
 *
 * SDK Phase 3 — `value` is `Option<Value>` (was `Value`). `None`
 * signals \"mixed / indeterminate\" — a `NodeId::StoryRange` whose
 * `CharacterRun`s carry conflicting values for this path returns
 * `None` so the binding renderer can show a placeholder (em-dash)
 * rather than picking an arbitrary winner. For frame-level reads
 * the value is always `Some(_)`.
 */
export interface PropertyEntry {
    path: PropertyPath;
    value?: Value | null;
}

/**
 * Inspector P1 — typed property snapshot for one element. The
 * Inspector panel maps each entry to the right typed editor:
 * bounds → `BoundsInput`, transform → 6-cell matrix, colour ref →
 * `ColorPicker`, length → `LengthInput`, etc.
 */
export interface ElementProperties {
    id: ElementId;
    kind: string;
    /**
     * Optional human-readable name (frame label, layer name, …) when
     * the underlying type carries one.
     */
    name?: string | null;
    entries: PropertyEntry[];
}

/**
 * Leave an element (or some of its anchors) out of the targets. With
 * `anchors` absent the whole element is ignored; with `anchors` given,
 * those anchors (flat indices, the `pathAnchors` numbering) are not
 * targets and neither are the element\'s segments, since a host editing
 * those anchors is previewing a path the engine has not seen yet.
 */
export interface SnapExclude {
    id: ElementId;
    anchors?: number[] | null;
}

/**
 * Lightweight serialisable variant — the canvas worker hands this
 * (encoded as a `WorkerToMain` message) to the main thread. The
 * `rgba` payload becomes a PNG so the main thread can stash it in
 * an `<img>` or `ImageBitmap` without per-byte serialisation cost.
 */
export interface SnapshotPng {
    pageId: PageId;
    widthPx: number;
    heightPx: number;
    layoutGeneration: number;
    numberingGeneration: number;
    /**
     * The PNG. Empty when the request asked for another `format`.
     */
    pngBytes: number[];
    /**
     * Extensions ADR 338 — what the bytes are. Absent for a PNG (the v1
     * reply), `\"rgba\"` when `rgba` carries them; `\"jpeg\"`, `\"webp\"` or
     * `\"tiff\"` (editor ADR 288) when `bytes` holds that file.
     */
    format?: SnapshotFormat;
    /**
     * Extensions ADR 338 — `format: \"rgba\"`: `widthPx × heightPx`
     * pixels, 4 bytes each, rows top to bottom, STRAIGHT (not
     * premultiplied) sRGB alpha. Absent for a PNG.
     */
    rgba?: number[];
    /**
     * Editor ADR 288 — `format: \"jpeg\" | \"webp\" | \"tiff\"`: the encoded
     * file, written by `paged-raster` (sRGB profile embedded, resolution
     * = the snapshot\'s dpi). Absent for a PNG and for `rgba`.
     */
    bytes?: number[];
    /**
     * Extensions ADR 338 — the page region the image covers, in page pt,
     * when the request had a `clip`: the clip grown outward to whole
     * pixels at the snapshot\'s resolution, so the image maps onto it
     * exactly. Absent for a whole page.
     */
    region?: SnapshotClip;
    /**
     * Engine ADR 1035 — the request\'s `story` was drawn (alone). Absent
     * when there was none, and from an engine that does not know the
     * field (it drew the page instead).
     */
    story?: boolean;
}

/**
 * Modifier state captured on each pointer event. `shift` constrains
 * the gesture (snap rotation to 15°, lock aspect on resize / scale).
 * `alt` resizes from centre.
 *
 * `disable_snap` (Ctrl) makes the snap pass an identity transform on
 * the delta — InDesign-style \"temporarily disable snap\" affordance
 * per plan-2 §8.4. Optional on the wire so older callers keep
 * compiling (defaults to `false`).
 */
export interface GestureModifiers {
    shift: boolean;
    alt: boolean;
    disableSnap?: boolean;
}

/**
 * Numeric facts about an anchor\'s position. Phase H ships only
 * `page_number`; later phases populate the rest.
 */
export interface AnchorPosition {
    /**
     * 1-based page number, formatted via the section\'s numbering
     * format. Phase H uses Arabic numerals only.
     */
    pageNumber: number;
    /**
     * Stable page id where the anchor lives. Lets callers map
     * directly to LOD-cache tile keys without another lookup.
     */
    pageId: PageId | null;
    /**
     * Reserved for chapter / section / figure / footnote counters
     * once Phase 2 wires them. Empty today.
     */
    counters: Map<string, number>;
    /**
     * Heading text — the paragraph\'s concatenated `<Content>` text,
     * stripped of trailing whitespace. Empty for non-heading
     * anchors. Phase 2 outline + badge UI uses this directly.
     */
    text?: string;
    /**
     * Heading level (1..6) for `HeadingParagraph` anchors; 0 for
     * other anchor kinds. Lets the outline panel render
     * hierarchical indentation without re-walking the scene\'s
     * anchor table.
     */
    level?: number;
}

/**
 * One Levels record: input black and white, the midtone gamma (1 the
 * identity), output black and white; levels 0..=1.
 */
export interface LevelsRecord {
    inBlack: number;
    inWhite: number;
    gamma: number;
    outBlack: number;
    outWhite: number;
}

/**
 * One RGBA8 tile of a [`PixelLayer`]. `rgba` is tightly packed
 * (`width*height*4`, row-major); the tile is placed at the `(x, y)`
 * frame-content point with display size `(w, h)` points. A malformed tile
 * (length ≠ `width*height*4`, or a zero-area buffer/dest) lowers to
 * nothing, never a panic — identical to the `SceneItem::Image` contract.
 */
export interface PixelTile {
    rgba: number[];
    width: number;
    height: number;
    x: number;
    y: number;
    w: number;
    h: number;
}

/**
 * One active snap line surfaced to the overlay. `position` is in
 * page-local pt on `page_id`.
 *
 * v77 — the optional fields carry smart-guide extents and measurement
 * labels (editor ADR 287). An alignment line with `from` / `to` is drawn
 * between them (the point it came through and the snapped point) rather
 * than across the page, and `distance` (pt) is the label the host
 * formats in its units. All are absent from older engines and are
 * omitted from the JSON when unset, so a v76 reader sees the shape it
 * knows.
 */
export interface SnapLine {
    axis: SnapAxis;
    position: number;
    pageId: PageId;
    kind?: SnapLineKind;
    from?: [number, number];
    to?: [number, number];
    angle?: number;
    distance?: number;
    /**
     * v79 (engine ADR 125, amendment 2) — what the line snaps to, for the
     * overlay\'s label (`UXI-SNP-002`). Absent from older engines and on an
     * angle line from a caller-supplied point.
     */
    targetKind?: SnapTargetKind;
}

/**
 * One cell of [`TableFacts`].
 */
export interface TableCellFacts {
    row: number;
    column: number;
    rowSpan: number;
    columnSpan: number;
    /**
     * The cell style applied to the cell itself.
     */
    cellStyle: string | null;
    /**
     * The cell style the table style gives its region (header, footer,
     * left or right column, body): what sets the cell without its own.
     */
    regionCellStyle: string | null;
    /**
     * The properties set on the cell itself, over its cell style: the
     * model\'s field names in camelCase (`fillColor`, `topEdgeStrokeWeight`).
     */
    overrides: string[];
    /**
     * v92 (engine ADR 1394) — the paragraph styles the cell\'s text holds,
     * as object-model addresses (`style:paragraph/ParagraphStyle/Body`),
     * each once, in text order: one is the cell\'s style, more are mixed,
     * none is a cell without text. What a table text bar shows and
     * `paged.get`/`set` address.
     */
    paragraphStyles?: string[];
    /**
     * v92 (engine ADR 1394) — the character styles its runs hold, alike.
     */
    characterStyles?: string[];
    /**
     * v92 (engine ADR 1394) — the cell\'s plain text, its paragraphs
     * joined by `\\n` as a story\'s text reads; empty for an empty cell.
     */
    text?: string;
}

/**
 * One colour and what it becomes.
 */
export interface RecolorRow {
    /**
     * A swatch.
     */
    from: string;
    /**
     * A swatch, or `#rrggbb`.
     */
    to: string;
}

/**
 * One colour stop in a [`SceneGradient`]. `offset` is `0.0..=1.0` along
 * the gradient axis; the colour is sRGB (linearised at lowering).
 */
export interface SceneGradientStop {
    offset: number;
    r: number;
    g: number;
    b: number;
    a: number;
}

/**
 * One composed line.
 */
export interface LineEvidence {
    pageId: PageId;
    frameId: string | null;
    /**
     * Paragraph (0-based) and line within it.
     */
    paragraph: number;
    line: number;
    /**
     * The line\'s characters, story character offsets `[start, end)`.
     */
    start: number;
    end: number;
    /**
     * The same in the editor\'s caret units (UTF-8 bytes, one separator
     * per paragraph), as a content selection counts them.
     */
    caretStart: number;
    caretEnd: number;
    text: string;
    /**
     * Page-local pt: the baseline, and the line\'s extent.
     */
    baseline: number;
    left: number;
    right: number;
    top: number;
    bottom: number;
    /**
     * The measure the line was composed into, pt.
     */
    available: number;
    /**
     * Its width at natural spacing, pt.
     */
    natural: number;
    /**
     * The breaker\'s adjustment ratio (0 natural, above 0 stretched,
     * below 0 shrunk; its scale is the breaker\'s own); 0 for a ragged
     * line. The spacing below is the comparable measure.
     */
    ratio: number;
    /**
     * The line\'s word spaces as set, in % of the font\'s space (mean,
     * smallest, largest), the scale of the paragraph\'s word spacing
     * settings; none on a line without one.
     */
    wordSpacing: number | null;
    wordSpacingMin: number | null;
    wordSpacingMax: number | null;
    /**
     * The space added between letters, mean pt per letter (justification
     * letter-spacing a line, a single word set to the measure).
     */
    letterSpacing: number;
    breakKind: BreakKind;
    /**
     * The next line is set in another frame.
     */
    frameEnd: boolean;
    /**
     * The story continues past this line and is not placed (overset).
     */
    oversetAfter: boolean;
    hyphenation: HyphenationEvidence | null;
    tightness: Tightness;
    /**
     * What is out of the paragraph\'s bounds: `wordSpacingAboveMaximum`,
     * `wordSpacingBelowMinimum`, `letterSpacing`, `overfull`.
     */
    outliers: string[];
    /**
     * `paragraph`, `singleLine` or `wordFirstFit`.
     */
    composer: string;
    justified: boolean;
    /**
     * The line aligns to the baseline grid, moved this much (pt) to
     * stand on it; none when it does not align.
     */
    gridShift: number | null;
}

/**
 * One condition of `LookupQuery::ConditionUsage`\'s answer.
 */
export interface ConditionUse {
    conditionId: string;
    name: string | null;
    /**
     * Recorded visible (an absent visibility is visible).
     */
    visible: boolean;
    /**
     * The runs it is applied to.
     */
    runs: number;
    /**
     * Their characters.
     */
    characters: number;
    /**
     * The stories they are in, in story order.
     */
    stories: string[];
}

/**
 * One constraint, measured.
 */
export interface ConstraintResult {
    id: string;
    kind: ConstraintKind;
    /**
     * The name a person gave it.
     */
    label?: string;
    members: ElementId[];
    status: ConstraintStatus;
    reason?: UnmeasuredReason;
    measure: ConstraintMeasure | undefined;
    /**
     * The members\' boxes, in their order; none for one that has none.
     */
    boxes: (ConstraintBox | undefined)[];
    fix: ConstraintFix | undefined;
}

/**
 * One cross-reference of `LookupQuery::CrossReferences`.
 */
export interface CrossReferenceResult {
    /**
     * The `CrossReferenceSource` (the tag its runs carry).
     */
    sourceId: string;
    /**
     * The hyperlink that takes it to its destination.
     */
    hyperlinkId: string | null;
    /**
     * Where its text is: the story and the story-range characters
     * (`storyRange:<story>@<start>..<end>`), and the page it is set on.
     */
    storyId: string;
    start: number;
    end: number;
    pageId: string | null;
    /**
     * Its format, by id and name.
     */
    formatId: string | null;
    formatName: string | null;
    /**
     * The text destination or paragraph it goes to, the story that holds
     * it, the page that paragraph is set on and that page\'s name.
     */
    destinationId: string | null;
    destinationStoryId: string | null;
    destinationPageId: string | null;
    destinationPage: string | null;
    /**
     * What it says now, its page number as the destination\'s page.
     */
    text: string;
    /**
     * Update Cross-References would write other words (its destination\'s
     * text changed since it was written).
     */
    outOfDate: boolean;
    /**
     * Its destination or format is missing: nothing for Update to write.
     */
    unresolved: boolean;
}

/**
 * One declared font of `LookupQuery::DeclaredFonts`.
 */
export interface DeclaredFont {
    family: string;
    /**
     * Its style (`Bold Italic`); absent when the list names none.
     */
    style: string | null;
    postScriptName: string | null;
    /**
     * What InDesign recorded: `Installed`, `NotAvailable`, `Fauxed`,
     * `Substituted` or `Unknown`.
     */
    status: string | null;
    /**
     * `OpenTypeCFF`, `TrueType`, …
     */
    fontType: string | null;
    /**
     * Whether this editor has the family now: a registered face or one
     * the host\'s font sources serve.
     */
    available: boolean;
}

/**
 * One drawable in a [`SceneLayer`]. Coordinates are frame-content points.
 */
export type SceneItem = { kind: "fillPath"; path: ScenePathSeg[]; paint: ScenePaint } | { kind: "strokePath"; path: ScenePathSeg[]; paint: ScenePaint; width: number } | ({ kind: "text" } & SceneTextItem) | { kind: "image"; rgba: number[]; width: number; height: number; x: number; y: number; w: number; h: number } | { kind: "fillPathGradient"; path: ScenePathSeg[]; gradient: SceneGradient } | { kind: "fillPathBlend"; path: ScenePathSeg[]; paint: ScenePaint; blend: SceneBlendMode } | { kind: "dropShadow"; path: ScenePathSeg[]; offset_x: number; offset_y: number; blur_radius: number; r: number; g: number; b: number; a: number } | { kind: "innerShadow"; path: ScenePathSeg[]; offset_x: number; offset_y: number; blur_radius: number; choke: number; r: number; g: number; b: number; a: number } | { kind: "strokePathGradient"; path: ScenePathSeg[]; gradient: SceneGradient; width: number } | { kind: "fillPathGradientBlend"; path: ScenePathSeg[]; gradient: SceneGradient; blend: SceneBlendMode };

/**
 * One element a mutation minted, in the order it was minted.
 *
 * A single mutation reports its one creation as
 * `MutationApplied::created_id`. A `Batch` mints as many as it has
 * creating children and used to report only the LAST — so a caller
 * authoring through batches could not learn what it had just made, and
 * had to either send one mutation per element (paying a full rebuild
 * each) or re-discover the ids with a scene walk. This is the list it
 * could not get.
 *
 * A `DuplicateElements` fills it too (C-64): it is the one single
 * mutation that mints more than one element — a clone per source, in
 * the order the sources were named — so `created_id` (its LAST clone)
 * could not carry the answer. A group\'s clone is one entry, its group
 * id; a text frame\'s clone carries the story copied for it.
 *
 * `handle` is the name a C-15 `BindCreated` child gave the element
 * (`None` when nothing named it); `story_id` is the story the creating
 * child minted alongside it — a text frame\'s `ParentStory` — which is
 * what a later `insertText` addresses.
 *
 * Additive per governance rule 1 (`#[serde(default)]` on the reply
 * field): an older main thread that ignores it reads exactly what it
 * read before, so this is not a PROTOCOL_VERSION bump.
 */
export interface MintedElement {
    /**
     * The C-15 handle bound to this element, if any.
     */
    handle: string | null;
    /**
     * The element the creating child minted.
     */
    element: ElementId;
    /**
     * The story minted with it, for the kinds that carry one.
     */
    storyId: string | null;
    /**
     * The item it was cut off, for a piece of a path that was divided.
     */
    pieceOf?: ElementId;
}

/**
 * One entry in the field diff: a field whose resolved text
 * changed between resolution iterations. The caller (Tier 3 →
 * Tier 2 feedback loop) marks the field\'s containing story as
 * content-dirty and re-runs Tier 2.
 */
export interface FieldChange {
    fieldId: string;
    storyId: string;
    oldText: string;
    newText: string;
}

/**
 * One field and the value to give it.
 */
export interface TemplateFieldValue {
    name: string;
    value: FieldValue;
}

/**
 * One field derived from the document.
 */
export interface DerivedField {
    field: FieldDef;
    target: DerivedTarget;
    from: DerivedFrom;
    /**
     * The XML element it was derived from.
     */
    elementId: string | null;
}

/**
 * One field of `LookupQuery::TextFields`\' answer.
 */
export interface TextFieldOccurrence {
    /**
     * The occurrence\'s address, `field:<story>@<offset>`: what the field
     * writes take. Valid until the next edit before it.
     */
    id: string;
    storyId: string;
    /**
     * The run\'s start in story characters (no paragraph separators).
     */
    offset: number;
    length: number;
    kind: TextFieldKind;
    /**
     * The text variable\'s id, the Word field\'s code, or the
     * placeholder\'s `plugin/key`.
     */
    source: string;
    /**
     * The text variable\'s name.
     */
    name: string | null;
    /**
     * The value the text holds: the variable\'s last resolved result, the
     * field\'s result, the placeholder\'s value.
     */
    value: string;
    /**
     * The page the occurrence is set on; `None` when it is overset or
     * its story has no frame.
     */
    pageId: string | null;
    /**
     * Every page the occurrence prints on, with the text it prints there
     * (engine ADR 1394): one on a master prints on each page that shows
     * the master, and a variable that reads its page (a running header,
     * a page count) prints its own text on each. Empty when it prints
     * nowhere.
     */
    printed: PrintedField[];
}

/**
 * One file an IDML export\'s image links point at — the wire form of
 * `idml_export::ExportedLink` (see `IdmlExported.links`).
 */
export interface ExportedLinkWire {
    /**
     * The basename the `<Link>` was written with (decoded: the name on
     * disk).
     */
    fileName: string;
    /**
     * The URI the model held for the asset — empty for an image that
     * existed only as bytes (its name was minted from the frame id).
     */
    sourceUri: string;
    /**
     * Whether `bytes` carries the image\'s encoded file. `false` for a
     * link-only frame: the host copies the file from `source_uri`.
     */
    hasBytes: boolean;
    bytes: number[];
}

/**
 * One file of a package.
 */
export interface PackagePlanFile {
    /**
     * Its path in the folder, `/`-separated (`Links/logo.png`).
     */
    path: string;
    /**
     * Where its bytes start in [`PackagePlan::bytes`].
     */
    offset: number;
    size: number;
    /**
     * A link the host copies: its [`PackageLinkSource::from`]; `size`
     * is 0 then.
     */
    copyFrom?: string;
}

/**
 * One fill colour\'s glyph outlines (see [`TextOutlinesResult`]).
 */
export interface TextOutlineRun {
    /**
     * sRGB, 0..1 — the colour the renderer filled with.
     */
    rgb: [number, number, number];
    /**
     * The CMYK the paint carried, 0..1, when it was a process colour.
     */
    cmyk?: [number, number, number, number] | null;
    anchors: PathAnchorTriple[];
    subpathStarts: number[];
    glyphs: number;
}

/**
 * One fill of an item; percents.
 */
export interface FillPaint {
    /**
     * A swatch.
     */
    color: string;
    tint?: number;
    opacity?: number;
    blendMode?: string;
}

/**
 * One freeform colour point.
 */
export interface FreeformPointSpec {
    point: [number, number];
    color: MeshColorSpec;
    /**
     * How far the colour holds before it blends, in percent (0..=100)
     * of the frame\'s box diagonal; absent is 0.
     */
    spreadPct?: number;
}

/**
 * One grid of a gradient mesh: `rows × cols` patches over
 * `(rows + 1) × (cols + 1)` nodes, row-major from the top-left.
 */
export interface MeshGridSpec {
    rows: number;
    cols: number;
    nodes: MeshNodeSpec[];
    /**
     * Per patch (row-major) its interior control points `p11 p12 p21
     * p22` — tensor patches; empty: Coons patches.
     */
    tensor?: [[number, number], [number, number], [number, number], [number, number]][];
}

/**
 * One invisible on a line.
 */
export interface HiddenCharacter {
    kind: HiddenCharacterKind;
    /**
     * The character\'s left edge on the line, page-local pt, upright
     * (before the line\'s `turn`). A mark that ends a line or a paragraph
     * stands where the line\'s text ends.
     */
    x: number;
    /**
     * The width the character takes on the line, pt (0 for what takes
     * none: a return, a break).
     */
    width: number;
}

/**
 * One item\'s policy.
 */
export interface ItemPolicy {
    /**
     * The field this item is, if it is one.
     */
    field?: FieldDef;
    /**
     * Permissions granted beyond the document\'s defaults and the field\'s.
     */
    allow?: Permission[];
    /**
     * Permissions taken away, whatever granted them.
     */
    deny?: Permission[];
}

/**
 * One kind of loss.
 */
export interface LossEntry {
    /**
     * Stable code, in the producer\'s own vocabulary: an annotation type
     * (`Link`, `Stamp`, `state:Marked`), a mapper code (`shading.sampled`),
     * an SVG construct (`filter`), a Photoshop effect (`Drop Shadow`).
     */
    code: string;
    /**
     * How many times it happened.
     */
    count: number;
    /**
     * How it fared; `dropped` when the producer says nothing else.
     */
    severity?: LossSeverity;
    /**
     * The 0-based pages it stood on, when the source has pages.
     */
    pages?: number[];
    /**
     * The items it stood on, by the producer\'s own reference (a page
     * item\'s or a story\'s id, a section, a swatch), when it can name them.
     */
    items?: string[];
    /**
     * Why or what, worded; empty when the consumer words the code.
     */
    message?: string;
}

/**
 * One master item a page shows (`LookupQuery::MasterItems`\'s answer).
 */
export interface MasterItemOnPage {
    /**
     * The item on its master: `master:<id> > rectangle:u5`.
     */
    address: string;
    /**
     * The item\'s own address (`rectangle:u5`).
     */
    item: string;
    /**
     * The master spread it stands on, by `Self` id and name.
     */
    masterId: string;
    masterName: string | null;
    /**
     * Its box on the page, `[top, left, bottom, right]` pt, the page\'s
     * top-left the origin (the space of `elementGeometry`).
     */
    bounds: [number, number, number, number];
    /**
     * The page (or a master between it and this one) overrides the item:
     * its own copy shows in the item\'s place.
     */
    overridden: boolean;
}

/**
 * One member moved by a fix, and where it would land.
 */
export interface ConstraintMove {
    member: ElementId;
    dx: number;
    dy: number;
    ghost: ConstraintBox;
}

/**
 * One member of an alternates field, as the field lists it.
 */
export interface AlternateMember {
    /**
     * The item\'s name, the member\'s name in the field.
     */
    name: string;
    /**
     * The item, when a document page carries one of that name.
     */
    elementId: ElementId | null;
    visible: boolean;
}

/**
 * One mesh point: its position, its four handles (towards the previous
 * column, the next column, the previous row, the next row) and colour.
 */
export interface MeshNodeSpec {
    point: [number, number];
    handles: [[number, number], [number, number], [number, number], [number, number]];
    color: MeshColorSpec;
}

/**
 * One object of a provenance read.
 */
export interface ProvenanceItem {
    /**
     * An object-model address (`storyRange:<story>@<start>..<end>`,
     * `story:<id>`, `textFrame:<id>`, `style:paragraph/<id or name>`, …).
     */
    address: string;
    /**
     * The properties asked, by object-model path (`characterFontSize`)
     * or by X-Ray\'s name (`pointSize`); empty asks every property X-Ray
     * explains for the object.
     */
    paths?: string[];
}

/**
 * One of the nine points of a box, by IDML\'s names.
 */
export type BoxAnchor = "TopLeftAnchor" | "TopCenterAnchor" | "TopRightAnchor" | "LeftCenterAnchor" | "CenterAnchor" | "RightCenterAnchor" | "BottomLeftAnchor" | "BottomCenterAnchor" | "BottomRightAnchor";

/**
 * One open document, as `Documents` lists it (in the order they opened).
 */
export interface DocumentEntry {
    docId: string;
    pageCount: number;
    /**
     * Its revision (engine ADR 1389).
     */
    revision: number;
    /**
     * A progressive load still composing it (engine ADR 1314).
     */
    provisional?: boolean;
}

/**
 * One paragraph of `LookupQuery::Numbering`\'s answer.
 */
export interface ParagraphNumbering {
    /**
     * The paragraph\'s index in its story.
     */
    paragraph: number;
    /**
     * `BulletList`, `NumberedList` or `NoList`, the paragraph\'s own value
     * over its style\'s.
     */
    listType: string | null;
    /**
     * The `NumberingList` the paragraph counts in (`None`: the
     * document\'s default list).
     */
    list: string | null;
    /**
     * The list level, 1 to 9.
     */
    level: number;
    /**
     * The bullet or number the composer sets, `None` for none. A list
     * that continues across stories counts on from the stories before
     * this one, as the page prints it.
     */
    label: string | null;
}

/**
 * One paragraph of a [`SnapshotStory`]. Every absent value is the
 * document\'s default paragraph style\'s.
 */
export interface SnapshotParagraph {
    runs: SnapshotRun[];
    /**
     * IDML\'s names: `LeftAlign`, `CenterAlign`, `RightAlign`,
     * `LeftJustified`, `CenterJustified`, `RightJustified`,
     * `FullyJustified`.
     */
    justification?: string;
    firstLineIndent?: number;
    leftIndent?: number;
    rightIndent?: number;
    spaceBefore?: number;
    spaceAfter?: number;
    hyphenation?: boolean;
    /**
     * `\"paragraph\"` (Adobe Paragraph Composer) or `\"single\"` (Single-line).
     */
    composer?: string;
}

/**
 * One part of a styled value: text, in a character style or the frame\'s
 * own, or a break.
 */
export type StyledRun = { break: RunBreak } | { text: string; style?: string };

/**
 * One path of a pattern tile.
 */
export interface PatternItemSpec {
    anchors: PathAnchorSpec[];
    subpathStarts?: number[];
    subpathOpen?: boolean[];
    /**
     * `\"NonZero\"` (default) | `\"EvenOdd\"`.
     */
    fillRule?: string;
    fill?: PatternColorSpec;
    stroke?: PatternColorSpec;
    strokeWeight?: number;
}

/**
 * One place a field\'s value goes to (engine ADR 1399): the field\'s own
 * item first, then its further targets, each with its own fit.
 */
export interface FieldTargetSummary {
    /**
     * The item\'s `Self` id.
     */
    itemId: string;
    elementId: ElementId | null;
    /**
     * The author\'s name for where it is (`Front`, `Back`).
     */
    place: string | null;
    /**
     * The page the item is on, and the folio it prints.
     */
    pageId: string | null;
    pageName: string | null;
    /**
     * A text target\'s story.
     */
    storyId: string | null;
    /**
     * The story overflows its frame.
     */
    overset: boolean;
    /**
     * The lines a text target\'s value sets.
     */
    lines: number | null;
    /**
     * The most lines it may take now: the remedy\'s in force, else the
     * field\'s `maxLines`; absent, any.
     */
    maxLines: number | null;
    /**
     * The value fits here: nothing overflows and no more lines than it
     * may take.
     */
    fits: boolean;
    /**
     * The remedy in force here.
     */
    remedy: OverflowRemedy | null;
    /**
     * A picture target\'s zoom: its scale against the scale at which it
     * fills the frame, in percent.
     */
    zoom: number | null;
    /**
     * A picture target\'s effective resolution at its placed size.
     */
    ppi: number | null;
    /**
     * A picture target\'s frame in its own space (`[top, left, bottom,
     * right]`), the picture\'s transform into it and its size in pixels:
     * what a crop sheet needs to place the picture by zoom and offset.
     */
    frameBounds: [number, number, number, number] | null;
    transform: [number, number, number, number, number, number] | null;
    pixels: [number, number] | null;
    /**
     * This session may move and scale the picture here (`image.crop`).
     * A picture field grants its replacement alone, so the author allows
     * cropping on the item; without it a crop is refused.
     */
    canCrop: boolean;
}

/**
 * One point query. `point` is page-local pt on `page_id`.
 */
export interface SnapPointQuery {
    pageId: PageId;
    point: [number, number];
    /**
     * CSS px per pt at the current zoom. Absent ⇒ 1.
     */
    cameraScale?: number | null;
    exclude?: SnapExclude[];
    /**
     * Points only the caller knows about, page-local — the anchors of a
     * path still being drawn. Targets as points and as alignment lines.
     */
    extraPoints?: [number, number][];
}

/**
 * One preflight finding.
 */
export interface TemplateFinding {
    /**
     * `policyUnreadable`, `fieldUnnamed`, `fieldDuplicate`,
     * `imageNotReplaceable`, `textHasNoStory`, `requiredHidden`,
     * `fieldOnParentPage`, `linkMissing`, `styleUnknown`,
     * `stylesOnNonText`, `alternatesTooFew`, `alternateMissing`,
     * `alternateNotOne`; engine ADR 1399: `targetsOnKind`,
     * `targetMissing`, `targetIsField`, `targetKind`, `remediesOnNonText`,
     * `remedyLines`, `zoomOnNonImage`, `zoomBounds`.
     */
    code: string;
    severity: FindingSeverity;
    /**
     * The field\'s name, when the finding is about one.
     */
    field?: string;
    /**
     * The item\'s `Self` id, when the finding is about one.
     */
    item?: string;
    /**
     * The finding in English.
     */
    message: string;
}

/**
 * One property `formatText` writes.
 */
export interface TextWrite {
    path: string;
    value: Value;
    /**
     * A character property on the whole paragraphs (a leading, say);
     * absent: on the selected characters.
     */
    extent?: TextExtent;
}

/**
 * One property\'s provenance.
 */
export interface PropertyFact {
    /**
     * The property, as the wire names it (`pointSize`, `fillColor`,
     * `spaceBefore`, …).
     */
    property: string;
    /**
     * v91 (engine ADR 1389) — the object-model path that writes it
     * (`characterFontSize`, `frameFillColor`, …: what `set` and
     * `clearProperty` take); absent for a property no path writes.
     */
    path?: string;
    /**
     * The value in force; null where the default is the engine\'s and has
     * no value of its own to show (a font left to the document default).
     */
    value: unknown;
    /**
     * `pt`, `%`, `em/1000` (tracking), or none.
     */
    unit: string | null;
    /**
     * Where the value in force comes from.
     */
    source: ValueSource;
    /**
     * The levels below the winner that set the property too, nearest
     * first: what a local override overrides.
     */
    shadowed: SourcedValue[];
}

/**
 * One run of a [`SnapshotParagraph`]: text in one set of character
 * attributes. Absent values inherit (the paragraph style\'s).
 */
export interface SnapshotRun {
    /**
     * The text; a `\\n` or `\\r` inside it is a forced line break.
     */
    text: string;
    /**
     * Family name, as the document\'s fonts name it.
     */
    font?: string;
    fontStyle?: string;
    pointSize?: number;
    /**
     * Leading in pt; absent is auto.
     */
    leading?: number;
    /**
     * The fill, sRGB 0–255. Absent is the style\'s (black).
     */
    fillRgb?: [number, number, number];
    /**
     * 1/1000 em.
     */
    tracking?: number;
    baselineShift?: number;
    /**
     * Percent (100 = none).
     */
    horizontalScale?: number;
    verticalScale?: number;
    /**
     * Degrees.
     */
    skew?: number;
    underline?: boolean;
    strikethru?: boolean;
    ligatures?: boolean;
    /**
     * IDML\'s `Normal`, `AllCaps`, `SmallCaps`, `CapToSmallCap`.
     */
    capitalization?: string;
    /**
     * IDML\'s `Normal`, `Superscript`, `Subscript`.
     */
    position?: string;
}

/**
 * One section of `LookupQuery::SectionHeaders`.
 */
export interface SectionHeaders {
    storyId: string;
    /**
     * The page the section opens on.
     */
    pageId: string;
    /**
     * The margins of that page.
     */
    marginTop: number;
    marginBottom: number;
    /**
     * Its pages\' (the odd ones\', when the even ones have their own); none
     * for a section without headers and footers.
     */
    pages: HeaderMaster | null;
    /**
     * Its first page\'s, when that has its own.
     */
    firstPage: HeaderMaster | null;
    /**
     * Its even pages\', when those have their own.
     */
    evenPages: HeaderMaster | null;
    /**
     * It shows what the section before it shows.
     */
    linkedToPrevious: boolean;
}

/**
 * One step of an image frame\'s filter stack (engine ADR 1037), and of an
 * adjustment layer of paged.image (amendment 2026-11-11, \"one adjustment
 * model\"): the superset of Photoshop\'s adjustment layers, Office\'s picture
 * corrections and CSS\'s filter functions. Each format\'s encoding is mapped
 * onto these ops by its reader and off them by its writer.
 *
 * A field added to an op after it shipped is optional on the wire: an op
 * written before reads with its default, and an op at the default writes
 * as before (so a stored stack hashes as before).
 */
export type RasterOp = { op: "exposure"; ev: number; offset?: number; gamma?: number } | { op: "brightnessContrast"; brightness: number; contrast: number; keepEnds?: boolean } | { op: "levels"; inBlack: number; inWhite: number; gamma: number; outBlack: number; outWhite: number; channels?: [LevelsRecord, LevelsRecord, LevelsRecord] } | { op: "curves"; points: [number, number][]; channels?: [[number, number][], [number, number][], [number, number][]] } | { op: "hueSaturation"; hue: number; saturation: number; lightness: number; ranges?: [[number, number, number], [number, number, number], [number, number, number], [number, number, number], [number, number, number], [number, number, number]]; colorize?: [number, number, number] } | { op: "recolor"; hue: number; saturation: number; lightness: number } | { op: "duotone"; shadow: [number, number, number]; highlight: [number, number, number] } | { op: "blackWhite"; reds: number; yellows: number; greens: number; cyans: number; blues: number; magentas: number; tintColor?: [number, number, number] } | { op: "sharpen"; amount: number; radius: number } | { op: "blur"; radius: number } | { op: "posterize"; levels: number } | { op: "threshold"; level: number } | { op: "invert" } | { op: "channelMixer"; red: [number, number, number, number]; green: [number, number, number, number]; blue: [number, number, number, number]; monochrome?: boolean } | { op: "colorReplace"; from: [number, number, number]; to: [number, number, number]; alpha: number; tolerance: number } | { op: "vibrance"; vibrance: number; saturation: number } | { op: "colorBalance"; shadows: [number, number, number]; midtones: [number, number, number]; highlights: [number, number, number]; preserveLuminosity?: boolean } | { op: "photoFilter"; color: [number, number, number]; density: number; preserveLuminosity?: boolean } | { op: "selectiveColor"; ranges: [[number, number, number, number], [number, number, number, number], [number, number, number, number], [number, number, number, number], [number, number, number, number], [number, number, number, number], [number, number, number, number], [number, number, number, number], [number, number, number, number]]; absolute?: boolean } | { op: "gradientMap"; stops: GradientMapStop[]; reverse?: boolean } | { op: "colorLookup"; name?: string; size: number; cube: number[] } | { op: "develop"; settings: number[] } | { op: "whiteBalance"; temperature: number; tint: number };

/**
 * One stop of a gradient on the wire. Mirrors `GradientStopRef`.
 */
export interface GradientStopSpec {
    /**
     * `Color/<id>` reference for this stop.
     */
    stopColor: string;
    /**
     * 0..=100 position along the ramp.
     */
    locationPct: number;
    /**
     * 0..=100 midpoint to the next stop; `None` ⇒ linear (50).
     */
    midpointPct?: number | null;
    /**
     * Engine ADR 1007 — the stop\'s opacity, 0..=100; `None` ⇒ 100.
     * Clamped to the range on apply.
     */
    opacityPct?: number;
    /**
     * Engine ADR 1007 — the stop\'s own colour instead of a swatch.
     * When set it wins over `stop_color`, which may then be `\"\"`.
     */
    color?: StopColorSpec;
}

/**
 * One stroke of an item; its weight in points, 1 when it is not given.
 */
export interface StrokePaint {
    /**
     * A swatch.
     */
    color: string;
    weight?: number;
    opacity?: number;
    blendMode?: string;
}

/**
 * One style\'s export tag of `LookupQuery::ExportTags`.
 */
export interface StyleExportTag {
    /**
     * The style, by its object-model address
     * (`style:character/CharacterStyle/Emph`), and its name.
     */
    style: string;
    name: string;
    /**
     * `PDF` or `EPUB` (EPUB and HTML).
     */
    exportType: string;
    /**
     * The tag (`H1`, `em`); absent: the exporter\'s default.
     */
    tag: string | null;
    /**
     * An EPUB/HTML class; absent: none.
     */
    class: string | null;
}

/**
 * One swatch or gradient of `LookupQuery::SwatchUsage`\'s answer.
 */
export interface SwatchUse {
    swatchId: string;
    /**
     * `color`, `gradient` or `swatch` (the reserved `None`, `Paper`,
     * `Registration`).
     */
    kind: string;
    name: string | null;
    /**
     * References from page items on spreads and parent spreads (fill,
     * stroke, gap, effects, …).
     */
    items: number;
    /**
     * References from the text: runs, rules, shading, table cells.
     */
    text: number;
    /**
     * References from styles of every kind.
     */
    styles: number;
    /**
     * References from gradient stops.
     */
    gradients: number;
}

/**
 * One table cell whose text does not fit its row ([`StorySummary::overset_cells`]).
 */
export interface OversetCellAt {
    /**
     * The table\'s `Self`.
     */
    table: string;
    row: number;
    column: number;
}

/**
 * One text frame\'s own baseline grid.
 */
export interface FrameBaselineGrid {
    frameId: string;
    pageId: PageId;
    /**
     * The frame\'s box in its own coordinates, `[top, left, bottom,
     * right]` pt (as `ElementGeometryItem.bounds`).
     */
    bounds: [number, number, number, number];
    /**
     * Its own coordinates → the page\'s (as
     * `ElementGeometryItem.itemTransform`); absent: the identity.
     */
    itemTransform: [number, number, number, number, number, number] | null;
    /**
     * The first grid line, pt below the frame\'s top edge.
     */
    start: number;
    /**
     * The distance between grid lines, pt.
     */
    increment: number;
    /**
     * What the frame\'s grid is measured from.
     */
    relativeTo: FrameGridReference;
}

/**
 * One-time facts about a loaded document. Sent to the main thread
 * on a successful `LoadDocument` so the navigator + page count UI
 * can render before the first page is rasterised.
 */
export interface DocumentHandle {
    /**
     * Stable id assigned by the worker; used by the main thread when
     * addressing operations to a specific document (the worker may
     * hold more than one document open in the future).
     */
    docId: string;
    /**
     * Total page count. Stable for the life of the document unless
     * a mutation explicitly inserts / deletes pages.
     */
    pageCount: number;
    /**
     * Page ids in document order. The navigator displays them as
     * \"page N\" with `N = 1 + index`; the canvas uses the ids
     * directly for cache keys.
     */
    pageIds: PageId[];
    /**
     * Per-page dimensions in points. Same length as `page_ids`.
     * The navigator needs these to size thumbnails before any
     * rasterisation has happened.
     */
    pageSizesPt: [number, number][];
    /**
     * v77 (engine ADR 1011) — each page\'s top-left on the canvas (its
     * artboard position), pt; same length as `page_ids`. A page nobody
     * placed has its default slot: its spread\'s pages side by side, the
     * spreads stacked down the canvas. Additive: an older worker omits it.
     */
    pageOriginsPt?: [number, number][];
    /**
     * Aggregate counts for debugging / UI badges.
     */
    stats: DocumentStats;
    /**
     * Plan-2 §8.3 — ruler guides per page. The overlay renders
     * these and the snap pass treats them as targets. Total volume
     * is small (real docs ship a few dozen at most) so we ship them
     * inline on the handle rather than paging via a separate
     * request.
     */
    rulerGuides?: RulerGuideWire[];
    /**
     * v80 (engine ADR 1305) — what the opened document does not carry or
     * show as its source did (`CanvasModel::import_losses`): an import
     * report\'s entries, `idml.import.<what>` codes with their items and
     * pages. Empty for a document that keeps everything; additive.
     */
    losses?: LossEntry[];
    /**
     * v84 (engine ADR 1314) — the pages are a provisional composition (a
     * progressive load): only `composedPages` are laid out, and those as a
     * reduced document lays them out; `ComposeNext` steps until the whole
     * document\'s build replaces them. Absent (false) for a final document.
     */
    provisional?: boolean;
    /**
     * v84 (engine ADR 1314) — while `provisional`, the pages composed.
     */
    composedPages?: PageId[];
    /**
     * v91 (engine ADR 1389) — the faces the text asks for that no face
     * serves, with the face that sets them instead: the load\'s font
     * alerts, known before the first page is drawn.
     */
    fontAlerts?: FontAlert[];
    /**
     * v91 (engine ADR 1389) — the document\'s revision as loaded: what the
     * revisions of the replies that change it count on from.
     */
    revision?: number;
}

/**
 * Opaque, monotone handle returned by `begin_gesture`. Callers pass
 * it back to `update_gesture` / `commit_gesture` / `cancel_gesture`.
 */
export type GestureHandle = number;

/**
 * Oriented geometry for one selected element. `bounds` is the raw
 * `GeometricBounds` (content-box space); `item_transform` is the
 * composed affine into the PAGE the element sits on (see
 * [`Self::item_transform`]). The overlay layer multiplies bounds
 * corners by the transform to draw the oriented selection chrome.
 *
 * A GROUP answers the box InDesign draws around it: `bounds` is the
 * union of its members\' outlines in the group\'s own coordinate space
 * and `item_transform` the group\'s composed transform, so a rotated
 * group reads as a rotated box, the same shape as a rotated frame\'s.
 */
export interface ElementGeometryItem {
    id: ElementId;
    /**
     * C-23 — the page this element sits on, or `None` when it sits on
     * the PASTEBOARD and belongs to no page.
     *
     * This used to be a plain `PageId`, and the door did not report a
     * pageless element as pageless — it dropped it from the reply
     * entirely, so a plugin that generated art off-page (paged.draw\'s
     * pattern bake, stepping a tile past the page edge) created and
     * grouped something it then could not read back.
     *
     * **The convention `None` carries:** `bounds` + `item_transform`
     * compose against the SPREAD origin rather than a page origin (a
     * page-owned item composes against its page\'s).
     * `spread_id` names which spread, because without it the answer is
     * unusable the moment a document has two.
     *
     * Runtime-safe to widen: every element of every existing document
     * is on a page, so no existing reply changes shape. The `None`
     * only appears for items this door used to omit.
     */
    pageId?: PageId | null;
    /**
     * C-23 — the owning spread. Always populated; the page-owned case
     * carries it too, so a consumer never has to ask a second door.
     */
    spreadId?: string | null;
    /**
     * `[top, left, bottom, right]`.
     */
    bounds: [number, number, number, number];
    /**
     * `[a, b, c, d, tx, ty]`: `bounds` through it lands in the
     * coordinates of `page_id`\'s page, `(0, 0)` at its top-left — the
     * space of the hit test\'s `frameBounds`, carets, selection rects and
     * the inserts. It is the stored `ItemTransform` with the page\'s
     * origin inside its spread folded in ([`Self::page_origin`]); the two
     * differ wherever a page does not start at its spread\'s origin (a
     * verso, every page of an InDesign document). `moveFrame` takes it
     * back in the same space. A pageless item answers in spread space.
     */
    itemTransform?: [number, number, number, number, number, number] | null;
    /**
     * The page\'s origin inside its spread, `[x, y]` in spread
     * coordinates; `None` for a pageless item and a table cell. The
     * stored `ItemTransform` (what the `frameTransform` property reads
     * and writes) is `translate(page_origin) ∘ item_transform`. Additive.
     */
    pageOrigin?: [number, number];
    /**
     * Phase F — `true` when this element hosts a placed image
     * (`Rectangle` with `<Image>` / `<EPSImage>` / `<PDF>` /
     * `<ImportedPage>` nested). The TS overlay uses this to decide
     * whether a Cmd-drag should kick off `TranslateContent` instead
     * of `Translate`.
     */
    hasImage?: boolean;
    /**
     * The story a TEXT FRAME shows (its `ParentStory`); `None` for every
     * other kind. `hitTest` answers `storyId: null` for an EMPTY frame
     * (the text hit path needs a laid-out line), so a frame\'s story was
     * discoverable only by diffing the stories collection around its
     * insert. Additive: absent from the JSON when `None`.
     */
    storyId?: string;
}

/**
 * Phase 3 Item 4 — one rect-per-line in page-local coords for a
 * content selection range. Defined in the root so the channel
 * (Item 6) can reference it without depending on a yet-to-land
 * `geometry` module.
 */
export interface SelectionRect {
    pageId: PageId;
    frameId: string | null;
    leftPt: number;
    topPt: number;
    widthPt: number;
    heightPt: number;
}

/**
 * Phase 4 Step 2 — per-rebuild layout cache statistics.
 *
 * Sent piggyback on `MutationApplied` / `UndoApplied` / `RedoApplied`
 * so the main thread\'s HUD can show the incremental-layout win.
 */
export interface LayoutCacheStats {
    hits: number;
    misses: number;
    len: number;
    capacity: number;
    /**
     * Phase 4 instrumentation — wall-clock duration of the rebuild
     * that produced these stats, in milliseconds. Lets the HUD
     * compare cache wins against the underlying budget (AC-E-1
     * requires < 32 ms).
     */
    rebuildMs: number;
    /**
     * Wall-clock of the scene edit that preceded the rebuild, ms.
     */
    opApplyMs?: number;
    /**
     * Pages in the freshly built document.
     */
    pages?: number;
    /**
     * Paragraphs laid out (relayout cost scales with this).
     */
    paragraphs?: number;
    /**
     * Monotone rebuild counter (initial load = 1).
     */
    rebuilds?: number;
    /**
     * Undo-log depth after this rebuild (B19 cap visible here — never
     * exceeds `paged_canvas::MAX_APPLIED_LOG`).
     */
    appliedLogLen?: number;
}

/**
 * Phase A→F gesture taxonomy. Translate ships in Phase B, Resize in
 * Phase C; Rotate / Scale stay reserved for Phase D.
 */
export type GestureType = { kind: "translate" } | { kind: "resize"; handle: ResizeHandle } | { kind: "rotate" } | { kind: "scale" } | { kind: "shear" } | { kind: "translateContent" } | { kind: "rotateContent" } | { kind: "scaleContent" } | { kind: "pathEdit"; address: PathPointAddress };

/**
 * Phase C — one of the eight handles on a selection rectangle\'s
 * oriented bbox. Cardinal handles move a single edge; diagonal
 * handles move two edges at once. Naming follows the compass
 * convention every creative tool uses (NW / N / NE / W / E / SW /
 * S / SE).
 */
export type ResizeHandle = "north" | "south" | "east" | "west" | "northEast" | "northWest" | "southEast" | "southWest";

/**
 * Phase D — anchor point passed at `begin_gesture` for gestures that
 * need to know where the user started dragging (rotate / scale; also
 * rotated-frame translate to support world-space delta math).
 * Page-local coords + the page id; the model converts to spread
 * coords by adding the page\'s spread origin.
 */
export interface GestureAnchor {
    pageId: PageId;
    pointInPage: [number, number];
    /**
     * C-67 — the point Rotate / Scale / Shear turn about, page-local on
     * the same page as `point_in_page`. Absent (every caller before it
     * existed) keeps the union centroid of the targets — Illustrator\'s
     * default reference point; a click-to-set pivot, a reference-point
     * grid or \"about a corner\" pass it. Additive (`serde(default)`), so
     * it needs no protocol bump.
     */
    pivotInPage?: [number, number];
    /**
     * Free Transform (editor ADR 295) — the axis a `Shear` slants along.
     * Absent (every caller before it existed) is [`ShearAxis::X`], the
     * horizontal shear the Shear tool has always made; `Y` is the
     * vertical shear a side handle of the Free Transform box drives
     * (`y\' = y + k·(x − pivot.x)`). Ignored by every other gesture.
     * Additive (`serde(default)`), so it needs no protocol bump.
     */
    shearAxis?: ShearAxis;
}

/**
 * Phase H — address of one Bezier handle inside a `Polygon`\'s
 * `PathPointArray`. `index` is the flat anchor index across all
 * subpaths (compound polygons concatenate subpaths into one
 * `anchors` Vec; `subpath_starts` marks each contour\'s first
 * index).
 */
export interface PathPointAddress {
    index: number;
    role: PathPointRole;
}

/**
 * Phase H — which corner of a `PathAnchor` the path-point edit
 * targets: the anchor itself or one of its two Bezier handles.
 */
export type PathPointRole = "anchor" | "left" | "right";

/**
 * Plan-2 §8.3 — wire shape of a ruler guide. `page_id` matches one
 * of `DocumentHandle::page_ids`. `orientation` is \"vertical\" (snaps
 * on x) or \"horizontal\" (snaps on y); `location` is the page-local
 * coord on the perpendicular axis.
 */
export interface RulerGuideWire {
    pageId: PageId;
    orientation: GuideOrientationWire;
    location: number;
    /**
     * v93 (engine ADR 1398) — the guide is locked.
     */
    locked?: boolean;
    /**
     * v93 (engine ADR 1011, amendment 3) — a guide of the whole spread
     * (IDML `FitToPage=\"false\"`): drawn across every page of its spread
     * and the pasteboard beside them; `pageId` is the page `location` is
     * measured from. Additive; an older worker omits it (a page guide).
     */
    spread?: boolean;
}

/**
 * Resolution map keyed by anchor id. The `numbering_map()`
 * accessor on `ResolutionResult` exposes a borrow of this.
 */
export type NumberingMap = Record<AnchorId, AnchorPosition>;

/**
 * Result of a successful `apply`. Holds the original op, the
 * pre-computed inverse op (ready to push onto an undo stack), and
 * the invalidation hint.
 */
export interface AppliedOperation {
    op: Operation;
    inverse: Operation;
    invalidation: InvalidationHint;
}

/**
 * SDK Phase 3 — one character style\'s summary. Same shape as
 * `ParagraphStyleSummary`; separate type so a future SwatchPicker
 * composition can disambiguate styles in its options source.
 */
export interface CharacterStyleSummary {
    selfId: string;
    name: string;
    basedOn: string | null;
    /**
     * Engine ADR 1057 — the theme font set the style follows, `\"major\"`
     * or `\"minor\"`; `None` when its face is its own.
     */
    fontRef?: string | null;
}

/**
 * SDK Phase 3 — one gradient swatch\'s summary. `kind` is the
 * IDML `Type` attribute — `\"linear\"` / `\"radial\"` — so a picker
 * composition can icon-badge linear vs radial.
 */
export interface GradientSummary {
    selfId: string;
    name: string;
    kind: string;
}

/**
 * SDK Phase 3 — one paragraph style\'s identity + display name +
 * based-on link. Surfaced by `CanvasModel::paragraph_styles()`
 * (and `paged.paragraphStyles()`) so collection-backed Style
 * panels can render the hierarchy without re-parsing styles.xml.
 * The `based_on` field is the parent style\'s `selfId` (the cascade
 * root); `None` means this is a top-level style.
 */
export interface ParagraphStyleSummary {
    selfId: string;
    name: string;
    basedOn: string | null;
    /**
     * styles.next-style (W1.22) — the style\'s `NextStyle` reference
     * (the style applied to the following paragraph when the user
     * presses Enter at this paragraph\'s end). `None` ⇒ no chain
     * declared. Additive `#[serde(default)]` field — the editor
     * reads it to implement the typing-time next-style flow; the
     * renderer never acts on it. No protocol bump on its own.
     */
    nextStyle?: string | null;
    /**
     * Engine ADR 1057 — the theme font set the style follows, `\"major\"`
     * (headings) or `\"minor\"` (body); `None` when its face is its own.
     * Additive read-only field (set by `setStyleThemeFont`).
     */
    fontRef?: string | null;
}

/**
 * SDK Phase 3 — one story\'s identity + total character length.
 * Surfaced by `CanvasModel::stories()` and the `paged.stories()`
 * script host function so consumers can pick valid character
 * ranges (e.g. `[0, length)` is always a well-formed StoryRange).
 */
export interface StorySummary {
    /**
     * IDML `Self` id (`Story/u123`).
     */
    selfId: string;
    /**
     * Total character count across every `CharacterRun.text` in
     * every paragraph. The largest valid `StoryRange.end`.
     */
    characterCount: number;
    /**
     * Number of paragraphs. Useful for binding-renderer fallbacks
     * that want to address \"the whole story\" without computing
     * the character count.
     */
    paragraphCount: number;
    /**
     * panels.md gap 1 — `true` when this story\'s text overflowed the
     * last frame in its chain at build time (overset). Derived from
     * the build\'s `OversetTextDropped` diagnostics; drives the
     * Preflight panel + the red \"+\" overset badge on the frame.
     */
    overset?: boolean;
    /**
     * When `overset`, *where* the flow overran — the continuation cursor
     * (`OversetAt`). `None` when the story fits. Additive/optional, so an
     * older client that ignores it still reads the `overset` flag.
     */
    oversetAt?: OversetAt;
    /**
     * The table cells in this story whose text does not fit their row, each
     * by its table and template row and column (data ADR 564). Empty when
     * none does. Additive on 77 (governance rule 1).
     */
    oversetCells?: OversetCellAt[];
    /**
     * v65 (thoughts ADR 026) — the story\'s grow rule, in the shape
     * `Mutation::SetFlowGrowRule` takes (`grow` is always `true` here:
     * a cleared rule reads as `None`). `None` = a fixed chain.
     */
    growRule?: StoryGrowRule | null;
    /**
     * v92 (engine ADR 1390) — the story\'s first words, whitespace
     * collapsed: what a list of stories shows.
     */
    excerpt?: string;
    /**
     * v92 — the frames it flows through, in thread order.
     */
    frames?: string[];
    /**
     * v92 — the pages its frames are on, each once, in page order.
     */
    pages?: string[];
    /**
     * Engine ADR 1583 — the text variables its text shows, its tables\'
     * cells included, each once: the ids `RunContent.textVariable` names.
     * Empty where it shows none. Additive.
     */
    textVariables?: string[];
}

/**
 * SDK Phase 3 — one swatch\'s identity + display name + kind.
 * Surfaced by `CanvasModel::swatches()` and the `paged.swatches()`
 * host fn so collection-backed panels (Swatches, the color picker
 * dropdown, the Character/Stroke fill-color enum-select) can
 * enumerate the document\'s colour palette without re-parsing the
 * graphic resource.
 *
 * `kind` is the IDML colour-model discriminant — `\"process\"` for
 * CMYK/RGB/Lab process colours, `\"spot\"` for named-ink swatches
 * (PANTONE etc.), `\"mixedInk\"` / `\"mixedInkGroup\"` for those
 * composites, and the literal labels `\"none\"` / `\"paper\"` /
 * `\"black\"` / `\"registration\"` for the four special swatches
 * IDML treats as built-ins. Renderers use this to badge the
 * swatch grid.
 */
export interface SwatchSummary {
    selfId: string;
    name: string;
    kind: string;
    /**
     * §21 advanced prepress — the swatch\'s total area coverage in
     * percent: how much ink every press plate lays down for it,
     * summed. A process CMYK swatch sums its four channels (a 60/40/
     * 40/100 rich black is 240%); a spot swatch is ONE plate, so it
     * contributes its own tint (100% PANTONE 286 C is 100%, not the
     * 175% its CMYK alternate would sum to).
     *
     * `None` — not `0.0` — when the swatch has no ink decomposition:
     * RGB, Lab, mixed-ink and unknown swatches separate at the RIP,
     * not here. The distinction is load-bearing; a UI must show a
     * blank, never a zero.
     *
     * This is the EXACT reading, computed from the palette with no
     * render involved, so it is resolution-free and catches an
     * over-limit colour wherever it is used — including in hairlines
     * that the rendered per-page coverage under-samples. Additive
     * read-only field; no protocol bump on its own.
     */
    totalAreaCoveragePct?: number | null;
    /**
     * Engine ADR 1057 — the colour space the swatch is written in
     * (`\"rgb\"`, `\"cmyk\"`, `\"lab\"`, `\"gray\"`, `\"unknown\"`; absent on a pattern
     * swatch). With `kind` it tells a host whether the swatch can follow a
     * theme slot (process RGB and CMYK can, a spot swatch never does).
     * Additive read-only field.
     */
    space?: string | null;
}

/**
 * SDK Phase 5 (D1) — closed enumeration of every document
 * collection a panel may bind against. Per
 * `panel-catalog-and-sdk-extension.md` §5.1. The Rust enum and the
 * TS `CollectionName` union (in `packages/catalog/src/types.ts`)
 * stay in lockstep; tsify emits a string-tag enum at the boundary
 * so consumers can pass names verbatim.
 *
 * Not every variant has a backing model accessor yet — the wire
 * surface lands here as the §5 binding ceiling, and the per-
 * collection accessors fill in as panels need them. The
 * `CanvasModel::collection(name)` dispatcher returns an empty
 * `serde_json::Value::Array` for unimplemented entries, surfacing
 * a runtime warning rather than a panic.
 */
export type CollectionName = "swatches" | "gradients" | "colorGroups" | "paragraphStyles" | "characterStyles" | "objectStyles" | "cellStyles" | "tableStyles" | "layers" | "spreads" | "pages" | "masterPages" | "links" | "articles" | "hyperlinks" | "bookmarks" | "crossReferences" | "conditions" | "conditionSets" | "fonts" | "indexTopics" | "footnotes" | "endnotes" | "notes" | "xmlTags" | "templateFields" | "templateFindings" | "xmlElements" | "trackedChanges" | "comments" | "theme" | "themePresets" | "importNotes" | "inks" | "sections" | "stories" | "numberingLists" | "inkCoverage" | "symbols";

/**
 * SDK Phase 5 (D1) — singleton document-level state. Per
 * `panel-catalog-and-sdk-extension.md` §5.6. Powers the Info panel,
 * status bar, and any chrome that reflects whole-document state
 * (vs. selection state). Scalar reads of singleton properties; the
 * six fields cover the v1 panel needs.
 *
 * `dirty` mirrors the Project\'s \"has uncommitted edits since the
 * last save\" flag (always `false` at v1 since there\'s no
 * save/export path through the worker yet — the flag exists so
 * the Info panel and tab title can react when one lands).
 */
export interface DocumentMeta {
    pageCount: number;
    activePage: PageId | null;
    /**
     * User-facing measurement unit — `\"pt\"` / `\"px\"` / `\"in\"` /
     * `\"mm\"` / `\"cm\"` / `\"pica\"` etc. Empty when the IDML doesn\'t
     * declare a default and the renderer hasn\'t established one.
     */
    units: string;
    /**
     * IDML\'s document colour mode — `\"cmyk\"` / `\"rgb\"`. Empty when
     * the source doesn\'t declare it.
     */
    colorMode: string;
    /**
     * Human-readable document name. Often the source `.idml`
     * filename minus extension; empty for synthetic / in-memory
     * documents.
     */
    documentName: string;
    /**
     * `true` when the worker has applied a mutation since
     * `LoadDocument`. Reset on save/export when that path lands.
     */
    dirty: boolean;
    /**
     * Editor-ops — document defaults for newly-created objects (the
     * triple `SetDocumentDefaults` writes). `None` = no fill / no
     * stroke / engine-default weight.
     */
    defaultFillColor?: string | null;
    defaultStrokeColor?: string | null;
    defaultStrokeWeight?: number | null;
    /**
     * Concept 2 — active colour-management settings (the state
     * `SetColorSettings` writes; seeded from the IDML designmap\'s
     * `CMYKProfile`/`SolidColorIntent` at load). `cmyk_profile_name`
     * is `None` until a registered profile is active by name.
     */
    cmykProfileName?: string | null;
    /**
     * Concept 3 — true when ACTUAL profile bytes back the working
     * space (explicit load bytes or a registry hit). The NAME above
     * can be a designmap declaration with no bytes behind it — the
     * export dialog\'s X-4 gate needs this, not the name.
     */
    cmykProfileActive?: boolean;
    rgbPolicy?: string | null;
    renderingIntent?: string | null;
    blackPointCompensation?: boolean | null;
    /**
     * v93 (engine ADR 1398) — the CMYK profile the file declares, whatever
     * the working space is now.
     */
    documentCmykProfileName?: string | null;
    /**
     * v93 (engine ADR 1398) — the RGB profile the file declares; `None`
     * when it declares none. Either way RGB is read as sRGB.
     */
    rgbProfileName?: string | null;
    /**
     * v93 (engine ADR 1398) — the document\'s output intent: what an
     * export takes when it names none. `None`: the working CMYK space.
     */
    outputIntentProfileName?: string | null;
    /**
     * v93 — true when the profile of that name is registered.
     */
    outputIntentActive?: boolean;
    /**
     * Concept 2 — active soft-proof condition (`None` = proofing
     * off) + its paper-white flag.
     */
    proofProfileName?: string | null;
    /**
     * v93 (engine ADR 1398) — the condition of the last soft proof, also
     * while proofing is off: its setup is kept.
     */
    proofDeviceName?: string | null;
    proofSimulatePaperWhite?: boolean | null;
    /**
     * Concept 2 (Ink Manager) — global \"Use Standard Lab Values
     * for Spots\" toggle.
     */
    useStandardLabForSpots?: boolean | null;
    /**
     * Engine ADR 1312 — whether the pages are laid out in facing spreads
     * (`FacingPages`; `None` when the document never said). Document
     * Setup\'s Facing Pages writes it through `setFacingPages`.
     */
    facingPages?: boolean | null;
    /**
     * W2.5 — document baseline-grid settings (read-only), parsed from
     * `<GridPreference>`. `None` when the document carried no
     * `<GridPreference>` element. The editor\'s baseline-grid panel
     * shows these real values and the canvas overlay seats its grid
     * lines on them. Snapping text to the grid is deferred (a
     * layout-engine task — see the parse note). `baseline_division`
     * drives the grid pitch; `baseline_start` its top offset; both in
     * points.
     */
    baselineGridStart?: number | null;
    baselineGridDivision?: number | null;
    /**
     * Default-shown flag for the baseline grid (`BaselineGridShown`).
     */
    baselineGridShown?: boolean | null;
    /**
     * `BaselineGridRelativeOption` — `\"TopOfPage\"` / `\"TopMargin\"`.
     */
    baselineGridRelativeTo?: string | null;
    /**
     * `BaselineColor` — grid-line colour ref / named colour.
     */
    baselineGridColor?: string | null;
    /**
     * v69 — the document\'s own plugin metadata (`SetDocumentMetadata`
     * entries, write order). PRESENT (possibly empty) from a v69 worker,
     * absent from an older one, so a reader can tell \"none\" from \"this
     * engine has no document labels\".
     */
    pluginMetadata?: PluginMetadataEntry[];
    /**
     * v91 (engine ADR 1389) — the document\'s text defaults
     * (`setTextDefaults`): what new text frames are set in.
     */
    textDefaults?: TextDefaults;
}

/**
 * SDK Phase 5 (v1 sweep) — one `<Article>` summary. Backs
 * `documentCollection:articles`.
 */
export interface ArticleSummary {
    selfId: string;
    name: string;
    members: string[];
}

/**
 * SDK Phase 5 (v1 sweep) — one `<Bookmark>` summary. Backs
 * `documentCollection:bookmarks`.
 */
export interface BookmarkSummary {
    selfId: string;
    name: string;
    destination: string;
    /**
     * The page a page destination goes to (its `Self` id), so a panel
     * can say \"Page 3\" rather than the destination\'s id. Absent for a
     * text-anchor or URL destination. Additive.
     */
    destinationPage?: string | null;
    /**
     * The bookmark it stands under (ADR 173); `None` at the top level.
     * The collection lists the bookmarks in document order, a parent
     * before its children.
     */
    parent: string | null;
}

/**
 * SDK Phase 5 (v1 sweep) — one `<ColorGroup>` definition. Backs
 * `documentCollection:colorGroups` per §5.1. A user-defined
 * grouping of `Color` self_ids the document organises its
 * palette into.
 */
export interface ColorGroupSummary {
    selfId: string;
    name: string;
    /**
     * Member color/swatch self_ids the group wraps.
     */
    members: string[];
}

/**
 * SDK Phase 5 (v1 sweep) — one `<Condition>` definition. Backs
 * `documentCollection:conditions` per `panel-catalog-and-sdk-
 * extension.md` §5.1. The Conditions panel renders this for
 * inspection; per-condition visibility toggling requires a new
 * `Operation::SetConditionVisible` that v1 doesn\'t ship yet.
 */
export interface ConditionSummary {
    selfId: string;
    name: string;
    /**
     * Default `true` when the IDML doesn\'t specify (`Visible`
     * attribute is optional).
     */
    visible: boolean;
    /**
     * `\"Underline\"` / `\"Highlight\"` / `\"None\"` (or empty).
     */
    indicatorMethod: string;
}

/**
 * SDK Phase 5 (v1 sweep) — one `<ConditionSet>` definition. Backs
 * `documentCollection:conditionSets` per §5.1. Each entry is a
 * named grouping of Condition self_ids; the editor\'s Conditions
 * panel can use this to toggle a set as a unit (v2 affordance).
 */
export interface ConditionSetSummary {
    selfId: string;
    name: string;
    /**
     * Member Condition self_ids the set wraps.
     */
    conditions: string[];
}

/**
 * SDK Phase 5 (v1 sweep) — one `<CrossReferenceSource>` summary.
 * Backs `documentCollection:crossReferences`.
 */
export interface CrossReferenceSummary {
    selfId: string;
    name: string;
    format: string;
    /**
     * The format\'s own name (\"Page Number\"), so a panel never shows the
     * format\'s id. Absent when the format is unnamed or not found.
     * Additive.
     */
    formatName?: string | null;
    destination: string;
}

/**
 * SDK Phase 5 (v1 sweep) — one `<Hyperlink>` summary. Backs
 * `documentCollection:hyperlinks`.
 */
export interface HyperlinkSummary {
    selfId: string;
    name: string;
    source: string;
    destination: string;
    /**
     * v70 — where the destination goes: a URL, or a page (its `Self`
     * id). Both absent for a text-anchor destination.
     */
    destinationUrl?: string | null;
    destinationPage?: string | null;
    /**
     * v78 rider (engine ADR 1026) — the page item the link starts from,
     * when its source is an item (`insertItemHyperlink`) rather than text.
     */
    sourceItem?: string | null;
}

/**
 * SDK Phase 5 (v1 sweep) — one `<Topic>` summary. Backs
 * `documentCollection:indexTopics`.
 */
export interface IndexTopicSummary {
    selfId: string;
    name: string;
    sortOrder: string;
}

/**
 * SDK Phase 5 (v1 sweep) — one cell-style summary. Backs
 * `documentCollection:cellStyles`. Apply-an-entity via
 * `AppliedCellStyle` is wire-shape-only (UnsupportedProperty
 * until the Table NodeId surface lands); the panel can still
 * list defined styles today.
 */
export interface CellStyleSummary {
    selfId: string;
    name: string;
    basedOn: string | null;
}

/**
 * SDK Phase 5 (v1 sweep) — one font family/style entry derived
 * from the document\'s content. The parse layer doesn\'t carry a
 * font registry — fonts are referenced from runs + paragraph
 * styles. The accessor walks them and dedups; the result is the
 * set of typefaces *used* by the document.
 */
export interface FontSummary {
    /**
     * Family name (`\"Open Sans\"`, `\"Helvetica Neue\"`, …). Used as
     * the row react-key.
     */
    family: string;
    /**
     * Number of runs/styles that reference this family. Surfaces
     * \"this font is used N times\" without a full audit pass.
     */
    referenceCount: number;
    /**
     * panels.md gap 4 — `true` when the family can\'t be resolved to
     * face bytes by the worker\'s font registry (`BytesResolver`),
     * so the renderer substituted a fallback. The Fonts/Preflight
     * panel flags these in red. `false` means at least one style of
     * the family resolved.
     *
     * `embedded` is intentionally omitted: IDML packages reference
     * fonts by name (the `Fonts/Font_*.xml` resource carries no face
     * bytes), so the engine can\'t honestly say whether a font is
     * \"embedded\" — only whether it\'s installed/registered. Surfacing
     * a fabricated `embedded` flag would mislead the panel.
     */
    isMissing?: boolean;
    /**
     * W1.23 — the distinct style strings observed for this family,
     * sorted. Populated from the document\'s own `FontStyle` strings
     * (character runs + paragraph/character style defaults) unioned
     * with the styles registered for the family via `RegisterFont`.
     * The glyphs / fonts panel renders these as the per-family style
     * list. Additive field (rides v35) — `#[serde(default)]` keeps the
     * wire backward-compatible, so an older consumer that doesn\'t know
     * the field reads an empty list.
     */
    styles?: string[];
    /**
     * v91 (engine ADR 1389) — each face the text asks of the family (its
     * style, `None` for unstyled runs) and the face that sets it: the
     * family\'s own, or, for a missing family, the fallback face\'s family
     * and style.
     */
    faces?: FontFaceResolution[];
}

/**
 * SDK Phase 5 (v1 sweep) — one master-spread summary. Backs
 * `documentCollection:masterPages`. Documents typically ship 1–3
 * master spreads (A-Master, B-Master, …) that pages reference
 * via `AppliedMaster`.
 */
export interface MasterPageSummary {
    selfId: string;
    label: string;
    pageCount: number;
    /**
     * v78 rider (engine ADR 1026) — the master\'s pages: each page\'s id,
     * size, the master it is based on (its `AppliedMaster`), its override
     * list and its plugin metadata. Older workers omit it.
     */
    pages?: MasterPageEntry[];
    /**
     * v78 rider (engine ADR 1026) — the master\'s items as scene-tree rows,
     * in stacking order, with their plugin metadata: what `tree` gives
     * for a page. Older workers omit it.
     */
    items?: SceneTreeNode[];
}

/**
 * SDK Phase 5 (v1 sweep) — one object style\'s summary. Backs
 * `documentCollection:objectStyles` per `panel-catalog-and-sdk-
 * extension.md` §5.1; consumed by the Object Styles panel via
 * the `collection-select` primitive to drive an
 * `appliedObjectStyle` write on the selected frame.
 */
export interface ObjectStyleSummary {
    selfId: string;
    name: string;
    basedOn: string | null;
}

/**
 * SDK Phase 5 (v1 sweep) — one page summary. Backs
 * `documentCollection:pages`. Mirrors `DocumentHandle.page_ids` plus
 * `page_sizes_pt` so a Pages-as-collection panel can render a
 * thumbnail/label list. The Navigator (existing legacy panel)
 * uses the same data through a different surface.
 */
export interface PageSummary {
    /**
     * Stable id (matches `PageId` everywhere else).
     */
    selfId: string;
    /**
     * 1-based index — what the user types in \"Go to page #\".
     */
    index: number;
    /**
     * The page\'s name as InDesign gives it: its folio, the label a
     * page-number marker on it prints (`\"3\"`, `\"iv\"`, `\"A-2\"`) — the
     * baked `Name` of a page InDesign wrote, else the number the section
     * rules give it where it stands. Never the page\'s id. Additive.
     */
    name?: string;
    /**
     * `[width, height]` in points.
     */
    sizePt: [number, number];
    /**
     * panels.md gap 10 — page margins in pt (from the page\'s
     * `<MarginPreference>`). All four default to 0 when the page
     * declared no margins. The editor\'s margin-box overlay insets
     * the page rect by these.
     */
    marginTopPt?: number;
    marginLeftPt?: number;
    marginBottomPt?: number;
    marginRightPt?: number;
    /**
     * panels.md gap 10 — column grid inside the margin box.
     * `column_count` defaults to 1, `column_gutter_pt` to 0.
     */
    columnCount?: number;
    columnGutterPt?: number;
    /**
     * panels.md gap 10 — document bleed in pt (top, left, bottom,
     * right), from `<DocumentPreference>`. Document-level (the same
     * values on every page); carried per-page so the overlay can
     * draw the bleed box without a second round-trip. All 0 when the
     * document declares no bleed.
     */
    bleedTopPt?: number;
    bleedLeftPt?: number;
    bleedBottomPt?: number;
    bleedRightPt?: number;
    /**
     * v70 — the page\'s own `x-paged:` plugin-metadata entries
     * (`SetPageMetadata`): a slide\'s notes, transition, hidden flag. Empty
     * when it has none.
     */
    pluginMetadata?: PluginMetadataEntry[];
    /**
     * v0.71.13 — the page\'s origin (its top-left) in its spread\'s
     * coordinates, `[x, y]`: the same value `ElementGeometryItem.page_origin`
     * carries for an item on this page. Page 2 of a two-page spread whose
     * first page starts at the spread\'s origin sits at `[width of page 1,
     * 0]`. Older workers omit it.
     */
    pageOrigin?: [number, number];
    /**
     * v0.71.13 — the spread the page belongs to: `SpreadSummary.self_id` and
     * `ElementGeometryItem.spread_id` name the same spread. Older workers
     * omit it.
     */
    spreadId?: string;
    /**
     * WP2.7 — the page\'s position in its spread, 0-based, left to right
     * (`SpreadSummary.page_ids[index_in_spread]` is this page). Older
     * workers omit it.
     */
    indexInSpread?: number;
    /**
     * WP2.7 — the edge the spine runs along ([`BindingEdgeWire`]):
     * `right` on a verso, `left` on a recto and on a single page. Older
     * workers omit it.
     */
    bindingEdge?: BindingEdgeWire;
    /**
     * WP2.7 — the margins on the spine side (inside) and away from it
     * (outside), pt: `margin_left_pt` / `margin_right_pt` (the page\'s
     * physical left and right) resolved through `binding_edge`. Inside
     * is the left margin on a recto, the right one on a verso.
     */
    marginInsidePt?: number;
    marginOutsidePt?: number;
    /**
     * Engine ADR 1022 — the master the page shows (`Page@AppliedMaster`), as
     * the build applied it: a generated page\'s, and a Word section\'s
     * first / odd / even choice. Where a header or footer on the page is
     * edited: in that master\'s frames. `None`: no master. Older workers
     * omit it.
     */
    appliedMaster?: string;
    /**
     * v77 (engine ADR 1011) — the page\'s top-left on the canvas (its
     * artboard position), `[x, y]` pt: where it was placed, else its slot
     * beside its spread\'s pages, spreads stacked. `DocumentHandle.pageOriginsPt`
     * carries the same values. Older workers omit it.
     */
    canvasOriginPt?: [number, number];
    /**
     * v77 (engine ADR 1011) — whether the page was placed on the canvas
     * (`placePage`); `false` when it sits in its default slot. Additive.
     */
    canvasPlaced?: boolean;
    /**
     * v77 (engine ADR 1011) — the page\'s `GeometricBounds` in its own
     * coordinates, `[top, left, bottom, right]` pt: what `resizePage`
     * writes, so a host resizing an artboard from any edge moves the
     * edges it means. Absent for a generated page and from older workers.
     */
    boundsPt?: [number, number, number, number];
    /**
     * v78 rider (engine ADR 1026) — the master items the page hides
     * (`Page@OverrideList`): those it holds its own copies of, or does not
     * show. Empty when none; older workers omit it.
     */
    overrideList?: string[];
}

/**
 * SDK Phase 5 (v1 sweep) — one placed-image link summary. Backs
 * `documentCollection:links` per `panel-catalog-and-sdk-extension.md`
 * §5.1. Each entry is a `(frame, image_link)` pair derived from
 * the parse layer\'s `Rectangle::image_link` / `Oval::image_link` /
 * `Polygon::image_link` fields. The Links panel renders this list
 * for inspection; the per-link \"relocate\" / \"update\" actions land
 * when those Operations ship.
 *
 * `host_kind` lets a future panel disambiguate \"this link sits on
 * a Rectangle vs. an Oval\". `host_self_id` is the host frame\'s
 * IDML `Self` id; the panel uses it as the row react-key.
 */
export interface LinkSummary {
    hostSelfId: string;
    hostKind: string;
    uri: string;
    /**
     * panels.md gap 2 — `\"ok\"` when the build resolved + decoded the
     * link, `\"missing\"` when the link resolved to nothing and the
     * renderer drew the grey missing-image placeholder
     * (`ImageLinkMissing`), `\"undecoded\"` when the link resolved but no
     * decoder reads its bytes (`ImageDecodeFailed` — an EPS; the frame
     * paints its own fill, engine ADR 207). Derived from the build\'s
     * render diagnostics, so it reflects the SAME resolution outcome
     * the rendered page shows.
     */
    status?: string;
    /**
     * panels.md gap 3 — placed-image colour space (`\"CMYK\"` /
     * `\"RGB\"` / `\"Gray\"` / `\"LAB\"`), from the `<Image Space>`
     * attribute InDesign baked at export. `None` when the IDML
     * omits it (synthetic fixtures, vector placements).
     */
    colorspace?: string | null;
    /**
     * panels.md gap 3 — effective ppi at print size (native ppi ÷
     * placement scale), from the `<Image EffectivePpi>` attribute.
     * The number a preflight resolution check compares against a
     * 300-ppi floor. `None` when the IDML omits it.
     */
    effectivePpi?: number | null;
    /**
     * C-27 — the placed image\'s OWN `<Image ItemTransform>`: how the
     * pixels sit inside the frame. `elementGeometry` reports the frame
     * and nothing reported this, so a plugin deriving geometry from the
     * pixels (Image Trace today; any measure or annotate tool later)
     * had to assume the image fills the frame — and quietly mis-placed
     * its output on every cropped or fitted placement.
     *
     * Row-major `[a, b, c, d, tx, ty]`, mapping the image\'s natural
     * pixel rect `(0, 0, width, height)` into the frame\'s INNER
     * coordinate space — the same matrix the renderer composes with
     * the frame\'s own transform. Compose it the same way and generated
     * geometry lands where the pixels do.
     *
     * `None` for synthetic IDMLs that omit the inner transform, which
     * is the case the renderer handles by stretching the image to the
     * frame bounds; a consumer seeing `None` may assume that fill.
     */
    imageTransform?: [number, number, number, number, number, number] | null;
    /**
     * The picture\'s bytes live in the document (InDesign\'s \"Embedded\"):
     * placed from bytes, pixel-edited, or relinked to a picked file. With
     * no link source of its own the entry\'s `uri` is `inline:<host id>`
     * (engine ADR 1313; UX audit F-43).
     */
    embedded?: boolean;
    /**
     * v93 (engine ADR 1397) — the master spread the frame stands on, by
     * its `Self` id; absent for a frame on a document spread. A master\'s
     * picture draws on every page that applies the master.
     */
    master?: string;
    /**
     * Engine ADR 1533 — the resolution the picture misses at the size it is
     * placed ([`LOW_PPI`]); absent when it has it, or when its resolution
     * is not known.
     */
    belowPpi?: number;
    /**
     * Engine ADR 1532 — what describes the picture: its own alternative
     * text, or that of what holds it (a group, the item it is pasted
     * into).
     */
    altText?: string;
}

/**
 * SDK Phase 5 (v1 sweep) — one spread summary. Backs
 * `documentCollection:spreads`. `pageCount` is the number of
 * `<Page>` children in the spread; `label` is what InDesign\'s Pages
 * panel shows for it, its pages\' folios (`\"3\"`, `\"2–3\"`, see
 * [`PageSummary::name`]) — the spread\'s `Self` id (or filename) only
 * when it has no built page.
 */
export interface SpreadSummary {
    selfId: string;
    label: string;
    pageCount: number;
    /**
     * W3.A0 — the spread\'s live `<Guide>` set, refreshed on every
     * `collection(\"spreads\")` request. `DocumentHandle.ruler_guides`
     * is load-time-only (it doesn\'t pick up `InsertGuide` /
     * `MoveGuide` / `DeleteGuide` mutations), so the editor re-queries
     * this collection after an undo/redo to re-sync its overlay
     * mirror. Empty for spreads with no guides.
     */
    guides?: GuideSummary[];
    /**
     * WP2.7 — the spread\'s pages, by id, in spread order (left to
     * right): the `PageSummary.self_id`s whose `spread_id` names this
     * spread. Additive; older workers omit it.
     */
    pageIds?: string[];
    /**
     * WP2.7 — the spread\'s top-level page items (a group stands for its
     * members) in paint order, each with the page it sits on by the
     * rule `elementGeometry` applies: the page that holds the centre of
     * the item\'s transformed box, `None` on the pasteboard. Additive;
     * older workers omit it.
     */
    members?: SpreadMemberSummary[];
}

/**
 * SDK Phase 5 (v1 sweep) — one table-style summary. Backs
 * `documentCollection:tableStyles`. Same shape + apply-an-entity
 * pattern as `CellStyleSummary`.
 */
export interface TableStyleSummary {
    selfId: string;
    name: string;
    basedOn: string | null;
}

/**
 * SDK Phase 5 (v1 sweep) — resolved colour readout for a single
 * swatch. The Color panel uses this to surface \"what does this
 * swatch actually look like\" — CMYK percentages for spot / CMYK
 * process inks, and an RGB hex string for the display fallback
 * the renderer paints with. Editor sliders are v2.
 */
export interface ColorPreview {
    selfId: string;
    name: string;
    /**
     * IDML colour model — `\"process\"` / `\"spot\"` / `\"mixedInk\"`
     * / `\"none\"` / `\"paper\"` / `\"black\"` / `\"registration\"`.
     */
    model: string;
    /**
     * CMYK percent values (0..=100). `None` for non-CMYK swatches
     * (e.g. RGB / Lab process colours; spots whose alternate
     * isn\'t CMYK).
     */
    cmyk: [number, number, number, number] | null;
    /**
     * Display RGB as `#rrggbb`. Always present (the renderer
     * computes a fallback RGB for every swatch).
     */
    rgbHex: string;
    /**
     * Concept 2 — out-of-gamut against the document\'s active CMYK
     * working space (false when no working profile is configured).
     */
    outOfGamut?: boolean;
    /**
     * Concept 2 — the RAW authored space + channels (IDML units),
     * so the swatch editor seeds losslessly (a Lab swatch edits in
     * Lab, not via its display RGB).
     */
    space?: string | null;
    value?: number[] | null;
}

/**
 * SDK Phase 5 (v1 sweep) — wire enum for Pathfinder ops. Mirrors
 * `pathfinder::PathfinderKind` (the internal enum used by the
 * flo_curves layer) — kept separate so the apply layer doesn\'t
 * leak `flo_curves` types onto the wire.
 */
export type PathfinderKind = "union" | "intersect" | "subtract" | "exclude";

/**
 * Stable identifier for a scene-graph node. The string payload is the
 * IDML `Self` attribute (e.g. `\"TextFrame/u14\"`) — stable for the
 * lifetime of the document. Operations reference nodes by ID, never
 * by path or index, so an Op generated on one client applies
 * meaningfully on another even after the tree has shuffled.
 *
 * Variants today cover the page-item kinds the inspector mutates plus
 * the structural containers an `InsertNode`/`MoveNode` Op can target
 * as a parent.
 */
export type NodeId = { kind: "TextFrame"; id: string } | { kind: "Rectangle"; id: string } | { kind: "Oval"; id: string } | { kind: "Polygon"; id: string } | { kind: "GraphicLine"; id: string } | { kind: "Group"; id: string } | { kind: "Instance"; id: string } | { kind: "Spread"; id: string } | { kind: "Page"; id: string } | { kind: "Story"; id: string } | { kind: "Layer"; id: string } | { kind: "StoryRange"; id: { story_id: string; start: number; end: number; cell?: CellAddr; paragraph?: number } } | { kind: "Table"; id: { story_id: string; table_id: string } } | { kind: "TableCell"; id: { story_id: string; table_id: string; row: number; col: number } } | { kind: "Document"; id: string } | { kind: "TextVariable"; id: string };

/**
 * Step 5 — `RequestPathAnchors` reply payload. `anchors.len()` may
 * be zero (e.g. a Rectangle with no `<PathGeometry>`); the overlay
 * treats that as \"nothing to draw\" without surfacing an error.
 */
export interface PathAnchorsResult {
    id: ElementId;
    /**
     * C-23 — see [`ElementGeometryItem::page_id`]; same convention,
     * same reason. Anchors are in the element\'s own space either way.
     */
    pageId?: PageId | null;
    /**
     * C-23 — the owning spread; see [`ElementGeometryItem::spread_id`].
     */
    spreadId?: string | null;
    anchors: PathAnchorTriple[];
    /**
     * Per-contour boundaries. Empty for the common single-contour
     * case so callers can iterate a single subpath without special-
     * casing the empty `subpath_starts` vector.
     */
    subpathStarts: number[];
    /**
     * Parallel to `subpath_starts` (or, when `subpath_starts` is
     * empty, a single entry for the single contour). `true` ⇒ the
     * contour is open. Lets the overlay emit closing-edge insert
     * hit-zones for closed subpaths only.
     */
    subpathOpen?: boolean[];
    /**
     * `[a, b, c, d, tx, ty]`. None ⇒ identity. Into the PAGE the path
     * sits on, the page\'s origin folded in, exactly as
     * [`ElementGeometryItem::item_transform`].
     */
    itemTransform?: [number, number, number, number, number, number] | null;
    /**
     * See [`ElementGeometryItem::page_origin`]. Additive.
     */
    pageOrigin?: [number, number];
}

/**
 * Step 5 — one anchor\'s three control points, in the polygon\'s
 * inner coords (before `item_transform` + page-origin shift). The
 * overlay applies the same affine chain it already uses for selection
 * chrome.
 */
export interface PathAnchorTriple {
    anchor: [number, number];
    left: [number, number];
    right: [number, number];
}

/**
 * Structural counts. The main thread surfaces these in the debug
 * HUD. Mirrors `paged-renderer::PipelineStats` but lives in serde-
 * friendly form so it can cross the message channel.
 */
export interface DocumentStats {
    spreads: number;
    pages: number;
    frames: number;
    stories: number;
    paragraphs: number;
    runs: number;
    glyphs: number;
    lines: number;
    /**
     * panels.md gap 1 — number of distinct stories whose text
     * overflows the last frame in its chain (overset). Derived from
     * the build\'s `OversetTextDropped` diagnostics, not from
     * `PipelineStats`, so `DocumentStats::from(&PipelineStats)`
     * leaves this 0 and the `handle()` builder backfills it from the
     * document\'s render diagnostics. Drives the Preflight panel\'s
     * \"N overset stories\" badge.
     */
    overset_stories?: number;
}

/**
 * The Liquify brush, with Illustrator\'s defaults.
 */
export interface LiquifySettings {
    /**
     * 100 when it is not given.
     */
    width?: number;
    /**
     * 100 when it is not given.
     */
    height?: number;
    /**
     * In degrees; 0.
     */
    angle?: number;
    /**
     * 0 to 100; 50.
     */
    intensity?: number;
    /**
     * How finely a path is divided, 1 to 10; 2.
     */
    detail?: number;
    /**
     * How far a path may be from the brushed one when it is fitted again, 0.2
     * to 100; 50.
     */
    simplify?: number;
    /**
     * Degrees in one step, -180 to 180; 40.
     */
    twirlRate?: number;
    /**
     * Of scallop, crystallize and wrinkle, 0 to 15; 1.
     */
    complexity?: number;
    /**
     * Of wrinkle, 0 to 100; 0.
     */
    horizontal?: number;
    /**
     * Of wrinkle, 0 to 100; 100.
     */
    vertical?: number;
    /**
     * Whether scallop, crystallize and wrinkle move the anchors; true.
     */
    affectAnchors?: boolean;
    /**
     * Whether they move the handles before the anchors; true.
     */
    affectIn?: boolean;
    /**
     * Whether they move the handles after the anchors; true.
     */
    affectOut?: boolean;
    /**
     * Another number, other spikes; 0.
     */
    seed?: number;
}

/**
 * The answer of [`plan_import`].
 */
export interface SvgImportPlan {
    /**
     * The one batch to apply (one undo step), or `None` when the file
     * draws nothing or could not be read.
     */
    mutation: Mutation | null;
    report: SvgReport;
    /**
     * The drawing\'s size on the page (pt).
     */
    width: number;
    height: number;
    /**
     * Why the file could not be read, when it could not.
     */
    error: string | null;
}

/**
 * The answer to `RequestExplain`.
 */
export interface Explanation {
    item: ElementId;
    /**
     * The id names something in the document.
     */
    found: boolean;
    /**
     * `textFrame`, `rectangle`, …, `storyRange`.
     */
    kind: string;
    name: string | null;
    page: PageFact | null;
    layer: LayerFact | null;
    lock: LockFacts;
    visibility: VisibilityFacts;
    /**
     * The applied object style and its chain.
     */
    objectStyle: StyleChain | null;
    /**
     * The item\'s fill, stroke and stroke weight, with their sources.
     */
    appearance: PropertyFact[];
    /**
     * The item\'s opacity, percent; none at 100.
     */
    opacity: number | null;
    blendMode: string | null;
    effects: EffectFact[];
    link: LinkFacts | null;
    bindings: BindingFacts[];
    flow: FlowFacts | null;
    text: TextFacts | null;
    /**
     * For the applied paragraph, character and object styles.
     */
    dependents: StyleDependents[];
    unknown: UnknownFact[];
    /**
     * The document revision the answer holds for (engine ADR 1301).
     */
    revision: number;
}

/**
 * The answer to `RequestLineEvidence`.
 */
export interface LineEvidenceReport {
    storyId: string;
    /**
     * The story exists.
     */
    found: boolean;
    /**
     * The evidence is a preview\'s: the document with `preview` applied
     * to a copy. The document itself is unchanged.
     */
    preview: boolean;
    /**
     * Why a preview could not be made (`unsupported`, a refusal); the
     * lines are then the document\'s own.
     */
    refused: string | null;
    lines: LineEvidence[];
    paragraphs: ParagraphComposition[];
    overset: OversetEvidence | null;
    /**
     * The document revision the answer holds for (engine ADR 1301); a
     * preview\'s holds for the document it was made from.
     */
    revision: number;
}

/**
 * The answer to `RequestPreview`.
 */
export interface PreviewReport {
    /**
     * The write applied to the copy; false when it was refused.
     */
    applied: boolean;
    /**
     * Why the write was refused (the engine\'s refusal, in words), or why
     * no copy could be made.
     */
    refused: string | null;
    /**
     * The page items the write would create, in document order.
     */
    created: ElementId[];
    /**
     * The asked items the write would remove.
     */
    removed: ElementId[];
    /**
     * The geometry of the created items and of the asked items that
     * remain, as the write would leave them.
     */
    geometry: ElementGeometryItem[];
    /**
     * Their outlines (anchors in the item\'s space and its transform onto
     * the page), for the items drawn from a path or a box.
     */
    outlines: PathAnchorsResult[];
    /**
     * The asked story\'s line evidence after the write.
     */
    lines: LineEvidenceReport | null;
    /**
     * The document revision the preview was made from (engine ADR 1301):
     * it does not move.
     */
    revision: number;
    /**
     * The stories the write would leave overset, and those overset in the
     * document now (engine ADR 1382): what a data check compares, record by
     * record, without writing the document.
     */
    overset?: string[];
    oversetBefore?: string[];
    /**
     * The pages the copy has after the write.
     */
    pages?: number;
    /**
     * The asked page of the copy, drawn (a PNG), when the query asked for
     * one and the page exists.
     */
    snapshot?: SnapshotPng;
    /**
     * v91 (engine ADR 1389) — the pages of the copy the write lays out
     * differently from the document (0-based, ascending): a page whose
     * display list differs, or a page the write adds.
     */
    changedPages?: number[];
    /**
     * v91 — how many pages the write adds (negative: removes).
     */
    pageCountDelta?: number;
    /**
     * The copy\'s page folios after the write, in page order: the names
     * the `pages` collection would then report (a section\'s prefix and
     * numbering style applied). What a numbering preview shows before the
     * section is made. Additive: an older reader ignores it.
     */
    folios?: string[];
}

/**
 * The answer to a question an update of a live paint group left.
 */
export interface RecipeAnswer {
    /**
     * The id of the question, as the lookup `livePaint` answers it.
     */
    question: string;
    /**
     * `all` to paint every part, `none` for no paint, or the swatch to keep.
     */
    answer: string;
}

/**
 * The arrangement of a live paint group\'s paths; positions are on `page`.
 */
export interface LivePaintFacts {
    page: PageId | null;
    faces: LivePaintFace[];
    edges: LivePaintEdge[];
    gaps: LivePaintGap[];
    /**
     * Whether the regions cover all the paths enclose; a sliver may be
     * missing.
     */
    complete: boolean;
    /**
     * What an update would have to be told; it leaves that paint as it is.
     */
    questions: LivePaintQuestion[];
    /**
     * The painted regions and edges an update would take away, by id.
     */
    gone: string[];
    /**
     * Why there is no arrangement.
     */
    refusal: string | null;
}

/**
 * The axis `transformItems` mirrors across: `horizontal` swaps left and
 * right, `vertical` top and bottom.
 */
export type Reflection = "horizontal" | "vertical" | "both";

/**
 * The axis a [`GestureType::Shear`] slants along (see
 * [`GestureAnchor::shear_axis`]).
 */
export type ShearAxis = "x" | "y";

/**
 * The canonical mutation primitive. A closed set, extended only with
 * deliberation. Collection mutations (swatches, styles) operate on the
 * document\'s `BTreeMap` palettes/stylesheets rather than the scene
 * tree, so they\'re top-level variants rather than `InsertNode`.
 */
export type Operation = { kind: "SetProperty"; node: NodeId; path: PropertyPath; value: Value } | { kind: "InsertNode"; parent: NodeId; position: number; node: NodeSpec; z_slot?: number | null } | { kind: "RemoveNode"; node: NodeId } | { kind: "MoveNode"; node: NodeId; new_parent: NodeId; position: number } | { kind: "ReorderNode"; node: NodeId; target: ZOrderTarget } | { kind: "Batch"; ops: Operation[] } | { kind: "RemoveStory"; story_id: string } | { kind: "RestoreStory"; position: number; story_json: string } | { kind: "ReplaceStoryParagraphs"; story_id: string; paragraphs_json: string } | { kind: "RestoreParagraphs"; story_id: string; cell: CellAddr | null; first: number; count: number; paragraphs_json: string } | { kind: "InsertPage"; after_page_id?: string | null; master_id?: string | null; spread_self_id?: string | null; page_self_id?: string | null; restore_spread_json?: string | null } | { kind: "RemovePage"; page_id: string } | { kind: "SetFacingPages"; facing: boolean } | { kind: "RestoreSpreads"; first: number; capture_json: string } | { kind: "MoveLayer"; layer_id: string; new_index: number } | { kind: "InsertLayer"; position: number; name: string; self_id?: string | null; restore?: string } | { kind: "RemoveLayer"; layer_id: string } | { kind: "CreateSwatch"; spec: SwatchSpec } | { kind: "EditSwatch"; swatch_id: string; spec: SwatchSpec } | { kind: "DeleteSwatch"; swatch_id: string } | { kind: "CreateParagraphStyle"; self_id?: string | null; name?: string | null; based_on?: string | null; restore_json?: string | null } | { kind: "RenameParagraphStyle"; style_id: string; name: string } | { kind: "DeleteParagraphStyle"; style_id: string } | { kind: "CreateCharacterStyle"; self_id?: string | null; name?: string | null; based_on?: string | null; restore_json?: string | null } | { kind: "RenameCharacterStyle"; style_id: string; name: string } | { kind: "DeleteCharacterStyle"; style_id: string } | { kind: "CreateObjectStyle"; self_id?: string | null; name?: string | null; based_on?: string | null; restore_json?: string | null } | { kind: "RenameObjectStyle"; style_id: string; name: string } | { kind: "DeleteObjectStyle"; style_id: string } | { kind: "CreateCellStyle"; self_id?: string | null; name?: string | null; based_on?: string | null; restore_json?: string | null } | { kind: "RenameCellStyle"; style_id: string; name: string } | { kind: "DeleteCellStyle"; style_id: string } | { kind: "CreateTableStyle"; self_id?: string | null; name?: string | null; based_on?: string | null; restore_json?: string | null } | { kind: "RenameTableStyle"; style_id: string; name: string } | { kind: "DeleteTableStyle"; style_id: string } | { kind: "CreateGroup"; spec: GroupSpec } | { kind: "DissolveGroup"; group_id: string; restore_slots?: number[] | null } | { kind: "DuplicateNodes"; sources: NodeId[]; dx: number; dy: number; ids?: string[]; story_ids?: string[]; bare?: boolean } | { kind: "RemoveDuplicates"; sources: NodeId[]; dx: number; dy: number; ids?: string[]; story_ids?: string[]; bare?: boolean } | { kind: "InsertSnippet"; snippet: string; spread: string; dx: number; dy: number; ids?: string[]; story_ids?: string[]; added?: string[] } | { kind: "RemoveSnippet"; snippet: string; spread: string; dx: number; dy: number; ids?: string[]; story_ids?: string[]; added?: string[] } | { kind: "ExpandAppearance"; node: NodeId; restore?: string | null } | { kind: "CreateSymbol"; symbol_id: string; name: string; sources: NodeId[]; replace?: boolean; instance_id?: string | null; nine_slice?: [number, number, number, number] | null } | { kind: "RedefineSymbol"; symbol_id: string; sources?: NodeId[]; name?: string | null; nine_slice?: number[] | null; replace?: boolean; instance_id?: string | null } | { kind: "PlaceSymbolInstance"; symbol_id: string; spread: string; transform: [number, number, number, number, number, number]; instance_id?: string | null; nine_slice?: [number, number, number, number] | null } | { kind: "BreakSymbolLink"; instance: string; ids?: string[]; story_ids?: string[] } | { kind: "DeleteSymbol"; symbol_id: string } | { kind: "RestoreSymbolState"; state: string } | { kind: "SetGroupTransform"; group: string; transform?: [number, number, number, number, number, number] | null; prev?: [number, number, number, number, number, number] | null; leaves?: ([number, number, number, number, number, number] | null)[] } | { kind: "CreateGradient"; spec: GradientSpec } | { kind: "EditGradient"; gradient_id: string; spec: GradientSpec } | { kind: "DeleteGradient"; gradient_id: string } | { kind: "CreateColorGroup"; spec: ColorGroupSpec } | { kind: "EditColorGroup"; group_id: string; spec: ColorGroupSpec } | { kind: "DeleteColorGroup"; group_id: string } | { kind: "CreateNumberingList"; spec: NumberingListSpec } | { kind: "EditNumberingList"; list_id: string; spec: NumberingListSpec } | { kind: "DeleteNumberingList"; list_id: string } | { kind: "SetStyleProperty"; collection: StyleCollection; style_id: string; path: PropertyPath; value: Value } | { kind: "SetStyleBasedOn"; collection: StyleCollection; style_id: string; based_on?: string | null } | { kind: "SetListLevel"; story_id: string; start: number; end: number; level?: number | null; delta?: number | null } | { kind: "RestartNumbering"; story_id: string; start: number; end: number; start_at?: number | null; continue_numbering?: boolean } | { kind: "SetParagraphListState"; story_id: string; entries: ParagraphListState[] } | { kind: "InsertTextAnchor"; story_id: string; paragraph: number; offset: number; self_id: string; name?: string | null; index?: number | null } | { kind: "DeleteTextAnchor"; anchor_id: string } | { kind: "SetStoryDestinations"; story_id: string; destinations_json: string } | { kind: "InsertIndexMarker"; story_id: string; paragraph: number; topic: string[]; sort_order?: string | null } | { kind: "RestoreIndexMarkers"; story_id: string; paragraph: number; markers_json: string; topics_json: string; parents_json: string } | { kind: "SetContentControlValue"; story_id: string; control_id: string; value: string } | { kind: "RestoreContentControl"; story_id: string; control_id: string; runs_json: string } | { kind: "SetTocStyle"; toc_style_id: string; def_json?: string | null } | { kind: "PathfinderBoolean"; kept: NodeId; others: NodeId[]; opKind: PathfinderKind } | { kind: "PathfinderRegion"; elements: NodeId[]; verb: PathfinderRegionVerb } | { kind: "PathfinderFaces"; elements: NodeId[]; faces: string[]; mode: FaceSelectMode } | { kind: "SplitPath"; node: NodeId; pieces: PathPieceSpec[]; ids?: string[]; story_ids?: string[] } | { kind: "JoinPaths"; kept: NodeId; other: NodeId } | { kind: "PasteInto"; container: NodeId; child: NodeId; child_index?: number | null } | { kind: "ReleaseFrom"; child: NodeId; restore_slot?: number | null } | { kind: "ApplyOpacityMask"; target: NodeId; mask: NodeId; mask_type?: OpacityMaskMode; invert?: boolean; clip?: boolean } | { kind: "ReleaseOpacityMask"; target: NodeId; restore_slot?: number | null } | { kind: "AttachTextToPath"; host: NodeId; story_id: string; spec?: TextPathSpec } | { kind: "DetachTextFromPath"; host: NodeId; index?: number | null; restore?: TextPathSpec | null } | { kind: "LinkFrames"; from: string; to: string } | { kind: "UnlinkFrames"; frame: string; prev_next?: string | null; restore_target?: [string, string | null, string | null] | null } | { kind: "ApplyStyle"; story_id: string; start: number; end: number; style: string; scope: StyleScope; cell?: CellAddr | null; paragraph?: number | null } | { kind: "InsertField"; story_id: string; offset: number; field: FieldKind; content_offset?: number } | { kind: "DeleteField"; story_id: string; offset: number; field: FieldKind } | { kind: "InsertAnchoredFrame"; story_id: string; offset: number; width: number; height: number; image_uri?: string | null; self_id: string; paragraph?: number | null; frame_kind?: AnchoredFrameInsertKind; frame_story?: string | null; layout?: AnchoredLayoutSpec | null; restore?: string | null; cell?: CellAddr | null } | { kind: "RemoveAnchoredFrame"; story_id: string; self_id: string } | { kind: "InsertHyperlink"; story_id: string; start: number; end: number; url: string; source_id: string; dest_id: string; hyperlink_id: string; page?: string | null; anchor: string | null } | { kind: "InsertFootnote"; story_id: string; offset: number; paragraph?: number | null; footnote_id: string; text: string; restore?: string | null } | { kind: "RemoveFootnote"; story_id: string; footnote_id: string } | { kind: "InsertNote"; story_id: string; offset: number; paragraph?: number | null; note_id: string; text: string; user?: string | null; date?: string | null; restore?: string | null } | { kind: "EditNote"; note_id: string; text: string; modification_date?: string | null } | { kind: "DeleteNote"; note_id: string } | { kind: "AcceptTrackedChange"; story_id: string; offset: number } | { kind: "RejectTrackedChange"; story_id: string; offset: number } | { kind: "RestoreTrackedChange"; story_id: string; offset: number; remove: number; change: string } | { kind: "RecordChange"; story_id: string; cell?: CellAddr | null; start: number; end: number; paragraph?: number | null; change: ChangeSpec } | { kind: "AcceptChange"; story_id?: string | null; id?: string | null; author?: string | null } | { kind: "RejectChange"; story_id?: string | null; id?: string | null; author?: string | null } | { kind: "InsertComment"; story_id: string; cell?: CellAddr | null; start: number; end: number; comment: CommentSpec } | { kind: "ResolveComment"; comment_id: string; resolved: boolean } | { kind: "DeleteComment"; comment_id: string } | { kind: "EditComment"; comment_id: string; text: string; date?: string | null } | { kind: "InsertCommentThread"; anchor: CommentAnchorSpec; thread_kind?: string | null; comment: CommentSpec } | { kind: "ReplyCommentThread"; thread_id: string; comment: CommentSpec } | { kind: "SetCommentAnchor"; thread_id: string; anchor: CommentAnchorSpec } | { kind: "SetPerson"; person: PersonSpec } | { kind: "SetTheme"; theme: ThemeSpec } | { kind: "SetThemeColor"; slot: string; value: string } | { kind: "SetThemeFonts"; which: string; fonts: ThemeFontsSpec } | { kind: "RestoreTheme"; theme_json?: string | null; swatches_json?: string | null; refs_json?: string | null; styles_json?: string | null } | { kind: "CreateThemeFromSwatches"; name?: string; slots: ThemeSlotSwatchSpec[]; relink?: boolean } | { kind: "SetStyleThemeFont"; collection: StyleCollection; style_id: string; which?: string | null } | { kind: "RestoreCommentThreads"; threads_json: string; people_json: string } | { kind: "RestoreStoryReview"; story_id: string; paragraphs_json?: string | null; comments_json: string } | { kind: "CreateBookmark"; bookmark_id: string; name: string; parent?: string | null; index?: number | null; destination?: string | null; page?: string | null; dest_id: string } | { kind: "DeleteBookmark"; bookmark_id: string } | { kind: "RenameBookmark"; bookmark_id: string; name: string } | { kind: "MoveBookmark"; bookmark_id: string; parent?: string | null; index?: number | null } | { kind: "InsertEndnote"; story_id: string; offset: number; paragraph?: number | null; endnote_id: string; range_id: string; text: string; restore?: string | null } | { kind: "DeleteEndnote"; endnote_id: string } | { kind: "CreateEndnoteStory"; spread_id?: string | null; page_id?: string | null; frame_id: string; story_id: string } | { kind: "RestoreBookmarks"; state: string } | { kind: "SetBookmarkDestination"; bookmark_id: string; destination: string | null; page: string | null; dest_id: string } | { kind: "CreateArticle"; article_id: string; name: string; members?: string[]; index: number | null } | { kind: "RenameArticle"; article_id: string; name: string } | { kind: "DeleteArticle"; article_id: string } | { kind: "AddArticleMember"; article_id: string; item: string; index: number | null } | { kind: "RemoveArticleMember"; article_id: string; item: string } | { kind: "MoveArticleMember"; article_id: string; item: string; index: number } | { kind: "RestoreArticles"; state: string } | { kind: "AnchorFrame"; node: NodeId; story_id: string; offset: number; paragraph: number | null; custom?: boolean; x_offset?: number; y_offset?: number } | { kind: "ReleaseAnchoredFrame"; self_id: string; at: [string, [number, number]] | null } | { kind: "SetStyleExportTag"; style_id: string; export_type: string; tag: string | null; class: string | null } | { kind: "ApplyFieldRemedy"; field: string; frame_id: string; remedy: OverflowRemedy | null } | { kind: "ReplaceFont"; family: string; style: string | null; with_family: string; with_style: string | null } | { kind: "RemoveHyperlink"; story_id: string; start: number; end: number; url: string; source_id: string; dest_id: string; hyperlink_id: string; page?: string | null } | { kind: "InsertItemHyperlink"; item_id: string; url: string; page?: string | null; name?: string | null; source_id: string; dest_id: string; hyperlink_id: string } | { kind: "DeleteHyperlink"; hyperlink_id: string } | { kind: "EditHyperlink"; hyperlink_id: string; name?: string | null; url?: string | null; page?: string | null; dest_id: string; anchor: string | null } | { kind: "RestoreHyperlink"; state: string } | { kind: "SetFieldValue"; story_id: string; offset: number; value?: string | null } | { kind: "PlaceImage"; frame: NodeId; image_uri?: string | null; fit?: string | null } | { kind: "ReplaceImageBytes"; frame: NodeId; bytes?: number[] | null; prior_has_image_element?: boolean | null } | { kind: "RelinkImage"; frame: NodeId; image_uri?: string | null; bytes?: number[] | null; image_transform?: [number, number, number, number, number, number] | null; metadata_json?: string | null; has_image_element?: boolean | null } | { kind: "InsertGuide"; spread_id: string; orientation: GuideOrientationSpec; position: number; page_index?: number; guide_id?: string | null; locked?: boolean; spread?: boolean } | { kind: "MoveGuide"; guide_id: string; position: number } | { kind: "DeleteGuide"; guide_id: string } | { kind: "SetConditionVisible"; condition: string; visible: boolean } | { kind: "SetFlowGrowRule"; story_id: string; rule: FlowGrowRule | null } | { kind: "ActivateConditionSet"; set: string } | { kind: "RestoreConditionVisibility"; states: [string, boolean][] } | { kind: "ApplyMasterToPage"; page: string; master?: string | null } | { kind: "CreateMaster"; master_id: string; name?: string | null; width_pt: number; height_pt: number; duplicate_of?: string | null; restore_json?: string | null } | { kind: "DeleteMaster"; master_id: string } | { kind: "RestoreMaster"; master_json: string } | { kind: "RenameMaster"; master_id: string; name?: string | null } | { kind: "SetPageOverrides"; page: string; overrides: string[] } | { kind: "OverrideMasterItems"; page: string; items: string[]; ids?: string[]; story_ids?: string[]; empty_text?: boolean } | { kind: "OnMaster"; master_id: string; op: Operation } | { kind: "MovePage"; page_id: string; after_page_id?: string | null } | { kind: "SetSpreadOrder"; spreads: SpreadPlacement[] } | { kind: "DuplicatePage"; page: string; clone_spread_json?: string | null } | { kind: "RemovePageClone"; page: string; cloned_page: string; story_ids?: string[]; hyperlink_ids?: string[] } | { kind: "InsertSection"; at_page: string; prefix?: string | null; numbering_style?: string | null; start_at?: number | null; self_id?: string | null } | { kind: "EditSection"; section_id: string; prefix?: string | null | null; numbering_style?: string | null; start_at?: number | null | null } | { kind: "SetDocumentMetadata"; key: string; value?: string | null; caller?: string | null } | { kind: "CreateTextVariable"; self_id: string; name: string; variable_type?: string | null; contents?: string | null; text_before?: string | null; text_after?: string | null } | { kind: "DeleteTextVariable"; variable_id: string } | { kind: "CreateXmlTag"; name: string; color?: string | null } | { kind: "DeleteXmlTag"; name: string } | { kind: "TagItem"; item: string; tag: string; self_id: string } | { kind: "UntagItem"; item: string } | { kind: "TagRange"; story_id: string; start: number; end: number; tag: string; self_id: string } | { kind: "UntagRange"; element: string } | { kind: "SetXmlAttribute"; element: string; name: string; value?: string | null } | { kind: "RestoreXmlStructure"; state: string } | { kind: "DeleteSection"; section_id: string } | { kind: "SetRowHeight"; story_id: string; table_id: string; row: number; height?: number | null; auto_grow?: boolean | null; clear_auto_grow?: boolean } | { kind: "SetColumnWidth"; story_id: string; table_id: string; col: number; width?: number | null } | { kind: "InsertTableRow"; story_id: string; table_id: string; at: number; restore?: TableLineRestoreJson | null } | { kind: "DeleteTableRow"; story_id: string; table_id: string; at: number } | { kind: "InsertTableColumn"; story_id: string; table_id: string; at: number; restore?: TableLineRestoreJson | null } | { kind: "DeleteTableColumn"; story_id: string; table_id: string; at: number } | { kind: "InsertHeaderRow"; story_id: string; table_id: string; restore?: TableLineRestoreJson | null } | { kind: "RemoveHeaderRow"; story_id: string; table_id: string } | { kind: "InsertFooterRow"; story_id: string; table_id: string; restore?: TableLineRestoreJson | null } | { kind: "RemoveFooterRow"; story_id: string; table_id: string } | { kind: "SetCellSpan"; story_id: string; table_id: string; row: number; col: number; row_span: number; column_span: number } | { kind: "SetTargetEffectProperty"; node: NodeId; target: EffectTargetName; path: PropertyPath; value: Value } | { kind: "SetGuideLocked"; guide_id: string; locked: boolean } | { kind: "SetFrameStory"; frame_id: string; story_id: string | null };

/**
 * The cells of a mesh, 1 to 50 each way.
 */
export interface EnvelopeMesh {
    /**
     * 4.
     */
    rows?: number;
    /**
     * 4.
     */
    columns?: number;
}

/**
 * The discriminated payload of a `MainToWorker` message. Tagged so
 * TS can do `switch (msg.kind) { case \"loadDocument\": ... }` against
 * camelCase field names. `rename_all_fields` cascades to struct
 * variants so e.g. `cmyk_icc_profile` becomes `cmykIccProfile` on
 * the wire — the TS protocol mirror locks the camelCase contract.
 */
export type MainToWorkerKind = { kind: "hello" } | { kind: "loadDocument"; payload: { bytes: number[]; font?: number[] | null; cmykIccProfile?: number[] | null; firstPages?: number[]; open?: OpenMode } } | { kind: "newBlankDocument"; payload: { widthPt: number; heightPt: number; font?: number[] | null; pages?: number; facingPages?: boolean; setup?: PageSetup; open?: OpenMode } } | { kind: "registerFont"; payload: { family: string; style?: string | null; bytes: number[]; scope?: FontScope } } | { kind: "clearFontRegistry"; payload: ClearFontRegistryPayload | null } | { kind: "registerColorProfile"; payload: { name: string; bytes: number[] } } | { kind: "mutate"; payload: Mutation } | { kind: "amendMutation"; payload: { appliedSeq: number; mutation: Mutation; label?: string } } | { kind: "labelStep"; payload: { appliedSeq: number; label: string } } | { kind: "requestUndoLog"; payload: { limit?: number } } | { kind: "undoTo"; payload: { appliedSeq: number } } | { kind: "redoTo"; payload: { appliedSeq: number } } | { kind: "withdrawStep"; payload: { appliedSeq: number } } | { kind: "startHistory" } | { kind: "restoreTo"; payload: { appliedSeq: number; label?: string } } | { kind: "setHistoryDepth"; payload: { depth: number } } | { kind: "requestPage"; payload: { pageId: PageId; lod: LodTier } } | { kind: "hitTest"; payload: { pageId: PageId; docPoint: [number, number]; filter: HitFilter } } | { kind: "requestSnapshot"; payload: { pageId: PageId; targetWidthPx: number; dpi?: number | null; hideItems?: ElementId[]; markers?: boolean; only?: ElementId[]; clip?: SnapshotClip; format?: SnapshotFormat; background?: SnapshotBackground; trim?: boolean; quality?: number; story?: SnapshotStory; plates?: PlateViewSettings } } | { kind: "setSelection"; payload: { selection: ContentSelection | null } } | { kind: "requestSelectionGeometry"; payload: { selection: ContentSelection } } | { kind: "requestCaretGeometry"; payload: { selection: ContentSelection } } | { kind: "requestCaretNav"; payload: { storyId: string; offset: number; direction: CaretDirection; cell?: TextCellAddr | null } } | { kind: "requestLineBounds"; payload: { storyId: string; offset: number; cell?: TextCellAddr | null } } | { kind: "requestWordBounds"; payload: { storyId: string; offset: number; cell?: TextCellAddr | null } } | { kind: "requestParagraphBounds"; payload: { storyId: string; offset: number; cell?: TextCellAddr | null } } | { kind: "undo" } | { kind: "redo" } | { kind: "setElementSelection"; payload: { ids: ElementId[]; mode: SelectionMode } } | { kind: "requestMarqueeHits"; payload: { pageId: PageId; rect: [number, number, number, number]; mode?: MarqueeMode; scope?: MarqueeScope } } | { kind: "requestElementGeometry"; payload: { ids: ElementId[] } } | { kind: "requestGroupLeaves"; payload: { groupId: string } } | { kind: "requestPathAnchors"; payload: { id: ElementId } } | { kind: "requestTextOutlines"; payload: { id: ElementId } } | { kind: "requestSnapPoint"; payload: { query: SnapPointQuery } } | { kind: "setSnapSettings"; payload: { settings: SnapSettings } } | { kind: "setViewSettings"; payload: { settings: ViewSettings } } | { kind: "setSessionPolicy"; payload: { policy: SessionPolicy } } | { kind: "setTemplateFields"; payload: { values: TemplateFieldValue[] } } | { kind: "requestDerivedTemplateFields"; payload: { options?: DeriveOptions } } | { kind: "requestFindText"; payload: { spec: FindSpec } } | { kind: "openAsTemplate"; payload: { options?: DeriveOptions; only?: string[] | null } } | { kind: "requestNearestPathPoint"; payload: { id: ElementId; point: [number, number] } } | { kind: "requestPlanarRegions"; payload: { elementIds: ElementId[]; point?: [number, number] | null; edges?: boolean } } | { kind: "requestLayers" } | { kind: "requestCollection"; payload: { name: CollectionName } } | { kind: "requestFrameChain"; payload: { storyId: string } } | { kind: "requestStoryContent"; payload: { storyId: string; cell?: TextCellAddr | null } } | { kind: "exportText"; payload: { storyId: string; start: number; end: number; cell?: TextCellAddr | null } } | { kind: "exportElements"; payload: { elementIds: ElementId[] } } | { kind: "requestSvgImport"; payload: { pageId: PageId; bytes: number[]; options?: SvgImportOptions } } | { kind: "requestPsdLayersPlace"; payload: { pageId: PageId; bytes: number[]; options?: PsdPlaceOptions } } | { kind: "exportSvg"; payload: { pageId: PageId; elementIds?: ElementId[]; options?: SvgExportOptions } } | { kind: "requestStyleProperties"; payload: { collection: StyleCollection; styleId: string } } | { kind: "requestPlacedAssetBytes"; payload: { elementId: string } } | { kind: "requestFontFaceBytes"; payload: { family: string; style?: string | null } } | { kind: "requestMeasureText"; payload: { family: string; style?: string | null; text: string; sizePt: number } } | { kind: "submitSceneLayer"; payload: { elementId: string; layer: SceneLayer; caller?: string } } | { kind: "clearSceneLayer"; payload: { elementId: string } } | { kind: "submitPixelLayer"; payload: { elementId: string; layer: PixelLayer } } | { kind: "clearPixelLayer"; payload: { elementId: string } } | { kind: "claimImageResource"; payload: { imageId: string; levels: number; tileSize: number; baseWidth: number; baseHeight: number; revision: number } } | { kind: "releaseImageResource"; payload: { imageId: string } } | { kind: "submitResourceTiles"; payload: { imageId: string; level: number; tiles: ProviderTileWire[]; generation: number } } | { kind: "requestDocumentMeta" } | { kind: "requestDocumentPlaceholders" } | { kind: "requestQuery"; payload: { selector: string } } | { kind: "requestGet"; payload: { address: string; path: string } } | { kind: "requestColorPreview"; payload: { swatchId: string } } | { kind: "requestColorCompute"; payload: { space: string; value: number[]; tint?: number | null; model?: string | null; alternateSpace?: string | null; alternateValue?: number[] | null } } | { kind: "requestGradientDetail"; payload: { gradientId: string } } | { kind: "exportSwatchLibrary"; payload: { groupId?: string | null } } | { kind: "executeScript"; payload: { source: string; budget?: ScriptBudgetWire | null; hostObjects?: boolean } } | { kind: "hostObjectsResult"; payload: { session: number; answers: HostObjectAnswer[]; committed?: number[] } } | { kind: "exportPdfBegin"; payload: { options: ExportPdfWireOptions; job?: CheckJob } } | { kind: "exportPdfPage"; payload: { session: number } } | { kind: "exportPdfFinish"; payload: { session: number } } | { kind: "exportPdfCancel"; payload: { session: number } } | { kind: "exportIdml"; payload: { linkBase?: string | null } } | { kind: "writePagedPart"; payload: { path: string; bytes: number[]; caller?: string } } | { kind: "readPagedPart"; payload: { path: string } } | { kind: "listPagedParts"; payload: { prefix: string } } | { kind: "deletePagedPart"; payload: { path: string; caller?: string } } | { kind: "exportPaged"; payload: {} } | { kind: "requestElementProperties"; payload: { id: ElementId } } | { kind: "requestSceneTree" } | { kind: "beginGesture"; payload: { nodes: ElementId[]; gesture: GestureType; anchor?: GestureAnchor | null; cameraScale?: number | null; modifiers?: GestureModifiers } } | { kind: "updateGesture"; payload: { handle: GestureHandle; delta: [number, number]; modifiers: GestureModifiers; cameraScale?: number } } | { kind: "commitGesture"; payload: { handle: GestureHandle; label?: string } } | { kind: "cancelGesture"; payload: { handle: GestureHandle } } | { kind: "beginGestureAt"; payload: GesturePress } | { kind: "requestScopeContains"; payload: { root: ElementId; ids?: ElementId[]; members?: boolean } } | { kind: "mutateCoalesced"; payload: { coalesce: string; mutation: Mutation; label?: string } } | { kind: "endCoalesce"; payload: { coalesce?: string } } | { kind: "requestHiddenCharacters"; payload: { pageIds: PageId[] } } | { kind: "requestFrameBaselineGrids"; payload: { pageIds?: PageId[] } } | { kind: "requestExplain"; payload: { item: ElementId; aspect?: ExplainAspect; selection?: ContentSelection } } | { kind: "requestLineEvidence"; payload: LineEvidenceQuery } | { kind: "requestPreview"; payload: PreviewQuery } | { kind: "composeNext"; payload: { priority?: number[] } } | { kind: "requestProvenance"; payload: ProvenanceQuery } | { kind: "requestStyleImpact"; payload: StyleImpactQuery } | { kind: "requestInkAt"; payload: { pageId: PageId; point: [number, number] } } | { kind: "cancelLoad" } | { kind: "requestPackagePlan"; payload: PackagePlanQuery } | { kind: "requestLookup"; payload: LookupQuery } | { kind: "requestPageDeleteConsequences"; payload: { pageIds: string[] } } | { kind: "closeDocument"; payload: { doc: string } } | { kind: "activateDocument"; payload: { doc: string } } | { kind: "requestDocuments" };

/**
 * The document\'s policy.
 */
export interface DocumentPolicy {
    /**
     * What a filler may do to every item and the document; the default is
     * nothing.
     */
    defaults?: Permission[];
    /**
     * Field names in the order a form lists them.
     */
    order?: string[];
    /**
     * Fields that are text variables, by variable `Self` id.
     */
    variables?: Map<string, FieldDef>;
    /**
     * Fields that are runs of text inside a story (`text-run`), by the
     * key of the placeholder run that holds the value: the `Self` of the
     * XML element tagging the range for a field made from a tag (engine
     * ADR 1002), or a plugin placeholder\'s key.
     */
    runs?: Map<string, FieldDef>;
    /**
     * Fields that choose one of several items (`alternates`), by field
     * name (engine ADR 1017). Their members stay ordinary items, hidden
     * but the one shown, so an IDML reader sees hidden page items.
     */
    alternates?: Map<string, FieldDef>;
}

/**
 * The document\'s snapping preferences — one set for every tool and
 * gesture, so a move and a pen click agree on what \"close\" means.
 * Session state, not document state: it is not saved and not undoable.
 */
export interface SnapSettings {
    /**
     * Master switch. Off ⇒ no gesture snaps and every query answers the
     * point it was given.
     */
    enabled?: boolean;
    /**
     * Tolerance in CSS px, converted to pt through the camera scale.
     */
    tolerancePx?: number;
    /**
     * Anchors, frame corners, oval quadrant points and element centres.
     */
    points?: boolean;
    /**
     * The x / y lines through those points (smart guides).
     */
    alignment?: boolean;
    /**
     * The nearest point on an element\'s outline.
     */
    segments?: boolean;
    /**
     * Page corners, centre, edges and centre lines.
     */
    page?: boolean;
    /**
     * Ruler guides.
     */
    guides?: boolean;
    /**
     * The document grid (`GridPreference` gridline divisions). Off by
     * default, as in InDesign.
     */
    grid?: boolean;
    /**
     * v77 (editor ADR 287) — Snap to Pixel: an edge or point that snapped
     * to nothing else lands on a whole point, which is a whole pixel at
     * 72 ppi (page-local). Off by default.
     */
    pixel?: boolean;
    /**
     * v77 — the host\'s grid (\"Gridline every\", pt). When set, the snap
     * grid is `grid_every / grid_subdivisions` on both axes instead of
     * the document\'s gridline divisions, so what snaps is what the host
     * draws.
     */
    gridEvery?: number;
    /**
     * v77 — subdivisions of `grid_every` (≥ 1; absent ⇒ 1).
     */
    gridSubdivisions?: number;
    /**
     * v77 — angle guides: from a point the caller supplied
     * (`extraPoints`, the anchors of a path being drawn) along 45° and
     * 135° — 0° and 90° are the alignment lines — and `custom_angle`.
     */
    angleGuides?: boolean;
    /**
     * v77 — one more construction-guide angle, degrees (Illustrator\'s
     * \"Custom Angle\"); its perpendicular is offered too.
     */
    customAngle?: number;
    /**
     * v77 — equal-spacing hints and snapping while moving: the gaps to
     * the neighbours on either side, or one repeating a neighbour pair\'s.
     */
    spacing?: boolean;
    /**
     * v77 — a rotate gesture snaps to 0/45/90° and to the angles of the
     * items on the page (Shift\'s 15° steps apply regardless).
     */
    rotate?: boolean;
    /**
     * v77 — where two outlines cross is a point target.
     */
    intersections?: boolean;
}

/**
 * The document\'s text defaults: the first paragraph of a new text frame
 * takes `paragraphStyle` and its text `characterStyle` and the face and
 * size; `None` leaves each to the styles.
 */
export interface TextDefaults {
    /**
     * A paragraph style\'s `Self` id.
     */
    paragraphStyle?: string;
    /**
     * A character style\'s `Self` id.
     */
    characterStyle?: string;
    fontFamily?: string;
    fontStyle?: string;
    /**
     * Points.
     */
    pointSize?: number;
    /**
     * Engine ADR 1397 — the leading in points; `None` is Auto (the
     * styles\' leading).
     */
    leading?: number;
    /**
     * Engine ADR 1397 — the text columns a new text frame is divided
     * into; `None` is one, as IDML\'s default.
     */
    textColumnCount?: number;
}

/**
 * The hyphenation points around a break.
 */
export interface HyphenationEvidence {
    /**
     * The word at the break: the one broken, or the one that went to the
     * next line whole.
     */
    word: string;
    /**
     * Its first character (story character offset).
     */
    wordStart: number;
    /**
     * Where the dictionary allowed a hyphen under the paragraph\'s limits
     * (story character offsets of the character after the break). A
     * word with discretionary hyphens offers those alone.
     */
    points: number[];
    /**
     * The point the line broke at; none when the word went whole.
     */
    used: number | null;
    /**
     * The paragraph hyphenates (its own setting); discretionary hyphens
     * break either way.
     */
    hyphenationOn: boolean;
    /**
     * Why the word offers no point, when it offers none: `short`,
     * `capitalized`, `lastWord`, `noLanguage`, `off`, `noPattern`.
     */
    reason: string | null;
}

/**
 * The invisibles of one composed line.
 */
export interface HiddenCharacterLine {
    storyId: string;
    /**
     * The text frame the line is set in, when it has an id.
     */
    frameId: string | null;
    /**
     * The table cell the line belongs to, for a cell\'s text.
     */
    cell: TextCellAddr | null;
    /**
     * The baseline, page-local pt, upright.
     */
    baseline: number;
    /**
     * The size to draw the marks at, pt: the line\'s text size, from its
     * leading (auto leading is 120 % of the size).
     */
    size: number;
    /**
     * How the page turns the line (a turned frame, a vertical story):
     * `[a, b, c, d, e, f]` mapping its upright positions onto the page;
     * absent for an upright line.
     */
    turn: [number, number, number, number, number, number] | null;
    marks: HiddenCharacter[];
}

/**
 * The invisibles of one page, in the order its lines were composed.
 */
export interface PageHiddenCharacters {
    pageId: PageId;
    lines: HiddenCharacterLine[];
}

/**
 * The item\'s layer.
 */
export interface LayerFact {
    id: string;
    name: string;
    /**
     * Through its parent layers.
     */
    visible: boolean;
    locked: boolean;
    printable: boolean;
}

/**
 * The item\'s page.
 */
export interface PageFact {
    id: string;
    /**
     * 0-based, in document order.
     */
    index: number;
    name: string;
}

/**
 * The kind of an [`Address`], without its payload — what a selector\'s
 * kind step names, and the key the published id grammar is generated
 * from.
 */
export type AddressKind = "doc" | "textFrame" | "rectangle" | "oval" | "polygon" | "graphicLine" | "group" | "instance" | "frame" | "page" | "spread" | "layer" | "master" | "story" | "storyRange" | "field" | "table" | "cell" | "style" | "swatch" | "gradient" | "colorGroup" | "numberingList" | "guide" | "condition" | "conditionSet" | "section" | "hyperlink" | "textVariable" | "plugin" | "handle";

/**
 * The nib of a brush.
 */
export interface StrokeNib {
    /**
     * How wide it paints; 6.
     */
    size?: number;
    /**
     * In degrees; 45.
     */
    angle?: number;
    /**
     * 100 is a round nib, less a flatter one; 30.
     */
    roundness?: number;
}

/**
 * The outline of a brush, along `x` from 0 to 1 and across `y` from -0.5 to
 * 0.5, left of the path positive.
 */
export interface BrushOutline {
    /**
     * `[x, y, inX, inY, outX, outY]`.
     */
    nodes: [number, number, number, number, number, number][];
    /**
     * The first node of each contour.
     */
    starts: number[];
    closed: boolean[];
}

/**
 * The page a dry run draws, and how wide.
 */
export interface PreviewSnapshot {
    pageId: PageId;
    targetWidthPx: number;
}

/**
 * The page margin an edge is held to; `outer` and `inner` follow the
 * page\'s side of the spine.
 */
export type ConstraintMargin = "outer" | "inner" | "left" | "right" | "top" | "bottom";

/**
 * The paint of a live paint group.
 */
export interface LivePaintInfo {
    /**
     * A gap between the paths no wider than this counts as closed, in points.
     */
    gapSize: number;
    faces: PaintedFace[];
    edges: PaintedEdge[];
}

/**
 * The payload of `addArtboard`: an artboard after `after` (the last one when
 * absent): as large as it, or `size`, and at `at` on the canvas, or else to
 * the right of it, clear of the others. No other artboard moves.
 */
export interface AddArtboard {
    after?: PageId | undefined;
    size?: [number, number] | undefined;
    at?: [number, number] | undefined;
    name?: string | undefined;
}

/**
 * The payload of `alignItems`.
 */
export interface AlignItems {
    items: ElementId[];
    align: AlignKind;
    to?: AlignTo;
    /**
     * `keyObject`: the item that stays; the first when absent.
     */
    key?: ElementId;
    /**
     * A fixed step between the distributed edges, or gap between the items,
     * in points, in place of the even one.
     */
    spacing?: number;
}

/**
 * The payload of `applyBrush`.
 */
export interface ApplyBrush {
    /**
     * Paths, frames, ovals and text frames; of a group, those in it.
     */
    items: ElementId[];
    /**
     * A brush of the lookup `brushes`, by its id. Without one the settings
     * change the brush each item has.
     */
    brush?: string;
    /**
     * Over the brush\'s own.
     */
    settings?: BrushSettings;
}

/**
 * The payload of `applyGraphicStyle`.
 */
export interface ApplyGraphicStyle {
    style: string;
    items: ElementId[];
}

/**
 * The payload of `applyWidthProfile`: a profile or points.
 */
export interface ApplyWidthProfile {
    /**
     * Paths, frames, ovals and text frames; of a group, those in it.
     */
    items: ElementId[];
    /**
     * A profile of the lookup `brushes`, by its id. `uniform` takes the
     * profile off.
     */
    profile?: string;
    /**
     * `[where, width]` pairs: where along the path from 0 to 1, and how many
     * times the stroke weight. None at all is uniform.
     */
    points?: [number, number][];
}

/**
 * The payload of `arrangeArtboards`: every artboard in a grid of `columns`,
 * `spacing` apart, in page order, from where the first one is.
 */
export interface ArrangeArtboards {
    columns: number;
    spacing: number;
}

/**
 * The payload of `brushSymbols`.
 */
export interface BrushSymbols {
    page: PageId;
    brush: SymbolBrush;
    /**
     * Where the brush went; the same point again is the brush resting there.
     */
    line: [number, number][];
    /**
     * The instances; none: all of the page.
     */
    items?: ElementId[];
    /**
     * 100 when it is not given.
     */
    diameter?: number;
    /**
     * 1 to 10; 8.
     */
    intensity?: number;
    /**
     * Do the opposite: push apart, smaller, less colour, less transparent.
     */
    reverse?: boolean;
    /**
     * What `stain` colours them, 0 to 1 each; red.
     */
    color?: [number, number, number];
}

/**
 * The payload of `buildShapes`: the regions of overlapping shapes united into
 * one, or taken away; every shape keeps what is left of it.
 */
export interface BuildShapes {
    items: ElementId[];
    /**
     * A gesture over the regions, on the topmost shape\'s page: the regions it
     * passes through.
     */
    line?: [number, number][];
    /**
     * Regions by the ids `planarRegions` answers for the shapes, topmost
     * first.
     */
    regions?: string[];
    /**
     * Take the regions away instead of uniting them.
     */
    remove?: boolean;
}

/**
 * The payload of `closeLivePaintGap`.
 */
export interface CloseLivePaintGap {
    /**
     * The id of the group, as the lookup `recipes` answers it.
     */
    recipe: string;
    /**
     * Gaps, by the ids the lookup `livePaint` answers, at any width; every gap
     * the group\'s gap size bridges when absent.
     */
    gaps?: string[];
}

/**
 * The payload of `convertAppearances`: fills and strokes that an older
 * version kept beside an item, or drew as items of their own, become the
 * item\'s.
 */
export interface ConvertAppearances {
    /**
     * Every item of the document when it names none.
     */
    items?: ElementId[];
}

/**
 * The payload of `convertSymbols`: the symbols an older version kept in a
 * library of its own, and drew as items for every instance, become symbols of
 * the document and instances of them.
 */
export interface ConvertSymbols {}

/**
 * The payload of `createCellStyleFrom`: a cell style with the fill, edges
 * and vertical justification of one cell.
 */
export interface CreateCellStyleFrom {
    /**
     * The cell\'s address.
     */
    cell: string;
    name: string;
    /**
     * The addresses of the cells that take the style; none when empty.
     */
    applyTo?: string[];
}

/**
 * The payload of `createGuides`: ruler guides on the edges between equal
 * rows and columns, both edges of every gutter. No `rows`, or none given,
 * is one row, and `columns` the same.
 */
export interface CreateGuides {
    page: PageId;
    rows?: number;
    rowGutter?: number;
    columns?: number;
    columnGutter?: number;
    fit?: GuideFit;
}

/**
 * The payload of `createParagraphStyleFrom`: a paragraph style with the
 * formatting of the text at an address, based on the style that text begins
 * with.
 */
export interface CreateParagraphStyleFrom {
    /**
     * The text\'s address, a `storyRange:`.
     */
    text: string;
    name: string;
    /**
     * Put the text\'s paragraphs in the new style.
     */
    apply?: boolean;
}

/**
 * The payload of `cutPathAt`: the path of `item` cut at `point`.
 */
export interface CutPathAt {
    item: ElementId;
    point: [number, number];
    /**
     * The page `point` is on, of the item\'s spread; absent: the item\'s own.
     */
    page?: PageId;
    /**
     * How far from the path `point` may be; absent: 1.
     */
    tolerance?: number;
}

/**
 * The payload of `cutPathsAlong`: closed paths cut in two or more along a
 * line.
 */
export interface CutPathsAlong {
    page: PageId;
    line: [number, number][];
    /**
     * What is cut; none: everything the line passes over.
     */
    items?: ElementId[];
}

/**
 * The payload of `deleteGraphicStyle`; what follows it keeps its look.
 */
export interface DeleteGraphicStyle {
    style: string;
}

/**
 * The payload of `drawOnPerspective`.
 */
export interface DrawOnPerspective {
    page: PageId;
    shape: PerspectiveShape;
    /**
     * One corner, on the page.
     */
    from: [number, number];
    /**
     * The corner across from it.
     */
    to: [number, number];
    /**
     * The grid\'s active plane when absent.
     */
    plane?: PerspectivePlane;
}

/**
 * The payload of `editAnchors`: one edit of several anchors of a path, by
 * their index in it.
 */
export interface EditAnchors {
    item: ElementId;
    anchors: number[];
    edit: AnchorEdit;
}

/**
 * The payload of `erasePathsAlong`: the stretches of paths a round brush
 * passes over, erased.
 */
export interface ErasePathsAlong {
    page: PageId;
    line: [number, number][];
    /**
     * How wide the brush is; absent: 4.
     */
    width?: number;
    /**
     * What is erased from; none: everything the brush passes over.
     */
    items?: ElementId[];
}

/**
 * The payload of `eraseStroke`: a round eraser drawn over filled shapes.
 */
export interface EraseStroke {
    page: PageId;
    /**
     * The line, on the page.
     */
    anchors: PathAnchorSpec[];
    /**
     * How wide it erases; 6.
     */
    size?: number;
    /**
     * What is erased from.
     */
    items: ElementId[];
}

/**
 * The payload of `findReplace` (engine ADR 1021): replace the first hit of
 * `spec` in document order, or every hit, as one undo step.
 */
export interface FindReplace {
    spec: FindSpec;
    replace: string;
    replaceAll?: boolean;
    /**
     * Pass by the hits that name a `skip`: locked, hidden, on a parent
     * page or overset (engine ADR 1530).
     */
    eligibleOnly?: boolean;
    /**
     * Replace this hit and no other (engine ADR 1530).
     */
    at?: FoundAt;
    /**
     * Put the replacement\'s paragraphs in this style.
     */
    paragraphStyle?: string | null;
    /**
     * Put the replacement in this character style.
     */
    characterStyle?: string | null;
}

/**
 * The payload of `formatText`: properties of the text a selection covers. A
 * character property goes on the selected characters, or on the word a caret
 * touches; a paragraph property on every paragraph the selection touches.
 */
export interface FormatText {
    storyId: string;
    /**
     * The selection in caret offsets, `insertText`\'s; both ends the same: a
     * caret.
     */
    start: number;
    end: number;
    /**
     * The table cell the selection is in.
     */
    cell?: TextCellAddr;
    writes: TextWrite[];
}

/**
 * The payload of `importGraphicStyles`.
 */
export interface ImportGraphicStyles {
    /**
     * A file of graphic styles.
     */
    json: string;
}

/**
 * The payload of `insertArc`: a part of an ellipse. Angles are in degrees,
 * from the right towards the bottom of the page.
 */
export interface InsertArc {
    page: PageId;
    center: [number, number];
    /**
     * Across and down.
     */
    radii: [number, number];
    /**
     * 0 when it is not given.
     */
    start?: number;
    /**
     * Negative turns the other way; 270, at most 360.
     */
    sweep?: number;
    /**
     * Close it with a straight line.
     */
    closed?: boolean;
}

/**
 * The payload of `insertBarcode`: `data` drawn as a symbol, one group of
 * black shapes on a page.
 */
export interface InsertBarcode {
    pageId: PageId;
    /**
     * `ean13`, `upca`, `code128` or `qr`.
     */
    symbology: string;
    data: string;
    /**
     * Light modules on each side beyond the symbology\'s own quiet zone.
     */
    quietZone?: number;
    /**
     * Its size; absent: 108 square for a `qr`, 72 high for the others and
     * 150 wide (`code128` 180).
     */
    width?: number;
    height?: number;
    /**
     * Its centre on the page; absent: the page\'s.
     */
    center?: [number, number];
}

/**
 * The payload of `insertBreak`: the paragraph is split at `offset`, and the
 * text after it starts over where `kind` says.
 */
export interface InsertBreak {
    storyId: string;
    /**
     * A caret offset, `insertText`\'s.
     */
    offset: number;
    kind: StoryBreak;
}

/**
 * The payload of `insertFlare`: a halo, rays, a row of rings and a bright
 * centre, in one group.
 */
export interface InsertFlare {
    page: PageId;
    center: [number, number];
    /**
     * Where the row of rings ends.
     */
    end: [number, number];
    /**
     * Of the centre; 12.
     */
    radius?: number;
    /**
     * The halo\'s radius over the centre\'s; 3.
     */
    halo?: number;
    /**
     * At most 200; 15.
     */
    rays?: number;
    /**
     * The longest; 90.
     */
    rayLength?: number;
    /**
     * At most 50; 10.
     */
    rings?: number;
    /**
     * The largest; 18.
     */
    ringRadius?: number;
}

/**
 * The payload of `insertMedia`: a movie or a sound on a page, its poster the
 * picture the frame shows. One that is larger than the page is fitted to it.
 */
export interface InsertMedia {
    pageId: PageId;
    media: MediaItem;
    /**
     * The poster, a picture file; absent: a grey one.
     */
    poster?: Uint8Array;
    /**
     * `[width, height]`; absent: half an inch for a sound, 480 × 270 pt for a
     * movie.
     */
    size?: [number, number];
    /**
     * Its centre on the page; absent: the page\'s.
     */
    center?: [number, number];
}

/**
 * The payload of `insertPlaceholder`: a placeholder on a layout or a slide
 * master, with the prompt PowerPoint gives one.
 */
export interface InsertPlaceholder {
    layout: string;
    /**
     * What it holds, as PowerPoint names it: `title`, `body`, `pic`,
     * `chart`, `tbl`, `media`, `dt` (the date), `ftr` or `sldNum`.
     */
    role: string;
    /**
     * Where on the page (`[top, left, bottom, right]`); absent: where
     * PowerPoint puts one.
     */
    bounds?: [number, number, number, number];
}

/**
 * The payload of `insertPolarGrid`: one path for every ring and spoke.
 */
export interface InsertPolarGrid {
    page: PageId;
    center: [number, number];
    radius: number;
    /**
     * At most 200; 3.
     */
    rings?: number;
    /**
     * At most 200; 6.
     */
    spokes?: number;
}

/**
 * The payload of `insertPolygon`: a live polygon or star whose outer points
 * lie on the ellipse in `bounds` (`[top, left, bottom, right]`), the first
 * at the top. It keeps its sides and inset.
 */
export interface InsertPolygon {
    pageId: PageId;
    bounds: [number, number, number, number];
    sides: number;
    /**
     * How far in a star\'s inner points lie, in percent; 0 is no star.
     */
    starInset?: number;
}

/**
 * The payload of `insertRectGrid`: one path for every line, its border with
 * them.
 */
export interface InsertRectGrid {
    page: PageId;
    /**
     * `[top, left, bottom, right]`.
     */
    bounds: [number, number, number, number];
    /**
     * Cells down, at most 200; 4.
     */
    rows?: number;
    /**
     * Cells across, at most 200; 4.
     */
    columns?: number;
}

/**
 * The payload of `insertSlide`: a page on a layout, with the layout\'s
 * placeholders ready to fill (its date, footer and slide number left out).
 */
export interface InsertSlide {
    /**
     * The slide it follows; absent: the last.
     */
    afterPageId?: PageId;
    /**
     * The layout, a master spread; absent: that of the slide it follows.
     */
    layout?: string;
}

/**
 * The payload of `insertSpiral`.
 */
export interface InsertSpiral {
    page: PageId;
    center: [number, number];
    /**
     * Where it starts.
     */
    radius: number;
    /**
     * How wide it is after a turn, as a part of before; 0.8.
     */
    decay?: number;
    /**
     * 3, at most 50.
     */
    turns?: number;
    /**
     * Curves in one turn, 2 to 64; 8.
     */
    segments?: number;
}

/**
 * The payload of `joinPathsAlong`: what a scrub over open paths joins: a
 * path\'s two ends, the gap between two paths, or two paths trimmed where they
 * cross.
 */
export interface JoinPathsAlong {
    page: PageId;
    line: [number, number][];
    /**
     * How far from the line an end may be; absent: 4.
     */
    tolerance?: number;
    /**
     * What is joined; none: every open path the scrub passes over.
     */
    items?: ElementId[];
}

/**
 * The payload of `liquifyPaths`: one drag of the Liquify brush.
 */
export interface LiquifyPaths {
    page: PageId;
    kind: LiquifyKind;
    /**
     * Where the brush went; the same point again is the brush resting there.
     */
    line: [number, number][];
    /**
     * How strong it was at each point, 0 to 1, in place of the intensity.
     */
    strengths?: number[];
    /**
     * What is brushed; none: every path of the page under it.
     */
    items?: ElementId[];
    settings?: LiquifySettings;
}

/**
 * The payload of `makeAlternates`: the items as one field\'s alternates, the
 * first of them shown.
 */
export interface MakeAlternates {
    items: ElementId[];
    field: string;
}

/**
 * The payload of `makeBlend`.
 */
export interface MakeBlend {
    /**
     * Two shapes, or two groups with the same number of shapes.
     */
    items: ElementId[];
    /**
     * A path the steps follow; the straight line between the two when absent.
     */
    spine?: ElementId;
    settings?: BlendSettings;
    /**
     * How the recipe is listed.
     */
    name?: string;
}

/**
 * The payload of `makeEnvelope`: one of `warp`, `mesh` and `topObject`, a warp
 * with its defaults when none is given.
 */
export interface MakeEnvelope {
    /**
     * The rectangles, ovals, paths and text frames to bend; a group takes no
     * envelope.
     */
    items: ElementId[];
    /**
     * Bend each in one of the styles of Effect › Warp.
     */
    warp?: WarpSettings;
    /**
     * Lay a flat mesh over each, to be bent at its points.
     */
    mesh?: EnvelopeMesh;
    /**
     * Bend the others into the outline of the frontmost of `items`, which
     * goes.
     */
    topObject?: boolean;
}

/**
 * The payload of `makeLivePaint`.
 */
export interface MakeLivePaint {
    /**
     * Two or more paths; their overlaps are the regions.
     */
    items: ElementId[];
    settings?: LivePaintSettings;
    /**
     * How the recipe is listed.
     */
    name?: string;
}

/**
 * The payload of `makePattern`.
 */
export interface MakePattern {
    items: ElementId[];
    settings?: PatternSettings;
    /**
     * How the recipe is listed.
     */
    name?: string;
}

/**
 * The payload of `makeRepeat`.
 */
export interface MakeRepeat {
    items: ElementId[];
    settings?: RepeatSettings;
    /**
     * How the recipe is listed.
     */
    name?: string;
}

/**
 * The payload of `mergeCells`: the cell at `row`, `col` spans `rows` by
 * `columns`.
 */
export interface MergeCells {
    tableId: string;
    row: number;
    col: number;
    rows: number;
    columns: number;
    keep?: MergedText;
}

/**
 * The payload of `mergeGraphicStyles`: the look of several styles over each
 * other, as a new one.
 */
export interface MergeGraphicStyles {
    /**
     * The first is the lowest.
     */
    styles: string[];
    name?: string;
}

/**
 * The payload of `moveOnPerspective`. Each item goes along the plane it is on,
 * as far as the plane is from `from` to `to`; one on no plane stays.
 */
export interface MoveOnPerspective {
    items: ElementId[];
    /**
     * On the page.
     */
    from: [number, number];
    to: [number, number];
}

/**
 * The payload of `moveSwatchesToGroup`: a swatch belongs to one group, so
 * the others give up the ones named. With neither `group` nor `new_group`
 * they are in none.
 */
export interface MoveSwatchesToGroup {
    swatches: string[];
    /**
     * The group that takes them.
     */
    group?: string;
    /**
     * The name of a group made for them.
     */
    newGroup?: string;
}

/**
 * The payload of `nameArtboard`: the name a person reads; none takes it
 * away.
 */
export interface NameArtboard {
    page: PageId;
    name?: string | undefined;
}

/**
 * The payload of `orderArtboard`: its place in the order the artboards are
 * counted and exported in: after `after`, or first. No artboard moves on the
 * canvas.
 */
export interface OrderArtboard {
    page: PageId;
    after?: PageId | undefined;
}

/**
 * The payload of `paintLivePaint`. Each region is a filled shape among the
 * paths, and each edge an open stroked path over them.
 */
export interface PaintLivePaint {
    /**
     * The id of the group, as the lookup `recipes` answers it.
     */
    recipe: string;
    /**
     * Regions, by the ids the lookup `livePaint` answers.
     */
    faces?: string[];
    /**
     * Edges, by the ids the lookup `livePaint` answers.
     */
    edges?: string[];
    /**
     * The page `point` is on; the first path\'s when absent.
     */
    page?: PageId;
    /**
     * A place that names one more region or edge.
     */
    point?: [number, number];
    /**
     * What `point` names; a region.
     */
    part?: LivePaintPart;
    /**
     * The swatch of the regions; Black. `Swatch/None` for no fill.
     */
    fill?: string;
    /**
     * The swatch of the edges; Black.
     */
    stroke?: string;
    /**
     * The weight of the edges, in points; 1.
     */
    weight?: number;
    /**
     * Take the paint off instead.
     */
    clear?: boolean;
}

/**
 * The payload of `paintStroke`: what a brush paints along a line.
 */
export interface PaintStroke {
    page: PageId;
    /**
     * The line, on the page.
     */
    anchors: PathAnchorSpec[];
    /**
     * How hard the pen was held at each anchor, 0 to 1; a half where none is
     * given.
     */
    pressures?: number[];
    nib?: StrokeNib;
    /**
     * Keep the line, with the widths as its width profile, instead of the
     * painted shape.
     */
    live?: boolean;
    /**
     * The swatch it is painted with; the document\'s fill for new objects, or
     * black.
     */
    fill?: string;
    /**
     * Join the shape to the first of these that has the same fill.
     */
    uniteWith?: ElementId[];
}

/**
 * The payload of `puppetWarp`: paths bent as one piece of rubber.
 */
export interface PuppetWarp {
    items: ElementId[];
    pins: PuppetPin[];
    /**
     * Pins spread over the artwork that hold it; 0.
     */
    autoPins?: number;
    mode?: PuppetMode;
    density?: PuppetDensity;
    /**
     * The outlines the pins were put on, when an earlier warp has bent the
     * paths since.
     */
    rest?: PuppetOutline[];
}

/**
 * The payload of `putObjectsOnPath`.
 */
export interface PutObjectsOnPath {
    items: ElementId[];
    path: ElementId;
    settings?: OnPathSettings;
    /**
     * How the recipe is listed.
     */
    name?: string;
}

/**
 * The payload of `putOnPerspective`.
 */
export interface PutOnPerspective {
    /**
     * Paths, each on a page with a perspective grid.
     */
    items: ElementId[];
    /**
     * The grid\'s active plane when absent.
     */
    plane?: PerspectivePlane;
    /**
     * The point of the artwork that is seen at `to`, on the page; the middle
     * of each item.
     */
    from?: [number, number];
    /**
     * `from` when absent.
     */
    to?: [number, number];
}

/**
 * The payload of `recolorArtwork`.
 */
export interface RecolorArtwork {
    items: ElementId[];
    settings?: RecolorSettings;
}

/**
 * The payload of `redefineGraphicStyle`: a style takes another look, and so
 * does everything that follows it.
 */
export interface RedefineGraphicStyle {
    style: string;
    /**
     * The item whose look it takes.
     */
    from?: ElementId;
    /**
     * Instead of an item, a look as `graphicStyles` answers it.
     */
    look?: GraphicLook;
}

/**
 * The payload of `redefineStyle`: a paragraph style takes the formatting of
 * the text at an address.
 */
export interface RedefineStyle {
    /**
     * The text\'s address, a `storyRange:`.
     */
    text: string;
    /**
     * The paragraph style\'s address; absent: the text\'s own.
     */
    style?: string;
}

/**
 * The payload of `releaseRecipe`.
 */
export interface ReleaseRecipe {
    /**
     * The id of the recipe, as the lookup `recipes` answers it.
     */
    recipe: string;
    /**
     * Keep what the recipe made, as items of their own. Otherwise it goes, and
     * only what it was made from stays.
     */
    keepArtwork?: boolean;
}

/**
 * The payload of `renameGraphicStyle`.
 */
export interface RenameGraphicStyle {
    style: string;
    name: string;
}

/**
 * The payload of `replaceItem`: the item of `snippet` (a copy, as
 * `pasteElements` takes one) where the snippet has it, on the page of `item`
 * and in its place in the stack; `item` goes.
 */
export interface ReplaceItem {
    item: ElementId;
    snippet: string;
}

/**
 * The payload of `replaceMaster`: every page and master that uses `master`
 * takes `with` (none: no master).
 */
export interface ReplaceMaster {
    master: string;
    with?: string;
    /**
     * Remove `master` afterwards.
     */
    delete?: boolean;
}

/**
 * The payload of `replaceSymbol`.
 */
export interface ReplaceSymbol {
    /**
     * Instances.
     */
    items: ElementId[];
    /**
     * The symbol they show from now on; the one each has.
     */
    symbol?: string;
    /**
     * Show it at its own size and angle.
     */
    resetTransform?: boolean;
}

/**
 * The payload of `replaceWithPicture`: artwork gives way to a picture of it.
 */
export interface ReplaceWithPicture {
    page: PageId;
    items: ElementId[];
    /**
     * What the picture shows, `[top, left, bottom, right]`.
     */
    bounds: [number, number, number, number];
    /**
     * A data: address.
     */
    uri: string;
    /**
     * Leave the artwork in place under the picture.
     */
    keep?: boolean;
}

/**
 * The payload of `reshapePath`: a path pulled at a point, the anchors around
 * following less the further along the path they are.
 */
export interface ReshapePath {
    item: ElementId;
    /**
     * On an anchor or a segment of the path, on its page.
     */
    point: [number, number];
    to: [number, number];
    /**
     * How far along the path the pull reaches; absent: 72.
     */
    radius?: number;
    /**
     * How far from the path `point` may be; absent: 2.
     */
    tolerance?: number;
}

/**
 * The payload of `resizeArtboard`: an artboard at `rect` on the canvas
 * (`[x, y, width, height]`); its items stay where they are.
 */
export interface ResizeArtboard {
    page: PageId;
    rect: [number, number, number, number];
}

/**
 * The payload of `resizeItems`: each item\'s own box made `width` × `height`
 * with the point `anchor` of it kept; a side left out keeps its size. A
 * group, which has no box of its own, is scaled.
 */
export interface ResizeItems {
    items: ElementId[];
    width?: number;
    height?: number;
    /**
     * The centre when absent.
     */
    anchor?: BoxAnchor;
}

/**
 * The payload of `saveBrush`.
 */
export interface SaveBrush {
    /**
     * The artwork; its box becomes the box of the brush.
     */
    from: ElementId;
    /**
     * Any but bristle, which has no artwork.
     */
    type?: BrushType;
    /**
     * One made of the type and a number.
     */
    name?: string;
}

/**
 * The payload of `saveGraphicStyle`: of an item, or of a look.
 */
export interface SaveGraphicStyle {
    /**
     * The item whose look it becomes.
     */
    from?: ElementId;
    /**
     * Instead of an item, a look as `graphicStyles` answers it.
     */
    look?: GraphicLook;
    name?: string;
    /**
     * What follows the new style.
     */
    items?: ElementId[];
}

/**
 * The payload of `savePatternSwatch`.
 */
export interface SavePatternSwatch {
    /**
     * The id of the pattern, as the lookup `recipes` answers it.
     */
    recipe: string;
    /**
     * Settings to save the swatch with; they become the pattern\'s.
     */
    settings?: PatternSettings;
    /**
     * The swatch\'s; the pattern\'s when absent.
     */
    name?: string;
    /**
     * Take the pattern away: the swatch and what the pattern was made from
     * stay.
     */
    release?: boolean;
}

/**
 * The payload of `setAppearance`: what is not given stays.
 */
export interface SetAppearance {
    items: ElementId[];
    /**
     * Every fill, the lowest first; the last is the item\'s own.
     */
    fills?: FillPaint[];
    /**
     * Every stroke, the lowest first, all of them over the fills.
     */
    strokes?: StrokePaint[];
}

/**
 * The payload of `setPageSetup`: a page\'s size, margins and columns, and the
 * frame its text flows in with them (one that fills the margins, or whose
 * story makes pages as it grows). What is absent stays.
 */
export interface SetPageSetup {
    page: PageId;
    /**
     * `[width, height]`.
     */
    size?: [number, number];
    /**
     * `[top, left, bottom, right]`.
     */
    margins?: [number, number, number, number];
    columns?: number;
    /**
     * Between the columns.
     */
    gutter?: number;
}

/**
 * The payload of `setPerspectiveGrid`. The grid is a setting of the view: it
 * is saved with the document and no step of the history.
 */
export interface SetPerspectiveGrid {
    /**
     * A page that has none gets the grid of two vanishing points.
     */
    page: PageId;
    /**
     * Start again from the grid of 1, 2 or 3 vanishing points.
     */
    kind?: number;
    visible?: boolean;
    /**
     * Whether its points stay where they are when the tool drags them.
     */
    locked?: boolean;
    /**
     * The plane new artwork is put on.
     */
    activePlane?: PerspectivePlane;
    /**
     * The point to move to `to`.
     */
    handle?: PerspectiveHandle;
    /**
     * On the page.
     */
    to?: [number, number];
}

/**
 * The payload of `setPlaceholderStyle`: properties of a layout
 * placeholder\'s text, and of the text of every slide placeholder made from
 * it that still looks like it.
 */
export interface SetPlaceholderStyle {
    /**
     * Any page item of the placeholder on its layout.
     */
    item: ElementId;
    writes: TextWrite[];
}

/**
 * The payload of `setSectionHeaders`: which headers and footers the pages of
 * a section show, as Word\'s three switches say it. A section is a story that
 * makes pages as it grows; what is absent stays.
 */
export interface SetSectionHeaders {
    storyId: string;
    /**
     * The section\'s first page has headers and footers of its own.
     */
    differentFirstPage?: boolean;
    /**
     * Even pages have headers and footers of their own, in every section of
     * the document.
     */
    differentOddEven?: boolean;
    /**
     * The section shows the headers and footers of the one before it.
     */
    linkToPrevious?: boolean;
}

/**
 * The payload of `setSlideLayout`: the slides take `layout`. A placeholder
 * that fills one of its goes where that one is, the ones they lack are added
 * empty, and everything else stays.
 */
export interface SetSlideLayout {
    slides: PageId[];
    layout: string;
}

/**
 * The payload of `setSlideSection`: a section named `name` starts at the
 * slide, and the slides after it belong to it until the next one starts.
 */
export interface SetSlideSection {
    slide: PageId;
    /**
     * Absent: no section starts there, and its slides join the one before.
     */
    name?: string;
}

/**
 * The payload of `setSmartArtText`: one point\'s text in every shape of its
 * diagram that shows it, in the format it has there. A line is a paragraph.
 */
export interface SetSmartArtText {
    /**
     * The diagram\'s group, or any item in it.
     */
    item: ElementId;
    /**
     * The point\'s id in the diagram.
     */
    point: string;
    text: string;
}

/**
 * The payload of `setTemplateField`: an item\'s template policy, its name
 * and (a text or picture field) the XML tag that carries the field through
 * IDML, written together.
 */
export interface SetTemplateField {
    item: ElementId;
    /**
     * None takes the item\'s policy and its field\'s tag away.
     */
    policy?: ItemPolicy;
}

/**
 * The payload of `setTraceLive`.
 */
export interface SetTraceLive {
    /**
     * The frame of a traced picture, or artwork traced from it.
     */
    item: ElementId;
    live: boolean;
}

/**
 * The payload of `spraySymbol`: instances of a symbol along a line.
 */
export interface SpraySymbol {
    page: PageId;
    symbol: string;
    /**
     * Where the brush went; the same point again is the brush resting there.
     */
    line: [number, number][];
    settings?: SpraySettings;
}

/**
 * The payload of `traceImage`: a placed picture becomes paths on top of it. For
 * a picture traced before, or artwork traced from one, the new paths take the
 * place of the old.
 */
export interface TraceImage {
    /**
     * The frame of the picture, or artwork traced from it.
     */
    item: ElementId;
    settings?: TraceSettings;
    /**
     * Whether a surface that watches the document traces it again when the
     * picture changes.
     */
    live?: boolean;
    /**
     * Leave the artwork of an earlier trace as it is.
     */
    copy?: boolean;
    /**
     * Replace artwork that was edited by hand.
     */
    replaceEdited?: boolean;
    /**
     * What was found already; the engine traces the picture itself without.
     */
    traced?: TracedPicture;
}

/**
 * The payload of `transformItems`.
 */
export interface TransformItems {
    items: ElementId[];
    change: ItemChange;
    /**
     * The reference point; the top left of the box when absent.
     */
    about?: ReferencePoint;
    /**
     * Each item about its own point; otherwise all of them as one, about a
     * point of the box around them.
     */
    each?: boolean;
    /**
     * With `each`: every item takes its own part of `scale`, `rotate` and
     * `translate`, drawn between nothing and the whole from this seed. One
     * seed gives one result.
     */
    random?: number;
}

/**
 * The payload of `updateRecipe`: the settings of the recipe\'s own kind, and
 * none of another.
 */
export interface UpdateRecipe {
    /**
     * The id of the recipe, as the lookup `recipes` answers it.
     */
    recipe: string;
    repeat?: RepeatSettings;
    pattern?: PatternSettings;
    blend?: BlendSettings;
    onPath?: OnPathSettings;
    livePaint?: LivePaintSettings;
    /**
     * Answers to the questions of a live paint group.
     */
    answers?: RecipeAnswer[];
    /**
     * The path a blend follows, or the one objects stand on, in place of the
     * present one.
     */
    path?: ElementId;
    /**
     * Settings, by name, that go back to what they are when not set. `path`
     * puts a blend back on the straight line.
     */
    unset?: string[];
    name?: string;
    /**
     * Keep the settings and the name, and leave the artwork as it is until the
     * next update.
     */
    settingsOnly?: boolean;
}

/**
 * The payload of `updateRecipes`: with neither list, every recipe of the
 * document.
 */
export interface UpdateRecipes {
    /**
     * Recipes by id, as the lookup `recipes` answers them.
     */
    recipes?: string[];
    /**
     * Items: every recipe made from one of them.
     */
    of?: ElementId[];
}

/**
 * The perspective grid of a page.
 */
export interface PerspectiveFacts {
    page: PageId;
    /**
     * How many vanishing points it has.
     */
    kind: number;
    visible: boolean;
    locked: boolean;
    activePlane: PerspectivePlane;
    /**
     * The horizon, past the page and every vanishing point on it.
     */
    horizon: [[number, number], [number, number]];
    /**
     * The side of a cell where the planes meet.
     */
    cell: number;
    planes: PerspectivePlaneAt[];
    handles: PerspectiveHandleAt[];
}

/**
 * The point a transform keeps in place.
 */
export type ReferencePoint = BoxAnchor | [number, number] | OwnAnchor;

/**
 * The point of an object that stands on the path.
 */
export type PathPivot = "center" | "top" | "bottom" | "left" | "right" | "topLeft" | "topRight" | "bottomLeft" | "bottomRight";

/**
 * The report of one import or export.
 */
export interface SvgReport {
    /**
     * Import: the page items the plan creates (groups included).
     * Export: the elements written.
     */
    items: number;
    /**
     * The losses, one row per code, in the order they first happened
     * (a `LossReport`\'s `losses`).
     */
    losses: LossEntry[];
}

/**
 * The segment the query landed on.
 */
export interface SnapSegmentHit {
    element: ElementId;
    /**
     * Flat index of the segment\'s start / end anchor. Absent for an
     * outline the element does not store as anchors (a box-drawn
     * frame, an oval).
     */
    segStart?: number | null;
    segEnd?: number | null;
    t: number;
}

/**
 * The session\'s role and the host\'s overrides. The default is an editor
 * with no overrides: the engine as it always behaved.
 */
export interface SessionPolicy {
    role: Role;
    overrides?: [Permission, Override][];
}

/**
 * The settings a paragraph\'s lines were composed with.
 */
export interface ParagraphComposition {
    paragraph: number;
    /**
     * `paragraph`, `singleLine` or `wordFirstFit`.
     */
    composer: string;
    /**
     * IDML\'s `Justification` (`LeftAlign`, `LeftJustified`, …).
     */
    justification: string;
    hyphenation: boolean;
    hyphenationZone: number | null;
    hyphenateAfterFirst: number;
    hyphenateBeforeLast: number;
    hyphenateWordsLongerThan: number;
    hyphenateCapitalizedWords: boolean;
    hyphenateLastWord: boolean;
    /**
     * Hyphens in a row; 0 for no limit.
     */
    hyphenateLadderLimit: number;
    /**
     * The dictionary\'s language; none when the paragraph is not
     * hyphenated by one (`[No Language]` or one without patterns).
     */
    language: string | null;
    /**
     * Minimum, desired and maximum word spacing, %.
     */
    wordSpacing: [number, number, number];
    /**
     * Minimum, desired and maximum letter spacing, %.
     */
    letterSpacing: [number, number, number];
    /**
     * Minimum, desired and maximum glyph scaling, %.
     */
    glyphScaling: [number, number, number];
    /**
     * The baseline grid alignment (`None`, `AlignBaseline`, …).
     */
    gridAlignment: string;
}

/**
 * The settings of a blend; one left out stays as it is, and in a new blend
 * takes the value named here.
 */
export interface BlendSettings {
    /**
     * Steps.
     */
    spacing?: StepSpacing;
    /**
     * How many steps, at most 200; 3.
     */
    steps?: number;
    /**
     * From one step to the next; 24.
     */
    distancePt?: number;
    /**
     * Page.
     */
    orientation?: StepOrientation;
    /**
     * Linear.
     */
    easing?: RecipeEasing;
    /**
     * 0 to 1; 1.
     */
    easingStrength?: number;
    /**
     * For the colours; as `easing` when not set.
     */
    colorEasing?: RecipeEasing;
    /**
     * 0 to 1; 1.
     */
    colorEasingStrength?: number;
    /**
     * Run the steps along the spine from its other end.
     */
    reverseSpine?: boolean;
    /**
     * Stack the steps the other way.
     */
    reverseFrontToBack?: boolean;
    /**
     * Leave out the steps that would leave the page; true.
     */
    fitToArtboard?: boolean;
}

/**
 * The settings of a brush.
 */
export interface BrushSettings {
    /**
     * Size across the path, percent of the stroke weight.
     */
    scalePct?: number;
    /**
     * Between copies, percent of a copy; between tiles, percent of a tile.
     */
    spacingPct?: number;
    /**
     * How far copies leave the path, percent of the stroke weight.
     */
    scatterPct?: number;
    /**
     * Turn of the copies, in degrees.
     */
    rotateDeg?: number;
    /**
     * How far that turn varies, up to 180.
     */
    rotateVariationDeg?: number;
    /**
     * The smallest copies, percent of the size.
     */
    sizeMinPct?: number;
    /**
     * End to start.
     */
    flipAlong?: boolean;
    /**
     * Left to right.
     */
    flipAcross?: boolean;
    /**
     * A tile\'s length over its height.
     */
    tileAspect?: number;
    /**
     * How many bristles, up to 200.
     */
    bristles?: number;
    /**
     * Of one bristle, percent of the stroke weight.
     */
    bristleThicknessPct?: number;
    /**
     * Another number, another arrangement.
     */
    seed?: number;
}

/**
 * The settings of a live paint group.
 */
export interface LivePaintSettings {
    /**
     * A gap between the paths no wider than this counts as closed, in points;
     * 0.
     */
    gapSize?: number;
}

/**
 * The settings of a pattern; one left out stays as it is, and in a new pattern
 * takes the value named here.
 */
export interface PatternSettings {
    /**
     * Grid.
     */
    layout?: PatternLayout;
    /**
     * A tile\'s width and height; the size of the original when not set.
     */
    tile?: [number, number];
    /**
     * Between columns and between rows, in points; 6 and 6.
     */
    spacing?: [number, number];
    /**
     * 3.
     */
    columns?: number;
    /**
     * 3.
     */
    rows?: number;
    /**
     * How far every other row of bricks moves, in tiles; 0.5.
     */
    offset?: number;
    /**
     * The opacity of the copies, in percent of the original\'s; 100.
     */
    dim?: number;
    overlap?: TileOverlap;
    /**
     * Leave out the tiles that would leave the page; true.
     */
    fitToArtboard?: boolean;
}

/**
 * The settings of a repeat; one left out stays as it is, and in a new repeat
 * takes the value named here.
 */
export interface RepeatSettings {
    /**
     * Radial.
     */
    kind?: RepeatKind;
    /**
     * How many there are with the original, round a circle; 6.
     */
    count?: number;
    /**
     * The circle\'s radius; 120.
     */
    radiusPt?: number;
    /**
     * Where on the circle the original stands; -90, the top.
     */
    startDeg?: number;
    /**
     * How much of the circle they fill; 360.
     */
    sweepDeg?: number;
    /**
     * Turn the copies with the circle; true.
     */
    rotateInstances?: boolean;
    /**
     * 3.
     */
    columns?: number;
    /**
     * 3.
     */
    rows?: number;
    /**
     * Between columns and between rows, in points; 12 and 12.
     */
    spacing?: [number, number];
    /**
     * Mirror every other column.
     */
    flipColumns?: boolean;
    /**
     * Mirror every other row.
     */
    flipRows?: boolean;
    /**
     * The direction of the mirror line; 90, upright.
     */
    angleDeg?: number;
    /**
     * From the middle of the original to the mirror line; to its edge when not
     * set.
     */
    offsetPt?: number;
    /**
     * Clip the copies to `clip_rect`.
     */
    clip?: boolean;
    /**
     * On the page, `[top, left, bottom, right]`; the page when not set.
     */
    clipRect?: [number, number, number, number];
    /**
     * Leave out the copies that would leave the page; true.
     */
    fitToArtboard?: boolean;
}

/**
 * The settings of objects on a path; one left out stays as it is, and at first
 * takes the value named here.
 */
export interface OnPathSettings {
    /**
     * Count.
     */
    distribute?: PathDistribution;
    /**
     * 48.
     */
    spacingPt?: number;
    /**
     * From the path\'s start; 0.
     */
    startOffsetPt?: number;
    /**
     * Turn the objects with the path; true.
     */
    alignToPath?: boolean;
    /**
     * Center.
     */
    pivot?: PathPivot;
    /**
     * Last object first.
     */
    reverseOrder?: boolean;
    /**
     * The objects by number, from 0, in the order they stand; those not named
     * follow.
     */
    order?: number[];
    /**
     * Leave the objects that would leave the page where they are; true.
     */
    fitToArtboard?: boolean;
}

/**
 * The story\'s text past its last frame.
 */
export interface OversetEvidence {
    /**
     * The first character not placed (story character offset).
     */
    from: number;
    /**
     * How many characters are not placed.
     */
    characters: number;
}

/**
 * The text the explanation is about.
 */
export interface TextFacts {
    storyId: string;
    /**
     * The character the facts describe (character offset in the story,
     * as `storyRange` counts).
     */
    offset: number;
    /**
     * The paragraph it stands in (0-based).
     */
    paragraph: number;
    paragraphStyle: StyleChain;
    /**
     * None for `[No character style]`.
     */
    characterStyle: StyleChain | null;
    /**
     * Character properties, then paragraph properties.
     */
    properties: PropertyFact[];
    /**
     * How many of `properties` are local overrides.
     */
    overrides: number;
    /**
     * The range holds more than one run or paragraph: the facts are its
     * first character\'s.
     */
    mixed: boolean;
    /**
     * The conditions applied to the text, with whether each shows.
     */
    conditions: ConditionFact[];
    /**
     * v91 (engine ADR 1389) — for a mixed range, the facts of each run it
     * covers, in story order (at most [`MAX_RUNS`]). Absent otherwise.
     */
    runs?: RunFacts[];
    /**
     * The range covers more runs than `runs` lists.
     */
    runsTruncated?: boolean;
}

/**
 * Track J — wire-shape mirror of `paged_model::PathAnchor`. The
 * parse-side type doesn\'t carry `Deserialize`/`PartialEq`/`Tsify`,
 * and the mutate API needs all three so this Op crosses the wasm
 * boundary. The field shapes match exactly: `anchor` is the
 * on-curve point, `left` / `right` are the incoming / outgoing
 * Bezier handles, all in the page item\'s inner coordinate system.
 */
export interface PathAnchorSpec {
    anchor: [number, number];
    left: [number, number];
    right: [number, number];
}

/**
 * Track M — wire-shape mirror of `paged_model::Layer`. Surfaces
 * everything the Layers panel needs without leaking parse-side
 * fields the wasm boundary doesn\'t understand.
 *
 * `z` is the layer\'s zero-based index in `designmap.layers`, and
 * **`z == 0` is the BACKMOST layer** — the first declared, painted
 * first. The topmost layer has the HIGHEST z.
 *
 * This comment previously said \"top-first … designmap[0] = topmost\",
 * which is the inversion `paged_scene::layer` records as a real bug
 * (its module doc: \"Cycle 2\'s Q-10 commit had this inverted\"), fixed
 * in the renderer and asserted by its own test. The wire comment kept
 * the wrong version, so a panel author sorting by `z` would have
 * stacked the list upside down. See `paged_scene::layer` for the
 * authority.
 */
export interface LayerSummary {
    selfId: string;
    name: string | null;
    visible: boolean;
    locked: boolean;
    printable: boolean;
    z: number;
    /**
     * v60 — `Self` of the enclosing `<Layer>` when this layer is nested
     * inside a layer GROUP (folder) in InDesign\'s Layers panel; `None`
     * for a top-level layer, which is the overwhelmingly common case.
     *
     * Mirrors [`paged_model::Layer::parent_id`], which the model has
     * carried all along — the summary simply dropped it, so every
     * consumer of this wire type saw a FLAT layer list and a Layers
     * panel could not render a tree. Added when ADR 023\'s shared-panel
     * work hit exactly that wall.
     *
     * Note the renderer already resolves visibility and lock THROUGH
     * ancestors (a visible child inside a hidden parent group is
     * hidden), so `visible`/`locked` here are the layer\'s OWN flags,
     * not the resolved ones. A panel showing effective state must walk
     * the chain itself.
     */
    parentId?: string | null;
}

/**
 * Tsify-exposed snapshot of the SAB layout. The TS-side worker glue
 * reads this once at startup and asserts its own hardcoded mirror
 * matches; any drift triggers a `protocolMismatch` warning identical
 * to the `PROTOCOL_VERSION` reconciliation. Keeping the layout in
 * Rust lets a single edit drive both sides — TS sees the new value
 * the next time wasm rebuilds.
 */
export interface GestureSabLayout {
    bytes: number;
    offsetHandleLo: number;
    offsetHandleHi: number;
    offsetDx: number;
    offsetDy: number;
    offsetModifiers: number;
    offsetSeq: number;
    offsetGenLo: number;
    offsetGenHi: number;
    modifierShift: number;
    modifierAlt: number;
    modifierDisableSnap: number;
}

/**
 * Tsify-exposed snapshot of the camera SAB layout. The TS-side
 * `CameraBuffer` reads this once at startup via `cameraSabLayout()`
 * and asserts its own hardcoded `OFFSET_*` constants match — any
 * drift triggers a `protocolMismatch` warning on the canvas.
 */
export interface CameraSabLayout {
    bytes: number;
    offsetScale: number;
    offsetTx: number;
    offsetTy: number;
    /**
     * v77 — additive; a reader that predates it never reads the slot.
     */
    offsetRotation?: number;
    offsetGenLo: number;
    offsetGenHi: number;
}

/**
 * Typed `LoadDocument` failure. Each variant maps to a specific UI
 * recovery in the main thread (corrupted file → \"try another file\";
 * missing font → \"install or substitute\"; etc.).
 */
export type LoadError = { kind: "parse"; message: string } | { kind: "scene"; message: string } | { kind: "build"; message: string };

/**
 * Typed payload for a `SetProperty` Op. Each variant carries a value
 * of a specific kind; the apply layer\'s `TypeMismatch` error fires if
 * the variant doesn\'t match what the path expects.
 */
export type Value = { type: "bounds"; value: [number, number, number, number] } | { type: "colorRef"; value: string | null } | { type: "length"; value: number | null } | { type: "transform"; value: [number, number, number, number, number, number] | null } | { type: "pathPoint"; value: { address: PathPointAddress; position: [number, number] } } | { type: "pathPointInsert"; value: { index: number; anchor: PathAnchorSpec; prevSubpathStarts?: number[] | null } } | { type: "pathPointRemove"; value: { index: number; prevSubpathStarts?: number[] | null } } | { type: "pathPointCurveType"; value: { index: number; smooth: boolean; prev?: PathAnchorSpec | null } } | { type: "pluginMetadata"; value: { key: string; value: string | null; caller?: string | null; prev?: string | null | null } } | { type: "bool"; value: boolean } | { type: "text"; value: string } | { type: "framePath"; value: { anchors: PathAnchorSpec[]; subpathStarts: number[]; subpathOpen?: boolean[] | null } } | { type: "pathOpenAt"; value: { index: number; prevAnchors?: PathAnchorSpec[] | null; prevSubpathStarts?: number[] | null; prevSubpathOpen?: boolean[] | null } } | { type: "outlineStroke"; value: { width: number; cap: string; join: string; miterLimit: number; prevAnchors?: PathAnchorSpec[] | null; prevSubpathStarts?: number[] | null; prevSubpathOpen?: boolean[] | null } } | { type: "outlineStrokeVariable"; value: { widths: number[]; cap: string; join: string; miterLimit: number; prevAnchors?: PathAnchorSpec[] | null; prevSubpathStarts?: number[] | null; prevSubpathOpen?: boolean[] | null } } | { type: "offsetPath"; value: { delta: number; join: string; miterLimit: number; side?: string | null; prevAnchors?: PathAnchorSpec[] | null; prevSubpathStarts?: number[] | null; prevSubpathOpen?: boolean[] | null } } | { type: "simplifyPath"; value: { tolerance: number; cornerAngle?: number; prevAnchors?: PathAnchorSpec[] | null; prevSubpathStarts?: number[] | null; prevSubpathOpen?: boolean[] | null } } | { type: "closePath"; value: { subpath?: number | null; prevAnchors?: PathAnchorSpec[] | null; prevSubpathStarts?: number[] | null; prevSubpathOpen?: boolean[] | null } } | { type: "gradientFeather"; value: GradientFeatherSpec | null } | { type: "effectStack"; value: { entries: EffectEntrySpec[]; prev?: string | null } } | { type: "fillMesh"; value: MeshFillSpec | null } | { type: "appearance"; value: { layers: PaintLayerSpec[]; prev?: string | null } } | { type: "appearanceLayer"; value: { index: number; layer: PaintLayerSpec } } | { type: "paragraphRule"; value: ParagraphRuleSpec | null } | { type: "tabStops"; value: TabStopSpec[] } | { type: "lengths"; value: number[] } | { type: "number"; value: number } | { type: "enum"; value: string } | { type: "ref"; value: string } | { type: "gradientStops"; value: GradientStopSpec[] } | { type: "swatchColor"; value: SwatchColorSpec } | { type: "imageAdjustments"; value: RasterOp[] } | { type: "media"; value: MediaItem | null };

/**
 * Typed property path for `SetProperty` Ops. A closed enum (rather
 * than free-form `Vec<String>`) preserves Rust\'s exhaustiveness
 * guarantee inside `apply`/`invert`, and the `serde` rename lets the
 * wire format read like the dotted path the briefing illustrates
 * (`\"fill.color\"`) — so JS callers don\'t need to learn the Rust
 * enum shape.
 */
export type PropertyPath = "frameBounds" | "frameFillColor" | "frameStrokeColor" | "frameStrokeWeight" | "frameOpacity" | "frameTransform" | "imageContentTransform" | "framePathPoint" | "pathPointInsert" | "pathPointRemove" | "pathPointCurveType" | "layerVisible" | "layerLocked" | "layerPrintable" | "layerName" | "characterFontSize" | "characterLeading" | "characterTracking" | "characterFillColor" | "characterStrokeColor" | "characterStrokeWeight" | "paragraphSpaceBefore" | "paragraphSpaceAfter" | "paragraphFirstLineIndent" | "appliedParagraphStyle" | "appliedCharacterStyle" | "appliedObjectStyle" | "itemLayer" | "appliedCellStyle" | "appliedTableStyle" | "framePath" | "frameNonprinting" | "frameFillTint" | "frameGradientFillAngle" | "frameGradientFillLength" | "frameGradientStrokeAngle" | "frameGradientStrokeLength" | "pathOpenAt" | "outlineStroke" | "outlineStrokeVariable" | "offsetPath" | "simplifyPath" | "closePath" | "frameGradientFeather" | "frameEffectStack" | "frameFillEffectStack" | "frameStrokeEffectStack" | "frameContentEffectStack" | "frameAppearance" | "frameAppearanceLayer" | "pageBounds" | "pageCanvasOrigin" | "frameDropShadowMode" | "frameDropShadowXOffset" | "frameDropShadowYOffset" | "frameDropShadowSize" | "frameDropShadowOpacity" | "frameDropShadowColor" | "frameDropShadow" | "frameFittingCrops" | "frameFittingType" | "frameTextWrapMode" | "frameTextWrapOffsets" | "frameTextWrapContourType" | "frameTextWrapContourIncludeInside" | "frameTextWrapSide" | "paragraphJustification" | "paragraphStyleNextStyle" | "paragraphStylePdfExportTag" | "paragraphAppliedNumberingList" | "frameStrokeEndCap" | "frameInsetSpacing" | "appliedConditions" | "characterFontFamily" | "characterFontStyle" | "characterKerningMethod" | "characterCase" | "characterPosition" | "characterLanguage" | "characterBaselineShift" | "characterHorizontalScale" | "characterVerticalScale" | "characterSkew" | "characterUnderline" | "characterStrikethru" | "characterNoBreak" | "characterLigatures" | "characterOtfFeatures" | "paragraphLeftIndent" | "paragraphRightIndent" | "paragraphDropCapCharacters" | "paragraphDropCapLines" | "paragraphHyphenation" | "paragraphHyphenationZone" | "paragraphKeepLinesTogether" | "paragraphKeepWithNext" | "paragraphKeepAllLinesTogether" | "paragraphKeepFirstLines" | "paragraphKeepLastLines" | "paragraphStartParagraph" | "paragraphSpanColumnType" | "paragraphSpanSplitColumnCount" | "paragraphSpanColumnMinSpaceBefore" | "paragraphSpanColumnMinSpaceAfter" | "paragraphSplitColumnInsideGutter" | "paragraphSplitColumnOutsideGutter" | "paragraphRuleAbove" | "paragraphRuleBelow" | "paragraphTabStops" | "paragraphListType" | "paragraphBulletCharacter" | "paragraphNumberingFormat" | "paragraphBulletsTextAfter" | "paragraphNumberingExpression" | "paragraphNumberingStartAt" | "paragraphNumberingContinue" | "paragraphNumberingLevel" | "paragraphNumberingApplyRestartPolicy" | "paragraphBulletsCharacterStyle" | "paragraphNumberingCharacterStyle" | "paragraphComposer" | "paragraphAutoLeading" | "paragraphSingleWordJustification" | "paragraphLastLineIndent" | "paragraphBalanceRaggedLines" | "textFrameColumnCount" | "textFrameColumnGutter" | "textFrameColumnBalance" | "textFrameVerticalJustification" | "textFrameAutoSizing" | "textFrameFirstBaseline" | "textWrapInvert" | "frameFittingReferencePoint" | "frameAutoFit" | "frameStrokeType" | "frameStrokeJoin" | "frameStrokeMiterLimit" | "frameStrokeAlignment" | "frameStrokeGapColor" | "frameStrokeGapTint" | "frameStrokeDashArray" | "frameCornerOptionTopLeft" | "frameCornerOptionTopRight" | "frameCornerOptionBottomLeft" | "frameCornerOptionBottomRight" | "frameCornerRadiusTopLeft" | "frameCornerRadiusTopRight" | "frameCornerRadiusBottomLeft" | "frameCornerRadiusBottomRight" | "frameRotationAngle" | "frameScaleX" | "frameScaleY" | "frameFlipH" | "frameFlipV" | "frameOverprintFill" | "frameOverprintStroke" | "frameInnerShadowEnabled" | "frameInnerShadowBlendMode" | "frameInnerShadowColor" | "frameInnerShadowOpacity" | "frameInnerShadowAngle" | "frameInnerShadowDistance" | "frameInnerShadowSize" | "frameInnerShadowChoke" | "frameInnerShadowNoise" | "frameOuterGlowEnabled" | "frameOuterGlowBlendMode" | "frameOuterGlowColor" | "frameOuterGlowOpacity" | "frameOuterGlowSpread" | "frameOuterGlowSize" | "frameOuterGlowNoise" | "frameInnerGlowEnabled" | "frameInnerGlowBlendMode" | "frameInnerGlowColor" | "frameInnerGlowOpacity" | "frameInnerGlowChoke" | "frameInnerGlowSize" | "frameInnerGlowSource" | "frameInnerGlowNoise" | "frameBevelEnabled" | "frameBevelStyle" | "frameBevelTechnique" | "frameBevelDepth" | "frameBevelDirection" | "frameBevelSize" | "frameBevelSoften" | "frameBevelAngle" | "frameBevelAltitude" | "frameBevelHighlightColor" | "frameBevelShadowColor" | "frameBevelHighlightOpacity" | "frameBevelShadowOpacity" | "frameSatinEnabled" | "frameSatinBlendMode" | "frameSatinColor" | "frameSatinOpacity" | "frameSatinAngle" | "frameSatinDistance" | "frameSatinSize" | "frameSatinInvert" | "frameFeatherEnabled" | "frameFeatherWidth" | "frameFeatherCornerType" | "frameFeatherNoise" | "frameFeatherChoke" | "frameDirectionalFeatherEnabled" | "frameDirectionalFeatherLeftWidth" | "frameDirectionalFeatherRightWidth" | "frameDirectionalFeatherTopWidth" | "frameDirectionalFeatherBottomWidth" | "frameDirectionalFeatherAngle" | "frameDirectionalFeatherNoise" | "frameDirectionalFeatherChoke" | "frameBlendMode" | "nextTextFrame" | "previousTextFrame" | "cellFillColor" | "cellFillTint" | "cellInsetTop" | "cellInsetLeft" | "cellInsetBottom" | "cellInsetRight" | "cellVerticalJustification" | "cellTopEdgeStrokeColor" | "cellTopEdgeStrokeWeight" | "cellTopEdgeStrokeTint" | "cellBottomEdgeStrokeColor" | "cellBottomEdgeStrokeWeight" | "cellBottomEdgeStrokeTint" | "cellLeftEdgeStrokeColor" | "cellLeftEdgeStrokeWeight" | "cellLeftEdgeStrokeTint" | "cellRightEdgeStrokeColor" | "cellRightEdgeStrokeWeight" | "cellRightEdgeStrokeTint" | "rowStartRow" | "rowKeepWithNext" | "tableRowCount" | "tableColumnCount" | "tableHeaderRowCount" | "tableFooterRowCount" | "pluginMetadata" | "anchoredPosition" | "anchorPoint" | "anchoredXOffset" | "anchoredYOffset" | "anchoredHorizontalReference" | "anchoredVerticalReference" | "anchoredHorizontalAlignment" | "anchoredVerticalAlignment" | "anchoredSpineRelative" | "anchoredLockPosition" | "elementVisible" | "elementLocked" | "frameStrokeStartArrowhead" | "frameStrokeEndArrowhead" | "pageMarginTop" | "pageMarginBottom" | "pageMarginLeft" | "pageMarginRight" | "pageColumnCount" | "pageColumnGutter" | "documentBleedTop" | "documentBleedBottom" | "documentBleedInsideOrLeft" | "documentBleedOutsideOrRight" | "documentSlugTop" | "documentSlugBottom" | "documentSlugInsideOrLeft" | "documentSlugRightOrOutside" | "textVariableName" | "textVariableType" | "textVariableContents" | "textVariableTextBefore" | "textVariableTextAfter" | "textVariableDateFormat" | "objectStyleStrokeTint" | "objectStyleCornerRadius" | "objectStyleCornerOption" | "cellStyleRotationAngle" | "tableStyleHeaderRegionCellStyle" | "tableStyleBodyRegionCellStyle" | "tableStyleFooterRegionCellStyle" | "tableStyleLeftColumnRegionCellStyle" | "tableStyleRightColumnRegionCellStyle" | "tableStyleTopBorderStrokeColor" | "tableStyleTopBorderStrokeWeight" | "tableStyleBottomBorderStrokeColor" | "tableStyleBottomBorderStrokeWeight" | "tableStyleLeftBorderStrokeColor" | "tableStyleLeftBorderStrokeWeight" | "tableStyleRightBorderStrokeColor" | "tableStyleRightBorderStrokeWeight" | "tableStyleAlternatingFills" | "tableStyleStartRowFillColor" | "tableStyleStartRowFillCount" | "tableStyleStartRowFillTint" | "tableStyleEndRowFillColor" | "tableStyleEndRowFillCount" | "tableStyleEndRowFillTint" | "itemName" | "itemAltText" | "frameFillOpacity" | "frameFillBlendMode" | "frameStrokeOpacity" | "frameStrokeBlendMode" | "frameContentOpacity" | "frameContentBlendMode" | "groupIsolateBlending" | "groupKnockout" | "groupClip" | "groupEffectStack" | "symbolInstanceTint" | "symbolInstanceNineSlice" | "symbolInstanceSymbol" | "frameDropShadowBlendMode" | "frameDropShadowSpread" | "frameDropShadowNoise" | "frameDropShadowKnockedOut" | "frameDropShadowUseGlobalLight" | "documentGlobalLightAngle" | "documentGlobalLightAltitude" | "documentFootnoteNumberingStyle" | "documentFootnoteStartAt" | "documentFootnoteRestartNumbering" | "documentFootnotePrefix" | "documentFootnoteSuffix" | "documentFootnoteShowPrefixSuffix" | "documentFootnoteEnableStraddling" | "documentFootnoteNoSplitting" | "documentFootnoteSpaceBetween" | "documentFootnoteSpacer" | "documentFootnoteRuleOn" | "documentFootnoteContinuingRuleOn" | "framePdfPage" | "frameFillRule" | "frameImageAdjustments" | "frameMedia" | "characterHighlightColor" | "characterHidden" | "characterUnderlineType" | "characterUnderlineColor" | "characterDoubleStrikethrough" | "paragraphShadingOn" | "paragraphShadingColor" | "paragraphShadingTint" | "paragraphBorderOn" | "paragraphBorderColor" | "paragraphBorderWeight" | "documentShowHiddenText" | "frameGradientFillStart" | "documentShowFieldCodes" | "documentTrackChanges" | "documentTrackChangesAuthor" | "documentMarkupView" | "frameShapeSides" | "frameShapeStarInset" | "frameShapePieStart" | "frameShapePieEnd" | "frameShapePreset" | "frameShapePresetAdjust" | "frameShapePresetHandle" | "frameShapePresetText" | "frameStrokeStartOfficeHead" | "frameStrokeEndOfficeHead" | "paragraphDirection" | "characterDirection" | "characterEastAsianFont" | "characterComplexFont" | "characterComplexFontSize" | "characterComplexBold" | "characterComplexItalic" | "characterComplexScript" | "characterFontHint" | "characterContentControl" | "frameGradientStrokeMode" | "frameFillMesh" | "framePatternTransform" | "documentRulerOrigin" | "documentHorizontalUnits" | "documentVerticalUnits" | "documentZeroPoint" | "documentOverprintBlack" | "documentPageWidth" | "documentPageHeight" | "imageContentRotationAngle" | "characterFillTint";

/**
 * Typed worker-side error for non-load operations. Mutations,
 * hit-tests, page requests all report through this. Variants are
 * kept stable across protocol versions.
 */
export type WorkerError = { kind: "notImplemented"; details: { what: string } } | { kind: "notFound"; details: { what: string } } | { kind: "unknownPage"; details: { pageId: PageId } } | { kind: "noDocument" } | { kind: "notPermitted"; details: { permission: string; target: string } } | { kind: "locked"; details: { node: string; action: string } } | { kind: "notAmendable"; details: { appliedSeq: number; reason: string } } | { kind: "gestureInProgress"; details: { handle: GestureHandle } } | { kind: "nonFinite"; details: { field: string } } | { kind: "unknownDocument"; details: { doc: string } };

/**
 * W0.2 — wire mirror of `paged_model::ParagraphRule` (the
 * AST type predates `Tsify`; the mirror keeps the op wire-shaped,
 * the `GradientFeatherSpec` precedent). Carries every field the
 * parser models so the whole-struct `ParagraphRuleAbove` /
 * `ParagraphRuleBelow` paths round-trip a paragraph\'s rule verbatim.
 */
export interface ParagraphRuleSpec {
    on?: boolean | null;
    color?: string | null;
    tint?: number | null;
    weight?: number | null;
    offset?: number | null;
    leftIndent?: number | null;
    rightIndent?: number | null;
    width?: string | null;
}

/**
 * W0.2 — wire mirror of `paged_model::TabStop`. The `ParagraphTabStops`
 * path replaces the paragraph\'s whole `<TabList>` in one op; `Value`
 * has no per-element list-edit form, so the UI sends the full new
 * stop list (the gradient-feather stop-list precedent).
 */
export interface TabStopSpec {
    position: number;
    alignment?: string | null;
    alignmentCharacter?: string | null;
    leader?: string | null;
}

/**
 * W0.5 — character- vs paragraph-level style application for
 * [`Operation::ApplyStyle`].
 */
export type StyleScope = "paragraph" | "character";

/**
 * W0.5 — the kind of field marker inserted by
 * [`Operation::InsertField`]. v1 implemented the two page-number
 * built-ins (single private-use marker chars the renderer
 * substitutes); v43 (D-01) adds the plugin `Placeholder` — a tagged,
 * edit-surviving anchor run whose text is the field\'s cached display
 * value (see `paged_model::PlaceholderField`).
 */
export type FieldKind = "pageNumber" | "nextPageNumber" | { placeholder: { plugin: string; key: string; value?: string | undefined } } | { textVariable: { variableId: string } } | { word: { code: string; result?: string | undefined } };

/**
 * W0.5 — wire mirror of `paged_model::GuideOrientation`
 * (which is `Deserialize` but lives in the parse crate; kept here so
 * the operation wire type doesn\'t depend on the parser\'s
 * serialization shape).
 */
export type GuideOrientationSpec = "vertical" | "horizontal";

/**
 * W1.13 — cell qualifier for a content address that points INTO a
 * table cell rather than the story\'s main paragraph flow.
 *
 * ## The two-stream addressing model
 *
 * Table-cell text is stored out of band on `Table.cells[].paragraphs`
 * (see `idml_import`), disjoint from `Story.paragraphs`. So a content
 * address needs to say *which* paragraph stream its byte offsets index:
 *
 * - `ContentSelection.cell == None` — offsets are story-local bytes
 *   over `story.paragraphs` (the body flow). Unchanged from before.
 * - `ContentSelection.cell == Some(addr)` — offsets are CELL-LOCAL
 *   bytes over `cell.paragraphs`, under the same story-offset contract
 *   (run bytes + one synthetic `\\n` per inter-paragraph boundary,
 *   counted within the cell). The owning story is still `story_id`;
 *   `addr` picks the cell within that story\'s table.
 *
 * `table_id` / `row` / `col` are the SAME identifiers the hit-test
 * surface emits (`HitResult.table_context` / `TableHitContext`) and
 * that the renderer stamps onto cell `LineLayout`s
 * (`paged_renderer::CellAddr`), so a hit that lands in a cell hands
 * back exactly the qualifier the caret/edit address needs — no second
 * query.
 *
 * ## Why a qualifier and not a re-numbered flat offset
 *
 * The alternative — fold cells into one flat story-offset space via a
 * reserved high-bit/region scheme — was rejected: it makes
 * `shift_for_insert`/`shift_for_delete`, undo inverse offsets, and the
 * existing body-only consumers (BreakRecord, the A/B harness, every
 * `RequestWordBounds`/`RequestLineBounds` caller) all have to learn the
 * encoding, and a single arithmetic slip silently routes an edit into
 * the wrong cell. The qualifier keeps body addressing byte-identical
 * (the field defaults to `None` and is `#[serde(default)]`, so it
 * rides v35 additively — old senders omit it) and makes \"which stream\
 * an explicit, type-checked decision. Undo is trivially correct
 * because the inverse op carries the same `cell` qualifier.
 */
export interface TextCellAddr {
    /**
     * `<Table Self=\"...\">` id within `story_id`.
     */
    tableId: string;
    /**
     * Template row (0-based); span-origin row for spanned cells.
     */
    row: number;
    /**
     * Column (0-based); span-origin column for spanned cells.
     */
    col: number;
}

/**
 * W1.20 — `(parent_group_id, index_within_parent_members)` carried by
 * a `GroupSpec` when a group must be (re)created nested inside another
 * group rather than at the spread\'s top level. Inverse-only.
 */
export interface NestedParent {
    groupId: string;
    index: number;
}

/**
 * W1.22 (engine gap 22) — one `<NumberingList>` resource. Backs
 * `documentCollection:numberingLists`. The editor\'s list-definitions
 * surface renders this; `continue_across_stories` is the flag that
 * drives cross-story numbering continuity in the renderer.
 * Engine ADR 1039 — one symbol definition, as the `symbols` collection
 * lists it.
 */
export interface SymbolSummary {
    /**
     * The id the symbol ops take (`Symbol/u1`).
     */
    id: string;
    name: string;
    /**
     * Bumped by every redefinition of its artwork.
     */
    revision: number;
    /**
     * The artwork\'s box in symbol space, `[top, left, bottom, right]`
     * pt (the registration point is the origin).
     */
    bounds: [number, number, number, number];
    /**
     * Its 9-slice guides, `[left, top, right, bottom]`, when set.
     */
    nineSlice?: [number, number, number, number] | null;
    /**
     * How many page items the artwork holds (roots).
     */
    itemCount: number;
    /**
     * The instances on the document\'s spreads, as `instance:<id>`.
     */
    instances: string[];
}

/**
 * W1.22 (engine gap 22) — wire description of a `<NumberingList>`
 * resource, mirroring `paged_model::NumberingListDef`. The
 * CRUD ops (`CreateNumberingList` / `EditNumberingList` /
 * `DeleteNumberingList`) carry this. `self_id` is minted
 * (`NumberingList/u<n>`) when absent on create; echoed resolved in
 * the applied op. `continue_across_stories` is the field the renderer
 * reads for cross-story numbering continuity.
 */
export interface NumberingListSpec {
    selfId?: string | null;
    name?: string | null;
    /**
     * `ContinueNumbersAcrossStories`. `None` ⇒ false (default).
     */
    continueAcrossStories?: boolean | null;
    /**
     * `ContinueNumbersAcrossDocuments` (round-trip only). `None` ⇒ false.
     */
    continueAcrossDocuments?: boolean | null;
    /**
     * Engine ADR 1018 — Word\'s per-level definitions, level 1 first.
     * Additive: absent reads as none (an InDesign list).
     */
    levels?: NumberingLevelSpec[];
}

/**
 * W1.23 — `RequestParagraphBounds` reply payload. Story-local byte
 * offsets of the `[start, end)` span the paragraph containing the
 * requested offset covers. Same address space as [`WordBounds`] /
 * [`LineBounds`] and `HitResult.offset_within_story`.
 */
export interface ParagraphBounds {
    /**
     * Story byte offset of the paragraph\'s first character.
     */
    start: number;
    /**
     * Story byte offset just past the paragraph\'s last character
     * (the synthetic inter-paragraph `\\n`, when present, is the
     * boundary — it is NOT included in the span).
     */
    end: number;
}

/**
 * W3.A0 — one live ruler guide on a spread, carried inline on
 * [`super::SpreadSummary`]. `id` is the positional id the guide-CRUD
 * mutations mint (`\"Guide/<spreadSelf>/<index>\"`), so the editor can
 * address a `MoveGuide` / `DeleteGuide` at it without a second
 * round-trip. `position` is the page-local coordinate on the
 * perpendicular axis (x for `Vertical`, y for `Horizontal`).
 */
export interface GuideSummary {
    /**
     * Positional id — `\"Guide/<spreadSelf>/<index>\"`. Matches the id
     * `Operation::InsertGuide` mints (see `apply::guide_id_for`).
     */
    id: string;
    /**
     * `\"vertical\"` (snaps on x) or `\"horizontal\"` (snaps on y).
     */
    orientation: GuideOrientationWire;
    /**
     * Page-local coordinate on the perpendicular axis (pt).
     */
    position: number;
    /**
     * Zero-based index into the spread\'s pages (IDML\'s `PageIndex`).
     */
    pageIndex: number;
    /**
     * v93 (engine ADR 1398) — the guide is locked (`setGuideLocked`): a
     * `moveGuide` on it is refused.
     */
    locked?: boolean;
    /**
     * v93 (engine ADR 1011, amendment 3) — a guide of the whole spread
     * (IDML `FitToPage=\"false\"`), drawn across all its pages; `position`
     * is measured from the page `pageIndex` names. Additive.
     */
    spread?: boolean;
}

/**
 * W3.A1 — wire shape of [`crate::hit::TableHitContext`]: the table
 * cell a `HitTest` landed in.
 */
export interface TableHitContext {
    tableId: string;
    row: number;
    col: number;
}

/**
 * WP2.7 — one top-level page item of a spread and the page it sits on
 * (`None`: the pasteboard). Carried on [`SpreadSummary::members`].
 */
export interface SpreadMemberSummary {
    id: ElementId;
    pageId?: string | null;
}

/**
 * WP2.7 — the edge of a page its binding (the spine) runs along, the
 * renderer\'s rule: a page whose centre lies left of the spread\'s
 * spine (spread x = 0) is a verso, bound on its right; every other
 * page (a recto, a page alone in its spread, a non-facing page centred
 * on the spine) is bound on its left.
 */
export type BindingEdgeWire = "left" | "right";

/**
 * What [`derive_fields`] found.
 */
export interface Derivation {
    fields: DerivedField[];
    skipped: SkippedTag[];
}

/**
 * What `alignItems` aligns against.
 */
export type AlignTo = "selection" | "keyObject" | "margins" | "page" | "spread";

/**
 * What `createGuides` divides.
 */
export type GuideFit = "margins" | "page";

/**
 * What `editAnchors` does to the anchors it names.
 */
export type AnchorEdit = { move: [number, number] } | { lineUp: LineUp } | { smooth: boolean } | "remove";

/**
 * What `formatText` writes a character property to.
 */
export type TextExtent = "paragraphs";

/**
 * What `mergeCells` does with the text of the cells it covers.
 */
export type MergedText = "all" | "first";

/**
 * What `transformItems` does, its parts applied in the order they are listed
 * here: the first six about the reference point, then the moves.
 */
export interface ItemChange {
    /**
     * `[a, b, c, d, tx, ty]`.
     */
    matrix?: [number, number, number, number, number, number];
    /**
     * `[horizontal, vertical]`, 1 for unchanged.
     */
    scale?: [number, number];
    /**
     * `[width, height]` the box becomes, in points; `null` keeps a side.
     * In place of `scale`.
     */
    size?: [number | null, number | null];
    /**
     * Degrees; a positive angle leans the top to the right.
     */
    shear?: number;
    /**
     * Degrees, counter-clockwise.
     */
    rotate?: number;
    reflect?: Reflection;
    /**
     * `[dx, dy]`.
     */
    translate?: [number, number];
    /**
     * `[x, y]`: where the reference point goes.
     */
    moveTo?: [number, number];
}

/**
 * What a face registered for the session (or a session registry cleared)
 * re-laid out in one open document: `FontRegistered` reports one per
 * document whose pages moved.
 */
export interface DocumentRelayout {
    docId: string;
    pageIds: PageId[];
    pageStructureChanged?: boolean;
    pageSizesPt?: [number, number][];
    pageOriginsPt?: [number, number][];
}

/**
 * What a field\'s value must meet.
 */
export interface Constraints {
    maxLength?: number;
    maxLines?: number;
    pattern?: string;
    overflow?: OverflowRule;
    /**
     * Minimum effective resolution of a picture at its placed size.
     */
    minPpi?: number;
    /**
     * A choice field\'s allowed values.
     */
    allowed?: string[];
    /**
     * The fit applied after a picture is replaced (ADR 257\'s names).
     */
    fit?: string;
    /**
     * The character styles a text field\'s value may be written in, by
     * style id (`CharacterStyle/Bold`) or name (`Bold`) (engine ADR 1017).
     * Empty: none, the value takes the frame\'s own style only.
     */
    allowedStyles?: string[];
    /**
     * The breaks a text field\'s value may hold; absent, any.
     */
    breaks?: TextBreaks;
    /**
     * The remedies the author approves for a text field\'s value that does
     * not fit a target (engine ADR 1399), in the order to offer them.
     */
    remedies?: OverflowRemedy[];
    /**
     * A picture field\'s zoom bounds (engine ADR 1399); absent, any zoom.
     */
    zoom?: ZoomBounds;
}

/**
 * What a frame\'s grid is measured from (IDML
 * `BaselineFrameGridRelativeOption`).
 */
export type FrameGridReference = "topOfPage" | "topOfMargin" | "topOfFrame" | "topOfInset";

/**
 * What a lookup asks.
 */
export type LookupQuery = { kind: "glyphCoverage"; family: string; style?: string | null; text: string } | { kind: "numbering"; storyId: string; start?: number | null; end?: number | null } | { kind: "table"; tableId: string; storyId?: string | null } | { kind: "conditionUsage" } | { kind: "swatchUsage" } | { kind: "textFields"; storyId?: string | null } | { kind: "crossReferences"; storyId?: string | null } | { kind: "wrapContour"; itemId: string } | { kind: "exportTags" } | { kind: "masterItems"; pageId: string } | { kind: "declaredFonts" } | { kind: "alignMoves"; align: AlignItems } | { kind: "guideGrid"; grid: CreateGuides } | { kind: "artboardGrid"; columns: number; spacing: number } | { kind: "pathCut"; cut: CutPathAt } | { kind: "outlines"; of: Mutation; page: PageId } | { kind: "recipes"; of?: ElementId[] } | { kind: "livePaint"; recipe: string } | { kind: "perspectiveGrids"; page?: PageId | null; handle?: PerspectiveHandle | null; to?: [number, number] | null } | { kind: "artworkColors"; items: ElementId[]; settings?: RecolorSettings | null } | { kind: "appearances"; items?: ElementId[] } | { kind: "imageTraces"; items?: ElementId[]; changed?: boolean } | { kind: "tracePlan"; item?: ElementId | null; settings?: TraceSettings | null } | { kind: "brushes" } | { kind: "graphicStyles"; file?: string[] | null } | { kind: "constraints"; ids?: string[] | null } | { kind: "sectionHeaders" };

/**
 * What a paint layer paints: an extra `fill` or `stroke`, or the item\'s
 * own fill (`frameFill`, with its picture) or stroke (`frameStroke`),
 * placed among the extra layers.
 */
export type PaintLayerKind = "fill" | "stroke" | "frameFill" | "frameStroke";

/**
 * What a picture is taken apart into.
 */
export type TraceMode = "color" | "bw" | "centerline";

/**
 * What a point of a live paint group names.
 */
export type LivePaintPart = "face" | "edge";

/**
 * What a recipe makes.
 */
export type RecipeKind = "pattern" | "repeat" | "blend" | "objectsOnPath" | "livePaint";

/**
 * What a request asks for: the story, optionally one frame\'s lines and a
 * character range, and an optional write to preview.
 */
export interface LineEvidenceQuery {
    story: string;
    frame?: string;
    /**
     * Story character offsets `[start, end)`: only the lines that touch it.
     */
    range?: [number, number];
    /**
     * A write to preview (a property of a story range, a paragraph or a
     * style): applied to a copy, never to the document.
     */
    preview?: Mutation;
}

/**
 * What a snap landed on.
 */
export type SnapSource = "anchor" | "corner" | "center" | "page" | "guide" | "grid" | "extra" | "pixel" | "angle" | "intersection" | "spacing" | "margin" | "column";

/**
 * What a text field is.
 */
export type TextFieldKind = "variable" | "field" | "placeholder";

/**
 * What an alignment lines its members up on; `baseline` is the baseline of
 * each text frame\'s first line.
 */
export type ConstraintEdge = "left" | "right" | "top" | "bottom" | "centerX" | "centerY" | "baseline";

/**
 * What an invisible is. InDesign\'s marks for them: `·` a space, `°` a
 * nonbreaking space, `»` a tab, `¶` a paragraph return, `¬` a forced
 * line break, `#` the end of a story, and a break character\'s own glyph.
 */
export type HiddenCharacterKind = "space" | "nonBreakingSpace" | "fixedSpace" | "tab" | "forcedLineBreak" | "discretionaryLineBreak" | "anchoredObject" | "paragraphEnd" | "columnBreak" | "frameBreak" | "pageBreak" | "oddPageBreak" | "evenPageBreak" | "storyEnd";

/**
 * What an operation would draw.
 */
export interface PlannedOutlines {
    outlines: PlannedOutline[];
    /**
     * Why it would be refused; none when it would be done.
     */
    refusal: string | null;
}

/**
 * What decides how many steps a blend has.
 */
export type StepSpacing = "steps" | "distance" | "smoothColor";

/**
 * What editing a style changes.
 */
export interface StyleDependents {
    style: StyleRef;
    /**
     * The styles based on it, directly or further down: they inherit
     * what it sets and change with it.
     */
    basedOnIt: StyleRef[];
    /**
     * Paragraphs (paragraph style) or runs (character style) or items
     * (object style) that use it or a style based on it.
     */
    uses: number;
    /**
     * The stories they stand in (text styles).
     */
    stories: number;
    /**
     * The frames they are set in, or the items (object styles).
     */
    items: string[];
    /**
     * The pages that would change (0-based page indices, ascending).
     */
    pages: number[];
    /**
     * Uses whose text is not placed on any page (overset).
     */
    unplaced: number;
}

/**
 * What else besides XML tags becomes a field.
 */
export interface DeriveOptions {
    /**
     * An untagged page item with an IDML `Name` becomes a field of its
     * name: a text frame\'s story a text, a graphic frame a picture.
     */
    includeNames?: boolean;
    /**
     * A placeholder run of a plugin (a data-merge field) becomes a
     * `text-run` field of its key.
     */
    includePlaceholders?: boolean;
}

/**
 * What happens when a text field\'s value does not fit its frame.
 */
export type OverflowRule = "refuse" | "shrink" | "allow-and-flag";

/**
 * What kind of value a field takes.
 */
export type TemplateFieldKind = "text" | "textRun" | "variable" | "image" | "choice" | "visibility" | "data" | "module" | "alternates";

/**
 * What may be done to an item, the document, or the template itself. Each
 * maps onto a family of engine operations (`paged-mutate`\'s
 * `apply::permit`).
 */
export type Permission = "select" | "text.edit" | "text.style" | "image.replace" | "image.crop" | "item.move" | "item.resize" | "item.rotate" | "item.flip" | "item.delete" | "item.duplicate" | "item.restack" | "item.visibility" | "appearance.fill" | "appearance.stroke" | "appearance.effects" | "appearance.opacity" | "appearance.other" | "document.add-item" | "document.pages" | "document.styles" | "document.metadata" | "document.export" | "template.author";

/**
 * What text becomes in the export.
 */
export type SvgTextMode = "outlines" | "text";

/**
 * What text becomes.
 */
export type SvgImportText = "auto" | "outlines";

/**
 * What the Liquify brush does.
 */
export type LiquifyKind = "warp" | "twirl" | "pucker" | "bloat" | "scallop" | "crystallize" | "wrinkle";

/**
 * What the brush does to the instances of symbols under it.
 */
export type SymbolBrush = "shift" | "scrunch" | "size" | "spin" | "stain" | "screen" | "remove";

/**
 * What the lookup `artworkColors` answers.
 */
export interface ArtworkColors {
    /**
     * The most used first.
     */
    colors: ArtworkColor[];
    /**
     * The colours of the rule, its base first.
     */
    harmony?: string[];
    /**
     * Why the artwork would not be recoloured.
     */
    refusal?: string;
}

/**
 * What the lookup `brushes` answers.
 */
export interface BrushLibrary {
    brushes: BrushInfo[];
    widthProfiles: WidthProfileInfo[];
}

/**
 * What the lookup `graphicStyles` answers.
 */
export interface GraphicStyles {
    styles: GraphicStyleInfo[];
    /**
     * The text of a file of the styles asked for.
     */
    file?: string;
    /**
     * Why the styles of the document cannot be read.
     */
    refusal?: string;
}

/**
 * What the lookup `tracePlan` answers: what `traceImage` would do, and what a
 * caller needs who traces the picture itself.
 */
export interface TracePlan {
    /**
     * Every setting, as it would be used.
     */
    settings: TraceSettings;
    /**
     * The preset these are; none for settings of one\'s own.
     */
    preset?: TracePreset;
    /**
     * The frame of the picture.
     */
    item?: ElementId;
    /**
     * Names the picture as it is now.
     */
    of?: string;
    /**
     * The longest side to read the picture at.
     */
    side?: number;
    shown?: ShownPicture;
    /**
     * Why it would not be traced.
     */
    refusal?: string;
}

/**
 * What the resolver produced this pass. The canvas worker reads
 * `numbering_map` to drive the running-header / page-number
 * rendering, walks `field_diff` to feed the Tier 2 re-layout
 * queue, and walks `dirty_pages` to bump per-page
 * `numbering_generation` counters.
 */
export interface ResolutionResult {
    numbering: NumberingMap;
    fieldDiff: FieldChange[];
    dirtyPages: PageId[];
    /**
     * Number of iterations the resolver ran. Spec caps at 4;
     * reaching the cap is a warning the caller surfaces in the
     * debug HUD.
     */
    iterations: number;
    /**
     * Per-page running header — for each page, the most recent
     * heading paragraph at-or-before that page. Drives the
     * `RunningHeader(style)` field substitution in master content.
     * One entry per page in document order.
     */
    runningHeaders?: RunningHeader[];
    /**
     * Materialised TOC entries from `Document::resolve_toc()`.
     * Empty when the document has no `<TOCStyle>` definitions or
     * none of its paragraphs match TOC entry styles.
     */
    toc?: TocEntry[];
    /**
     * Count of footnote-body anchors in the document. Reserved
     * for the parser-side footnote work; renders as a HUD badge.
     */
    footnoteCount?: number;
}

/**
 * What to consider when hit-testing. The inspector + editor route
 * pointer events through this. Phase 1 only implements `Frame`.
 */
export type HitFilter = "frame" | "text" | "any";

/**
 * What to preview, and what to answer about.
 */
export interface PreviewQuery {
    /**
     * The write, as `Mutate` takes it.
     */
    mutation: Mutation;
    /**
     * Items to answer the geometry and outline of after the write (the
     * ones it takes, typically); the items it creates are answered
     * whatever this lists.
     */
    items?: ElementId[];
    /**
     * A story to answer the line evidence of after the write.
     */
    story?: string;
    /**
     * A page of the copy to draw after the write (engine ADR 1382): what a
     * record would look like, as a picture, while the document stays as it
     * is.
     */
    snapshot?: PreviewSnapshot;
}

/**
 * What was measured, in points.
 */
export type ConstraintMeasure = { kind: "align"; edge: ConstraintEdge; at: number; offsets: number[]; worst: number } | { kind: "equal-spacing"; gaps: number[]; min: number; max: number; target: number } | { kind: "min-gap"; gap: number; required: number; axis: ConstraintAxis } | { kind: "max-lines"; lines: number; max: number; overset: boolean } | { kind: "fits"; overset: boolean } | { kind: "margin"; margin: ConstraintMargin; side: ConstraintMargin; offsets: number[]; worst: number };

/**
 * What would make a constraint hold.
 */
export type ConstraintFix = { kind: "move"; moves: ConstraintMove[] } | { kind: "expand-frame"; member: ElementId } | { kind: "edit-text"; member: ElementId };

/**
 * When the medium starts in a presentation.
 */
export type MediaPlay = "onClick" | "auto";

/**
 * Where `RequestCaretNav` takes the caret: a line up or down
 * ([`caret_nav`]), or a step along the text
 * ([`crate::caret_step::caret_step`], engine ADR 1517).
 */
export type CaretDirection = "up" | "down" | "previousCharacter" | "nextCharacter" | "previousWord" | "nextWord" | "previousParagraph" | "nextParagraph" | "storyStart" | "storyEnd";

/**
 * Where `arrangeArtboards` would put a page.
 */
export interface PlacedPage {
    page: PageId;
    /**
     * The page\'s top-left corner on the canvas, x then y.
     */
    originPt: [number, number];
}

/**
 * Where a derived field\'s value lives.
 */
export type DerivedTarget = { kind: "item"; itemId: string } | { kind: "story"; storyId: string; frameId: string } | { kind: "range"; storyId: string; elementId: string; start: number; end: number; text: string } | { kind: "placeholder"; storyId: string; plugin: string; key: string };

/**
 * Where a placed picture comes from.
 */
export interface LinkFacts {
    /**
     * The link as the document names it (a path, a URI, a data URI).
     */
    uri: string;
    /**
     * `ok`, `missing` or `undecoded` (engine ADRs 198, 207).
     */
    status: string;
    /**
     * The picture\'s bytes are in the document.
     */
    embedded: boolean;
    colorspace: string | null;
    /**
     * The picture\'s own resolution, ppi, as the document records it.
     */
    actualPpi: number | null;
    /**
     * Its resolution at the size it is placed, ppi.
     */
    effectivePpi: number | null;
    /**
     * v92 (engine ADR 1393) — the picture\'s size in pixels, `[width,
     * height]`, of its cached original or its embedded bytes. Absent when
     * the picture\'s size is not known (a missing link that never drew).
     */
    pixelSize?: [number, number];
    /**
     * What replacing the picture does: the frame keeps its size and
     * place and fits the new picture by this option (IDML\'s
     * `FittingOnEmptyFrame`); none keeps the picture\'s own size.
     */
    fitting: string | null;
    /**
     * The session may replace it (the template policy\'s `image.replace`).
     */
    replacePermitted: boolean;
    /**
     * The other frames that place the same link: relinking it changes
     * them too.
     */
    sameLink: string[];
}

/**
 * Where a story\'s flow overran its frame chain — the first-class overset
 * **continuation** the engine records (`paged_flow::Overset::Remains`, via
 * `RenderDiagnostics::overset_continuations()`). Lets the editor jump the
 * caret to the first clipped line / show \"overset at ¶N line M\" instead of
 * only a boolean overset badge. Addresses match the layout stream
 * (`paragraph` within the story\'s body flow, `line` within that paragraph).
 */
export interface OversetAt {
    paragraph: number;
    line: number;
}

/**
 * Where a text field prints and what (engine ADR 1394).
 */
export interface PrintedField {
    pageId: string;
    /**
     * The text the build set for the field on this page.
     */
    value: string;
}

/**
 * Where a value comes from.
 */
export type ValueSource = { kind: "character" } | { kind: "paragraph" } | { kind: "item" } | { kind: "style"; style: StyleRef; depth: number } | { kind: "default" };

/**
 * Where one object\'s properties come from.
 */
export interface PropertyProvenance {
    /**
     * The address as asked.
     */
    address: string;
    /**
     * The address names something this read answers.
     */
    found: boolean;
    /**
     * Why it does not (an address that does not parse or names nothing,
     * an object kind the read does not answer).
     */
    error: string | null;
    /**
     * The facts asked, in X-Ray\'s order: the value in force, its source,
     * the levels it shadows. For a mixed range, its first character\'s.
     */
    facts: PropertyFact[];
    /**
     * The style chains that apply: a text\'s paragraph and character
     * styles, an item\'s object style, a style definition\'s own chain.
     */
    styles: StyleChain[];
    /**
     * The range mixes runs or paragraphs: `runs` holds each run\'s facts.
     */
    mixed: boolean;
    runs: RunFacts[];
    /**
     * The range covers more runs than `runs` lists.
     */
    runsTruncated: boolean;
    /**
     * Asked paths no fact answers (the property is not explained for
     * this object, or the name is unknown).
     */
    unknown: string[];
}

/**
 * Where the medium\'s bytes are.
 */
export type MediaSource = { type: "part"; path: string } | { type: "link"; uri: string };

/**
 * Where the new colours come from.
 */
export type RecolorWay = "harmony" | "reduce" | "library" | "map";

/**
 * Where the text after a break goes on.
 */
export type StoryBreak = "page" | "oddPage" | "evenPage" | "column" | "frame" | "continuous";

/**
 * Where the text of a frame flows.
 */
export interface FlowFacts {
    storyId: string;
    /**
     * The frames of the thread, in order.
     */
    frames: string[];
    /**
     * This frame\'s place in it (0-based); none for a story range whose
     * text is not placed.
     */
    index: number | null;
    previous: string | null;
    next: string | null;
    /**
     * The story runs past its last frame.
     */
    overset: boolean;
    /**
     * Characters not placed in any frame.
     */
    oversetCharacters: number;
    /**
     * The first character not placed (story character offset).
     */
    oversetFrom: number | null;
    /**
     * Characters in the story.
     */
    characters: number;
    /**
     * v91 (engine ADR 1389) — the lines the text not placed would set in
     * the thread\'s last frame were it open-ended (aspect `overset`: a dry
     * run). Absent when not asked or not overset.
     */
    oversetLines?: number;
    /**
     * v91 — the text of the first of those lines (at most
     * [`OVERSET_PREVIEW_LINES`]): the hidden text, as it would set.
     */
    oversetPreview?: string[];
}

/**
 * Whether a load replaces the document it addresses or opens beside the
 * open ones. Absent on the wire: `replace`, the meaning a load always had.
 */
export type OpenMode = "replace" | "add";

/**
 * Whether and why an item is locked.
 */
export interface LockFacts {
    locked: boolean;
    reasons: LockReason[];
}

/**
 * Whether and why an item shows and prints.
 */
export interface VisibilityFacts {
    visible: boolean;
    prints: boolean;
    reasons: HiddenReason[];
}

/**
 * Whether the medium has pictures.
 */
export type MediaKind = "movie" | "sound";

/**
 * Which breaks a text field\'s value may hold (engine ADR 1017). Each
 * takes the ones before it: a field that takes paragraph breaks takes
 * line breaks too.
 */
export type TextBreaks = "none" | "line" | "paragraph";

/**
 * Which colours go with a base colour.
 */
export type HarmonyRule = "complementary" | "analogous" | "triadic" | "splitComplementary" | "tetradic" | "monochromatic" | "shades" | "tints";

/**
 * Which facts to answer. `All` (the default) answers every one;
 * `Overview` only what the canvas\'s X-Ray mode colours by (the kind, the
 * layer, the lock and the winning style), cheap enough for every item on
 * a page.
 */
export type ExplainAspect = "all" | "overview" | "overset";

/**
 * Which item a press on a group member takes.
 */
export type PressTarget = { kind: "outermost" } | { kind: "leaf" } | { kind: "inGroup"; id: string };

/**
 * Which of two tiles above each other is in front.
 */
export type VerticalOverlap = "bottomInFront" | "topInFront";

/**
 * Which of two tiles beside each other is in front.
 */
export type HorizontalOverlap = "rightInFront" | "leftInFront";

/**
 * Which runtime budget a script exhausted (B-09 / W-08). The typed
 * half of a `ScriptResult`: lets the host distinguish a budget abort
 * from an ordinary script exception (e.g. show a \"script hit its
 * time/iteration limit\" banner). Mirrors `paged_script::
 * ScriptBudgetKind` — kept in this crate so the wire types carry no
 * dependency on `paged-script` (which depends on us). Additive on the
 * wire: rides protocol v35 as an optional field on `ScriptResult`.
 */
export type ScriptBudgetKind = "iterations" | "recursion" | "stackSize" | "wallClock";

/**
 * Which style collection a `SetStyleProperty` targets.
 */
export type StyleCollection = "paragraph" | "character" | "object" | "cell" | "table";

/**
 * Which tiles are in front where tiles overlap.
 */
export interface TileOverlap {
    horizontal?: HorizontalOverlap;
    vertical?: VerticalOverlap;
}

/**
 * Which way the steps of a blend face.
 */
export type StepOrientation = "page" | "path";

/**
 * Who the session is. Set by the host, never stored in the document.
 */
export type Role = "author" | "editor" | "filler" | "viewer";

/**
 * Why a constraint could not be measured.
 */
export type UnmeasuredReason = "missing-member" | "no-page" | "different-pages" | "not-text" | "no-lines";

/**
 * Why a field was derived.
 */
export type DerivedFrom = "tag" | "name" | "placeholder";

/**
 * Why a line ends where it does.
 */
export type BreakKind = "wordSpace" | "hyphen" | "discretionaryHyphen" | "hardHyphen" | "forcedLineBreak" | "paragraphEnd" | "storyEnd" | "emergency";

/**
 * Why a value was not taken.
 */
export interface TemplateFieldProblem {
    name: string;
    problem: string;
}

/**
 * Why an item does not show or print.
 */
export type HiddenReason = { kind: "item" } | { kind: "layer"; id: string; name: string } | { kind: "layerNonprinting"; id: string; name: string } | { kind: "nonprinting" } | { kind: "condition"; id: string; name: string };

/**
 * Why an item is locked.
 */
export type LockReason = { kind: "item" } | { kind: "container"; id: string } | { kind: "layer"; id: string; name: string } | { kind: "master"; id: string; name: string } | { kind: "role"; role: string; denied: string[] };

/**
 * Wire description of a colour group, mirroring `ColorGroupEntry`.
 */
export interface ColorGroupSpec {
    selfId?: string | null;
    name?: string | null;
    /**
     * `Color/<id>` (or `Swatch/<id>`) member refs, in order.
     */
    members?: string[];
}

/**
 * Wire description of a gradient swatch, mirroring `GradientEntry`.
 */
export interface GradientSpec {
    selfId?: string | null;
    name?: string | null;
    /**
     * `Type`: `\"Linear\"` | `\"Radial\"` | `\"Conic\"` (engine ADR 1007).
     */
    kind: string;
    stops: GradientStopSpec[];
}

/**
 * Wire-format description of a colour swatch (`<Color>`), mirroring
 * the editable fields of `paged_model::ColorEntry` with primitive,
 * `Deserialize`-able types (the AST `ColorEntry` is `Serialize`-only).
 * Carried by the swatch-collection mutations so create / edit /
 * delete-undo are lossless. `space` / `model` / `alternate_space` are
 * the IDML attribute strings (`ColorSpace::as_attr` etc.).
 */
export interface SwatchSpec {
    /**
     * IDML `Self` id. `None` on create ⇒ the apply layer assigns a
     * deterministic non-colliding `Color/u<n>`.
     */
    selfId?: string | null;
    name?: string | null;
    /**
     * `Space` attribute: `\"CMYK\"` | `\"RGB\"` | `\"LAB\"` | `\"Gray\"`.
     */
    space: string;
    /**
     * Channel values in `space` (4 for CMYK, 3 for RGB/Lab, 1 for Gray).
     */
    value: number[];
    /**
     * `Model`: `\"Process\"` (default) | `\"Spot\"`.
     */
    model?: string | null;
    alternateSpace?: string | null;
    alternateValue?: number[];
    tint?: number | null;
    alpha?: number | null;
    /**
     * Engine ADR 1041 — a PATTERN swatch: when set, the swatch is the
     * pattern (`space` and `value` are ignored, `\"\"` and `[]` will do)
     * and lives under a `Pattern/…` id (`Pattern/u<n>` when `selfId` is
     * absent). A frame shows it by naming the id as its fill or stroke.
     */
    pattern?: PatternSpec;
    /**
     * Engine ADR 1056 — the theme slot (and DrawingML transforms) the
     * swatch follows: a theme change recolours it. `value` stays the colour
     * it shows until then. Honoured by `createSwatch`; `editSwatch` leaves
     * a swatch\'s reference alone.
     */
    themeRef?: ThemeRefSpec;
}

/**
 * Wire-format errors for the gesture envelope. Mirrors the variants
 * of `crate::gesture::GestureError` so the channel doesn\'t expose the
 * internal `thiserror` representation.
 */
export type GestureFailure = { kind: "noDocument" } | { kind: "unsupportedGesture"; details: { reason: string } } | { kind: "alreadyActive"; details: { handle: GestureHandle } } | { kind: "handleMismatch" } | { kind: "elementNotFound"; details: { id: ElementId } } | { kind: "rotatedFrameUnsupported" } | { kind: "emptySelection" } | { kind: "missingAnchor" } | { kind: "unknownAnchorPage"; details: { page_id: PageId } } | { kind: "locked"; details: { id: ElementId } } | { kind: "notPermitted"; details: { id: ElementId; permission: string } } | { kind: "duplicateRefused"; details: { id: ElementId; reason: string } } | { kind: "other"; details: { message: string } };

/**
 * `BeginGestureAt`\'s payload: the press.
 */
export interface GesturePress {
    /**
     * The page the point is measured from.
     */
    pageId: PageId;
    /**
     * The press point, page-local pt (the hit test\'s `docPoint`).
     */
    point: [number, number];
    /**
     * The modifiers held at the press (the gesture\'s first ones); absent ⇒
     * none.
     */
    modifiers?: GestureModifiers;
    /**
     * Absent ⇒ `replace`.
     */
    select?: PressSelect;
    /**
     * Absent ⇒ `outermost`.
     */
    target?: PressTarget;
    /**
     * The root of the active edit context: an item outside its scope
     * (engine ADR 1301) is neither selected nor moved (`UXI-CTX-010`).
     */
    scope?: ElementId;
    /**
     * The gesture to begin; absent ⇒ `translate`.
     */
    gesture?: GestureType;
    /**
     * The hit test\'s filter; absent ⇒ `any`.
     */
    filter?: HitFilter;
    /**
     * The camera scale (px/pt) shown at the press, for the snapping
     * tolerance.
     */
    cameraScale?: number;
}

/**
 * `LookupQuery::GlyphCoverage`\'s answer.
 */
export interface GlyphCoverage {
    family: string;
    style: string | null;
    /**
     * A face answered: the asked one or a substitute.
     */
    resolved: boolean;
    /**
     * The face that answered is not the asked one (the fallback face).
     */
    substituted: boolean;
    /**
     * The characters it has a glyph for (whitespace and controls count
     * as covered).
     */
    covered: number;
    /**
     * The characters it has none for, each once, in text order.
     */
    missing: string[];
}

/**
 * `LookupQuery::Table`\'s answer.
 */
export interface TableFacts {
    tableId: string;
    storyId: string;
    rows: number;
    columns: number;
    headerRows: number;
    footerRows: number;
    bodyRows: number;
    tableStyle: string | null;
    /**
     * Each cell the table holds (a merged cell once, at its top-left
     * position), row by row.
     */
    cells: TableCellFacts[];
}

/**
 * `LookupQuery::WrapContour`\'s answer.
 */
export interface WrapContour {
    /**
     * The item, by its object-model address (`rectangle:u12`).
     */
    item: string;
    pageId: string | null;
    /**
     * The wrap in force (its own, else its object style\'s): its mode as
     * IDML and `frameTextWrapMode` spell it (`None`, `BoundingBoxTextWrap`,
     * `Contour`, `JumpObjectTextWrap`, `NextColumnTextWrap`) and side
     * (`BothSides`, `LeftSide`, …; absent: both).
     */
    mode: string;
    side: string | null;
    /**
     * `[top, left, bottom, right]` pt.
     */
    offsets: [number, number, number, number];
    invert: boolean;
    /**
     * The outline text keeps out of: a bounding box\'s offset box (four
     * corners), or a contour\'s item outline (each of its paths); empty
     * with the wrap off.
     */
    polygons: [number, number][][];
    /**
     * How far past `polygons` a contour\'s zone reaches (its top offset
     * and half a visible stroke); 0 for a box.
     */
    reach: number;
    /**
     * Engine ADR 1501 — which of `polygons` are holes in the outline, and
     * whether text may stand in them (always for a frame\'s own path; with
     * `insideEdges` for a contour taken from the picture).
     */
    holes: boolean[];
    openHoles: boolean;
    /**
     * Engine ADR 1501 — a contour\'s `ContourType` as IDML spells it
     * (absent: the frame\'s), and where its outline comes from: `frame`
     * (the frame\'s path), `clippingPath` (the picture\'s saved clipping
     * path), `alphaChannel` (the picture\'s alpha), or `notAvailable` (the
     * type asks for what the document does not carry — detected edges, a
     * path held only in the image file, a picture without alpha — and the
     * frame\'s path stands in). Absent for a box.
     */
    contourType: string | null;
    contourSource: string | null;
    insideEdges: boolean;
    /**
     * Engine ADR 1501 — `invert` turns this wrap inside out: a box\'s
     * always, a contour\'s only round an item with no picture in it (as
     * InDesign 2025 sets it).
     */
    invertApplies: boolean;
}

/**
 * `PackagePlan`: what the package holds.
 */
export interface PackagePlan {
    name: string;
    /**
     * Every file, in the order they are written.
     */
    files: PackagePlanFile[];
    /**
     * The files\' bytes, one after another: a file is its
     * [`PackagePlanFile::offset`] and [`PackagePlanFile::size`] in them.
     * One buffer, so the reply hands it over whole (the detached door).
     */
    bytes: number[];
    /**
     * What was collected and what was not: `document`, `pdf` and `paged`
     * (paths in the folder), `links`, `fonts`, `inks`, `lost` (what the
     * IDML does not carry) and `moduleParts`.
     */
    report: any;
    /**
     * The report as `<name> Report.txt` holds it.
     */
    reportText: string;
}

/**
 * `Provenance`: one answer per asked object, in order.
 */
export interface ProvenanceReport {
    items: PropertyProvenance[];
    /**
     * The document and the revision the answers hold for.
     */
    docId: string;
    revision: number;
}

/**
 * `RequestLineBounds` reply payload.
 */
export interface LineBounds {
    /**
     * Story offset of the line\'s first character.
     */
    lineStart: number;
    /**
     * Story offset just past the line\'s last character.
     */
    lineEnd: number;
}

/**
 * `RequestPackagePlan`: the package of the open document.
 */
export interface PackagePlanQuery {
    /**
     * The document\'s name, without its extension: the package\'s files
     * are named after it.
     */
    name: string;
    /**
     * Where the IDML\'s links point: the package\'s `Links/` folder as the
     * host spells it (a path on its disk). Absent: `Links`, relative to
     * the IDML.
     */
    linkBase?: string;
    /**
     * No `<name>.idml`.
     */
    noIdml?: boolean;
    /**
     * No `<name>.paged`.
     */
    noPaged?: boolean;
    /**
     * No linked files: each link is reported `notCollected`.
     */
    noLinks?: boolean;
    /**
     * No faces: each family is reported `notCollected`.
     */
    noFonts?: boolean;
    /**
     * No `<name> Report.txt`.
     */
    noReport?: boolean;
    /**
     * What `Instructions.txt` says instead of [`INSTRUCTIONS`].
     */
    instructions?: string;
    /**
     * The faces to collect, from the host\'s files. Absent: the faces
     * registered with the engine (`RegisterFont`).
     */
    faces?: PackageFace[];
    /**
     * Files the host can copy for links the document holds no bytes
     * for, by the link\'s URI: the plan names them and the host copies.
     */
    linkSources?: PackageLinkSource[];
    /**
     * A PDF of the document to include as `<name>.pdf`.
     */
    pdf?: number[] | null;
}

/**
 * `RequestPageDeleteConsequences`\' reply.
 */
export interface PageDeleteConsequences {
    /**
     * The document\'s pages once these are gone.
     */
    pagesLeft: number;
    /**
     * The text frames on the pages.
     */
    textFrames: number;
    /**
     * Each threaded story (two frames or more) with a frame on the
     * pages, in story order. A story in one frame is a text frame, not a
     * thread.
     */
    threads: BrokenThread[];
    /**
     * The placed pictures on the pages.
     */
    pictures: PictureOnPage[];
    /**
     * The bookmarks whose destination is on the pages.
     */
    bookmarks: number;
    /**
     * The hyperlink destinations on the pages: page destinations that
     * name one, text destinations whose text is set on one.
     */
    hyperlinkDestinations: number;
}

/**
 * `RequestProvenance`: the objects and, for each, the properties asked.
 */
export interface ProvenanceQuery {
    items: ProvenanceItem[];
}

/**
 * `RequestPsdLayersPlace` options.
 */
export interface PsdPlaceOptions {
    /**
     * The page-local point (pt) the canvas\'s top-left corner lands on.
     * Absent: the canvas is centred on the page.
     */
    origin?: [number, number] | undefined;
    /**
     * Wrap the frames in one group when there are several. Absent: true.
     */
    group?: boolean | undefined;
}

/**
 * `RequestPsdLayersPlace`\'s answer.
 */
export interface PsdPlacePlan {
    /**
     * The one batch to apply (one undo step), or `None` when the file
     * has no layer to place or could not be read.
     */
    mutation: Mutation | undefined;
    /**
     * How many frames the batch makes.
     */
    layers: number;
    /**
     * What a frame could not carry.
     */
    losses: LossEntry[];
    /**
     * The canvas\'s size on the page (pt).
     */
    width: number;
    height: number;
    /**
     * Why nothing could be planned.
     */
    error: string | undefined;
}

/**
 * `RequestSnapPoint` reply payload.
 */
export interface SnapPointResult {
    /**
     * The point after snapping; the query\'s point when nothing snapped.
     */
    point: [number, number];
    snapped: boolean;
    pointTarget?: SnapPointHit | null;
    xTarget?: SnapAxisHit | null;
    yTarget?: SnapAxisHit | null;
    segmentTarget?: SnapSegmentHit | null;
    /**
     * v77 — the angle guide, when that is what snapped.
     */
    angleTarget?: SnapAngleHit;
    /**
     * The guides to draw, same shape the translate gesture reports.
     */
    lines: SnapLine[];
    /**
     * The tolerance the query ran with, in pt.
     */
    tolerancePt: number;
}

/**
 * `RequestStyleImpact`: a style, and optionally a change of it.
 */
export interface StyleImpactQuery {
    /**
     * A style address: `style:paragraph/<id or name>`,
     * `style:character/…` or `style:object/…`.
     */
    style: string;
    /**
     * The change to dry-run: a property of the style and its new value,
     * as `set` takes them (`null` clears the style\'s own value).
     */
    change?: StyleChange;
    /**
     * The caller\'s number for the request, echoed: a host that asks
     * again while an answer is on its way keeps only the newest.
     */
    ticket?: number;
}

/**
 * `SetViewSettings` payload and `ViewSettingsApplied` reply.
 */
export interface ViewSettings {
    mode?: ViewMode;
    /**
     * v81 (engine ADR 1306) — leave the page items marked nonprinting
     * off the screen, as the export leaves them out of print (engine ADR
     * 1095): the editor\'s \"Nonprinting items\" aid off, and every proof.
     * The live build omits them, and the hit test lands on none of them.
     * Absent: shown, as InDesign\'s Normal view shows them.
     */
    hideNonprinting?: boolean;
    /**
     * v81 (engine ADR 1306) — draw the screen as a proof (editor ADR
     * 1212): no page edge on either lane and none of the live build\'s
     * degraded-asset markers (the pink of a substituted font, the cross
     * over a placed EPS or PDF whose link is missing), so the page is the
     * export\'s. A missing image keeps InDesign\'s grey placeholder, which
     * the export prints too. Absent: the editing screen.
     */
    proof?: boolean;
    /**
     * v92 (engine ADR 1391) — the separations plate view; absent: the
     * composite. Session state like the rest: never saved, never seen by
     * an export (a raster export names its own plates).
     */
    plates?: PlateViewSettings;
    /**
     * v93 (engine ADR 1397) — the session\'s view of hidden text: `true`
     * shows it, `false` hides it, whatever the document\'s preference
     * (`documentShowHiddenText`) says; the layout honours it. Never saved,
     * never undone. Absent from a `SetViewSettings` keeps the session\'s
     * choice (`setHiddenTextView` with no `show` returns to the
     * document\'s preference).
     */
    showHiddenText?: boolean;
}

/**
 * `StyleImpact`: what a style reaches, and what a change of it moves.
 */
export interface StyleImpactReport {
    /**
     * The style, named; none when the address names no style.
     */
    style: StyleRef | null;
    found: boolean;
    error: string | null;
    /**
     * The styles based on it, directly or further down.
     */
    basedOnIt: StyleRef[];
    /**
     * Paragraphs (paragraph style), runs (character style) or items
     * (object style) that use it or a style based on it.
     */
    uses: number;
    /**
     * The uses whose own value (or a nearer style\'s) wins over the
     * style\'s: a change of the style does not show there. With a change,
     * judged on its property (`overridingBasis` `path`); without one, or
     * for a property X-Ray does not explain, the uses with any local
     * override (`anyOverride`).
     */
    overridingUses: number;
    overridingBasis: string;
    /**
     * The stories the uses stand in (text styles).
     */
    stories: number;
    /**
     * The pages the uses stand on (0-based, ascending) and the uses no
     * page shows (overset).
     */
    pages: number[];
    unplaced: number;
    /**
     * With a change: the pages the dry run lays out differently (0-based
     * indices of the pages after the change), and how many pages the
     * document gains (or loses).
     */
    changedPages: number[];
    pageCountDelta: number;
    /**
     * The change was applied to the copy; false with no change or when
     * it was refused (`refused` says why).
     */
    applied: boolean;
    refused: string | null;
    /**
     * The query\'s ticket, echoed.
     */
    ticket: number | null;
    /**
     * The document and the revision the answer holds for.
     */
    docId: string;
    revision: number;
}

/**
 * panels.md gap 20 — one structured PDF-export preflight finding for
 * the export dialog\'s findings list. The wire mirror of
 * `paged_export_pdf::PreflightFinding`. `severity` is `\"warning\"` /
 * `\"error\"`; `code` is a stable machine tag (`\"font_not_embeddable\"`
 * / `\"image_missing_bytes\"`); `page_index` is the 0-based body-page
 * the finding was raised on (`None` for document-level findings).
 */
export interface PreflightFinding {
    code: string;
    severity: string;
    message: string;
    pageIndex?: number | null;
    /**
     * v91 (engine ADR 1389) — the page item the finding is about (the
     * frame of an overset story, of a missing or undecodable picture),
     * so a host can select it and go to it. Absent when the finding is
     * about no one item.
     */
    item?: ElementId;
}

/**
 * panels.md gaps 9/10/19 — one `<Section>` definition. Backs
 * `documentCollection:sections`. The Pages panel groups page
 * thumbnails by section and labels each group with its prefix +
 * numbering style; `start_page_index` + `page_count` let it draw
 * the section bands. `page_count` is computed by walking the body
 * pages between this section\'s start and the next section\'s start
 * (or the document end).
 */
export interface SectionSummary {
    /**
     * IDML `Self` id of the `<Section>`.
     */
    selfId: string;
    /**
     * `SectionPrefix` (e.g. `\"A-\"`); empty when the section has no
     * prefix or doesn\'t include it in labels.
     */
    prefix: string;
    /**
     * Page-number style — `\"arabic\"` / `\"upperRoman\"` /
     * `\"lowerRoman\"` / `\"upperAlpha\"` / `\"lowerAlpha\"`. The label a
     * panel renders next to the section band.
     */
    labelStyle: string;
    /**
     * 0-based flat body-page index where this section begins (the
     * page whose `Self` matches `PageStart`). `None` when the
     * section\'s start page can\'t be located in the built document.
     */
    startPageIndex?: number | null;
    /**
     * Number of body pages this section spans (up to the next
     * section\'s start, or the document end).
     */
    pageCount: number;
}

/**
 * v0.71.13 (ADR 163) — one footnote. Backs `documentCollection:footnotes`.
 */
export interface FootnoteSummary {
    /**
     * The note\'s `Self` id (`DeleteFootnote.footnoteId`).
     */
    selfId: string;
    storyId: string;
    /**
     * The story char offset (contiguous) of its reference.
     */
    offset: number;
    /**
     * What its reference prints (`[3]`, `iv`, …), once laid out.
     */
    label: string | null;
    /**
     * The page its note is set on, once laid out.
     */
    pageIndex: number | null;
    /**
     * The note\'s text, without its number and separator.
     */
    text: string;
}

/**
 * v38 (Wave 2, C-2 / S-05) — content-box reflow payload. Carried on
 * `MutationApplied.reflow` (and mirrored by the standalone
 * `WorkerToMainKind::FrameReflow`). `content_box` is the frame\'s
 * post-resize `GeometricBounds` `[top, left, bottom, right]` in spread
 * coords. Emitted ONLY for a `Mutation::ResizeFrame` — never for a
 * transform-only edit (the §8.5 resize-vs-transform distinction).
 */
export interface FrameReflowInfo {
    frameId: string;
    /**
     * `[top, left, bottom, right]`.
     */
    contentBox: [number, number, number, number];
}

/**
 * v38 (Wave 2, C-2 / S-05) — one link in a story\'s `NextTextFrame`
 * thread, as `RequestFrameChain` reports it (head-first). `frame_id` is
 * the frame\'s `Self` id; `next` is its `NextTextFrame` target (`None`
 * at end-of-chain). `overflow` is `true` only on the LAST link when the
 * story\'s text overflowed the chain — InDesign drops overset past the
 * final frame, so the overset flag (derived from the build\'s
 * story-level `overset_story_ids`) lands on the tail. Interior links
 * always carry `overflow: false`.
 */
export interface FrameChainLink {
    frameId: string;
    next: string | null;
    overflow: boolean;
}

/**
 * v43 (D-01) — one plugin placeholder field, as
 * `RequestDocumentPlaceholders` reports it. `offset` is the char
 * offset of the field\'s run START in its story (the address
 * `SetFieldValue` / `DeleteField` take); it is only valid until the
 * next edit — re-enumerate, don\'t cache. `value` is the cached
 * resolved display (`null` = unresolved; the run shows `<key>`).
 */
export interface PlaceholderItem {
    storyId: string;
    offset: number;
    plugin: string;
    key: string;
    value: string | null;
}

/**
 * v44 (C-6 / I-06) — one image\'s tile-miss request: the tiles a claimed
 * image lacked at `level` during the last build. `tiles` are grid origins
 * `[x, y]` in level-space px; `generation` is the pyramid revision the
 * request was computed against (the host echoes it on submit so a stale
 * reply is dropped).
 */
export interface ResourceTilesNeededWire {
    imageId: string;
    level: number;
    tiles: [number, number][];
    generation: number;
}

/**
 * v44 (C-6 / I-06) — one pyramid tile on the wire. `rgba` is tightly
 * packed RGBA8 (`width*height*4` bytes, row-major); `[x, y]` is the
 * tile\'s origin in level-space px (the provider\'s grid origin). The
 * worker interns these into its budgeted LRU tile cache; the renderer\'s
 * resource provider serves them back as `paged_renderer::ProviderTile`.
 */
export interface ProviderTileWire {
    /**
     * Tile origin x in level-space px.
     */
    x: number;
    /**
     * Tile origin y in level-space px.
     */
    y: number;
    /**
     * Pixel width of the buffer.
     */
    width: number;
    /**
     * Pixel height of the buffer.
     */
    height: number;
    /**
     * Tightly packed RGBA8, row-major. Length must be `width*height*4`.
     */
    rgba: number[];
}

/**
 * v55 — a table-cell address for cell-qualified range ops. Mirrors
 * `paged_canvas::selection::TextCellAddr` (which paged-mutate cannot depend on:
 * paged-canvas depends on THIS crate, not the other way round).
 */
export interface CellAddr {
    /**
     * The hosting `<Table>`\'s `Self` id.
     */
    tableId: string;
    row: number;
    col: number;
}

/**
 * v59 — where [`Operation::ReorderNode`] puts its target inside the
 * sibling list it already belongs to.
 *
 * **Both forms deliberately ship.** The four RELATIVE verbs are what a
 * UI and a plugin can actually express: they are read-modify-write
 * against whatever the list happens to be at apply time, so a
 * concurrent insert or delete between \"the caller read the order\" and
 * \"the engine applied the op\" cannot silently restack the wrong item —
 * there is no stale index to be wrong. They map 1:1 onto the Arrange
 * menu every DTP app ships (Illustrator\'s Object ▸ Arrange, InDesign\'s
 * Object ▸ Arrange, PowerPoint\'s Bring Forward…).
 *
 * [`ZOrderTarget::Index`] is the absolute form, and it is what makes
 * the inverse EXACT: the apply layer records the slot the node came
 * from and hands back `Index(that slot)`. It is also the honest way to
 * express \"restore this exact order\" for a drag in a layers panel.
 * Because an absolute index CAN go stale, an out-of-range `Index` is
 * rejected loudly (`OperationError::InvalidPosition`) instead of being
 * clamped — a caller working from a stale model should hear about it.
 *
 * Serialised externally-tagged (the [`FieldKind`] convention):
 * `\"front\"` / `\"back\"` / `\"forward\"` / `\"backward\"` / `{\"index\": 3}`.
 */
export type ZOrderTarget = "front" | "back" | "forward" | "backward" | { index: number };

/**
 * v65 — a story\'s grow rule on the read side ([`super::StorySummary::grow_rule`]).
 * Mirrors the `setFlowGrowRule` payload so a host can show the rule and
 * send it back unchanged.
 */
export interface StoryGrowRule {
    grow: boolean;
    /**
     * Upper bound on generated pages; `None` = the renderer\'s default.
     */
    maxPages?: number | null;
    /**
     * Generated frames copy the chain\'s last frame\'s text-frame options.
     */
    copyFrameOptions: boolean;
    /**
     * Engine ADR 1022 — the chain\'s pages\' master (the odd pages\' when
     * `evenMaster` is set); absent when the rule names none.
     */
    master?: string;
    /**
     * Engine ADR 1022 — the first page\'s master.
     */
    firstMaster?: string;
    /**
     * Engine ADR 1022 — the even pages\' master.
     */
    evenMaster?: string;
    /**
     * Engine ADR 1022 — where the chain\'s first page must fall; absent for
     * any page (`newPage`).
     */
    sectionStart?: SectionStartSpec;
}

/**
 * v65 — one style definition\'s settable properties
 * (`RequestStyleProperties`). `entries` uses the inspector\'s row shape;
 * every value is `Some` (a style has one value per field, never \"mixed\").
 */
export interface StyleProperties {
    collection: StyleCollection;
    styleId: string;
    name?: string | null;
    /**
     * The style\'s `BasedOn` reference, verbatim.
     */
    basedOn?: string | null;
    entries: PropertyEntry[];
}

/**
 * v66 (RFI C-69) — `RequestTextOutlines` reply payload: the frame\'s
 * composed glyphs as closed outlines, in PAGE space (the space
 * `insertPath` takes), grouped into one run per fill colour so each
 * becomes one compound path. Outlines are exactly the shapes the
 * renderer fills (the same `FillPath` commands), so what is inserted
 * looks like what was on screen. Stroked text, gradients on text and
 * overset text are not included; `skipped_glyphs` and `overset` say so.
 */
export interface TextOutlinesResult {
    id: ElementId;
    pageId: PageId;
    runs: TextOutlineRun[];
    /**
     * Glyphs left out (stroked, or a non-solid paint).
     */
    skippedGlyphs?: number;
    /**
     * The frame\'s story has text no frame shows.
     */
    overset?: boolean;
    /**
     * The other frames of its thread: what they show is not in `runs`.
     */
    thread?: ElementId[];
}

/**
 * v70 — `ClearFontRegistry`\'s optional payload.
 */
export interface ClearFontRegistryPayload {
    scope?: FontScope;
}

/**
 * v70 — which registry a `RegisterFont` / `ClearFontRegistry` addresses.
 * `document` is the registry document text lays out with (and the one
 * `FontSummary.isMissing` and substitution tracing read); `sceneLayer` is
 * consulted by plugin scene-layer text only, ahead of the document\'s.
 */
export type FontScope = "document" | "sceneLayer";

/**
 * v71 — a refused host-object call: the registry\'s `ObjectErrorCode`
 * (`unknownAddress`, `unknownPath`, `invalidValue`, `readOnly`,
 * `denied`, `unmapped`, `failed`, …), its reason, and for a batch the
 * index of the op that failed.
 */
export interface HostObjectError {
    code: string;
    reason: string;
    index?: number | null;
}

/**
 * v71 — one call a suspended script makes on the host\'s object
 * registry (ADR 323 `host.objects`). Addresses, selectors and op values
 * are the registry\'s own spelling; core never interprets a `plugin:`
 * address.
 */
export type HostObjectCall = { op: "get"; address: string; path: string } | { op: "batch"; ops: unknown[] } | { op: "query"; selector: string } | { op: "schema"; target: string } | { op: "invoke"; id: string; args?: unknown } | { op: "commands"; owner?: string };

/**
 * v71 — the host\'s answer to one `HostObjectCall`: `value` on success,
 * `error` when the registry refused (the script sees an exception
 * carrying `code`).
 */
export interface HostObjectAnswer {
    value?: unknown;
    error?: HostObjectError | null;
}

/**
 * v71 — the value of the `swatch.color` virtual path.
 */
export interface SwatchColorSpec {
    /**
     * `CMYK` | `RGB` | `LAB`.
     */
    space: string;
    /**
     * The components in `space` (4 for CMYK, 3 for RGB and LAB).
     */
    value: number[];
    /**
     * `Process` | `Spot` | …; absent keeps the swatch\'s model.
     */
    model?: string | null;
    /**
     * Percent; absent keeps the swatch\'s tint.
     */
    tint?: number | null;
}

/**
 * v77 (engine ADR 1030) — one named undo step on the wire.
 */
export interface UndoLogEntryWire {
    /**
     * What `UndoTo` / `RedoTo` name.
     */
    appliedSeq: number;
    /**
     * The step\'s name: the caller\'s words, or the engine\'s English
     * default.
     */
    label: string;
    /**
     * The derivation key of an engine default (`moveFrame`,
     * `set:fillColor`, `gesture:rotate`, `batch`, `script`), for a host
     * that translates the defaults it knows; `None` when a caller named
     * the step.
     */
    key?: string | null;
    /**
     * v92 (engine ADR 1394) — the story the step edited: a text edit\'s,
     * a range write\'s, a text frame\'s. History groups typing by it.
     */
    storyId?: string;
    /**
     * v92 (engine ADR 1394) — the page the step\'s text or item is on now
     * (the step\'s paragraph\'s, else the item\'s); absent when it is on
     * none (overset text, the pasteboard, a document setting).
     */
    pageId?: string;
    /**
     * v92 (engine ADR 1394) — the text the step typed, deleted or
     * formatted, whitespace collapsed, at most 40 characters (an ellipsis
     * after a longer one).
     */
    snippet?: string;
    /**
     * v92 (engine ADR 1394) — when the step was last written, in
     * milliseconds since the Unix epoch (the host\'s clock); a step undone
     * and redone keeps its time.
     */
    at?: number;
}

/**
 * v77 — the angle guide the query was pulled onto.
 */
export interface SnapAngleHit {
    /**
     * The point the guide runs through (page-local).
     */
    through: [number, number];
    /**
     * Its direction, degrees clockwise from the +x axis on screen.
     */
    angle: number;
}

/**
 * v77 — what a snap line shows. Absent on the wire ⇒ `Alignment`.
 */
export type SnapLineKind = "alignment" | "spacing" | "angle";

/**
 * v78 rider (engine ADR 1026) — one page of a master spread.
 */
export interface MasterPageEntry {
    selfId: string;
    /**
     * `[width, height]` in points.
     */
    sizePt: [number, number];
    /**
     * The master this master is based on (the page\'s `AppliedMaster`).
     */
    appliedMaster?: string | null;
    /**
     * The items of the masters below it that this master hides.
     */
    overrideList?: string[];
    /**
     * The page\'s `x-paged:` plugin metadata (a layout\'s name, type and
     * preserve flag in a deck).
     */
    pluginMetadata?: PluginMetadataEntry[];
}

/**
 * v79 (engine ADR 1011, amendment 1) — how a marquee takes an item
 * (`UXI-SEL-008`): `Intersect`, everything its rectangle touches (the
 * default, and what a marquee always did); `Contain`, only what lies
 * wholly inside it. The editor picks one by the drag\'s direction.
 */
export type MarqueeMode = "intersect" | "contain";

/**
 * v79 (engine ADR 1011, amendment 1) — what a marquee answers with, the
 * rule a click follows (`UXI-SEL-009`, `UXI-SEL-011`). Without a scope a
 * marquee answers the leaves it took, as it always did.
 */
export type MarqueeScope = { kind: "document" } | { kind: "group"; id: string };

/**
 * v79 (engine ADR 125, amendment 2) — the kind of target a snap landed on.
 * The declaration order is the ranking among targets at the same
 * distance (`UXI-SNP-001`, `UXI-SNP-004`): the explicit references (ruler
 * guides, margins, columns, the page, the grid) before the other items\'
 * geometry, and equal spacing after both.
 */
export type SnapTargetKind = "guide" | "margin" | "column" | "pageEdge" | "pageCenter" | "grid" | "baseline" | "objectEdge" | "objectCenter" | "objectPoint" | "equalSpacing" | "angle" | "point" | "pixel";

/**
 * v80 (engine ADR 1302) — why an Alt-drag cannot copy its selection
 * (`UXI-SEL-007`, D-16): the item that stops the copy and the reason, in
 * words a user can read. The copy is all or nothing: one item that cannot
 * be copied stops it whole.
 */
export interface DuplicateRefusal {
    id: ElementId;
    reason: string;
}

/**
 * v91 (engine ADR 1389) — a face the text asks for and the face that sets
 * it.
 */
export interface FontFaceResolution {
    /**
     * The style the runs ask for (`Bold`, `Italic`, …); `None` unstyled.
     */
    requestedStyle: string | null;
    /**
     * The family and style of the face that sets them; `None` when no
     * face does (no fallback face either) or its name cannot be read.
     */
    resolvedFamily: string | null;
    resolvedStyle: string | null;
    /**
     * The face is not the family\'s own: a substitute sets the text.
     */
    substituted: boolean;
    /**
     * Runs set in this face.
     */
    runs: number;
    /**
     * v92 (engine ADR 1394) — the pages whose text asks for this face, in
     * page order: each page a paragraph holding such a run starts on (a
     * cell\'s or a footnote\'s run counts for its host paragraph). Empty
     * when none is laid out (overset, or a parent spread\'s story).
     */
    pages?: string[];
    /**
     * v92 (engine ADR 1394) — the first run that asks for it, in story
     * order: where a panel opens the face\'s issue.
     */
    firstUse?: FontUse;
}

/**
 * v91 (engine ADR 1389) — a missing face, as a load reports it: the family
 * and style the text asks for, the face that sets it instead, and how
 * many runs.
 */
export interface FontAlert {
    family: string;
    requestedStyle: string | null;
    resolvedFamily: string | null;
    resolvedStyle: string | null;
    runs: number;
}

/**
 * v91 (engine ADR 1389) — the facts of one run of a mixed range.
 */
export interface RunFacts {
    /**
     * The run\'s characters within the range (story character offsets,
     * `start..end`).
     */
    start: number;
    end: number;
    /**
     * The paragraph it stands in (0-based).
     */
    paragraph: number;
    paragraphStyle: StyleRef;
    /**
     * None for `[No character style]`.
     */
    characterStyle: StyleRef | null;
    /**
     * Character properties, then paragraph properties, as
     * `TextFacts.properties` lists them.
     */
    properties: PropertyFact[];
    /**
     * How many of `properties` are local overrides.
     */
    overrides: number;
}

/**
 * v91 (engine ADR 1389) — what a check checked: the job a preflight or an
 * export ran, sent with `ExportPdfBegin` and echoed on `PdfExported`, so a
 * host keeps a result with the job it answers and drops a late one whose
 * job is not the one it asked for. The engine reads none of it.
 */
export interface CheckJob {
    /**
     * `pdf`, `layout`, `file`, … — the kind of check.
     */
    kind: string;
    /**
     * The output format or standard (`pdf17`, `pdfx4`, …).
     */
    standard?: string;
    /**
     * The named profile, when one was used.
     */
    profile?: string;
    /**
     * The first and last page checked (1-based, inclusive); absent: all.
     */
    pageFrom?: number;
    pageTo?: number;
    /**
     * The data set (or record) the check ran with.
     */
    dataset?: string;
    /**
     * The host\'s summary of the links\' state when it ran.
     */
    linkState?: string;
}

/**
 * v92 (engine ADR 1390) — why a find hit is not one a change takes.
 */
export type FindSkip = "locked" | "hidden" | "parent" | "overset";

/**
 * v92 (engine ADR 1391) — `RequestInkAt`\'s reply: the inks the press puts
 * down at a point of a page, read off the separations plate view (knockout
 * and overprint as printed, the Ink Manager\'s routing applied).
 *
 * `unmeasuredPct` is how much of the pixel is content the plates cannot
 * measure (an RGB or Lab colour, a gradient, a picture, an effect): above
 * 0, `totalPct` counts the measured inks only and is a floor, not the
 * reading.
 */
export interface InkAtReading {
    pageId: PageId;
    /**
     * The point read, page pt.
     */
    point: [number, number];
    /**
     * Every plate the page puts ink on after the Ink Manager\'s routing:
     * the four process plates, then the spot plates.
     */
    plates: InkAtPlate[];
    /**
     * Total area coverage at the point, percent: the plates\' tints summed.
     */
    totalPct: number;
    /**
     * 0..=100 — see the type docs.
     */
    unmeasuredPct: number;
}

/**
 * v92 (engine ADR 1391) — how the plate view shows its plates.
 */
export type PlateViewMode = "color" | "gray";

/**
 * v92 (engine ADR 1391) — one plate\'s ink at a point.
 */
export interface InkAtPlate {
    /**
     * As [`PlateCoverageSummary::ink_id`]: a process ink\'s name in lower
     * case, a spot plate\'s swatch id.
     */
    inkId: string;
    /**
     * Display name, as [`PlateCoverageSummary::name`].
     */
    name: string;
    isSpot: boolean;
    /**
     * The plate\'s tint at the point, 0..=100.
     */
    tintPct: number;
}

/**
 * v92 (engine ADR 1391) — the separations plate view: which plates show,
 * and how. A plate is `cyan`, `magenta`, `yellow`, `black` or a spot
 * ink\'s swatch id (`Color/<id>`, the ids of the `inks` collection). The
 * Ink Manager\'s conversion and aliases apply: a spot converted to
 * process shows on the process plates, an aliased one on its target\'s
 * plate, and a plate named here that nothing routes to stays paper.
 */
export interface PlateViewSettings {
    plates?: string[];
    mode?: PlateViewMode;
}

/**
 * v92 (engine ADR 1394) — where a face is first asked for: a story and the
 * character its run starts at (story characters, no paragraph separators,
 * as every story range counts; a cell\'s or a footnote\'s run: its host
 * paragraph\'s start).
 */
export interface FontUse {
    storyId: string;
    offset: number;
}

/**
 * §21 advanced prepress — one ink plate\'s coverage on one page.
 *
 * `area_pct` is the share of the WHOLE page this plate puts any ink
 * on — the \"does this plate earn its pass on press\" number.
 * `max_tint_pct` / `mean_tint_pct` describe how heavily, over the
 * inked pixels only.
 */
export interface PlateCoverageSummary {
    /**
     * `\"cyan\"` / `\"magenta\"` / `\"yellow\"` / `\"black\"` for the process
     * inks; the spot swatch\'s `Color/<id>` for a named ink — the same
     * id `InkSummary::spot_id` uses, so the Ink Manager and this
     * surface address the same ink.
     */
    inkId: string;
    /**
     * Display name: `\"Cyan\"` … `\"Black\"`, or the spot swatch\'s
     * palette name (falling back to its id).
     */
    name: string;
    isSpot: boolean;
    areaPct: number;
    maxTintPct: number;
    meanTintPct: number;
}

/**
 * §21 advanced prepress — one page\'s ink-coverage reading, produced
 * by rasterising the page and reading the CPU rasterizer\'s per-ink
 * plane state.
 *
 * # Read `separated_pct` before quoting any other number
 *
 * The raster lane only decomposes a pixel into inks when the draw
 * that made it carried a CMYK or spot swatch. Placed images, RGB and
 * Lab swatches, gradients, and anything inside a blend group carry no
 * ink decomposition — those pixels are **unknown**, not blank, and
 * every statistic below excludes them. `separatedPct` is how much of
 * the page was actually measured. A `maxTacPct` of 340 over a
 * `separatedPct` of 4 is a statement about 4% of the page.
 *
 * Nothing here estimates the unknown pixels. The renderer\'s RGB→CMYK
 * map is 100%-GCR (a rich black inverts to K-only / 100% TAC where a
 * real coated profile gives ~300%), so folding it in would make the
 * headline figure confidently wrong exactly where operators check it.
 */
export interface InkCoverageSummary {
    pageId: PageId;
    pageIndex: number;
    /**
     * Whether the page has an ink lane. Always `true` since engine
     * ADR 1380: a CMYK or spot swatch keeps its inks with or without a
     * CMYK working profile, so the figures below are the document\'s
     * numbers. An engine before it answered `false` without a profile,
     * every figure then structurally zero, which a surface must not
     * render as a page of RGB artwork.
     */
    separationAvailable: boolean;
    /**
     * Sampling resolution of the analysis render, in dpi. An area
     * measurement is dpi-independent for solid tints; anti-aliased
     * edges dilute their ink with the paper they partly cover, so
     * sub-pixel hairlines under-report. Check hairline rich blacks
     * against `SwatchSummary::totalAreaCoveragePct`, which is exact.
     */
    analysisDpi: number;
    /**
     * The total-area-coverage limit `overLimitPixels` was counted
     * against, in percent.
     */
    limitPct: number;
    totalPixels: number;
    separatedPixels: number;
    /**
     * `separatedPixels / totalPixels`, 0..=100. The honesty
     * denominator — see the type docs.
     */
    separatedPct: number;
    maxTacPct: number;
    meanTacPct: number;
    overLimitPixels: number;
    /**
     * Share of the SEPARATED pixels over the limit, 0..=100.
     */
    overLimitPct: number;
    /**
     * Four process plates always, then one per spot ink used on the
     * page. A blank process plate still appears — \"Cyan: 0%\" is
     * itself a reading.
     */
    plates: PlateCoverageSummary[];
    /**
     * 81 counts over the separated pixels, bucket `i` covering
     * `[i·10%, (i+1)·10%)` of total area coverage (so 0–800%, which
     * leaves room for spot plates above the 400% process ceiling).
     * Lets a panel re-threshold the ink limit with a slider and no
     * re-render.
     */
    histogram: number[];
}

export interface CaretGeometry {
    pageId: PageId;
    frameId: string | null;
    /**
     * Page-local x of the caret leading edge.
     */
    xPt: number;
    /**
     * Page-local y of the caret top (baseline - ascent).
     */
    topPt: number;
    /**
     * Total caret height (ascent + descent).
     */
    heightPt: number;
}

export interface ExportPdfWireOptions {
    /**
     * \"pdf17\" (default) | \"pdfx4\" | \"pdfx1a\" | \"pdfx3\" (engine ADR
     * 1335). Every PDF/X level needs an output intent.
     */
    standard?: string | null;
    /**
     * Engine ADR 1336 — how a \"pdfx1a\" or \"pdfx3\" export flattens
     * transparency: \"vector\" (opaque pieces where the colours allow,
     * an image of the page elsewhere) | \"raster\" (an image wherever
     * transparency acts) | \"none\" (the default: a page that holds
     * transparency is refused). The other standards ignore it.
     */
    flattener?: string | null;
    /**
     * The flattener\'s resolutions: \"high\" (default) | \"medium\" | \"low\".
     */
    flattenerPreset?: string | null;
    /**
     * Text on a flattened page: \"live\" (default) | \"outlines\".
     */
    flattenText?: string | null;
    /**
     * Output-intent profile NAME, resolved against the worker\'s
     * registered profile registry. `None` ⇒ the document\'s own
     * (`SetColorSettings`), else the active working space profile.
     */
    outputIntentProfile?: string | null;
    /**
     * Human-readable output condition for the OutputIntent dict.
     */
    outputCondition?: string | null;
    /**
     * \"preserveNumbers\" (default) | \"convertToDestination\".
     */
    colorPolicy?: string | null;
    /**
     * Engine ADR 1377 — where \"convertToDestination\" converts colours:
     * \"outputIntent\" (default: the output intent\'s CMYK) | \"srgb\" (every
     * colour as the sRGB the document shows, transparency blended in
     * RGB).
     */
    colorDestination?: string | null;
    /**
     * Engine ADR 1377 — which colour spaces carry their ICC profile:
     * \"all\" (default) | \"rgb\" (RGB colours and pictures that carry one) |
     * \"tagged\" (pictures that carry one) | \"none\". A PDF/X level keeps
     * the profiles it requires.
     */
    iccProfiles?: string | null;
    /**
     * Engine ADR 1377 — under \"srgb\", 100 % black ink as RGB black.
     */
    richBlack?: boolean | null;
    /**
     * 0-based inclusive page range; both `None` = all pages.
     */
    pageFrom?: number | null;
    pageTo?: number | null;
    /**
     * The pages by their 0-based indices, in the place of the range: the
     * file holds them in document order.
     */
    pages?: number[] | null;
    cropMarks?: boolean;
    registrationMarks?: boolean;
    colorBars?: boolean;
    pageInfo?: boolean;
    marksOffsetPt?: number | null;
    /**
     * Bleed override in pt (top, inside/left, bottom,
     * outside/right); `None` = the document\'s declared bleed.
     */
    bleedOverridePt?: [number, number, number, number] | null;
    /**
     * Resample images above this effective ppi; `None` = never.
     */
    downsamplePpi?: number | null;
    /**
     * Engine ADR 1355 — the effective ppi above which a colour picture
     * is resampled to `downsamplePpi`; `None` = 1.25 × the target.
     */
    downsampleAbovePpi?: number | null;
    /**
     * Greyscale pictures\' target and threshold; `None` = the colour ones.
     */
    grayDownsamplePpi?: number | null;
    grayDownsampleAbovePpi?: number | null;
    /**
     * Monochrome (1-bit) pictures\' target and threshold; `None` = never
     * resampled.
     */
    monoDownsamplePpi?: number | null;
    monoDownsampleAbovePpi?: number | null;
    /**
     * \"keep\" (default: a JPEG passes through, the rest Flate) |
     * \"zip\" | \"jpeg\" | \"auto\" (JPEG for continuous tone, Flate for
     * flat art).
     */
    imageCompression?: string | null;
    /**
     * JPEG quality, 1-100, where a picture is JPEG-encoded (default 90).
     */
    jpegQuality?: number | null;
    /**
     * Engine ADR 1355 — embed a font whole when the pages use at least
     * this percentage of its glyphs; `None` = always subset.
     */
    fontSubsetBelow?: number | null;
    /**
     * Engine ADR 1355 — a plain PDF\'s header version, \"1.4\" to \"1.7\
     * (the default); the PDF/X levels fix their own.
     */
    pdfVersion?: string | null;
    /**
     * Engine ADR 1355 — the document\'s hyperlinks as Link annotations;
     * `None` = yes.
     */
    hyperlinks?: boolean | null;
    /**
     * Engine ADR 1355 — the document\'s slug area inside the media box.
     */
    includeSlug?: boolean;
    /**
     * Raster resolution for effect soft-mask stamps (default 150).
     */
    effectDpi?: number | null;
    /**
     * Engine ADR 1377 — how effect rasters are compressed: \"zip\
     * (default, lossless) | \"jpeg\" (at `jpegQuality`).
     */
    effectCompression?: string | null;
    /**
     * \"outline\" (default) | \"fail\".
     */
    restrictedFontPolicy?: string | null;
    /**
     * Document title for Info/XMP.
     */
    title?: string | null;
    /**
     * ADR 171 — write the document\'s bookmarks as the PDF\'s outline
     * (InDesign\'s Include Bookmarks). Off by default, as in InDesign\'s
     * print presets.
     */
    bookmarks?: boolean;
    /**
     * Engine ADR 1054 — write the PDF\'s outline from the document\'s
     * headings (paragraphs whose style role-maps to `H1`-`H6`, nested by
     * level) instead of its bookmarks: Word\'s \"Create bookmarks using
     * Headings\". Off by default; takes precedence over `bookmarks`.
     */
    headingOutline?: boolean;
    /**
     * Engine ADR 1055 — write the document\'s comments as PDF annotations:
     * a Text annotation per thread at its place, a reply annotation per
     * reply, a review-state annotation for a resolved thread, as Acrobat\'s
     * Comment tool writes them. Off by default, so a file sent for print
     * carries no review remarks.
     */
    comments?: boolean;
    /**
     * ADR 182 — Create Tagged PDF: the document\'s logical structure
     * (stories and their paragraphs) with `/MarkInfo` and `/Lang`. Off
     * by default, as in InDesign\'s print presets.
     */
    tagged?: boolean;
    /**
     * Engine ADR 1500 — InDesign\'s \"Use for Reading Order in Tagged PDF\":
     * a tagged PDF\'s structure follows the document\'s articles, each an
     * Article holding its members in order (a text frame\'s story, a
     * graphic as a Figure), then the stories no article holds. Off: the
     * stories in document order. Read only with `tagged`.
     */
    articlesReadingOrder?: boolean;
}

export interface FrameBounds {
    left: number;
    top: number;
    right: number;
    bottom: number;
}

export interface LivePaintEdge {
    id: string;
    /**
     * The numbers of the paths that draw it.
     */
    inputs: number[];
    outline: PlannedOutline;
    /**
     * Whether a path draws it; one that only closes a path cannot be
     * painted.
     */
    drawn: boolean;
}

export interface LivePaintFace {
    id: string;
    outline: PlannedOutline;
    /**
     * The gaps that open it: it cannot be painted.
     */
    gaps: string[];
}

export interface LivePaintGap {
    id: string;
    /**
     * The number of the open path.
     */
    input: number;
    from: [number, number];
    to: [number, number];
    /**
     * Which of the two ends meets no other path.
     */
    dangling: [boolean, boolean];
    /**
     * Whether the group\'s gap size closes it.
     */
    bridged: boolean;
}

export interface LivePaintQuestion {
    /**
     * `updateRecipe` takes the answer under it.
     */
    id: string;
    /**
     * `split`: a painted region or edge is in parts. `merged`: differently
     * painted ones are one.
     */
    kind: LivePaintChange;
    target: LivePaintTarget;
    from: string[];
    to: string[];
    /**
     * The swatches concerned; none for no fill.
     */
    paints: (string | null)[];
}

export interface NumberingListSummary {
    selfId: string;
    name: string;
    /**
     * `ContinueNumbersAcrossStories`. Default `false` when the IDML
     * doesn\'t specify.
     */
    continueAcrossStories: boolean;
    /**
     * `ContinueNumbersAcrossDocuments` (round-trip only). Default
     * `false`.
     */
    continueAcrossDocuments: boolean;
}

export interface PaintedEdge {
    edge: string;
    stroke: string;
    weight: number;
    /**
     * The path that strokes it.
     */
    item: ElementId | null;
}

export interface PaintedFace {
    face: string;
    /**
     * Its swatch; none for no fill.
     */
    fill: string | null;
    /**
     * The shape that fills it.
     */
    item: ElementId | null;
}

export interface PerspectiveHandleAt {
    handle: PerspectiveHandle;
    point: [number, number];
}

export interface PerspectivePlaneAt {
    plane: PerspectivePlane;
    /**
     * None for a plane seen from its edge.
     */
    corners: [[number, number], [number, number], [number, number], [number, number]] | null;
    /**
     * The sides of its cells, each from end to end.
     */
    lines: [[number, number], [number, number]][];
}

export interface PlannedOutline {
    /**
     * The item it is of, for one that moves; none for a new one.
     */
    item: ElementId | null;
    anchors: PathAnchorTriple[];
    subpathStarts: number[];
    subpathOpen: boolean[];
}

export interface RunningHeader {
    pageId: PageId;
    pageNumber: number;
    /**
     * Most recent heading at-or-before this page. Empty before the
     * first heading.
     */
    text: string;
    level: number;
}

export interface TocEntry {
    level: number;
    text: string;
    /**
     * 1-based body page number, or 0 if the entry\'s host story
     * has no body-page placement (orphan).
     */
    pageNumber: number;
    /**
     * Original IDML paragraph style name the entry was matched
     * against — useful for debugging / styling.
     */
    includeStyle: string;
}

export type AnchorId = string;

export type ConstraintAxis = "horizontal" | "vertical";

export type ConstraintKind = "align" | "equal-spacing" | "max-lines" | "min-gap" | "fits" | "margin";

export type ConstraintStatus = "holds" | "broken" | "unknown";

export type GuideOrientationWire = "vertical" | "horizontal";

export type LivePaintChange = "split" | "merged";

export type LivePaintTarget = "face" | "edge";

export type PageId = string;

export type ProtocolVersion = number;

export type SnapshotError = { kind: "unknownPage"; details: { page_id: PageId } } | { kind: "pngEncode"; details: string } | { kind: "encode"; details: string } | { kind: "invalidWidth"; details: number } | { kind: "invalidClip" } | { kind: "tooLarge"; details: { width_px: number; height_px: number } } | { kind: "nothingDrawn" };


/**
 * Worker-side state holder. The JS worker creates one of these
 * per worker lifetime and forwards `MessageEvent.data` to
 * `handle_message` after JSON parsing.
 */
export class CanvasWorker {
    free(): void;
    [Symbol.dispose](): void;
    /**
     * v93 (engine ADR 1396) — the active document's id: the one the raw
     * methods below, the presenter and the gesture buffer act on;
     * `undefined` when none is.
     */
    activeDocument(): string | undefined;
    /**
     * Write a page: a module's frame (`paged-view-scene` bytes, in
     * points) as large as the paper. Returns `false`, and writes no
     * page, when it shows pictures or is set in stand-ins that are not
     * here; the host sends it again when it has given them, or
     * `anyway`.
     */
    addViewPdfPage(scene: Uint8Array | number[], anyway: boolean): boolean;
    /**
     * v76 (engine ADR 1004 amendment) — `mutateWithBytesDirect` applied
     * INTO the undo step `appliedSeq` names, as `amendMutation` does
     * for a JSON mutation. Returns the `Mutate` reply envelope as JSON
     * (`notAmendable` when the step may no longer be joined).
     */
    amendWithBytesDirect(seq: number, applied_seq: number, mutation_json: string, bytes: Uint8Array | number[], doc?: string | null): string;
    /**
     * Start a PDF of pages that are no document's (engine ADR 1586):
     * `addViewPdfPage` for each, then `finishViewPdf`. One that was
     * under way is dropped. `title` is what a reader shows for the file.
     */
    beginViewPdf(title?: string | null): void;
    /**
     * Drop the PDF that is under way.
     */
    cancelViewPdf(): void;
    /**
     * Phase 3 — caret geometry for a JSON-encoded
     * `ContentSelection`. Returns a JSON-encoded `CaretGeometry`
     * or `null` when the selection's story has no captured
     * layout. The Overlay calls this on selection change to
     * position the caret.
     */
    caretGeometryJson(selection_json: string): string | undefined;
    /**
     * The decoded-pixels door: encoded image bytes (any format the
     * engine places: PNG, JPEG, TIFF, PSD, WebP, …) decoded the way the
     * renderer decodes a placed picture (colour converted to sRGB,
     * straight alpha), shrunk so neither side exceeds `max_dim` when
     * given, as `{ width, height, rgba }` with `rgba` a `Uint8Array`;
     * `undefined` when the bytes do not decode. A PDF's or Illustrator
     * file's 1-based `page` (absent: the first) is drawn, its longer
     * side `max_dim` pixels. A pure read: no document is touched.
     */
    decodeImageDirect(bytes: Uint8Array | number[], max_dim?: number | null, page?: number | null): object | undefined;
    /**
     * The file, as `{ bytes, pages, missingFaces, outlinedFaces }`:
     * `bytes` a `Uint8Array`, and the faces that are not here (their
     * text is set in another) and those that may not be embedded (their
     * text is drawn), by name.
     */
    finishViewPdf(): object;
    /**
     * Let the pictures go; the next page names the ones it shows again.
     */
    forgetViewPdfPictures(): void;
    /**
     * Why the GPU device was lost (a GPU-process crash, a driver
     * reset), once it has been; `undefined` while it serves or when
     * there is no presenter. Every `presentFrame` returns `false`
     * after a loss — this is how the worker tells a lost device from
     * a skipped frame.
     */
    gpuLostReason(): string | undefined;
    /**
     * Whether the GPU can draw: a presenter exists and its device
     * has not been lost. Cheap.
     */
    gpuReady(): boolean;
    /**
     * `handleMessage` for a reply that carries a file: an export
     * (`pdfExported`, `idmlExported`, `pagedExported`,
     * `swatchLibraryExported`) or `snapshotReady` answers with its
     * byte field empty and a top-level `detached: { field, len }`;
     * `takeDetachedBytes` then hands the bytes out as a `Uint8Array`.
     * Every other reply is `handleMessage`'s.
     */
    handleMessageDetached(input: string): string;
    /**
     * Handle one main-thread message. Input is the JSON string the
     * JS side produced via `JSON.stringify(msg)`; output is the
     * JSON string it should `JSON.parse` and post back. Returning a
     * string (rather than a wasm-bindgen-serialised object) keeps
     * the boundary simple — no nested serde-wasm-bindgen
     * conversions, just text in and text out.
     *
     * The dispatch itself lives in [`crate::dispatch::WorkerCore`]
     * (cfg-agnostic, natively tested); the shell supplies the
     * `js_sys::Date` clock and applies the returned GPU
     * [`CacheEffect`] to its Vello scene cache.
     */
    handleMessage(input: string): string;
    /**
     * Initialise the WebGPU + Vello surface presenter against
     * `canvas`. Async because the browser's adapter and device
     * requests are Promise-based. On success the worker can call
     * `presentFrame` per render tick; on failure the worker
     * stays on the CPU snapshot-blit fallback path.
     *
     * `width` / `height` are device-pixel dimensions; the JS
     * caller passes `canvas.width` and `canvas.height` which it
     * has already sized to `cssWidth * dpr`.
     */
    initGpu(canvas: OffscreenCanvas, width: number, height: number): Promise<boolean>;
    /**
     * Direct binary entry point for `loadDocument`. Bypasses the
     * JSON channel so multi-MB IDMLs don't have to ride as a
     * 8×-inflated `number[]` array (which on wasm32 trips the
     * 2 GB `Vec::with_capacity` cap during serde parse — the
     * megapacks ≥100 MB panic with "capacity overflow" through
     * the JSON path). Returns a JSON string that the JS side
     * parses with the same `WorkerToMain` shape `handleMessage`
     * would produce — `documentLoaded` on success, `loadFailed`
     * otherwise. v84 (engine ADR 1314) — `firstPages` (page indices)
     * loads progressively: those pages composed first, the document
     * answered provisional, the rest composed by `composeNext`.
     *
     * v93 (engine ADR 1396) — `doc` names the document a replacing load
     * replaces (absent: the active one); `open: "add"` opens it beside
     * the open documents.
     */
    loadDocumentDirect(seq: number, bytes: Uint8Array | number[], font?: Uint8Array | number[] | null, cmyk_icc_profile?: Uint8Array | number[] | null, first_pages?: Uint32Array | number[] | null, doc?: string | null, open?: string | null): string;
    /**
     * S-13 — measure a text run against the loaded document's font
     * registry. Returns a plain JS object
     * `{ advance, ascender, descender }` (all in POINTS;
     * `descender` is negative per the OpenType convention) or
     * `null` when the family resolves to no face (and no default font
     * is registered). With no document loaded the session's faces
     * measure, as a module's frame sets them. `style` is IDML's
     * `FontStyle` ("Bold", "Italic", …) or omitted. A READ — no
     * protocol / wire change, no mutation, no undo-log touch. The
     * face resolution uses the renderer's styled → bare-family →
     * document-default fallback, so an unknown `family` falls back
     * to the default face when one is registered.
     */
    measureText(family: string, style: string | null | undefined, text: string, size_pt: number): any;
    /**
     * v66 — apply one wire `Mutation` (JSON; a `batch` too) whose
     * first `replaceImageBytes` with `bytes: []` takes `bytes` — the
     * commit lane for processed pixels without a `number[]`. Returns
     * the `Mutate` reply envelope as JSON.
     */
    mutateWithBytesDirect(seq: number, mutation_json: string, bytes: Uint8Array | number[], doc?: string | null): string;
    /**
     * A canvas for a module's own frames, beside the pages'
     * ([`ViewCanvas`]); `free` lets it go.
     */
    newView(): ViewCanvas;
    constructor();
    /**
     * v84 (engine ADR 1314) — whether page `index` is composed: a page
     * a progressive load has not composed yet is empty and is not
     * drawn (the render loop shows its place only).
     */
    pageComposed(index: number): boolean;
    /**
     * Number of pages in the loaded document, or 0 if no
     * document is loaded.
     */
    pageCount(): number;
    /**
     * One page for the worker's render loop, by index (wasm-bindgen
     * carries a `Vec<JsValue>` poorly, so the loop iterates); `None`
     * past the end. The JS array is `[page_id, w_pt, h_pt, x_pt, y_pt,
     * left_from, left_to, right_from, right_to]`. `x_pt` / `y_pt` (v77)
     * are the page's top-left on the canvas (engine ADR 1011): the
     * pages of a spread side by side, the spreads stacked down the
     * canvas. The four joins (v93, amendment 2) are page-local pt:
     * from and to down the left edge where it meets the page beside it
     * in its spread, then down the right edge; an edge that stands free
     * has 0 and 0. The worker draws no paper edge along a join.
     */
    pageInfo(index: number): Array<any> | undefined;
    /**
     * The engine's work counters (`paged_compose::perf`) since the
     * worker started: font bytes hashed, images decoded by the build
     * and materialised into page scenes, page scenes built, grow
     * passes, story emits. A harness reads it before and after an
     * action to see how much work that action did — the same counts
     * core's `perf_budgets` tests assert natively, plus the scene
     * counts that exist only on this target.
     */
    perfCounters(): object;
    /**
     * Engine ADR 1537 — what `bytes` are as a picture, by their
     * content: `{ format, width, height, pages }`, the size in points
     * (a pixel is one) of a PDF's 1-based `page` (absent: the first);
     * `undefined` when the engine does not draw them. A pure read.
     */
    pictureInfoDirect(bytes: Uint8Array | number[], page?: number | null): object | undefined;
    /**
     * v66 — a frame's placed image as `{ uri, width, height, encoded }`
     * with `encoded` a `Uint8Array`, or `undefined` when there is none
     * (the cases `placedAssetBytes` answers `found: false`).
     */
    placedAssetBytesDirect(element_id: string, doc?: string | null): object | undefined;
    /**
     * Render the visible pages at the current camera into the
     * bound surface. Camera operates in CSS pixels; the
     * presenter applies `dpr` internally as we bake it into the
     * per-page transforms below. `rotation` (radians, clockwise on
     * screen) turns the view about the document origin (editor ADR
     * 287, Rotate View): surface = `dpr · (scale · R(rotation) · doc +
     * (tx, ty))`.
     *
     * The session's view mode picks each page's scene (Preview,
     * Outline, Overprint Preview — [`crate::scene_cache::SceneView`])
     * and Pixel Preview's two-pass present.
     *
     * Returns `false` if the surface presenter isn't initialised
     * or no document is loaded — the worker falls back to its
     * CPU path in that case.
     */
    presentFrame(scale: number, tx: number, ty: number, dpr: number, rotation: number): boolean;
    /**
     * v66 — a `.paged` part's bytes as a `Uint8Array`, or `undefined`
     * when the part is absent or no document is loaded.
     */
    readPagedPartDirect(path: string, doc?: string | null): Uint8Array | undefined;
    /**
     * After a loss: request a new adapter and device and rebind the
     * SAME canvas. Resolves `true` when the GPU draws again (cached
     * page scenes stay valid), `false` when the browser grants no new
     * device — the presenter is gone then, `gpuReady` is false, and
     * the canvas keeps a WebGPU context, so the worker asks the main
     * thread for a new canvas to draw on with the CPU.
     */
    recoverGpu(): Promise<boolean>;
    /**
     * v93 (editor ADR 1250, decision 5) — `RegisterFont` with the face
     * as bytes, without the JSON envelope's peak (about 30 times the
     * face's size). `scope` is `"document"` (absent) or `"sceneLayer"`;
     * `doc` makes it that document's own face, absent a session face.
     * Returns the `fontRegistered` envelope as JSON.
     */
    registerFontDirect(seq: number, family: string, style: string | null | undefined, bytes: Uint8Array | number[], scope?: string | null, doc?: string | null): string;
    /**
     * Sub-phase D — render `page_id` to a PNG via the Vello GPU
     * path (off-surface). Returns `None` if GPU is not
     * initialised, the page id is unknown, or the underlying
     * readback fails. The fidelity suite calls this with
     * `BACKEND=gpu` to test the production hot path; the CPU
     * path (`renderTilePng`) stays as the deterministic
     * fallback used in CI.
     */
    renderPageVelloPng(page_id: string, dpi: number): Promise<Uint8Array | undefined>;
    /**
     * A `RequestSnapshot`, drawn by Vello on this worker's WebGPU
     * device instead of the CPU rasterizer: the same page, dpi and
     * PNG as the `handleMessage` reply, and the same scene the
     * worker presents on screen, so a pixel read off it (the
     * eyedropper) is the pixel the user sees. `message_json` is the
     * whole `MainToWorker` envelope.
     *
     * Resolves to the reply envelope's JSON — `snapshotReady`, or
     * `snapshotFailed` for an unknown page or a bad size — and to
     * `undefined` when there is no GPU, no document, the page
     * overprints (the screen draws overprint as knockout; a snapshot
     * composites it per ink, on the CPU), or the message is not a
     * snapshot request: the worker then answers through
     * `handleMessage` on the CPU rasterizer.
     */
    renderSnapshotGpu(message_json: string): Promise<string | undefined>;
    /**
     * Worker-internal tile rendering. Bypasses the JSON
     * `RequestSnapshot` round-trip — for the render loop that
     * fires every frame, the JSON serialize/parse cost of a
     * 1024px PNG (~megabyte of `[n, n, n, ...]` text) dominates
     * the actual rasterization. Returns raw PNG bytes the JS
     * side feeds straight to `createImageBitmap(blob)`.
     *
     * Returns `None` (→ `undefined` on the JS side) if no
     * document is loaded or the page id is unknown.
     *
     * v81 (engine ADR 1306) — the tile is the page's screen extent
     * (its trim grown to its bleed and pasteboard artwork, the rect
     * the GPU lane clips to), `target_width_px` across the TRIM, on a
     * transparent ground: the render loop lays the paper under the
     * trim and draws the tile at [`Self::screen_extent`].
     */
    renderTilePng(page_id: string, target_width_px: number): Uint8Array | undefined;
    /**
     * Resize the GPU surface. Worker calls this from a
     * ResizeObserver on the host canvas element.
     */
    resizeGpu(width: number, height: number): void;
    /**
     * Run the Tier 3 resolver against the current model.
     * Returns the result as a JSON string the JS side can
     * parse via `JSON.parse`. `null` when no document is loaded.
     * The worker invokes this after `LoadDocument` succeeds and
     * posts the parsed result as an unsolicited `resolutionDone`
     * message to the main thread. Phase 2 — heading anchors and
     * their assigned page numbers become visible in the UI.
     */
    runResolveJson(): string | undefined;
    /**
     * Number of cached page scenes currently resident. Surfaced
     * for the HUD / DevTools — a developer-facing memory probe.
     */
    sceneCacheSize(): number;
    /**
     * v81 (engine ADR 1306) — where a page draws on screen, page-local
     * pt `[x, y, w, h]` (`(0, 0)` = the trim's top-left): the rect the
     * GPU lane clips to. With `target_width_px` (engine ADR 1011,
     * amendment 3), the rect `renderTilePng`'s tile of that width
     * covers: cut at the trim where the page lies over the page beside
     * it, on whole tile pixels counted from the trim's corner.
     * `undefined` for an unknown page or no document.
     */
    screenExtent(page_id: string, target_width_px?: number | null): Float32Array | undefined;
    /**
     * Phase 3 — selection geometry (rect-per-line) for a
     * JSON-encoded `ContentSelection`. Returns a JSON array of
     * `SelectionRect`. Empty array for caret selections.
     */
    selectionGeometryJson(selection_json: string): string | undefined;
    /**
     * The pasteboard: what [`Self::present_frame`] clears the surface
     * with around the pages, 8-bit sRGB. The host's interface chooses
     * it; pages, snapshots and exports never have it.
     */
    setPasteboard(red: number, green: number, blue: number): void;
    /**
     * Override the LRU budget. Useful from a developer console
     * when measuring memory behaviour.
     */
    setSceneCacheBudget(max_entries: number): void;
    /**
     * Install the data door of script runs (core ADR 1014, amendment 2):
     * `bridge(method, argsJson)` answers `paged.data.*` synchronously
     * with an `{ ok }` / `{ error }` JSON envelope (see
     * [`crate::script_data`]); the editor's worker blocks on shared
     * memory until the main thread's data service has answered. A
     * throw, or a non-string return, is the call's error. `undefined`
     * removes the door, and `paged.data.*` throws "no data is
     * attached" again.
     */
    setScriptDataBridge(bridge?: Function | null): void;
    /**
     * Give the PDF a picture, as its file has it, under the key its
     * pages name it with. Returns `false` when the engine cannot read
     * it.
     */
    setViewPdfPicture(key: string, bytes: Uint8Array | number[]): boolean;
    /**
     * Test hook: destroy the GPU device, as a GPU-process crash would
     * take it. The device's lost callback fires as it does for a real
     * loss. `false` without a presenter.
     */
    simulateGpuLoss(): boolean;
    /**
     * Engine ADR 1585 — the stand-in faces the open document would use
     * and does not have: family and style by turns, an empty style for the regular. A host that ships them
     * registers them.
     */
    standInsWanted(): string[];
    /**
     * v66 — binary sibling of `SubmitSceneLayer` for the one-image
     * case: the frame's scene layer becomes the RGBA8 image in `rgba`
     * (`width*height*4` bytes) drawn at `x, y, w, h` frame-content
     * points. Take a `Uint8Array` (transfer it to the worker first);
     * no `number[]`, no JSON parse. Returns the `sceneLayerApplied`
     * envelope as JSON, like `handleMessage`. Only the pages showing
     * the frame lose their cached scene.
     */
    submitSceneImageDirect(seq: number, element_id: string, caller: string | null | undefined, rgba: Uint8Array | number[], width: number, height: number, x: number, y: number, w: number, h: number, doc?: string | null): string;
    /**
     * v66 — patch rectangles of the image `submitSceneImageDirect`
     * set: `rects` is a `Uint32Array` of `x, y, w, h` (image pixels)
     * per tile, `rgba` the tiles' pixels back to back in that order.
     * Validated whole before any byte moves. Returns the
     * `sceneLayerApplied` envelope as JSON.
     */
    submitSceneImageTilesDirect(seq: number, element_id: string, caller: string | null | undefined, rects: Uint32Array | number[], rgba: Uint8Array | number[], doc?: string | null): string;
    /**
     * The bytes of the last `handleMessageDetached` reply that named
     * `detached`, once; `undefined` when there are none.
     */
    takeDetachedBytes(): Uint8Array | undefined;
    /**
     * Handle one main-thread message. Input is the JSON string
     * the JS side produced via `JSON.stringify(msg)`. Output is
     * the JSON string the JS side should `JSON.parse` and post
     * back to the main thread. Returning a string (rather than
     * a wasm-bindgen-serialised object) keeps the boundary
     * Step 5d/5e — raw-arg update-gesture entry. The worker drains
     * the gesture SAB every tick and calls this without going
     * through `handleMessage`'s JSON envelope. Returns an empty
     * string on failure (no document loaded or gesture has gone
     * stale — the worker drops the tick). On success returns a
     * JSON string with the dirty page set + active snap guides so
     * the worker can post a `GestureSnapLines` notification and
     * run its `markDirty` invalidation without re-querying.
     *
     * The 64-bit handle arrives split into low/high words because
     * JS Numbers can't represent the full u64 range cleanly.
     * `modifier_bits`: bit 0 = shift, bit 1 = alt, bit 2 =
     * disable_snap (Ctrl, plan-2 §8.4). Matches the SAB layout
     * in the editor's `packages/client/src/sab/gesture.ts`.
     *
     * v79 (engine ADR 125, amendment 2) — `camera_scale` is the
     * camera scale (px/pt) the worker's camera buffer holds now, so
     * the snap tolerances follow a zoom made during the drag; `0`
     * (or anything not a positive number) keeps the gesture's.
     */
    updateGestureRaw(handle_lo: number, handle_hi: number, dx: number, dy: number, modifier_bits: number, camera_scale: number): string;
    /**
     * The keys of the pictures the last page lacks.
     */
    viewPdfPicturesWanted(): string[];
    /**
     * The stand-in faces the last page lacks, as `standInsWanted` names
     * them.
     */
    viewPdfStandInsWanted(): string[];
    /**
     * v66 — `WritePagedPart` with a `Uint8Array` body. Returns the
     * `pagedPartWritten` / `pagedPartFailed` envelope as JSON.
     */
    writePagedPartDirect(seq: number, path: string, caller: string | null | undefined, bytes: Uint8Array | number[], doc?: string | null): string;
    /**
     * Protocol version constant; the JS side compares against
     * its bundled value before sending `LoadDocument`.
     */
    readonly protocolVersion: number;
}

/**
 * One canvas and what it keeps between frames. Its device is its own: several
 * show at once, and losing one leaves the others drawing. A frame is
 * `paged-view-scene` bytes, in points; its text is set in the faces of the
 * `engine` it is drawn with, which needs no document open.
 */
export class ViewCanvas {
    private constructor();
    free(): void;
    [Symbol.dispose](): void;
    /**
     * Let every picture go.
     */
    forgetPictures(): void;
    /**
     * Draw on `canvas` with the GPU. Sizes are device pixels. Resolves
     * `false` when the browser grants no device.
     */
    init(canvas: OffscreenCanvas, width: number, height: number): Promise<boolean>;
    /**
     * Why the GPU device was lost; `undefined` while it serves.
     */
    lostReason(): string | undefined;
    /**
     * [`Self::present`] where there is no GPU: the frame as `width` x
     * `height` device pixels, opaque RGBA.
     */
    paint(engine: CanvasWorker, scene: Uint8Array | number[], width: number, height: number, zoom: number, dpr: number): Uint8ClampedArray;
    /**
     * The keys of the pictures the last frame shows and was never given.
     */
    picturesWanted(): string[];
    /**
     * Show a frame. `zoom` is 1 at 100 % (96 CSS pixels an inch). Returns
     * `false` when there is no device to draw with.
     */
    present(engine: CanvasWorker, scene: Uint8Array | number[], zoom: number, dpr: number): boolean;
    /**
     * After a loss: a new device on the same canvas. Resolves `false` when
     * the browser grants none now; the canvas is kept, so it can be asked
     * again.
     */
    recover(): Promise<boolean>;
    resize(width: number, height: number): void;
    /**
     * Give the canvas a picture, as its file has it, under the key its
     * frames name it with. Returns `false` when the engine cannot read it;
     * it is then not asked for again. It is kept until it is forgotten.
     */
    setPicture(key: string, bytes: Uint8Array | number[]): boolean;
    /**
     * Lose the device on purpose (tests).
     */
    simulateLoss(): boolean;
    /**
     * [`CanvasWorker::stand_ins_wanted`] of the last frame.
     */
    standInsWanted(): string[];
}

export function cameraSabBytes(): number;

export function cameraSabLayout(): CameraSabLayout;

export function gestureSabBytes(): number;

export function gestureSabLayout(): GestureSabLayout;

export function on_start(): void;

export type InitInput = RequestInfo | URL | Response | BufferSource | WebAssembly.Module;

export interface InitOutput {
    readonly memory: WebAssembly.Memory;
    readonly __wbg_canvasworker_free: (a: number, b: number) => void;
    readonly __wbg_viewcanvas_free: (a: number, b: number) => void;
    readonly cameraSabBytes: () => number;
    readonly cameraSabLayout: () => any;
    readonly canvasworker_activeDocument: (a: number) => [number, number];
    readonly canvasworker_addViewPdfPage: (a: number, b: number, c: number, d: number) => [number, number, number];
    readonly canvasworker_amendWithBytesDirect: (a: number, b: number, c: number, d: number, e: number, f: number, g: number, h: number, i: number) => [number, number];
    readonly canvasworker_beginViewPdf: (a: number, b: number, c: number) => [number, number];
    readonly canvasworker_cancelViewPdf: (a: number) => void;
    readonly canvasworker_caretGeometryJson: (a: number, b: number, c: number) => [number, number];
    readonly canvasworker_decodeImageDirect: (a: number, b: number, c: number, d: number, e: number) => any;
    readonly canvasworker_finishViewPdf: (a: number) => [number, number, number];
    readonly canvasworker_forgetViewPdfPictures: (a: number) => void;
    readonly canvasworker_gpuLostReason: (a: number) => [number, number];
    readonly canvasworker_gpuReady: (a: number) => number;
    readonly canvasworker_handleMessage: (a: number, b: number, c: number) => [number, number];
    readonly canvasworker_handleMessageDetached: (a: number, b: number, c: number) => [number, number];
    readonly canvasworker_initGpu: (a: number, b: any, c: number, d: number) => any;
    readonly canvasworker_loadDocumentDirect: (a: number, b: number, c: number, d: number, e: number, f: number, g: number, h: number, i: number, j: number, k: number, l: number, m: number, n: number) => [number, number];
    readonly canvasworker_measureText: (a: number, b: number, c: number, d: number, e: number, f: number, g: number, h: number) => any;
    readonly canvasworker_mutateWithBytesDirect: (a: number, b: number, c: number, d: number, e: number, f: number, g: number, h: number) => [number, number];
    readonly canvasworker_new: () => number;
    readonly canvasworker_newView: (a: number) => number;
    readonly canvasworker_pageComposed: (a: number, b: number) => number;
    readonly canvasworker_pageCount: (a: number) => number;
    readonly canvasworker_pageInfo: (a: number, b: number) => any;
    readonly canvasworker_perfCounters: (a: number) => any;
    readonly canvasworker_pictureInfoDirect: (a: number, b: number, c: number, d: number) => any;
    readonly canvasworker_placedAssetBytesDirect: (a: number, b: number, c: number, d: number, e: number) => any;
    readonly canvasworker_presentFrame: (a: number, b: number, c: number, d: number, e: number, f: number) => [number, number, number];
    readonly canvasworker_protocolVersion: (a: number) => number;
    readonly canvasworker_readPagedPartDirect: (a: number, b: number, c: number, d: number, e: number) => [number, number];
    readonly canvasworker_recoverGpu: (a: number) => any;
    readonly canvasworker_registerFontDirect: (a: number, b: number, c: number, d: number, e: number, f: number, g: number, h: number, i: number, j: number, k: number, l: number) => [number, number];
    readonly canvasworker_renderPageVelloPng: (a: number, b: number, c: number, d: number) => any;
    readonly canvasworker_renderSnapshotGpu: (a: number, b: number, c: number) => any;
    readonly canvasworker_renderTilePng: (a: number, b: number, c: number, d: number) => [number, number];
    readonly canvasworker_resizeGpu: (a: number, b: number, c: number) => void;
    readonly canvasworker_runResolveJson: (a: number) => [number, number];
    readonly canvasworker_sceneCacheSize: (a: number) => number;
    readonly canvasworker_screenExtent: (a: number, b: number, c: number, d: number) => [number, number];
    readonly canvasworker_selectionGeometryJson: (a: number, b: number, c: number) => [number, number];
    readonly canvasworker_setPasteboard: (a: number, b: number, c: number, d: number) => void;
    readonly canvasworker_setSceneCacheBudget: (a: number, b: number) => void;
    readonly canvasworker_setScriptDataBridge: (a: number, b: number) => void;
    readonly canvasworker_setViewPdfPicture: (a: number, b: number, c: number, d: number, e: number) => number;
    readonly canvasworker_simulateGpuLoss: (a: number) => number;
    readonly canvasworker_standInsWanted: (a: number) => [number, number];
    readonly canvasworker_submitSceneImageDirect: (a: number, b: number, c: number, d: number, e: number, f: number, g: number, h: number, i: number, j: number, k: number, l: number, m: number, n: number, o: number, p: number) => [number, number];
    readonly canvasworker_submitSceneImageTilesDirect: (a: number, b: number, c: number, d: number, e: number, f: number, g: number, h: number, i: number, j: number, k: number, l: number) => [number, number];
    readonly canvasworker_takeDetachedBytes: (a: number) => [number, number];
    readonly canvasworker_updateGestureRaw: (a: number, b: number, c: number, d: number, e: number, f: number, g: number) => [number, number];
    readonly canvasworker_viewPdfPicturesWanted: (a: number) => [number, number];
    readonly canvasworker_viewPdfStandInsWanted: (a: number) => [number, number];
    readonly canvasworker_writePagedPartDirect: (a: number, b: number, c: number, d: number, e: number, f: number, g: number, h: number, i: number, j: number) => [number, number];
    readonly gestureSabBytes: () => number;
    readonly gestureSabLayout: () => any;
    readonly on_start: () => void;
    readonly viewcanvas_forgetPictures: (a: number) => void;
    readonly viewcanvas_init: (a: number, b: any, c: number, d: number) => any;
    readonly viewcanvas_lostReason: (a: number) => [number, number];
    readonly viewcanvas_paint: (a: number, b: number, c: number, d: number, e: number, f: number, g: number, h: number) => [number, number, number, number];
    readonly viewcanvas_picturesWanted: (a: number) => [number, number];
    readonly viewcanvas_present: (a: number, b: number, c: number, d: number, e: number, f: number) => [number, number, number];
    readonly viewcanvas_recover: (a: number) => any;
    readonly viewcanvas_resize: (a: number, b: number, c: number) => void;
    readonly viewcanvas_setPicture: (a: number, b: number, c: number, d: number, e: number) => number;
    readonly viewcanvas_simulateLoss: (a: number) => number;
    readonly viewcanvas_standInsWanted: (a: number) => [number, number];
    readonly dav1d_apply_grain: (a: number, b: number, c: number) => number;
    readonly dav1d_close: (a: number) => void;
    readonly dav1d_data_create: (a: number, b: number) => number;
    readonly dav1d_data_props_unref: (a: number) => void;
    readonly dav1d_data_unref: (a: number) => void;
    readonly dav1d_data_wrap: (a: number, b: number, c: number, d: number, e: number) => number;
    readonly dav1d_data_wrap_user_data: (a: number, b: number, c: number, d: number) => number;
    readonly dav1d_default_settings: (a: number) => void;
    readonly dav1d_flush: (a: number) => void;
    readonly dav1d_get_decode_error_data_props: (a: number, b: number) => number;
    readonly dav1d_get_event_flags: (a: number, b: number) => number;
    readonly dav1d_get_frame_delay: (a: number) => number;
    readonly dav1d_get_picture: (a: number, b: number) => number;
    readonly dav1d_open: (a: number, b: number) => number;
    readonly dav1d_parse_sequence_header: (a: number, b: number, c: number) => number;
    readonly dav1d_picture_unref: (a: number) => void;
    readonly dav1d_send_data: (a: number, b: number) => number;
    readonly dav1d_version: () => number;
    readonly dav1d_version_api: () => number;
    readonly dav1d_set_cpu_flags_mask: (a: number) => void;
    readonly wasm_bindgen_10c0ce710dcc4631___convert__closures_____invoke___js_sys_525d26b6564e6c2f___Function_fn_wasm_bindgen_10c0ce710dcc4631___JsValue_____wasm_bindgen_10c0ce710dcc4631___sys__Undefined___js_sys_525d26b6564e6c2f___Function_fn_wasm_bindgen_10c0ce710dcc4631___JsValue_____wasm_bindgen_10c0ce710dcc4631___sys__Undefined_______true_: (a: number, b: number, c: any, d: any) => void;
    readonly wasm_bindgen_10c0ce710dcc4631___convert__closures_____invoke___wasm_bindgen_10c0ce710dcc4631___JsValue__core_37ee0ce0c4cd57d5___result__Result_____wasm_bindgen_10c0ce710dcc4631___JsError___true_: (a: number, b: number, c: any) => [number, number];
    readonly wasm_bindgen_10c0ce710dcc4631___convert__closures_____invoke___wasm_bindgen_10c0ce710dcc4631___sys__JsNullable_wgpu_d6bdec69bc2f96f2___backend__webgpu__webgpu_sys__gen_GpuError__GpuError___core_37ee0ce0c4cd57d5___result__Result_____wasm_bindgen_10c0ce710dcc4631___JsError___true_: (a: number, b: number, c: any) => [number, number];
    readonly wasm_bindgen_10c0ce710dcc4631___convert__closures_____invoke___wasm_bindgen_10c0ce710dcc4631___sys__JsNullable_wgpu_d6bdec69bc2f96f2___backend__webgpu__webgpu_sys__gen_GpuError__GpuError___core_37ee0ce0c4cd57d5___result__Result_____wasm_bindgen_10c0ce710dcc4631___JsError___true__71: (a: number, b: number, c: any) => [number, number];
    readonly wasm_bindgen_10c0ce710dcc4631___convert__closures_____invoke___wasm_bindgen_10c0ce710dcc4631___sys__JsNullable_wgpu_d6bdec69bc2f96f2___backend__webgpu__webgpu_sys__gen_GpuError__GpuError___core_37ee0ce0c4cd57d5___result__Result_____wasm_bindgen_10c0ce710dcc4631___JsError___true__72: (a: number, b: number, c: any) => [number, number];
    readonly wasm_bindgen_10c0ce710dcc4631___convert__closures_____invoke___wgpu_d6bdec69bc2f96f2___backend__webgpu__webgpu_sys__gen_GpuDeviceLostInfo__GpuDeviceLostInfo______true_: (a: number, b: number, c: any) => void;
    readonly __wbindgen_malloc: (a: number, b: number) => number;
    readonly __wbindgen_realloc: (a: number, b: number, c: number, d: number) => number;
    readonly __wbindgen_free: (a: number, b: number, c: number) => void;
    readonly __wbindgen_exn_store: (a: number) => void;
    readonly __externref_table_alloc: () => number;
    readonly __wbindgen_externrefs: WebAssembly.Table;
    readonly __wbindgen_destroy_closure: (a: number, b: number) => void;
    readonly __externref_table_dealloc: (a: number) => void;
    readonly __externref_drop_slice: (a: number, b: number) => void;
    readonly __wbindgen_start: () => void;
}

export type SyncInitInput = BufferSource | WebAssembly.Module;

/**
 * Instantiates the given `module`, which can either be bytes or
 * a precompiled `WebAssembly.Module`.
 *
 * @param {{ module: SyncInitInput }} module - Passing `SyncInitInput` directly is deprecated.
 *
 * @returns {InitOutput}
 */
export function initSync(module: { module: SyncInitInput } | SyncInitInput): InitOutput;

/**
 * If `module_or_path` is {RequestInfo} or {URL}, makes a request and
 * for everything else, calls `WebAssembly.instantiate` directly.
 *
 * @param {{ module_or_path: InitInput | Promise<InitInput> }} module_or_path - Passing `InitInput` directly is deprecated.
 *
 * @returns {Promise<InitOutput>}
 */
export default function __wbg_init (module_or_path?: { module_or_path: InitInput | Promise<InitInput> } | InitInput | Promise<InitInput>): Promise<InitOutput>;
