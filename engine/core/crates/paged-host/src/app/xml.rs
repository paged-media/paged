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

//! Engine ADR 1358 — XML on the application host: files read and written
//! through the sandbox, and an `href` read only when it names a file the
//! sandbox holds.

use std::path::{Path, PathBuf};

use paged_host_api::{
    DocHandle, ExportReport, HostError, HostErrorKind, VPath, XmlExportOptions, XmlImportOptions,
    XmlSource,
};

use super::App;

impl App {
    /// An `href` as the native file it names, refused outside the sandbox.
    fn href_native(&self, href: &str, base: Option<&Path>) -> Result<PathBuf, HostError> {
        let path = crate::xml::href_path(href, base)?;
        if self.sandbox_path(&path.to_string_lossy()).is_none() {
            return Err(HostError::new(
                HostErrorKind::Denied,
                format!("the href {href:?} is outside the sandbox"),
            ));
        }
        Ok(path)
    }

    pub(super) fn xml_import(
        &mut self,
        doc: DocHandle,
        source: &XmlSource,
        options: &XmlImportOptions,
    ) -> Result<serde_json::Value, HostError> {
        let (text, base) = match source {
            XmlSource::Path(file) => {
                let native = self.readable(file)?;
                let text = std::fs::read_to_string(&native)
                    .map_err(|e| HostError::new(HostErrorKind::Io, format!("{file}: {e}")))?;
                (text, native.parent().map(Path::to_path_buf))
            }
            XmlSource::Text(text) => (text.clone(), None),
        };
        let plan = crate::xml::plan_import(self.session(doc)?.model()?, &text, options)?;
        let files = plan
            .hrefs()
            .map(|h| self.href_native(h, base.as_deref()))
            .collect::<Result<Vec<_>, _>>()?;
        Ok(crate::xml::apply_import(self.session(doc)?, plan, &files)?)
    }

    pub(super) fn xml_place(
        &mut self,
        doc: DocHandle,
        element: &str,
        frame: &str,
    ) -> Result<serde_json::Value, HostError> {
        let picture = crate::xml::picture_of(self.session(doc)?.model()?, element, frame)?;
        let picture = match picture {
            Some((address, href)) => Some((address, self.href_native(&href, None)?)),
            None => None,
        };
        Ok(crate::xml::place_resolved(
            self.session(doc)?,
            element,
            frame,
            picture,
        )?)
    }

    pub(super) fn xml_export(
        &mut self,
        doc: DocHandle,
        to: &VPath,
        options: &XmlExportOptions,
        pages: u32,
    ) -> Result<ExportReport, HostError> {
        let native = self.writable(to)?;
        let text = crate::xml::export(self.session(doc)?.model()?, options)?;
        crate::write_whole_with(&native, |f| std::io::Write::write_all(f, text.as_bytes()))
            .map_err(|e| HostError::new(HostErrorKind::Io, format!("{to}: {e}")))?;
        Ok(ExportReport {
            files: vec![to.clone()],
            pages,
            bytes: text.len() as u64,
            diagnostics: Vec::new(),
        })
    }
}
