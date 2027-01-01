//! F04: one identity per process, any number of views of the same data.
use crate::sessions::{FolderRef, Session, Startup};
use std::{fs, path::Path, sync::Barrier};
use uuid::Uuid;

fn start(root: &Path) -> Startup {
    Session::start(&root.join("GameRules"), None).unwrap()
}
fn folder(root: &Path, name: &str) -> FolderRef {
    let path = root.join(name);
    fs::create_dir_all(&path).unwrap();
    FolderRef::capture(&path).unwrap()
}

#[test]
fn every_launch_has_a_uuid_even_before_a_folder_is_selected() {
    let tmp = tempfile::tempdir().unwrap();
    let root = tmp.path();
    let first = start(root);
    let other = start(root);
    assert!(first.previous.is_none() && other.previous.is_none());
    assert!(first.children.is_empty() && other.children.is_empty());
    assert_ne!(first.session.id, other.session.id);
    for app in [&first, &other] {
        assert_eq!(app.session.id.get_version_num(), 4);
        app.session.finish().unwrap();
    }
    for name in ["profiles", "registry.json", "start", "sessions.json"] {
        assert!(!root.join("GameRules").join(name).exists(), "{name}");
    }
}

#[test]
fn shared_selection_and_switch_are_per_instance() {
    let tmp = tempfile::tempdir().unwrap();
    let root = tmp.path();
    let a = start(root);
    let b = start(root);
    let x = folder(root, "발전 설비");
    let alias = FolderRef::capture(&x.path.join("../발전 설비")).unwrap();
    let y = folder(root, "재료");
    let id = a.session.id;
    a.session.selected(&x).unwrap();
    b.session.selected(&alias).unwrap();
    assert!(start(root).previous.is_none());
    a.session.selected(&y).unwrap();
    assert_eq!(a.session.id, id);
    a.session.finish().unwrap();
    drop(a);
    b.session.finish().unwrap();
    drop(b);
    let restarted = start(root);
    assert_ne!(restarted.session.id, id);
    assert_eq!(restarted.previous.unwrap().path, x.path);
    assert!(restarted.children.is_empty());
    assert_eq!(fs::read_dir(&x.path).unwrap().count(), 0);
}

#[test]
fn empty_cancel_and_failed_selection_preserve_last_successful_folder() {
    let tmp = tempfile::tempdir().unwrap();
    let root = tmp.path();
    let app = start(root);
    let data = folder(root, "발전 설비");
    app.session.selected(&data).unwrap();
    let unused = start(root);
    assert!(FolderRef::capture(&root.join("없음")).is_err());
    app.session.finish().unwrap();
    drop(app);
    unused.session.finish().unwrap();
    drop(unused);
    assert_eq!(start(root).previous.unwrap().path, data.path);
    assert!(!root.join("없음").exists());
}

#[test]
fn webview_failure_markers_are_scoped_and_redacted() {
    let tmp = tempfile::tempdir().unwrap();
    let path = tmp.path().join("webview-error.json");
    let error = "failed to create webview: private path WindowsError(HRESULT(0x80070057))";
    crate::ci_webview::record(tmp.path(), "other", error);
    crate::ci_webview::record(tmp.path(), "tauri_runtime_wry", "unrelated failure");
    assert!(!path.exists());
    crate::ci_webview::record(tmp.path(), "tauri_runtime_wry", error);
    crate::ci_webview::record(tmp.path(), "tauri_runtime_wry", "failed to create webview: later");
    let value: serde_json::Value = serde_json::from_slice(&fs::read(&path).unwrap()).unwrap();
    assert_eq!(
        value,
        serde_json::json!({"pid":std::process::id(),"hresult":"0x80070057"})
    );
}

