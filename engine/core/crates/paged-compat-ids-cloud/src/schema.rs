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

//! The routes' request and response shapes, written from the published
//! API description (engine ADR 1363 names it and the date it was read).
//! Every field the description gives is here, so a request parses whole;
//! a field it does not give is refused when the request is read, and
//! whether a field paged reads is honoured, kept at paged's behaviour or
//! refused is [`crate::map`]'s to say.

use serde::{Deserialize, Serialize};
use serde_json::Value;

/// One input: where it is fetched from and its path in the job's working
/// folder.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct InputAsset {
    pub source: AssetSource,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub destination: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct AssetSource {
    pub url: String,
    /// The storage provider (`Azure`, `Dropbox`, `AWS`): a hint for the
    /// provider's own URL rules. A presigned URL is fetched as a URL.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub storage_type: Option<String>,
}

/// One output: the file of the output folder (`source`) and where it is
/// uploaded.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct OutputAsset {
    pub destination: OutputDestination,
    pub source: String,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct OutputDestination {
    pub url: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub storage_type: Option<String>,
    /// The guides' spelling of `storageType`.
    #[serde(default, rename = "type", skip_serializing_if = "Option::is_none")]
    pub kind: Option<String>,
}

/// `params.generalSettings`.
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct GeneralSettings {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub asset_cache: Option<AssetCache>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub fonts: Option<FontSettings>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub links: Option<LinkSettings>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub app_logs: Option<AppLogs>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct AssetCache {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub enabled: Option<bool>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct FontSettings {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub fonts_directories: Option<Vec<String>>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub missing_font_strategy: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct LinkSettings {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub replace_links: Option<Vec<ReplaceLinks>>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ReplaceLinks {
    pub target_document: String,
    pub mapping: Vec<LinkMapping>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct LinkMapping {
    pub new_asset_relative_path: String,
    #[serde(
        default,
        rename = "currentURI",
        skip_serializing_if = "Option::is_none"
    )]
    pub current_uri: Option<String>,
    #[serde(default, rename = "linkID", skip_serializing_if = "Option::is_none")]
    pub link_id: Option<i64>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct AppLogs {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub logs_relative_path: Option<String>,
}

/// A request: its inputs, its parameters and where its outputs go.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct JobRequest<P> {
    pub assets: Vec<InputAsset>,
    pub params: P,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub outputs: Vec<OutputAsset>,
}

/// `POST /v3/create-rendition`'s `params`.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct RenditionParams {
    pub target_documents: Vec<String>,
    pub output_media_type: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub exporting_spread: Option<bool>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub page_range: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub quality: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub rendering_style: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub resolution: Option<i64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub color_space: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub embed_color_profile: Option<bool>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub anti_alias: Option<bool>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub simulate_overprint: Option<bool>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub use_document_bleeds: Option<bool>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub color_settings_file: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub transparent_background: Option<bool>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub create_separate_files: Option<bool>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub optimize_for_fast_web_view: Option<bool>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub embed_page_thumbnails: Option<bool>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub include_bookmarks: Option<bool>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub include_hyperlinks: Option<bool>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub export_nonprinting_objects: Option<bool>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub export_guides_and_grids: Option<bool>,
    #[serde(
        default,
        rename = "createTaggedPDF",
        skip_serializing_if = "Option::is_none"
    )]
    pub create_tagged_pdf: Option<bool>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub include_interactive_elements: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub export_which_layers: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub job_options_file: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub pdf_preset: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub output_file_base_string: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub output_folder_path: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub general_settings: Option<GeneralSettings>,
}

/// `exportSettings` of a data merge.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ExportSettings {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub job_options_file: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub pdf_preset: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub quality: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub link_images: Option<bool>,
}

/// `multipleRecordLayoutOptions`: the margins and spacings are strings.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct MultipleRecordLayout {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub arrange_by: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub bottom_margin: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub top_margin: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub left_margin: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub right_margin: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub column_spacing: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub row_spacing: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ImagePlacement {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub center_image: Option<bool>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub fitting_option: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub link_images: Option<bool>,
}

/// `POST /v3/merge-data`'s and `POST /v4/merge-data`'s `params`: the
/// fields after `generalSettings` are the advanced merge's (`/v4`) only.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct MergeParams {
    pub target_document: String,
    pub data_source: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub output_media_type: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub export_settings: Option<ExportSettings>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub record_range: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub allow_multiple_records_per_page: Option<bool>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub multiple_record_layout_options: Option<MultipleRecordLayout>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub image_placement_options: Option<ImagePlacement>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub hyphenation_settings: Option<Value>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub pages_per_document: Option<i64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub remove_blank_lines: Option<bool>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub convert_url_to_hyperlink: Option<bool>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub output_file_base_string: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub output_folder_path: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub general_settings: Option<GeneralSettings>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub rules_file: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub copyfitting_settings: Option<Value>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub records_per_file: Option<i64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub presigned_urls_in_data_source: Option<bool>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub output_compress_media_type: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub output_compress_name: Option<String>,
}

