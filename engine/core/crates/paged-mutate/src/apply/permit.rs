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

//! Template permissions at the operation level (the editor's
//! `docs/composable-editor.md` §7.7).
//!
//! [`required`] says which permission each operation needs, on which
//! target; [`check`] refuses an operation the session may not perform,
//! before anything applies. The match is exhaustive on purpose: a new
//! operation does not compile until someone decides what it needs.
//!
//! A batch is checked whole before its first child applies, so a refused
//! batch never half-applies. Undo, redo and a batch's rollback do not come
//! through here (they call [`super::apply`]): an inverse restores a state
//! that was permitted when it was made, and the role may have changed since
//! ("preview as filler").

use paged_scene::Document;
use paged_template::{Permission, PolicyIndex, SessionPolicy, TEMPLATE_KEY};

use crate::error::OperationError;
use crate::operation::{NodeId, NodeSpec, Operation, PropertyPath, Value};

/// What a permission is asked of.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Target {
    /// A page item, or a page, by `Self` id (a page's policy is its label,
    /// keyed by its id like an item's).
    Item(String),
    /// A story; decided by the frame that hosts it.
    Story(String),
    /// A text variable, by `Self` id.
    Variable(String),
    /// The document as a whole.
    Document,
    /// The document- or page-level label a plugin keeps, by plugin id
    /// (`x-paged:<plugin>`): decided by the fields of that plugin.
    ModuleLabel(String),
}

/// One permission an operation needs.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Requirement {
    pub permission: Permission,
    pub target: Target,
    /// Needs `template.author` as well when the target item is a field
    /// (renaming a field's item renames the field).
    pub also_author_if_field: bool,
    /// A character style applied to a story range (engine ADR 1017): `text.edit`
    /// suffices when the story's text field allows this style, since
    /// writing a value in its allowed styles is filling the field.
    pub or_allowed_style: Option<String>,
}

impl Requirement {
    /// A permission on a page item, by `Self` id.
    pub fn on_item(permission: Permission, self_id: &str) -> Requirement {
        req(permission, Target::Item(self_id.to_string()))
    }

    /// A permission on a story, decided by the frame that hosts it.
    pub fn on_story(permission: Permission, story_id: &str) -> Requirement {
        story(permission, story_id)
    }

    /// A permission on the document.
    pub fn on_document(permission: Permission) -> Requirement {
        doc(permission)
    }
}

fn req(permission: Permission, target: Target) -> Requirement {
    Requirement {
        permission,
        target,
        also_author_if_field: false,
        or_allowed_style: None,
    }
}

fn doc(permission: Permission) -> Requirement {
    req(permission, Target::Document)
}

/// Whether an XML attribute carries a template field's metadata (engine
/// ADRs 1002, 1017).
fn is_field_metadata(name: &str) -> bool {
    [
        paged_template::LABEL_ATTRIBUTE,
        paged_template::MAX_LENGTH_ATTRIBUTE,
        paged_template::REQUIRED_ATTRIBUTE,
        paged_template::ALLOWED_STYLES_ATTRIBUTE,
        paged_template::BREAKS_ATTRIBUTE,
    ]
    .contains(&name)
}

fn story(permission: Permission, story_id: &str) -> Requirement {
    req(permission, Target::Story(story_id.to_string()))
}

/// The page item a node names, if it names one.
fn page_item(node: &NodeId) -> Option<&str> {
    match node {
        NodeId::TextFrame(s)
        | NodeId::Rectangle(s)
        | NodeId::Oval(s)
        | NodeId::Polygon(s)
        | NodeId::GraphicLine(s)
        | NodeId::Group(s)
        | NodeId::Instance(s) => Some(s),
        _ => None,
    }
}

/// A plugin's document- or page-level label (`x-paged:<plugin>`).
fn module_label(key: &str) -> Requirement {
    match key.strip_prefix("x-paged:") {
        Some(plugin) if !plugin.is_empty() => req(
            Permission::DocumentMetadata,
            Target::ModuleLabel(plugin.to_string()),
        ),
        _ => doc(Permission::DocumentMetadata),
    }
}