#[test]
fn only_ticketed_main_windows_skip_initial_focus() {
    let tmp = tempfile::tempdir().unwrap();
    let root = tmp.path();
    let shared = folder(root, "A");
    let runs = [start(root), start(root), start(root)];
    for run in &runs {
        assert!(run.session.initial_focus("main"));
        run.session.selected(&shared).unwrap();
    }
    drop(runs);
    let first = start(root);
    assert!(first.session.initial_focus("main"));
    assert_eq!(first.children.len(), 2);
    let dir = root.join("GameRules");
    for ticket in &first.children {
        let child = Session::start(&dir, Some(ticket)).unwrap();
        assert!(!child.session.initial_focus("main"));
        assert!(child.session.initial_focus("reader-1"));
        assert!(child.session.initial_focus("settings"));
        assert!(Session::start(&dir, Some(ticket)).is_err());
    }
    assert!(start(root).session.initial_focus("main"));
    let cli = Session::start_mode(&dir, None, false).unwrap();
    assert!(cli.session.initial_focus("main"));
}

#[test]
fn interrupted_instances_restore_duplicates_once_with_new_ids() {
    let tmp = tempfile::tempdir().unwrap();
    let root = tmp.path();
    let x = folder(root, "A");
    let a = start(root);
    let b = start(root);
    let old = [a.session.id, b.session.id];
    std::thread::scope(|s| {
        s.spawn(|| a.session.selected(&x).unwrap());
        b.session.selected(&x).unwrap();
    });
    drop((a, b)); // no graceful close
    let restored = start(root);
    assert_eq!(restored.previous.unwrap().path, x.path);
    assert_eq!(restored.children.len(), 1);
    let ticket = &restored.children[0];
    let second = Session::start(&root.join("GameRules"), Some(ticket)).unwrap();
    assert_eq!(second.previous.unwrap().path, x.path);
    assert!(second.children.is_empty());
    assert_ne!(second.session.id, restored.session.id);
    assert!(!old.contains(&second.session.id) && !old.contains(&restored.session.id));
    assert!(Session::start(&root.join("GameRules"), Some(ticket)).is_err());
    assert!(Session::start(&root.join("GameRules"), Some("../A")).is_err());
    assert!(start(root).previous.is_none());
}

#[test]
fn closing_a_good_window_before_a_failed_restore_keeps_its_folder() {
    for already_claimed in [false, true] {
        let tmp = tempfile::tempdir().unwrap();
        let root = tmp.path();
        let a = start(root);
        let b = start(root);
        let x = folder(root, "발전 설비");
        let y = folder(root, "재료");
        a.session.selected(&x).unwrap();
        b.session.selected(&y).unwrap();
        drop((a, b));
        fs::remove_dir(&y.path).unwrap();
        let a = start(root);
        a.session.selected(&x).unwrap();
        let claim = || Session::start(&root.join("GameRules"), Some(&a.children[0])).unwrap();
        let pending = already_claimed.then(claim);
        a.session.finish().unwrap();
        let b = pending.unwrap_or_else(claim);
        assert!(b.previous.unwrap().validate().is_err());
        b.session.forget().unwrap();
        b.session.finish().unwrap();
        let last = start(root);
        assert_eq!(last.previous.unwrap().path, x.path);
        assert!(last.children.is_empty());
    }
}

#[test]
fn interrupted_open_window_takes_precedence_over_a_closed_one() {
    let tmp = tempfile::tempdir().unwrap();
    let root = tmp.path();
    let (a, b) = (start(root), start(root));
    let x = folder(root, "발전 설비");
    let y = folder(root, "재료");
    a.session.selected(&x).unwrap();
    b.session.selected(&y).unwrap();
    a.session.finish().unwrap();
    drop((a, b));
    let reopened = start(root);
    assert_eq!(reopened.previous.unwrap().path, y.path);
    assert!(reopened.children.is_empty());
}

#[test]
fn last_graceful_close_wins_after_a_different_instance_crashes() {
    let tmp = tempfile::tempdir().unwrap();
    let root = tmp.path();
    let (a, b) = (start(root), start(root));
    let x = folder(root, "발전 설비");
    let y = folder(root, "재료");
    a.session.selected(&x).unwrap();
    b.session.selected(&y).unwrap();
    drop(a);
    b.session.finish().unwrap();
    drop(b);
    let reopened = start(root);
    assert_eq!(reopened.previous.unwrap().path, y.path);
    assert!(reopened.children.is_empty());
}

