use crate::sessions::{Lease, Open, Start, Store};
use std::{fs, path::Path, sync::Barrier};
use uuid::Uuid;

fn store(tmp: &Path) -> Store {
    Store::new(tmp.join("GameRules")).unwrap()
}

fn register(store: &Store, tmp: &Path, name: &str) -> String {
    let path = tmp.join(name);
    fs::create_dir_all(&path).unwrap();
    store.register(&path).unwrap().profile_id
}

fn open(store: &Store, id: &str) -> Lease {
    let Open::New(lease) = store.acquire(id).unwrap() else {
        panic!("expected an independent session")
    };
    lease.ready(42).unwrap();
    lease
}

fn restoring(store: &Store) -> Vec<String> {
    let Start::Restore(ids, _guard) = store.startup().unwrap() else {
        panic!("missing restore request")
    };
    ids
}

#[test]
fn blank_cancel_and_confirm() {
    let tmp = tempfile::tempdir().unwrap();
    let store = store(tmp.path());
    let Start::Blank(blank) = store.startup().unwrap() else {
        panic!("first launch should be empty")
    };
    assert!(blank.session_id.is_none() && blank.profile.is_none());
    blank.ready(1).unwrap();
    assert!(matches!(store.startup().unwrap(), Start::Existing(dir) if dir == blank.dir));
    assert!(store.create(None, "발전 설비").unwrap().is_none());
    for name in [
        "",
        ".",
        "..",
        "../escape",
        "A/B",
        "C:\\bad",
        "x:y",
        "bad.",
        "NUL",
    ] {
        assert!(store.create(Some(tmp.path()), name).is_err(), "{name}");
    }
    blank.finish().unwrap();
    drop(blank);
    assert!(!tmp.path().join("발전 설비").exists());
    assert!(store.read().unwrap().profiles.is_empty());
    assert!(store.read().unwrap().restore.is_empty());
    let profile = store
        .create(Some(tmp.path()), "발전 설비")
        .unwrap()
        .unwrap();
    assert!(profile.folder.is_dir());
    assert_eq!(fs::read_dir(&profile.folder).unwrap().count(), 0);
    assert!(store.create(Some(tmp.path()), "발전 설비").is_err());
    assert_eq!(store.read().unwrap().profiles.len(), 1);
}

#[test]
fn aliases_copies_and_lease_recovery() {
    let tmp = tempfile::tempdir().unwrap();
    let s = store(tmp.path());
    let a = register(&s, tmp.path(), "A/설비");
    let b = register(&s, tmp.path(), "B/설비");
    assert_ne!(a, b);
    Uuid::parse_str(&a).unwrap();
    let alias = tmp.path().join("A/설비/../설비");
    assert_eq!(s.register(&alias).unwrap().profile_id, a);
    assert_eq!(s.read().unwrap().profiles.len(), 2);
    let one = open(&s, &a);
    let two = open(&s, &b);
    let first = one.session_id.clone().unwrap();
    Uuid::parse_str(&first).unwrap();
    assert_ne!(first, a);
    assert_ne!(one.session_id, two.session_id);
    assert!(one.webview.is_absolute());
    assert!(one
        .webview
        .ends_with(Path::new("profiles").join(&a).join("webview")));
    assert_ne!(one.webview, two.webview);
    assert!(one.dir.join("cache").is_dir());
    let Open::Existing(dir) = s.acquire(&a).unwrap() else {
        panic!("already open")
    };
    assert_eq!(dir, one.dir);
    #[cfg(windows)]
    assert_eq!(
        fs::File::open(dir.join("profile.lock"))
            .unwrap_err()
            .raw_os_error(),
        Some(32)
    );
    drop(one); // crash: no graceful finish
    assert!(dir.join("profile.lock").is_file());
    let next = open(&s, &a);
    assert_eq!(next.dir, dir);
    assert_ne!(next.session_id.unwrap(), first);
    assert!(matches!(s.acquire(&b).unwrap(), Open::Existing(_)));
}

#[test]
fn startup_race_has_one_restore_and_one_blank() {
    let tmp = tempfile::tempdir().unwrap();
    let s = store(tmp.path());
    let a = register(&s, tmp.path(), "발전량");
    open(&s, &a).finish().unwrap();
    let barrier = Barrier::new(5);
    let launches = std::thread::scope(|scope| {
        let threads: Vec<_> = (0..5)
            .map(|_| {
                scope.spawn(|| {
                    barrier.wait();
                    s.startup().unwrap()
                })
            })
            .collect();
        threads
            .into_iter()
            .map(|t| t.join().unwrap())
            .collect::<Vec<_>>()
    });
    assert_eq!(
        launches
            .iter()
            .filter(|l| matches!(l, Start::Restore(ids, _) if ids == &vec![a.clone()]))
            .count(),
        1
    );
    assert_eq!(
        launches
            .iter()
            .filter(|l| matches!(l, Start::Blank(_)))
            .count(),
        1
    );
    assert_eq!(
        launches
            .iter()
            .filter(|l| matches!(l, Start::Existing(_)))
            .count(),
        3
    );
}