/// A part of the `.paged` container: state its plugin keeps in the document,
/// as its label is (`paged/<plugin>/…`).
pub fn part_requirement(path: &str) -> Requirement {
    let plugin = path.strip_prefix("paged/").and_then(|p| p.split_once('/'));
    let plugin = plugin.map(|(plugin, _)| plugin).unwrap_or_default();
    module_label(&format!("x-paged:{plugin}"))
}

/// The page item a story on a path is drawn along: a story with no text
/// frame is decided by the item whose `<TextPath>` carries it.
fn path_host_of(doc: &Document, story: &str) -> Option<String> {
    let on = |paths: &[paged_model::TextPath]| paths.iter().any(|t| t.parent_story == story);
    doc.spreads.iter().find_map(|s| {
        let sp = &s.spread;
        sp.rectangles
            .iter()
            .find(|r| on(&r.text_paths))
            .and_then(|r| r.self_id.clone())
            .or_else(|| {
                sp.polygons
                    .iter()
                    .find(|p| on(&p.text_paths))
                    .and_then(|p| p.self_id.clone())
            })
            .or_else(|| {
                sp.graphic_lines
                    .iter()
                    .find(|l| on(&l.text_paths))
                    .and_then(|l| l.self_id.clone())
            })
    })
}

fn item(permission: Permission, node: &NodeId) -> Requirement {
    match page_item(node) {
        Some(id) => req(permission, Target::Item(id.to_string())),
        None => doc(permission),
    }
}

/// The permission an attribute write on a page item needs.
fn item_property(path: PropertyPath) -> Permission {
    use Permission as P;
    use PropertyPath as Pp;
    match path {
        Pp::FrameBounds | Pp::FrameScaleX | Pp::FrameScaleY => P::ItemResize,
        Pp::FrameTransform => P::ItemMove,
        Pp::FrameRotationAngle => P::ItemRotate,
        Pp::FrameFlipH | Pp::FrameFlipV => P::ItemFlip,
        Pp::ImageContentTransform | Pp::ImageContentRotationAngle => P::ImageCrop,
        // Which page of a placed PDF shows: the picture, not its look.
        Pp::FramePdfPage => P::ImageReplace,
        Pp::ElementVisible => P::ItemVisibility,
        p if super::lock::moves_geometry(p) => P::ItemResize,
        p => {
            // The rest by name: the paths are named for what they set.
            let name = format!("{p:?}");
            if name.contains("Fill") || name.contains("Gradient") || name.contains("Tint") {
                P::AppearanceFill
            } else if name.contains("Stroke") {
                P::AppearanceStroke
            } else if name.contains("Opacity") || name.contains("BlendMode") {
                P::AppearanceOpacity
            } else if [
                "Shadow", "Glow", "Feather", "Bevel", "Satin", "Emboss", "Effect",
            ]
            .iter()
            .any(|k| name.contains(k))
            {
                P::AppearanceEffects
            } else {
                P::AppearanceOther
            }
        }
    }
}

fn set_property(node: &NodeId, path: PropertyPath, value: &Value) -> Vec<Requirement> {
    use Permission as P;
    // Plugin metadata: the template's own label is the author's; any other
    // plugin's is document metadata.
    if path == PropertyPath::PluginMetadata {
        let template = matches!(value, Value::PluginMetadata { key, .. } if key == TEMPLATE_KEY);
        return vec![if template {
            doc(P::TemplateAuthor)
        } else if page_item(node).is_none() {
            // A page's or the document's label: the plugin's own state.
            match value {
                Value::PluginMetadata { key, .. } => module_label(key),
                _ => doc(P::DocumentMetadata),
            }
        } else {
            item(P::DocumentMetadata, node)
        }];
    }
    match node {
        n if page_item(n).is_some() => {
            let mut r = item(item_property(path), n);
            r.also_author_if_field = path == PropertyPath::ItemName;
            vec![r]
        }
        NodeId::Story(s) => vec![story(P::TextStyle, s)],
        NodeId::StoryRange { story_id, .. }
        | NodeId::Table { story_id, .. }
        | NodeId::TableCell { story_id, .. } => vec![story(P::TextStyle, story_id)],
        NodeId::TextVariable(v) => vec![req(P::TextEdit, Target::Variable(v.clone()))],
        NodeId::Spread(_) | NodeId::Page(_) | NodeId::Layer(_) => vec![doc(P::DocumentPages)],
        NodeId::Document(_) => vec![doc(P::DocumentStyles)],
        _ => vec![doc(P::DocumentStyles)],
    }
}

