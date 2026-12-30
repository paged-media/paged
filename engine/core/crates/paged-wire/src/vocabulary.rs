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

//! The wire op vocabulary: `Mutation::discriminant`, `MUTATION_NAMES`
//! and the wire tags, from one list of the enum's variants.

#[cfg(feature = "mutations")]
use crate::Mutation;

/// The wire op vocabulary, written once.
///
/// `discriminant` and [`MUTATION_NAMES`] come from this one list, so the
/// enum's names and the enumerable roster of them cannot drift. Before
/// it, `discriminant` was the only place the 117 ops were written down
/// and it was not enumerable — anything that needed the POPULATION (the
/// render sweep, the capability catalog, `state`'s op map) had to
/// re-derive it, by scraping this function's match arms out of the
/// source text or by hand-copying them into another repo. Both happened.
#[cfg(feature = "mutations")]
macro_rules! mutation_vocabulary {
    ($($variant:ident,)*) => {
        impl Mutation {
            /// Short string discriminant for logging + `NotImplemented`
            /// errors. PascalCase, matching the variant; the WIRE spells
            /// it camelCase — see [`Mutation::wire_tag`].
            pub fn discriminant(&self) -> &'static str {
                match self {
                    $(Self::$variant { .. } => stringify!($variant),)*
                }
            }
        }

        /// Every wire op, PascalCase. The population `discriminant`
        /// names one at a time.
        pub const MUTATION_NAMES: &[&str] = &[$(stringify!($variant),)*];
    };
}