#[test]
fn sequential_quit_all_and_crash_keep_distinct_restore_sets() {
    let tmp = tempfile::tempdir().unwrap();
    let s = store(tmp.path());
    let a = register(&s, tmp.path(), "발전량");
    let b = register(&s, tmp.path(), "재료");
    let both = vec![a.clone(), b.clone()];
    let one = open(&s, &a);
    let two = open(&s, &b);
    assert_eq!(s.read().unwrap().restore, both);
    let Start::Blank(blank) = s.startup().unwrap() else {
        panic!()
    };
    blank.ready(1).unwrap();
    blank.finish().unwrap();
    drop(blank);
    assert_eq!(s.read().unwrap().restore, both);
    two.finish().unwrap();
    drop(two);
    assert_eq!(s.read().unwrap().restore, vec![a.clone()]);
    one.finish().unwrap();
    drop(one);
    assert_eq!(restoring(&s), vec![a.clone()]);
    let one = open(&s, &a);
    let two = open(&s, &b);
    assert_eq!(s.quit_all().unwrap().len(), 2);
    one.finish().unwrap();
    drop(one);
    two.finish().unwrap();
    drop(two);
    assert_eq!(restoring(&s), both);
    let one = open(&s, &a);
    let two = open(&s, &b);
    drop((one, two));
    assert_eq!(restoring(&s), both);
    let one = open(&s, &a);
    let two = open(&s, &b);
    one.finish().unwrap();
    drop(one);
    two.finish().unwrap();
    drop(two);
    assert_eq!(restoring(&s), vec![b]);
}

#[test]
fn missing_profile_isolated_without_recreating_data() {
    let tmp = tempfile::tempdir().unwrap();
    let s = store(tmp.path());
    let a = register(&s, tmp.path(), "발전량");
    let b = register(&s, tmp.path(), "재료");
    let both = (open(&s, &a), open(&s, &b));
    drop(both);
    fs::remove_dir(tmp.path().join("발전량")).unwrap();
    let ids = restoring(&s);
    assert_eq!(ids.len(), 2);
    let Err(reason) = s.acquire(&ids[0]) else {
        panic!("missing folder accepted")
    };
    assert!(
        reason.contains("발전량") && reason.contains("폴더"),
        "{reason}"
    );
    assert!(!tmp.path().join("발전량").exists());
    let _good = open(&s, &ids[1]);
    assert_eq!(s.read().unwrap().restore, vec![b]);
    assert_eq!(s.read().unwrap().profiles.len(), 2);
    assert!(s.acquire("../unregistered").is_err());
}

#[test]
fn corrupt_registry_is_preserved() {
    let tmp = tempfile::tempdir().unwrap();
    let s = store(tmp.path());
    let file = tmp.path().join("GameRules/registry.json");
    fs::write(&file, "{oops").unwrap();
    assert!(s.startup().is_err());
    assert!(s.register(tmp.path()).is_err());
    assert_eq!(fs::read_to_string(file).unwrap(), "{oops");
}

#[test]
fn main_window_title_tracks_the_registered_name_on_restart() {
    let tmp = tempfile::tempdir().unwrap();
    let store = store(tmp.path());
    let Start::Blank(blank) = store.startup().unwrap() else {
        panic!()
    };
    assert_eq!(blank.title(), "세션 열기 — Rulegraph");
    drop(blank);
    let id = register(&store, tmp.path(), "A");
    let first = open(&store, &id);
    assert_eq!(first.title(), "A — Rulegraph");
    first.rename("발전량").unwrap();
    first.finish().unwrap();
    drop(first);
    let next = open(&store, &id);
    assert_eq!(next.title(), "발전량 — Rulegraph");
}

#[test]
fn display_name_changes_do_not_move_or_merge_profiles() {
    let tmp = tempfile::tempdir().unwrap();
    let s = store(tmp.path());
    let a = register(&s, tmp.path(), "A");
    let b = register(&s, tmp.path(), "B");
    let one = open(&s, &a);
    let two = open(&s, &b);
    assert!(one.rename(" ").is_err());
    one.rename("발전 설비").unwrap();
    two.rename("발전 설비").unwrap();
    let reg = s.read().unwrap();
    assert_eq!(reg.restore, vec![a, b]);
    assert_eq!(reg.profiles.len(), 2);
    assert!(reg.profiles.iter().all(|p| p.name == "발전 설비"));
    assert!(reg.profiles[0].folder.ends_with("A") && reg.profiles[1].folder.ends_with("B"));
    assert_ne!(one.session_id, two.session_id);
}

