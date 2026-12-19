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

//! Engine ADR 1318 — the worker's registries do not grow when a host
//! registers the same face or profile again, as one that registers before
//! every load does; a different face for the same family still lands.

use paged_canvas::channel::{FontScope, MainToWorker, MainToWorkerKind, PROTOCOL_VERSION};
use paged_canvas_wasm::dispatch::WorkerCore;

fn send(core: &mut WorkerCore, kind: MainToWorkerKind) {
    let msg = MainToWorker {
        seq: 1,
        protocol: PROTOCOL_VERSION,
        doc: None,
        kind,
    };
    let _ = core.dispatch(msg, &|| 0.0);
}

fn font(family: &str, bytes: &[u8]) -> MainToWorkerKind {
    MainToWorkerKind::RegisterFont {
        family: family.into(),
        style: None,
        bytes: bytes.to_vec().into(),
        scope: FontScope::Document,
    }
}

fn profile(name: &str, bytes: &[u8]) -> MainToWorkerKind {
    MainToWorkerKind::RegisterColorProfile {
        name: name.into(),
        bytes: bytes.to_vec().into(),
    }
}

#[test]
fn a_face_registered_again_is_not_added_again() {
    let mut core = WorkerCore::new();
    for _ in 0..3 {
        send(&mut core, font("Demo", b"REGULAR"));
        send(&mut core, font("Other", b"OTHER"));
    }
    assert_eq!(core.font_registry.len(), 2);
    // Another face for the family is a registration: the resolver keeps
    // the last one per family, so it must land.
    send(&mut core, font("Demo", b"NEWER"));
    assert_eq!(core.font_registry.len(), 3);
    // And the first face again, after it, lands too: it is the last now.
    send(&mut core, font("Demo", b"REGULAR"));
    assert_eq!(core.font_registry.len(), 4);
    assert_eq!(&core.font_registry[3].bytes[..], b"REGULAR");
}

#[test]
fn a_profile_registered_again_is_not_added_again() {
    let mut core = WorkerCore::new();
    for _ in 0..3 {
        send(&mut core, profile("Coated", b"ICC-A"));
    }
    assert_eq!(core.color_profiles.len(), 1);
    send(&mut core, profile("Coated", b"ICC-B"));
    assert_eq!(core.color_profiles.len(), 2);
}
