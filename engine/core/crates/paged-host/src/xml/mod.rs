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

//! Engine ADR 1358 — XML import, export, placement and XPath on a
//! document's structure: the native half. The file is read ([`read`]),
//! merged into the structure ([`merge`]), written back ([`write`]) and
//! queried ([`xpath`]); the structure itself is edited through
//! `paged_canvas::xml_edit`, which the wasm build shares. The reader and
//! XPath live in `paged-host-api` behind its `xml` feature, where the
//! scripting adapter's XML objects reach them too (engine ADR 1371); they
//! stay out of the wasm build.
//!
//! An import is planned first ([`plan_import`]), so that every picture an
//! `href` places is found before anything is written, then applied
//! ([`apply_import`]): the structure and the text in one step, each picture
//! placed, all folded into one undo step. A picture that cannot be placed
//! takes the whole import back.

pub mod merge;
pub mod write;
pub use paged_host_api::xml_read as read;
pub use paged_host_api::xpath;

use std::path::{Path, PathBuf};

use paged_canvas::channel::{MainToWorkerKind, Mutation};
use paged_canvas::xml_edit::{self, Target, XmlDoc};
use paged_canvas::xml_view::xml_tree;
use paged_canvas::CanvasModel;
use paged_host_api::{XPathHit, XmlExportOptions, XmlImportOptions};

use crate::error::IoContext;
use crate::{DocSession, Error, Result};

/// An import worked out against a document, nothing written yet.
pub struct Plan {
    x: XmlDoc,
    merged: merge::Merged,
    under: Option<String>,
}

impl Plan {
    /// The `href` of each picture the import places, in order.
    pub fn hrefs(&self) -> impl Iterator<Item = &str> {
        self.merged.pictures.iter().map(|p| p.href.as_str())
    }
}

/// Read `xml` and merge it into the structure of `model`, as `options`
/// say. A file that is not well-formed is refused with its line and column.
pub fn plan_import(model: &CanvasModel, xml: &str, options: &XmlImportOptions) -> Result<Plan> {
    let file = read::parse(xml, options.ignore_whitespace).map_err(Error::invalid)?;
    let mut x = XmlDoc::read(model);
    let merged = merge::import(&mut x, &file, options).map_err(Error::invalid)?;
    Ok(Plan {
        x,
        merged,
        under: options.under.clone(),
    })
}

/// Write a planned import: the structure and the text, then each picture
/// from `files` (the plan's [`Plan::hrefs`] resolved, in order), as one
/// undo step. Answers `{ into, elements, pictures }`.
pub fn apply_import(
    session: &mut DocSession,
    mut plan: Plan,
    files: &[PathBuf],
) -> Result<serde_json::Value> {
    let model = session.model_mut()?;
    let mark = model.last_applied_seq();
    xml_edit::commit(model, &mut plan.x).map_err(Error::invalid)?;
    for (picture, file) in plan.merged.pictures.iter().zip(files) {
        if let Err(e) = place_link(session, &picture.frame, file) {
            take_back(session, mark);
            return Err(e.context(format!("the picture of {:?}", picture.href)));
        }
    }
    session.model_mut()?.group_undo_runs_since(mark, |_| true);
    let into = plan
        .under
        .or_else(|| plan.x.root.as_ref().map(|r| r.id.clone()));
    Ok(serde_json::json!({
        "into": into,
        "elements": plan.merged.added,
        "pictures": plan.merged.pictures.len(),
    }))
}

/// Place the picture `file` in the graphic frame `frame` as a link to it
/// (a `file:` URI of its absolute path, drawn from disk): the file an
/// `href` names stays a link, as InDesign keeps it, and an export writes
/// it back as the `href`.
fn place_link(session: &mut DocSession, frame: &str, file: &Path) -> Result<()> {
    crate::link::check_placeable(file)?;
    let absolute = file
        .canonicalize()
        .io_context(|| format!("resolve {}", file.display()))?;
    let uri = crate::links::file_uri(&absolute);
    if let Some(assets) = session.assets() {
        assets.forget(&uri);
    }
    let reply = session.send(MainToWorkerKind::Mutate(Mutation::PlaceImage {
        element_id: frame.to_string(),
        uri,
        fit: None,
    }))?;
    crate::link::applied(reply, &format!("place {}", file.display()))
}