#[cfg(feature = "mutations")]
mutation_vocabulary! {
    InsertText,
    DeleteRange,
    FormatInsertedText,
    ApplyStyle,
    InsertField,
    InsertAnchoredFrame,
    InsertHyperlink,
    InsertFootnote,
    DeleteFootnote,
    DeleteHyperlink,
    InsertItemHyperlink,
    EditHyperlink,
    UpdateTableOfContents,
    GenerateIndex,
    UpdateCrossReferences,
    InsertNote,
    EditNote,
    DeleteNote,
    AcceptTrackedChange,
    RejectTrackedChange,
    ConvertNoteToText,
    CreateBookmark,
    DeleteBookmark,
    RenameBookmark,
    MoveBookmark,
    InsertEndnote,
    DeleteEndnote,
    ConvertFootnoteToEndnote,
    SetFieldValue,
    PlaceImage,
    ReplaceImageBytes,
    RelinkImage,
    MoveFrame,
    ResizeFrame,
    LinkFrames,
    UnlinkFrames,
    InsertPage,
    DeletePage,
    SetFacingPages,
    ResizePage,
    InsertFrame,
    InsertTextFrame,
    DeleteFrame,
    InsertLine,
    InsertPath,
    SetDocumentDefaults,
    SetTextDefaults,
    SetColorSettings,
    SetProofSetup,
    ImportSwatchLibrary,
    SetInkSetting,
    SetUseStandardLabForSpots,
    PathPointInsert,
    PathPointRemove,
    PathOpenAt,
    OutlineStroke,
    OffsetPath,
    SimplifyPath,
    ClosePath,
    JoinPaths,
    PasteInto,
    ReleaseFrom,
    ReorderElement,
    ApplyOpacityMask,
    ReleaseOpacityMask,
    AttachTextToPath,
    DetachTextFromPath,
    CreateGroup,
    DissolveGroup,
    DuplicateElements,
    PasteElements,
    SetGroupTransform,
    SetPluginMetadata,
    SetPageMetadata,
    SetDocumentMetadata,
    CreateTextVariable,
    DeleteTextVariable,
    CreateXmlTag,
    DeleteXmlTag,
    TagItem,
    UntagItem,
    TagRange,
    UntagRange,
    SetXmlAttribute,
    PathPointCurveType,
    PathPointSet,
    Batch,
    BindCreated,
    LayerSetVisible,
    LayerSetLocked,
    LayerSetPrintable,
    LayerSetName,
    LayerMove,
    LayerInsert,
    LayerRemove,
    SetElementProperty,
    Set,
    ClearProperty,
    PathfinderBoolean,
    PathfinderDivide,
    PathfinderTrim,
    PathfinderMerge,
    PathfinderCrop,
    PathfinderOutline,
    PathfinderMinusBack,
    PathfinderFaces,
    SplitPath,
    CreateSwatch,
    EditSwatch,
    DeleteSwatch,
    CreateGradient,
    EditGradient,
    DeleteGradient,
    CreateColorGroup,
    EditColorGroup,
    DeleteColorGroup,
    CreateNumberingList,
    EditNumberingList,
    DeleteNumberingList,
    CreateParagraphStyle,
    RenameParagraphStyle,
    DeleteParagraphStyle,
    CreateCharacterStyle,
    RenameCharacterStyle,
    DeleteCharacterStyle,
    CreateObjectStyle,
    RenameObjectStyle,
    DeleteObjectStyle,
    CreateCellStyle,
    RenameCellStyle,
    DeleteCellStyle,
    CreateTableStyle,
    RenameTableStyle,
    DeleteTableStyle,
    SetStyleProperty,
    SetStyleBasedOn,
    SetListLevel,
    RestartNumbering,
    FindReplace,
    UpdateFields,
    InsertTextAnchor,
    DeleteTextAnchor,
    InsertCrossReference,
    InsertTableOfContents,
    InsertIndexMarker,
    RecordChange,
    AcceptChange,
    RejectChange,
    InsertComment,
    ReplyComment,
    ResolveComment,
    DeleteComment,
    EditComment,
    InsertCommentThread,
    SetCommentAnchor,
    SetPerson,
    SetTheme,
    SetThemeColor,
    SetThemeFonts,
    CreateThemeFromSwatches,
    SetStyleThemeFont,
    InsertOval,
    InsertGuide,
    MoveGuide,
    DeleteGuide,
    SetConditionVisible,
    SetFlowGrowRule,
    ActivateConditionSet,
    ApplyMasterToPage,
    DuplicatePage,
    MovePage,
    PlacePage,
    CreateSymbol,
    RedefineSymbol,
    PlaceSymbolInstance,
    BreakSymbolLink,
    DeleteSymbol,
    ExpandAppearance,
    OnMaster,
    CreateMaster,
    DeleteMaster,
    RenameMaster,
    SetPageOverrides,
    OverrideMasterItems,
    InsertSection,
    EditSection,
    DeleteSection,
    SetRowHeight,
    SetColumnWidth,
    InsertTableRow,
    DeleteTableRow,
    InsertTableColumn,
    DeleteTableColumn,
    InsertHeaderRow,
    RemoveHeaderRow,
    InsertFooterRow,
    RemoveFooterRow,
    SetCellSpan,
    InsertTable,
    DeleteTable,
    SetContentControlValue,
    ToggleContentControl,
    ChooseContentControlItem,
    ReplaceFont,
    SetBookmarkDestination,
    CreateArticle,
    RenameArticle,
    DeleteArticle,
    AddArticleMember,
    RemoveArticleMember,
    MoveArticleMember,
    AnchorFrame,
    ReleaseAnchoredFrame,
    SetStyleExportTag,
    RemovePicture,
    FitFrame,
    SetHiddenTextView,
    DuplicateSpread,
    SetTargetEffectProperty,
    SetGuideLocked,
    MoveFrameToPage,
    ApplyFieldRemedy,
    AlignItems,
    TransformItems,
    ResizeItems,
    ArrangeItems,
    DeleteItems,
    MergeCells,
    DistributeColumns,
    RepairConstraint,
    CreateCellStyleFrom,
    CreateGuides,
    MoveSwatchesToGroup,
    ReplaceMaster,
    MakeClippingMask,
    ReleaseClippingMask,
    ClearOverrides,
    InsertPolygon,
    EditAnchors,
    ArrangeArtboards,
    ResizeArtboard,
    SetTemplateField,
    MakeAlternates,
    CutPathAt,
    InsertBarcode,
    RedefineStyle,
    CreateParagraphStyleFrom,
    FormatText,
    ReversePath,
    AverageEndpoints,
    MakeCompoundPath,
    ReleaseCompoundPath,
    ConvertToPath,
    CreateOutlines,
    CutPathsAlong,
    ErasePathsAlong,
    JoinPathsAlong,
    BuildShapes,
    ReshapePath,
    MakeRepeat,
    MakePattern,
    MakeBlend,
    PutObjectsOnPath,
    UpdateRecipe,
    UpdateRecipes,
    ReleaseRecipe,
    SavePatternSwatch,
    MakeLivePaint,
    PaintLivePaint,
    CloseLivePaintGap,
    MakeEnvelope,
    ExpandEnvelope,
    SetPerspectiveGrid,
    PutOnPerspective,
    MoveOnPerspective,
    DrawOnPerspective,
    ReleaseFromPerspective,
    InsertArc,
    InsertSpiral,
    InsertRectGrid,
    InsertPolarGrid,
    InsertFlare,
    PaintStroke,
    EraseStroke,
    LiquifyPaths,
    PuppetWarp,
    ReplaceSymbol,
    SpraySymbol,
    BrushSymbols,
    RecolorArtwork,
    ReplaceWithPicture,
    SaveGraphicStyle,
    ApplyGraphicStyle,
    RedefineGraphicStyle,
    BreakGraphicStyleLink,
    RenameGraphicStyle,
    DeleteGraphicStyle,
    MergeGraphicStyles,
    ImportGraphicStyles,
    SetAppearance,
    ConvertAppearances,
}

#[cfg(feature = "mutations")]
impl Mutation {
    /// The op's tag as it travels on the wire — what `serde` writes for
    /// `#[serde(tag = "op", rename_all = "camelCase")]`, and therefore
    /// the spelling every surface addresses it by. `wire_tag_of` is the
    /// same rule applied to a name from [`MUTATION_NAMES`].
    pub fn wire_tag(&self) -> String {
        wire_tag_of(self.discriminant())
    }
}

/// PascalCase → camelCase, serde's rule for a variant name: lowercase
/// the first character and leave the rest alone. Pinned against real
/// serde output by `wire_tags_are_what_serde_writes`.
pub fn wire_tag_of(name: &str) -> String {
    let mut chars = name.chars();
    match chars.next() {
        Some(first) => first.to_lowercase().collect::<String>() + chars.as_str(),
        None => String::new(),
    }
}
