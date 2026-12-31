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

//! `paged` — the engine on the command line.
//!
//! The command tree itself lives in `paged_cli::cli`, so it can be
//! WALKED as well as parsed — the docs site's command reference is
//! generated from it (`crates/paged-cli/cli.json`). This file is the
//! dispatch and nothing else.

use std::process::ExitCode;

use anyhow::Result;
use clap::Parser;
use paged_cli::cli::{Cli, Command, GenCommand};

/// CLI-3: a reader that stops reading (`paged describe | head`) ends the
/// process quietly with the shell's broken-pipe status (128 + SIGPIPE),
/// as a command-line tool does, instead of the panic `println!` raises on
/// EPIPE. Every other panic reports as before. (Resetting SIGPIPE itself
/// would also end `paged serve` when one client hangs up.)
fn quiet_broken_pipe() {
    let report = std::panic::take_hook();
    std::panic::set_hook(Box::new(move |info| {
        let message = info
            .payload()
            .downcast_ref::<String>()
            .map(String::as_str)
            .or_else(|| info.payload().downcast_ref::<&str>().copied())
            .unwrap_or("");
        if message.starts_with("failed printing to stdout") && message.contains("Broken pipe") {
            std::process::exit(141);
        }
        report(info);
    }));
}

/// An output whose name and format do not agree is a usage error, as an
/// argument the parser refuses is: exit 2 (engine ADR 1526).
fn names_no_output(e: &anyhow::Error) -> bool {
    e.chain()
        .filter_map(|c| c.downcast_ref::<paged_host::Error>())
        .any(|e| e.kind() == paged_host::ErrorKind::Output)
}

fn main() -> ExitCode {
    quiet_broken_pipe();
    match run() {
        Ok(()) => ExitCode::SUCCESS,
        Err(e) if names_no_output(&e) => {
            eprintln!("error: {e:#}");
            ExitCode::from(2)
        }
        Err(e) => {
            eprintln!("Error: {e:?}");
            ExitCode::FAILURE
        }
    }
}