/// Undo what was written since `mark`, as one step.
fn take_back(session: &mut DocSession, mark: u64) {
    if let Ok(model) = session.model_mut() {
        model.group_undo_runs_since(mark, |_| true);
        if model.last_applied_seq() != mark {
            model.undo();
        }
    }
}

/// An `href` as a native path: a `file:` URL or a path; a relative one
/// against `base` (the imported file's folder).
pub fn href_path(href: &str, base: Option<&Path>) -> Result<PathBuf> {
    let path = crate::link::link_path(href)
        .ok_or_else(|| Error::invalid(format!("the href {href:?} names no file")))?;
    if path.is_absolute() {
        return Ok(path);
    }
    match base {
        Some(base) => Ok(base.join(path)),
        None => Err(Error::invalid(format!(
            "the relative href {href:?} has no folder to be read from"
        ))),
    }
}

/// Import `xml` on the command line: an `href` is a native path, a
/// relative one against `base`.
pub fn import(
    session: &mut DocSession,
    xml: &str,
    base: Option<&Path>,
    options: &XmlImportOptions,
) -> Result<serde_json::Value> {
    let plan = plan_import(session.model()?, xml, options)?;
    let files = plan
        .hrefs()
        .map(|h| href_path(h, base))
        .collect::<Result<Vec<_>>>()?;
    apply_import(session, plan, &files)
}

/// The structure from its root, or from the element `options.from`, as
/// an XML file.
pub fn export(model: &CanvasModel, options: &XmlExportOptions) -> Result<String> {
    let root = xml_tree(model.scene())
        .ok_or_else(|| Error::invalid("the document has no XML structure"))?;
    let node = match options.from.as_deref() {
        Some(id) => root
            .find(id)
            .ok_or_else(|| Error::invalid(format!("there is no XML element {id:?}")))?,
        None => &root,
    };
    Ok(write::write(node, options))
}

/// The picture placing `element` in `frame` puts there: the frame's
/// address and the element's `href`, when the frame is a graphic frame and
/// the element names one.
pub fn picture_of(
    model: &CanvasModel,
    element: &str,
    frame: &str,
) -> Result<Option<(String, String)>> {
    let x = XmlDoc::read(model);
    let href = x
        .element(element)
        .map_err(Error::invalid)?
        .attribute("href")
        .map(str::to_string);
    let target = xml_edit::target(model.scene(), frame).map_err(Error::invalid)?;
    Ok(match (target, href) {
        (Target::Item { item, kind }, Some(href)) => Some((format!("{kind}:{item}"), href)),
        _ => None,
    })
}

/// Place `element` in `frame`, then the picture `picture` (a frame address
/// and a native file) when there is one: one undo step.
pub fn place_resolved(
    session: &mut DocSession,
    element: &str,
    frame: &str,
    picture: Option<(String, PathBuf)>,
) -> Result<serde_json::Value> {
    let model = session.model_mut()?;
    let mark = model.last_applied_seq();
    xml_edit::place(model, element, frame).map_err(Error::invalid)?;
    if let Some((address, file)) = &picture {
        if let Err(e) = place_link(session, address, file) {
            take_back(session, mark);
            return Err(e);
        }
    }
    session.model_mut()?.group_undo_runs_since(mark, |_| true);
    Ok(serde_json::json!({
        "element": element,
        "frame": frame,
        "picture": picture.is_some(),
    }))
}

/// Place `element` in `frame` on the command line: an `href` is a native
/// path (a relative one is refused: it has no folder to be read from).
pub fn place(session: &mut DocSession, element: &str, frame: &str) -> Result<serde_json::Value> {
    let picture = match picture_of(session.model()?, element, frame)? {
        Some((address, href)) => Some((address, href_path(&href, None)?)),
        None => None,
    };
    place_resolved(session, element, frame, picture)
}

/// Evaluate an XPath expression over the structure from the element
/// `context` (the document when `None`).
pub fn evaluate_xpath(
    model: &CanvasModel,
    expression: &str,
    context: Option<&str>,
) -> Result<Vec<XPathHit>> {
    match xml_tree(model.scene()) {
        Some(root) => xpath::evaluate(&root, expression, context).map_err(Error::invalid),
        None => xpath::check(expression)
            .map(|_| Vec::new())
            .map_err(Error::invalid),
    }
}