/// The permissions `op` needs, children of a batch included.
pub fn required(op: &Operation) -> Vec<Requirement> {
    use Operation as O;
    use Permission as P;
    match op {
        O::SetProperty { node, path, value } => set_property(node, *path, value),
        // Engine ADR 1398 — a target's effect is the item's appearance, as
        // the object-level path is.
        O::SetTargetEffectProperty {
            node, path, value, ..
        } => set_property(node, *path, value),
        O::InsertNode { node, .. } => {
            let mut r = vec![doc(P::DocumentAddItem)];
            if let NodeSpec::CloneTranslate { source, .. } = node {
                r.push(item(P::ItemDuplicate, source));
            }
            r
        }
        O::RemoveNode { node } => vec![match node {
            n if page_item(n).is_some() => item(P::ItemDelete, n),
            NodeId::Story(s) => story(P::TextEdit, s),
            _ => doc(P::DocumentPages),
        }],
        O::MoveNode { node, .. } | O::ReorderNode { node, .. } => vec![item(P::ItemRestack, node)],
        O::Batch { ops } => ops.iter().flat_map(required).collect(),
        O::RemoveStory { story_id } => vec![story(P::TextEdit, story_id)],
        O::RestoreStory { .. } => vec![doc(P::DocumentAddItem)],
        O::SetFrameStory { frame_id, .. } => {
            vec![item(P::TextEdit, &NodeId::TextFrame(frame_id.clone()))]
        }
        O::ReplaceStoryParagraphs { story_id, .. }
        | O::RestoreParagraphs { story_id, .. }
        | O::InsertTextAnchor { story_id, .. }
        | O::SetStoryDestinations { story_id, .. }
        | O::InsertIndexMarker { story_id, .. }
        | O::RestoreIndexMarkers { story_id, .. }
        | O::SetContentControlValue { story_id, .. }
        | O::RestoreContentControl { story_id, .. } => vec![story(P::TextEdit, story_id)],
        O::DeleteTextAnchor { .. } => vec![doc(P::TextEdit)],
        // Removing or duplicating a page is asked of that page: its own
        // policy (an `x-paged:template` label keyed by the page's id) may
        // grant `document.pages` beyond the document's defaults, so a
        // template can open the pages a data flow generates, and the page
        // they are copied from, without opening every page (data ADR 560).
        // A copy carries its source's labels, so it is open as well.
        O::RemovePage { page_id } => vec![req(P::DocumentPages, Target::Item(page_id.clone()))],
        O::DuplicatePage { page, .. } => vec![req(P::DocumentPages, Target::Item(page.clone()))],
        O::InsertPage { .. }
        | O::MoveLayer { .. }
        | O::InsertLayer { .. }
        | O::RemoveLayer { .. } => vec![doc(P::DocumentPages)],
        O::CreateSwatch { .. }
        | O::SetTheme { .. }
        | O::SetThemeColor { .. }
        | O::SetThemeFonts { .. }
        | O::RestoreTheme { .. }
        | O::CreateThemeFromSwatches { .. }
        | O::SetStyleThemeFont { .. }
        | O::EditSwatch { .. }
        | O::DeleteSwatch { .. }
        | O::CreateParagraphStyle { .. }
        | O::RenameParagraphStyle { .. }
        | O::DeleteParagraphStyle { .. }
        | O::CreateCharacterStyle { .. }
        | O::RenameCharacterStyle { .. }
        | O::DeleteCharacterStyle { .. }
        | O::CreateObjectStyle { .. }
        | O::RenameObjectStyle { .. }
        | O::DeleteObjectStyle { .. }
        | O::CreateCellStyle { .. }
        | O::RenameCellStyle { .. }
        | O::DeleteCellStyle { .. }
        | O::CreateTableStyle { .. }
        | O::RenameTableStyle { .. }
        | O::DeleteTableStyle { .. }
        | O::CreateGradient { .. }
        | O::EditGradient { .. }
        | O::DeleteGradient { .. }
        | O::CreateColorGroup { .. }
        | O::EditColorGroup { .. }
        | O::DeleteColorGroup { .. }
        | O::CreateNumberingList { .. }
        | O::EditNumberingList { .. }
        | O::DeleteNumberingList { .. }
        | O::SetStyleProperty { .. }
        // A font replace writes styles and the text set in them alike
        // (engine ADR 1394).
        | O::ReplaceFont { .. }
        | O::SetStyleExportTag { .. }
        | O::SetStyleBasedOn { .. }
        | O::SetTocStyle { .. }
        | O::CreateTextVariable { .. }
        | O::DeleteTextVariable { .. }
        // Tag definitions are the document's vocabulary, like its styles
        // (engine ADR 1002).
        | O::CreateXmlTag { .. }
        | O::DeleteXmlTag { .. } => vec![doc(P::DocumentStyles)],
        // Engine ADR 1399 — a remedy the author approved is part of filling
        // the field on that target: its text's permission, not the frame's
        // (the op itself refuses a remedy the author does not approve).
        O::ApplyFieldRemedy { frame_id, .. } => {
            vec![req(P::TextEdit, Target::Item(frame_id.clone()))]
        }
        // Tagging is how a template's fields are marked: the author's.
        O::TagItem { .. } | O::UntagItem { .. } | O::TagRange { .. } | O::UntagRange { .. } => {
            vec![doc(P::TemplateAuthor)]
        }
        // Engine ADR 1358 — a field's metadata is the author's; any other
        // attribute, and the structure an XML import or an element edit
        // writes whole, is the document's content structure.
        O::SetXmlAttribute { name, .. } if is_field_metadata(name) => vec![doc(P::TemplateAuthor)],
        O::SetXmlAttribute { .. } | O::RestoreXmlStructure { .. } => {
            vec![doc(P::DocumentMetadata)]
        }
        O::CreateGroup { spec } => spec.members.iter().map(|m| item(P::ItemRestack, m)).collect(),
        O::DissolveGroup { group_id, .. } => {
            vec![req(P::ItemRestack, Target::Item(group_id.clone()))]
        }
        O::DuplicateNodes { sources, .. } => std::iter::once(doc(P::DocumentAddItem))
            .chain(sources.iter().map(|s| item(P::ItemDuplicate, s)))
            .collect(),
        O::RemoveDuplicates { .. } | O::InsertSnippet { .. } | O::RemoveSnippet { .. } => {
            vec![doc(P::DocumentAddItem)]
        }
        // Engine ADR 1039 — a symbol definition is document vocabulary,
        // like a style; making one from items (or breaking an instance)
        // adds and removes page items.
        O::CreateSymbol { sources, .. } | O::RedefineSymbol { sources, .. } => {
            std::iter::once(doc(P::DocumentStyles))
                .chain(sources.iter().map(|s| item(P::ItemDelete, s)))
                .collect()
        }
        O::DeleteSymbol { .. } | O::RestoreSymbolState { .. } => vec![doc(P::DocumentStyles)],
        O::PlaceSymbolInstance { .. } => vec![doc(P::DocumentAddItem)],
        O::BreakSymbolLink { instance, .. } => vec![
            doc(P::DocumentAddItem),
            item(P::ItemDelete, &NodeId::Instance(instance.clone())),
        ],
        O::SetGroupTransform { group, .. } => vec![req(P::ItemMove, Target::Item(group.clone()))],
        // Engine ADR 1042 — the item's geometry is rewritten (an oval or a
        // group is replaced by a polygon of the same id).
        O::ExpandAppearance { node, .. } => vec![item(P::ItemResize, node), item(P::ItemDelete, node)],
        O::PathfinderBoolean { kept, others, .. } => std::iter::once(item(P::ItemResize, kept))
            .chain(others.iter().map(|o| item(P::ItemDelete, o)))
            .collect(),
        O::SplitPath { node, .. } => vec![
            item(P::ItemResize, node),
            item(P::ItemDuplicate, node),
            doc(P::DocumentAddItem),
        ],
        O::PathfinderRegion { elements, .. } | O::PathfinderFaces { elements, .. } => elements
            .iter()
            .flat_map(|e| [item(P::ItemResize, e), item(P::ItemDelete, e)])
            .collect(),
        O::JoinPaths { kept, other } => vec![item(P::ItemResize, kept), item(P::ItemDelete, other)],
        O::PasteInto { container, child, .. } => {
            vec![item(P::ItemRestack, container), item(P::ItemRestack, child)]
        }
        O::ReleaseFrom { child, .. } => vec![item(P::ItemRestack, child)],
        O::ApplyOpacityMask { target, mask, .. } => {
            vec![item(P::AppearanceEffects, target), item(P::ItemRestack, mask)]
        }
        O::ReleaseOpacityMask { target, .. } => vec![item(P::AppearanceEffects, target)],
        O::AttachTextToPath { host, story_id, .. } => {
            vec![item(P::AppearanceOther, host), story(P::TextEdit, story_id)]
        }
        O::DetachTextFromPath { host, .. } => vec![item(P::AppearanceOther, host)],
        O::LinkFrames { from, to } => vec![
            req(P::TextEdit, Target::Item(from.clone())),
            req(P::TextEdit, Target::Item(to.clone())),
        ],
        O::UnlinkFrames { frame, .. } => vec![req(P::TextEdit, Target::Item(frame.clone()))],
        O::ApplyStyle {
            story_id,
            style,
            scope: crate::operation::StyleScope::Character,
            cell: None,
            ..
        } => {
            let mut r = story(P::TextStyle, story_id);
            r.or_allowed_style = Some(style.clone());
            vec![r]
        }
        O::ApplyStyle { story_id, .. }
        | O::SetFlowGrowRule { story_id, .. }
        | O::SetListLevel { story_id, .. }
        | O::RestartNumbering { story_id, .. }
        | O::SetParagraphListState { story_id, .. } => {
            vec![story(P::TextStyle, story_id)]
        }
        O::InsertField { story_id, .. }
        | O::DeleteField { story_id, .. }
        | O::SetFieldValue { story_id, .. }
        | O::RemoveAnchoredFrame { story_id, .. }
        | O::InsertHyperlink { story_id, .. }
        | O::RemoveHyperlink { story_id, .. }
        | O::InsertFootnote { story_id, .. }
        | O::RemoveFootnote { story_id, .. }
        | O::InsertNote { story_id, .. }
        | O::InsertEndnote { story_id, .. }
        | O::AcceptTrackedChange { story_id, .. }
        | O::RejectTrackedChange { story_id, .. }
        | O::RestoreTrackedChange { story_id, .. }
        | O::SetRowHeight { story_id, .. }
        | O::SetColumnWidth { story_id, .. }
        | O::InsertTableRow { story_id, .. }
        | O::DeleteTableRow { story_id, .. }
        | O::InsertTableColumn { story_id, .. }
        | O::DeleteTableColumn { story_id, .. }
        | O::InsertHeaderRow { story_id, .. }
        | O::RemoveHeaderRow { story_id, .. }
        | O::InsertFooterRow { story_id, .. }
        | O::RemoveFooterRow { story_id, .. }
        | O::SetCellSpan { story_id, .. } => vec![story(P::TextEdit, story_id)],
        O::InsertAnchoredFrame { story_id, .. } => {
            vec![story(P::TextEdit, story_id), doc(P::DocumentAddItem)]
        }
        // Engine ADR 1394 — the page item leaves its spread for the story.
        O::AnchorFrame { node, story_id, .. } => {
            vec![story(P::TextEdit, story_id), item(P::ItemDelete, node)]
        }
        // Engine ADR 1500 — the object leaves its text for the spread.
        O::ReleaseAnchoredFrame { .. } => vec![doc(P::TextEdit), doc(P::DocumentAddItem)],
        O::EditNote { .. } | O::DeleteNote { .. } | O::DeleteEndnote { .. } => {
            vec![doc(P::TextEdit)]
        }
        // Engine ADRs 1040 / 1020 — reviewing is editing the text.
        O::RecordChange { story_id, .. }
        | O::InsertComment { story_id, .. }
        | O::RestoreStoryReview { story_id, .. } => vec![story(P::TextEdit, story_id)],
        O::AcceptChange { story_id, .. } | O::RejectChange { story_id, .. } => {
            match story_id {
                Some(s) => vec![story(P::TextEdit, s)],
                None => vec![doc(P::TextEdit)],
            }
        }
        O::ResolveComment { .. }
        | O::DeleteComment { .. }
        | O::EditComment { .. }
        | O::InsertCommentThread { .. }
        | O::ReplyCommentThread { .. }
        | O::SetCommentAnchor { .. }
        | O::SetPerson { .. }
        | O::RestoreCommentThreads { .. } => {
            vec![doc(P::TextEdit)]
        }
        O::CreateEndnoteStory { .. } => vec![doc(P::DocumentAddItem)],
        O::CreateBookmark { .. }
        | O::DeleteBookmark { .. }
        | O::RenameBookmark { .. }
        | O::MoveBookmark { .. }
        | O::RestoreBookmarks { .. }
        | O::SetBookmarkDestination { .. }
        | O::CreateArticle { .. }
        | O::RenameArticle { .. }
        | O::DeleteArticle { .. }
        | O::AddArticleMember { .. }
        | O::RemoveArticleMember { .. }
        | O::MoveArticleMember { .. }
        | O::RestoreArticles { .. }
        | O::DeleteHyperlink { .. }
        | O::InsertItemHyperlink { .. }
        | O::EditHyperlink { .. }
        | O::RestoreHyperlink { .. }
        | O::SetConditionVisible { .. }
        | O::ActivateConditionSet { .. }
        | O::RestoreConditionVisibility { .. } => vec![doc(P::DocumentStyles)],
        O::PlaceImage { frame, .. }
        | O::ReplaceImageBytes { frame, .. }
        | O::RelinkImage { frame, .. } => {
            vec![item(P::ImageReplace, frame)]
        }
        O::InsertGuide { .. }
        | O::MoveGuide { .. }
        | O::DeleteGuide { .. }
        | O::SetGuideLocked { .. }
        | O::ApplyMasterToPage { .. }
        | O::CreateMaster { .. }
        | O::DeleteMaster { .. }
        | O::RestoreMaster { .. }
        | O::RenameMaster { .. }
        | O::SetPageOverrides { .. }
        | O::OverrideMasterItems { .. }
        // Anything on a parent page is page setup: its items are scenery
        // on every document page that uses it.
        | O::OnMaster { .. }
        | O::MovePage { .. }
        | O::SetSpreadOrder { .. }
        | O::SetFacingPages { .. }
        | O::RestoreSpreads { .. }
        | O::RemovePageClone { .. }
        | O::InsertSection { .. }
        | O::EditSection { .. }
        | O::DeleteSection { .. } => vec![doc(P::DocumentPages)],
        O::SetDocumentMetadata { key, .. } if key == TEMPLATE_KEY => vec![doc(P::TemplateAuthor)],
        O::SetDocumentMetadata { key, .. } => vec![module_label(key)],
    }
}