impl MergeParams {
    /// The advanced merge's fields this request sets.
    pub fn v4_fields(&self) -> Vec<&'static str> {
        let mut out = Vec::new();
        let mut has = |set: bool, name: &'static str| {
            if set {
                out.push(name);
            }
        };
        has(self.rules_file.is_some(), "rulesFile");
        has(self.copyfitting_settings.is_some(), "copyfittingSettings");
        has(self.records_per_file.is_some(), "recordsPerFile");
        has(
            self.presigned_urls_in_data_source.is_some(),
            "presignedUrlsInDataSource",
        );
        has(
            self.output_compress_media_type.is_some(),
            "outputCompressMediaType",
        );
        has(self.output_compress_name.is_some(), "outputCompressName");
        out
    }
}

/// `POST /v3/merge-data-tags`' `params`.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct MergeTagsParams {
    pub target_document: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub data_source: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub filter: Option<Vec<String>>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub include_page_item_identifiers: Option<bool>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub general_settings: Option<GeneralSettings>,
}

/// `{ "enabled": … }`.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Enabled {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub enabled: Option<bool>,
}

/// `POST /v3/document-info`'s `params`.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct DocumentInfoParams {
    pub target_document: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub page_info: Option<Enabled>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub link_info: Option<Enabled>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub font_info: Option<Enabled>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub page_item_info: Option<Enabled>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub text_story_info: Option<Enabled>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub general_settings: Option<GeneralSettings>,
}

/// One remapping of `POST /v3/remap-links`.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct RemapEntry {
    #[serde(rename = "sourceURI")]
    pub source_uri: String,
    #[serde(rename = "destinationURI")]
    pub destination_uri: String,
}

/// `POST /v3/remap-links`' `params`.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct RemapLinksParams {
    pub target_document: Vec<String>,
    pub data_source: Vec<RemapEntry>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub general_settings: Option<GeneralSettings>,
}

/// A custom script's run: its `params` are the script's, passed through.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ScriptJobRequest {
    #[serde(default)]
    pub assets: Vec<InputAsset>,
    #[serde(default)]
    pub params: Value,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub outputs: Vec<OutputAsset>,
}

/// `PUT /v3/scripts/{name}/app-version`'s body.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct AppVersionUpdate {
    pub app_version_strategy: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub major_app_version: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub minor_app_version: Option<String>,
}

/// The answer to an accepted job.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Accepted {
    pub job_id: String,
    pub status_url: String,
}

/// An error answer.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct ApiError {
    pub message: String,
    pub error_code: String,
}

/// One error of a failed or partly successful job.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct JobErrorItem {
    pub error_code: String,
    pub message: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub source: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub url: Option<String>,
}

/// One output of a status: the file and where it is.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct StatusOutput {
    pub destination: StatusDestination,
    pub source: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct StatusDestination {
    pub url: String,
}

/// The navigation of a paged list.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Paging {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub prev_url: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub next_url: Option<String>,
}

/// `GET /v3/status/{id}`'s answer: one of the five events.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct StatusEvent {
    pub job_id: String,
    /// `not_started`, `running`, `succeeded`, `failed`, `partial_success`.
    pub status: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub timestamp: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub message: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub data: Option<Value>,
    #[serde(default, rename = "dataURL", skip_serializing_if = "Option::is_none")]
    pub data_url: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub outputs: Option<Vec<StatusOutput>>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub errors: Option<Vec<JobErrorItem>>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub paging: Option<Paging>,
}

/// The documented statuses.
pub const STATUSES: &[&str] = &[
    "not_started",
    "running",
    "succeeded",
    "failed",
    "partial_success",
];

/// A custom script as the registry lists it.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ScriptDetails {
    pub version: String,
    pub url: String,
    pub downloadurl: String,
    pub created_date: String,
    pub script_name: String,
    pub app_version_strategy: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub major_app_version: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub minor_app_version: Option<String>,
}

/// `GET /v3/scripts`' answer.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct ScriptList {
    pub capabilities: Vec<ScriptDetails>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub paging: Option<Paging>,
}

/// `POST /v3/scripts`' answer.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct ScriptRegistered {
    pub capability: String,
    pub version: String,
    pub url: String,
}

/// One entry of `GET /v3/app-versions`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AppVersion {
    pub product: String,
    pub major_app_version: String,
    pub minor_app_version: String,
    pub status: String,
}

/// A custom script bundle's `manifest.json`.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Manifest {
    pub manifest_version: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub id: Option<String>,
    pub name: String,
    pub version: String,
    pub host: ManifestHost,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub api_entry_points: Vec<EntryPoint>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ManifestHost {
    pub app: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub app_version_strategy: Option<String>,
    /// A number in the guides' example, a string in the field table: both
    /// read.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub major_app_version: Option<Value>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub minor_app_version: Option<Value>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct EntryPoint {
    #[serde(rename = "type")]
    pub kind: String,
    pub path: String,
    pub language: String,
}