fn run() -> Result<()> {
    match Cli::parse().command {
        Command::Render {
            doc,
            page,
            all,
            dpi,
            image,
            out,
            assets,
        } => paged_cli::render::run(&doc, &assets, &image.options(page, all, dpi), &out),
        Command::Inspect {
            doc,
            json,
            story_lines,
            assets,
        } => paged_cli::inspect::run(&doc, &assets, json, story_lines),
        Command::Export {
            doc,
            format,
            out,
            pdf,
            assets,
        } => paged_cli::export::run(&doc, &assets, format.as_deref(), &pdf, &out),
        Command::Script {
            doc,
            script,
            opts,
            pdf,
            assets,
        } => {
            // `paged script doc.paged` names a document and no script, as it
            // always did: refused as a missing script, not run as one.
            if doc.is_none() && paged_cli::script::names_a_document(&script) {
                let mut cmd = paged_cli::cli::command_tree();
                cmd.build();
                let sub = cmd
                    .find_subcommand_mut("script")
                    .expect("the script command");
                sub.error(
                    clap::error::ErrorKind::MissingRequiredArgument,
                    "the following required arguments were not provided:\n  <SCRIPT>",
                )
                .exit();
            }
            paged_cli::script::run(doc.as_deref(), &assets, &script, &opts, &pdf)
        }
        Command::Preflight {
            doc,
            profile,
            spec,
            strict,
            json,
            assets,
        } => {
            let ask = paged_cli::preflight::Ask {
                profile,
                spec,
                strict,
                json,
            };
            paged_cli::preflight::run(&doc, &assets, &ask)
        }
        Command::SignOff {
            doc,
            by,
            note,
            at,
            data_errors,
            out,
            json,
            pdf,
            assets,
        } => {
            let options = paged_host_api::SignOffOptions {
                by,
                note,
                at,
                data_errors,
            };
            paged_cli::preflight::sign_off(&doc, &assets, &options, &out, &pdf, json)
        }
        Command::Package {
            doc,
            out,
            instructions,
            no_paged,
            no_idml,
            no_links,
            no_fonts,
            no_report,
            pdf,
            json,
            export,
            assets,
        } => paged_cli::package::run(
            &doc,
            &assets,
            &out,
            paged_cli::package::PackageOptions {
                host: paged_host::PackageOptions {
                    instructions,
                    no_paged,
                    no_idml,
                    no_links,
                    no_fonts,
                    no_report,
                    pdf: paged_cli::package::pdf_options(pdf, &export)?,
                },
                json,
            },
        ),
        Command::New {
            profile,
            size,
            pages,
            facing,
            orientation,
            margins,
            columns,
            gutter,
            bleed,
            slug,
            format,
            out,
        } => paged_cli::new::spec(
            profile,
            size,
            pages,
            facing,
            orientation,
            [margins, bleed, slug],
            columns,
            gutter,
        )
        .and_then(|spec| paged_cli::new::run(&spec, &out, format.as_deref())),
        Command::Gen { what } => match what {
            GenCommand::Emit { sample, out } => paged_cli::gen::emit(&sample, &out),
            GenCommand::EmitAll { out } => paged_cli::gen::emit_all(&out),
        },
        Command::Diff {
            reference,
            candidate,
            json,
            heatmap,
            heatmap_scale,
        } => {
            // Exit code, not a panic: a diff that fails its budget is
            // an answer, and `make`/CI reads it as one.
            if paged_cli::diff::run(
                &reference,
                &candidate,
                json,
                heatmap.as_deref(),
                heatmap_scale,
            )? {
                Ok(())
            } else {
                std::process::exit(1)
            }
        }
        Command::Read { what } => paged_cli::read::run(&what),
        Command::Place {
            doc,
            frame,
            image,
            how,
            out,
            pdf,
            assets,
        } => paged_cli::place::run(&doc, &assets, &frame, &image, &how, out.as_ref(), &pdf),
        Command::Bake(args) => paged_cli::bake::run(args),
        Command::Set {
            doc,
            target,
            path,
            value,
            out,
            pdf,
            assets,
        } => paged_cli::object::set(&doc, &assets, &target, &path, &value, out.as_ref(), &pdf),
        Command::Get {
            doc,
            target,
            path,
            assets,
        } => paged_cli::object::get(&doc, &assets, &target, &path),
        Command::Invoke {
            doc,
            op,
            args,
            out,
            result_out,
            role,
            pdf,
            assets,
        } => paged_cli::invoke::run(
            &paged_cli::invoke::Call {
                doc: &doc,
                op: &op,
                args: args.as_deref(),
                role: role.role()?,
            },
            &assets,
            result_out.as_deref(),
            out.as_ref(),
            &pdf,
        ),
        Command::Ops { json } => paged_cli::invoke::list(json),
        Command::Parts { what } => paged_cli::parts::run(&what),
        Command::Snippet { what } => match what {
            paged_cli::cli::SnippetCommand::Export {
                doc,
                items,
                out,
                assets,
            } => paged_cli::snippet::export(&doc, &assets, &items, &out),
            paged_cli::cli::SnippetCommand::Place {
                doc,
                snippet,
                page,
                at,
                out,
                pdf,
                assets,
            } => {
                paged_cli::snippet::place(&doc, &assets, &snippet, page, at.as_deref(), &out, &pdf)
            }
        },
        Command::Data { what } => match what {
            paged_cli::cli::DataCommand::Batch { job } => paged_cli::data::batch_job(&job),
            paged_cli::cli::DataCommand::Bindings { doc, json, assets } => {
                paged_cli::data::bindings(&doc, &assets, json)
            }
            paged_cli::cli::DataCommand::Apply {
                doc,
                sources,
                record,
                keys,
                date,
                locale,
                allow_origins,
                out,
                strict,
                json,
                pdf,
                assets,
            } => paged_cli::data::apply(
                &doc,
                &assets,
                &sources,
                record,
                &keys,
                date.as_deref(),
                locale.as_deref(),
                &allow_origins,
                out.as_ref(),
                strict,
                &pdf,
                json,
            ),
            paged_cli::cli::DataCommand::Candidate {
                doc,
                sources,
                record,
                keys,
                date,
                locale,
                allow_origins,
                records,
                png,
                json,
                assets,
            } => paged_cli::data::candidate(
                &doc,
                &assets,
                &sources,
                record,
                &keys,
                date.as_deref(),
                locale.as_deref(),
                &allow_origins,
                records.as_deref(),
                png.as_deref(),
                json,
            ),
            paged_cli::cli::DataCommand::Compose {
                doc,
                group,
                page,
                query,
                fields,
                by,
                columns,
                column_gap,
                row_gap,
                image_fields,
                fit,
                image_base,
                sources,
                date,
                locale,
                allow_origins,
                out,
                preview,
                json,
                pdf,
                assets,
            } => paged_cli::data::compose(
                &doc,
                &assets,
                &paged_cli::data::ComposeArgs {
                    group: group.as_deref(),
                    page: page.as_deref(),
                    query: query.as_deref(),
                    fields: &fields,
                    by: &by,
                    columns,
                    column_gap,
                    row_gap,
                    image_fields: &image_fields,
                    fit: fit.as_deref(),
                    image_base: image_base.as_deref(),
                    sources: &sources,
                    date: date.as_deref(),
                    locale: locale.as_deref(),
                    allow_origins: &allow_origins,
                    preview,
                },
                out.as_deref(),
                &pdf,
                json,
            ),
            paged_cli::cli::DataCommand::Override {
                doc,
                binding,
                field,
                value,
                clear,
                on_source_change,
                sources,
                record,
                keys,
                date,
                locale,
                allow_origins,
                out,
                json,
                pdf,
                assets,
            } => paged_cli::data::override_text(
                &doc,
                &assets,
                &paged_cli::data::OverrideArgs {
                    binding: &binding,
                    field: field.as_deref(),
                    value: value.as_deref(),
                    clear,
                    on_source_change: on_source_change.as_deref(),
                    sources: &sources,
                    record,
                    keys: &keys,
                    date: date.as_deref(),
                    locale: locale.as_deref(),
                    allow_origins: &allow_origins,
                },
                &out,
                &pdf,
                json,
            ),
            paged_cli::cli::DataCommand::Publish {
                doc,
                sources,
                record,
                keys,
                date,
                locale,
                allow_origins,
                proof,
                approved,
                out,
                manifest,
                json,
                pdf,
                assets,
            } => paged_cli::data::publish(
                &doc,
                &assets,
                &paged_cli::data::PublishArgs {
                    sources: &sources,
                    record,
                    keys: &keys,
                    date: date.as_deref(),
                    locale: locale.as_deref(),
                    allow_origins: &allow_origins,
                    proof: proof.as_deref(),
                    approved,
                    out: &out,
                    manifest: manifest.as_deref(),
                },
                &pdf,
                json,
            ),
            paged_cli::cli::DataCommand::Merge {
                doc,
                source,
                out,
                merge,
                json,
                pdf,
                assets,
            } => paged_cli::data_merge::run(&doc, &source, &out, &merge, json, &pdf, &assets),
        },
        Command::Query {
            doc,
            selector,
            json,
            assets,
        } => paged_cli::query::run(&doc, &assets, &selector, json),
        Command::Comments { pdf, json } => paged_cli::comments::run(&pdf, json),
        Command::Describe { compact } => paged_cli::inspect::describe(compact),
        Command::Digest {
            doc,
            compact,
            assets,
        } => paged_cli::inspect::digest(&doc, &assets, compact),
        Command::Session {
            mounts,
            read_only_mounts,
            allow_origins,
            role,
        } => paged_cli::session::run(paged_cli::session::SessionOptions {
            mounts: paged_cli::script::named_mounts(&mounts, &read_only_mounts)?,
            allow_origins,
            role: role.role()?,
        }),
        Command::Mcp {
            library,
            allow_origins,
            role,
            assets,
        } => paged_cli::mcp::run(
            library.unwrap_or_else(paged_cli::library::DiskLibrary::default_root),
            &allow_origins,
            &assets,
            role.role()?,
        ),
        Command::Serve {
            port,
            bind,
            workers,
            queue,
            queue_bytes,
            isolation,
            script_timeout,
            port_per_instance,
            admin_port,
            runtime,
            home,
            assets,
        } => paged_cli::serve::run(paged_cli::serve::ServeArgs {
            port,
            bind,
            assets,
            conc: paged_cli::serve::Concurrency::new(workers, queue).with_queue_bytes(queue_bytes),
            isolation,
            script_timeout,
            port_per_instance,
            admin_port,
            runtime,
            home,
        }),
        Command::InternalInstance { kind, config } => {
            std::process::exit(paged_cli::instance::run(&kind, &config))
        }
        Command::Ids { what } => match what {
            paged_cli::cli::IdsCommand::Serve { flags } => paged_cli::ids::serve(&flags),
            paged_cli::cli::IdsCommand::Wsdl { location } => paged_cli::ids::print_wsdl(&location),
            paged_cli::cli::IdsCommand::Run {
                script,
                then,
                args,
                lang,
                json,
                assets,
            } => paged_cli::ids::run(&script, &then, &args, lang.as_deref(), json, &assets.host()),
            paged_cli::cli::IdsCommand::Converter {
                out,
                source,
                target,
                recursive,
                pdf,
                overwrite,
            } => paged_cli::ids::converter(
                out.as_deref(),
                &paged_compat_ids_dom::converter::ConverterOptions {
                    source,
                    target,
                    recursive,
                    pdf,
                    overwrite,
                },
            ),
        },
        Command::Jobs { what } => {
            use paged_cli::cli::JobsCommand;
            use paged_cli::jobs::{self, ClientArgs};
            let client = |s: paged_cli::cli::JobServer| ClientArgs { server: s.server };
            match what {
                JobsCommand::Serve {
                    port,
                    bind,
                    instances,
                    isolation,
                    job_timeout,
                    store,
                    retention,
                    max_jobs,
                    max_queued,
                    max_queued_bytes,
                    max_input_bytes,
                    url_ttl,
                    allow_origins,
                    allow_private_addresses,
                    fetch_timeout,
                    mounts,
                    mounts_writable,
                    api_key_file,
                    signing_key_file,
                    public_url,
                    ids_cloud,
                    admin_port,
                    runtime,
                    home,
                    assets,
                } => jobs::serve(jobs::ServeArgs {
                    port,
                    bind,
                    instances,
                    isolation,
                    job_timeout,
                    store,
                    retention_hours: retention,
                    max_jobs,
                    max_queued,
                    max_queued_bytes,
                    max_input_bytes,
                    url_ttl,
                    allow_origins,
                    allow_private_addresses,
                    fetch_timeout,
                    mounts,
                    mounts_writable,
                    api_key_file,
                    signing_key_file,
                    public_url,
                    ids_cloud,
                    admin_port,
                    runtime,
                    home,
                    assets,
                }),
                JobsCommand::Submit {
                    spec,
                    wait,
                    out,
                    json,
                    server,
                } => jobs::submit(&client(server), &spec, wait, out.as_deref(), json),
                JobsCommand::Status { id, json, server } => {
                    jobs::status(&client(server), &id, json)
                }
                JobsCommand::Result { id, out, server } => jobs::result(&client(server), &id, &out),
                JobsCommand::Cancel { id, server } => jobs::cancel(&client(server), &id),
                JobsCommand::List { json, server } => jobs::list(&client(server), json),
            }
        }
        Command::Links { what } => match what {
            paged_cli::cli::LinksCommand::List { doc, json, assets } => {
                paged_cli::links::list(&doc, &assets, json)
            }
            paged_cli::cli::LinksCommand::Relink {
                doc,
                link,
                file,
                out,
                pdf,
                assets,
            } => paged_cli::links::relink(&doc, &link, &file, &out, &pdf, &assets),
            paged_cli::cli::LinksCommand::Embed {
                doc,
                links,
                out,
                pdf,
                assets,
            } => paged_cli::links::embed(&doc, &links, &out, &pdf, &assets),
        },
        Command::Fonts { doc, json, assets } => paged_cli::links::fonts(&doc, &assets, json),
        Command::Xml { what } => match what {
            paged_cli::cli::XmlCommand::Import {
                doc,
                file,
                mode,
                under,
                ignore_whitespace,
                text_only,
                no_clone_repeats,
                out,
                pdf,
                assets,
            } => paged_cli::xml::import(
                &doc,
                &file,
                &paged_cli::cli::XmlCommand::import_options(
                    mode,
                    under,
                    ignore_whitespace,
                    text_only,
                    no_clone_repeats,
                ),
                &out,
                &pdf,
                &assets,
            ),
            paged_cli::cli::XmlCommand::Place {
                doc,
                element,
                frame,
                out,
                pdf,
                assets,
            } => paged_cli::xml::place(&doc, &element, &frame, &out, &pdf, &assets),
            paged_cli::cli::XmlCommand::Export {
                doc,
                from,
                character_references,
                out,
                assets,
            } => paged_cli::xml::export(
                &doc,
                &paged_host_api::XmlExportOptions {
                    from,
                    character_references,
                },
                &out,
                &assets,
            ),
            paged_cli::cli::XmlCommand::Xpath {
                doc,
                expression,
                context,
                json,
                assets,
            } => paged_cli::xml::xpath(&doc, &expression, context.as_deref(), json, &assets),
        },
        Command::Template { what } => match what {
            paged_cli::cli::TemplateCommand::Fields { doc, json, assets } => {
                paged_cli::template::fields(&doc, &assets, json)
            }
            paged_cli::cli::TemplateCommand::Fill {
                template,
                values,
                out,
                pdf,
                assets,
            } => paged_cli::template::fill(&template, &assets, &values, &out, &pdf),
            paged_cli::cli::TemplateCommand::Check {
                template,
                filled,
                json,
                assets,
            } => {
                if !paged_cli::template::check(&template, &filled, &assets, json)? {
                    std::process::exit(1);
                }
                Ok(())
            }
            paged_cli::cli::TemplateCommand::Kinds { json } => paged_cli::template::kinds(json),
            paged_cli::cli::TemplateCommand::Ingest {
                doc,
                out,
                names,
                placeholders,
                json,
                pdf,
                assets,
            } => {
                let options = paged_host_api::OpenAsTemplateOptions {
                    names,
                    placeholders,
                };
                paged_cli::template::ingest(&doc, &assets, options, &out, &pdf, json)
            }
        },
        Command::Library { what, library } => {
            let root = library.unwrap_or_else(paged_cli::library::DiskLibrary::default_root);
            match what {
                paged_cli::cli::LibraryCommand::Import { file, name } => {
                    paged_cli::library::import_cmd(&root, &file, name.as_deref())
                }
                paged_cli::cli::LibraryCommand::List => paged_cli::library::list_cmd(&root),
                paged_cli::cli::LibraryCommand::Push { document, remote } => {
                    paged_cli::library::push_cmd(&root, &document, &remote)
                }
                paged_cli::cli::LibraryCommand::Pull { document, remote } => {
                    paged_cli::library::pull_cmd(&root, &document, &remote)
                }
                paged_cli::cli::LibraryCommand::Clone { repo, server, name } => {
                    paged_cli::library::clone_cmd(&root, &repo, &server, name.as_deref())
                }
            }
        }
    }
}
