use super::*;
use serde_json::{json, Value};
use std::{fs, process::Command};
use tempfile::TempDir;

fn folder(parent: &Path, name: &str) -> PathBuf {
    let dir = parent.join(name);
    fs::create_dir_all(&dir).unwrap();
    dir.canonicalize().unwrap()
}

#[test]
fn private_files_are_never_sources_or_article_images() {
    let t = TempDir::new().unwrap();
    let root = folder(t.path(), "발전 설비");
    let private = folder(&root, ".gamerules/personal");
    let original = "---\n종류: 노드\n이름: 비공개\n---";
    fs::write(private.join("개인.md"), original).unwrap();
    fs::write(private.join("secret.png"), "private bytes").unwrap();
    fs::write(root.join("t.md"), "---\n종류: 노드\n이름: 증기터빈\nID: t\n---\n![사진](.gamerules/%70ersonal/secret.png)").unwrap();
    let data = Folder::new(root).unwrap();
    assert_eq!(data.catalog.docs.len(), 1);
    assert!(!data.detail("t").unwrap().html.contains("data:image"));
    assert!(Folder::new(private.clone()).is_err());
    assert_eq!(fs::read_to_string(private.join("개인.md")).unwrap(), original);
}