/// The error for a refused requirement.
fn refused(r: &Requirement, permission: Permission) -> OperationError {
    let target = match &r.target {
        Target::Item(id) => format!("item {id}"),
        Target::Story(id) => format!("story {id}"),
        Target::Variable(id) => format!("variable {id}"),
        Target::Document => "the document".to_string(),
        Target::ModuleLabel(plugin) => format!("the document's {plugin} state"),
    };
    OperationError::NotPermitted {
        permission: permission.name().to_string(),
        target,
    }
}

/// Refuses text typed into a text field that holds a break its field does
/// not take (engine ADR 1017), for a session the policy binds. The
/// refusal is `NotPermitted` of `text.edit`, its target naming the break.
pub fn check_breaks(
    doc: &Document,
    story_id: &str,
    text: &str,
    session: &SessionPolicy,
) -> Result<(), OperationError> {
    use paged_template::TextBreaks;
    if session.unbound().is_some() {
        return Ok(());
    }
    let found = TextBreaks::of_text(text);
    if found == TextBreaks::None {
        return Ok(());
    }
    let Some(item) = doc
        .frame_for(story_id)
        .and_then(|f| f.self_id.clone())
        .or_else(|| path_host_of(doc, story_id))
    else {
        return Ok(());
    };
    let (index, _) = PolicyIndex::build(doc);
    let Some(takes) = index.text_field(&item).and_then(|f| f.constraints.breaks) else {
        return Ok(());
    };
    if found <= takes {
        return Ok(());
    }
    Err(OperationError::NotPermitted {
        permission: Permission::TextEdit.name().to_string(),
        target: format!(
            "story {story_id}: its field takes no {} breaks",
            if found == TextBreaks::Paragraph {
                "paragraph"
            } else {
                "line"
            }
        ),
    })
}