#[test]
fn release_during_activation_allows_a_new_claim() {
    let tmp = tempfile::tempdir().unwrap();
    let s = store(tmp.path());
    let a = register(&s, tmp.path(), "A");
    let lease = open(&s, &a);
    let dir = lease.dir.clone();
    lease.finish().unwrap();
    let releasing = std::thread::spawn(move || {
        std::thread::sleep(std::time::Duration::from_millis(60));
        drop(lease);
    });
    assert!(crate::sessions::wait_owner(&dir).unwrap().is_none());
    releasing.join().unwrap();
    let _again = open(&s, &a);
}

#[test]
fn direct_selection_updates_recents_but_restoration_does_not() {
    let tmp = tempfile::tempdir().unwrap();
    let s = store(tmp.path());
    let a = register(&s, tmp.path(), "A");
    let b = register(&s, tmp.path(), "B");
    for id in [&a, &b, &a] {
        s.remember(id).unwrap();
    }
    let _auto = open(&s, &b);
    assert_eq!(s.read().unwrap().recent, vec![a, b.clone()]);
    assert_eq!(s.read().unwrap().restore, vec![b]);
}

#[test]
fn quit_all_skips_a_closed_profile_with_a_directory_instead_of_a_lock() {
    let tmp = tempfile::tempdir().unwrap();
    let s = store(tmp.path());
    let a = register(&s, tmp.path(), "A");
    let b = register(&s, tmp.path(), "B");
    let first = open(&s, &a);
    let closed = open(&s, &b);
    let path = closed.dir.join("profile.lock");
    closed.finish().unwrap();
    drop(closed);
    fs::remove_file(&path).unwrap();
    fs::create_dir(&path).unwrap();
    assert!(s.acquire(&b).is_err());
    let targets = s.quit_all().unwrap();
    assert_eq!(targets.len(), 1);
    assert_eq!(targets[0].session_id, first.session_id);
    first.finish().unwrap();
    drop(first);
    assert_eq!(restoring(&s), vec![a]);
    assert!(path.is_dir());
}

#[test]
fn broken_peer_lock_does_not_block_healthy_sessions() {
    let tmp = tempfile::tempdir().unwrap();
    let s = store(tmp.path());
    let a = register(&s, tmp.path(), "A");
    let b = register(&s, tmp.path(), "B");
    let bad = open(&s, &b);
    let lock = bad.dir.join("profile.lock");
    drop((open(&s, &a), bad));
    fs::remove_file(&lock).unwrap();
    fs::create_dir(&lock).unwrap();
    assert_eq!(restoring(&s).len(), 2);
    assert!(s.acquire(&b).is_err());
    let good = open(&s, &a);
    good.finish().unwrap();
    drop(good);
    assert_eq!(restoring(&s), vec![a]);
    assert!(lock.is_dir());
}

#[test]
fn explicit_reselection_uses_the_actual_directory() {
    let tmp = tempfile::tempdir().unwrap();
    let store = store(tmp.path());
    let id = register(&store, tmp.path(), "A");
    let moved = tmp.path().join("B");
    fs::rename(tmp.path().join("A"), &moved).unwrap();
    assert!(store.acquire(&id).is_err());
    let selected = store.register(&moved).unwrap();
    assert_eq!(selected.folder, moved.canonicalize().unwrap());
    let lease = open(&store, &selected.profile_id);
    assert_eq!(lease.profile.unwrap().folder, selected.folder);
    assert!(!tmp.path().join("A").exists());
}

#[test]
fn profile_without_a_window_cannot_be_lost_on_quit() {
    let tmp = tempfile::tempdir().unwrap();
    let store = store(tmp.path());
    let a = register(&store, tmp.path(), "A");
    let b = register(&store, tmp.path(), "B");
    let _live = open(&store, &a);
    let Open::New(pending) = store.acquire(&b).unwrap() else {
        panic!()
    };
    let reason = store.quit_all().err().expect("B is not ready for WM_CLOSE");
    assert!(reason.contains("PROFILE_IN_USE"));
    assert_eq!(store.read().unwrap().restore, vec![a]);
    pending.ready(2).unwrap();
    assert_eq!(store.quit_all().unwrap().len(), 2);
    assert!(store.acquire(&b).is_err());
}

#[test]
fn one_bad_restore_entry_does_not_disable_valid_profiles() {
    let tmp = tempfile::tempdir().unwrap();
    let store = store(tmp.path());
    let a = register(&store, tmp.path(), "A");
    open(&store, &a).finish().unwrap();
    let path = tmp.path().join("GameRules/registry.json");
    let mut data: serde_json::Value = serde_json::from_slice(&fs::read(&path).unwrap()).unwrap();
    data["restore"] = serde_json::json!(["../outside", a]);
    fs::write(&path, data.to_string()).unwrap();
    let ids = restoring(&store);
    assert!(store.acquire(&ids[0]).is_err());
    let _good = open(&store, &a);
    assert_eq!(store.read().unwrap().restore, vec![a]);
    assert!(!tmp.path().join("outside").exists());
}
