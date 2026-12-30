use crate::{
    api,
    personal::{Change, Store},
};
use serde_json::json;

#[test]
fn selection_help_parses_single_multiple_and_clear_without_ambiguous_targets() {
    for cmd in ["selection.set", "claim.highlight", "node.hide"] {
        let help = api::help(cmd).unwrap();
        assert_eq!(help["argsSchema"]["properties"]["ids"]["type"], "array");
        assert_eq!(help["argsSchema"]["oneOf"].as_array().unwrap().len(), 2);
        api::check_args(cmd, &json!({"id":"t"})).unwrap();
        api::check_args(cmd, &json!({"ids":["t","o"]})).unwrap();
        for input in [
            json!({}),
            json!({"ids":["a"],"id":"b"}),
            json!({"ids":[3]}),
            json!({"ids":[""]}),
            json!({"ids":["t","t"]}),
        ] {
            assert!(api::check_args(cmd, &input).is_err(), "{cmd} {input}");
        }
    }
    assert!(api::check_args("node.hide", &json!({"ids":[]})).is_err());
    api::check_args("selection.set", &json!({"ids":[]})).unwrap();
    api::check_args("claim.highlight", &json!({"ids":[]})).unwrap();
    let args = api::arguments(&[
        "selection.set",
        "--session",
        "29bbd17e-43a8-4b20-9ecc-bcf328378203",
        "--project",
        "p",
        "--if-revision",
        "2",
        "--id",
        "f07",
        "--ids",
        r#"["t","o"]"#,
        "--claims",
        r#"["c"]"#,
    ])
    .unwrap();
    assert_eq!(args["args"], json!({"ids":["t","o"],"claims":["c"]}));
    let help = api::help("sheet.get").unwrap();
    for key in ["selected", "representative", "marks"] {
        assert!(help["completion"].as_str().unwrap().contains(key));
    }
}

#[test]
fn saved_selection_checks_membership_duplicates_and_label_coordinates() {
    let tmp = tempfile::tempdir().unwrap();
    let root = tmp.path().canonicalize().unwrap();
    let data = root.join("dev");
    std::fs::create_dir(&data).unwrap();
    let open = || Store::development(&root, &data);
    let mut store = open();
    let mut sheet = json!({
        "version":1, "placed":["t","o"], "hidden":["f"], "folded":[],
        "selected":"o", "mark":"c",
        "board":{"positions":[["t",{"x":0,"y":0}],["o",{"x":300,"y":0}]],
            "camera":{"x":0,"y":0,"z":1}, "fitted":false}
    });
    store.save(Change::Workspace(sheet.clone())).unwrap();
    sheet["selection"] = json!({"nodes":["t","o"],"claims":["b","c"],"direct":"o","anchor":"b"});
    sheet["board"]["labels"] = json!([["c",{"x":130,"y":20}]]);
    store.save(Change::Workspace(sheet.clone())).unwrap();
    assert_eq!(open().view()["workspace"], sheet);
    for invalid in [json!(["t"]), json!(["o", "o"]), json!(["o", "f"])] {
        let mut bad = sheet.clone();
        bad["selection"]["nodes"] = invalid;
        assert!(store.save(Change::Workspace(bad)).is_err());
    }
    let mut bad = sheet.clone();
    bad["board"]["labels"][0][1]["x"] = json!(1e9);
    assert!(store.save(Change::Workspace(bad)).is_err());
    sheet["selection"] = json!({"nodes":[],"claims":["c"],"direct":null});
    sheet["selected"] = json!(null);
    store.save(Change::Workspace(sheet.clone())).unwrap();
    assert_eq!(open().view()["workspace"], sheet);
}