/// Refuses `op` when `session` may not perform it on `doc`.
pub fn check(
    doc: &Document,
    op: &Operation,
    session: &SessionPolicy,
) -> Result<(), OperationError> {
    let mut requirements = required(op);
    deleted_with_layers(doc, op, &mut requirements);
    check_requirements(doc, &requirements, session)
}

/// A layer goes with the items on it, so removing one also asks
/// `item.delete` of each of them: a policy that keeps an item from being
/// deleted keeps its layer too.
fn deleted_with_layers(doc: &Document, op: &Operation, out: &mut Vec<Requirement>) {
    match op {
        Operation::RemoveLayer { layer_id } => out.extend(
            super::layer_ops::named_items_on_layer(doc, layer_id)
                .into_iter()
                .map(|id| req(Permission::ItemDelete, Target::Item(id))),
        ),
        Operation::Batch { ops } => ops
            .iter()
            .for_each(|child| deleted_with_layers(doc, child, out)),
        _ => {}
    }
}

/// Refuses when `session` lacks any of `requirements` on `doc`: the check
/// for writes that never become an [`Operation`] (text insertion and
/// deletion, document settings, the start of a gesture).
pub fn check_requirements(
    doc: &Document,
    requirements: &[Requirement],
    session: &SessionPolicy,
) -> Result<(), OperationError> {
    if requirements.is_empty() {
        return Ok(());
    }
    let unbound = session.unbound();
    let needs_index = unbound.is_none() || requirements.iter().any(|r| r.also_author_if_field);
    let index = needs_index.then(|| PolicyIndex::build(doc).0);
    let item_of_story = |story_id: &str| {
        doc.frame_for(story_id)
            .and_then(|f| f.self_id.clone())
            .or_else(|| path_host_of(doc, story_id))
    };

    for r in requirements {
        let allowed = match (&unbound, &index) {
            (Some(set), _) => *set,
            (None, Some(ix)) => match &r.target {
                Target::Item(id) => ix.effective(session, Some(id)),
                Target::Story(s) => ix.effective(session, item_of_story(s).as_deref()),
                Target::Variable(v) => ix.effective_for_variable(session, v),
                Target::Document => ix.effective(session, None),
                Target::ModuleLabel(plugin) => ix.effective_for_module_label(session, plugin),
            },
            (None, None) => unreachable!("an index is built whenever the session is bound"),
        };
        if !allowed.has(r.permission) {
            let by_field = match (&r.or_allowed_style, &r.target, &index) {
                (Some(style), Target::Story(s), Some(ix)) if allowed.has(Permission::TextEdit) => {
                    item_of_story(s)
                        .and_then(|item| ix.text_field(&item).cloned())
                        .is_some_and(|f| {
                            paged_template::allowed_character_style(
                                doc,
                                &f.constraints.allowed_styles,
                                style,
                            )
                            .is_some()
                        })
                }
                _ => false,
            };
            if !by_field {
                return Err(refused(r, r.permission));
            }
        }
        if r.also_author_if_field {
            if let (Target::Item(id), Some(ix)) = (&r.target, &index) {
                let is_field = ix.is_field_item(id);
                if is_field && !allowed.has(Permission::TemplateAuthor) {
                    return Err(refused(r, Permission::TemplateAuthor));
                }
            }
        }
    }
    Ok(())
}