#[test]
fn successful_finish_releases_the_run_and_rejects_a_late_picker() {
    let tmp = tempfile::tempdir().unwrap();
    let root = tmp.path();
    let first = start(root);
    let x = folder(root, "발전 설비");
    first.session.selected(&x).unwrap();
    first.session.finish().unwrap();
    let next = start(root);
    assert_eq!(next.previous.unwrap().path, x.path);
    assert!(first.session.selected(&folder(root, "늦은 선택")).is_err());
    first.session.finish().unwrap();
    drop((first, next.session));
    let reopened = start(root);
    assert_eq!(reopened.previous.unwrap().path, x.path);
    assert!(reopened.children.is_empty());
}

#[test]
fn racing_launches_elect_one_restorer_without_reusing_windows() {
    let tmp = tempfile::tempdir().unwrap();
    let root = tmp.path();
    let x = folder(root, "A");
    let app = start(root);
    app.session.selected(&x).unwrap();
    app.session.finish().unwrap();
    drop(app);
    let barrier = Barrier::new(5);
    let launches = std::thread::scope(|scope| {
        let threads: Vec<_> = (0..5)
            .map(|_| {
                scope.spawn(|| {
                    barrier.wait();
                    start(root)
                })
            })
            .collect();
        threads
            .into_iter()
            .map(|t| t.join().unwrap())
            .collect::<Vec<_>>()
    });
    assert_eq!(
        launches.iter().filter(|run| run.previous.is_some()).count(),
        1
    );
    let ids: std::collections::HashSet<Uuid> = launches.iter().map(|s| s.session.id).collect();
    assert_eq!(ids.len(), 5);
    assert!(launches.iter().all(|s| s.children.is_empty()));
}

#[test]
fn invalid_or_replaced_folder_is_not_recreated_or_granted_access() {
    let tmp = tempfile::tempdir().unwrap();
    let root = tmp.path();
    let app = start(root);
    let problem = folder(root, "A");
    let good = folder(root, "B");
    app.session.selected(&problem).unwrap();
    let peer = start(root);
    peer.session.selected(&good).unwrap();
    drop((app, peer));
    fs::rename(&problem.path, root.join("old")).unwrap();
    assert!(problem.validate().is_err());
    assert!(!problem.path.exists());
    fs::create_dir(&problem.path).unwrap();
    assert!(problem.validate().is_err());
    let first = start(root);
    let second = Session::start(&root.join("GameRules"), Some(&first.children[0])).unwrap();
    let mut valid = 0;
    for session in [first, second] {
        let old = session.previous.unwrap();
        match old.validate() {
            Ok(()) => {
                assert_eq!(old.path, good.path);
                valid += 1;
            }
            Err(msg) => {
                assert!(msg.contains("A") && msg.contains("폴더"));
                session.session.forget().unwrap();
            }
        }
    }
    assert_eq!(valid, 1);
    assert_eq!(start(root).previous.unwrap().path, good.path);
    assert_eq!(fs::read_dir(problem.path).unwrap().count(), 0);
}

#[test]
fn corrupt_restart_file_is_preserved() {
    let tmp = tempfile::tempdir().unwrap();
    let dir = tmp.path().join("GameRules");
    fs::create_dir(&dir).unwrap();
    let path = dir.join("sessions.json");
    fs::write(&path, "{oops").unwrap();
    assert!(Session::start(&dir, None).is_err());
    assert_eq!(fs::read_to_string(path).unwrap(), "{oops");
}

#[test]
fn switching_an_instance_updates_only_its_own_restore_entry() {
    let tmp = tempfile::tempdir().unwrap();
    let root = tmp.path();
    let (a, b) = (start(root), start(root));
    let x = folder(root, "A");
    let y = folder(root, "B");
    for app in [&a, &b] {
        app.session.selected(&x).unwrap();
    }
    b.session.selected(&y).unwrap();
    drop((a, b));
    let a = start(root);
    let b = Session::start(&root.join("GameRules"), Some(&a.children[0])).unwrap();
    let mut paths = vec![a.previous.unwrap().path, b.previous.unwrap().path];
    paths.sort();
    assert_eq!(paths, vec![x.path, y.path]);
}
