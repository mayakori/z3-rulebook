//! Validate Q15 records without reading any path supplied by the frontend.
use super::*;

// Only committed queries and known command identifiers cross the profile boundary.
pub(super) fn valid_search(v: &Value) -> bool {
    fn entries(v: &Value, key: &str, limit: usize) -> bool {
        let mut seen = HashSet::new();
        v.as_array().is_some_and(|rows| rows.len() <= limit && rows.iter().all(|row| {
            row.as_object().is_some_and(|o| o.len() == 2)
                && row["at"].as_u64().is_some_and(|t| t <= 8_640_000_000_000_000)
                && row[key].as_str().is_some_and(|s| {
                    !s.trim().is_empty() && s.len() <= 4096 && seen.insert(s)
                        && (key == "text" || matches!(s, "add" | "remove" | "fit" | "normal"
                            | "find" | "report" | "settings" | "help" | "pause" | "clear"))
                })
        }))
    }
    v.as_object().is_some_and(|o| o.len() == 4)
        && v["version"] == 1 && v["paused"].is_boolean()
        && entries(&v["items"], "text", 100)
        && entries(&v["commands"], "id", 16)
}

pub(super) fn valid_visits(v: &Value) -> bool {
    let mut ids = HashSet::new();
    v.as_object().is_some_and(|o| o.len() == 3)
        && v["version"] == 1
        && v["paused"].is_boolean()
        && v["items"].as_array().is_some_and(|items| {
            items.len() <= 200
                && items.iter().all(|row| {
                    row.as_object().is_some_and(|o| o.len() == 2)
                        && row["id"].as_str().is_some_and(|id| {
                            !id.trim().is_empty() && id.len() <= 4096 && ids.insert(id)
                        })
                        && row["at"]
                            .as_u64()
                            .is_some_and(|t| t <= 8_640_000_000_000_000)
                })
        })
}

// An untouched sheet has no saved board. Keep that distinction even when
// a reader is the first window to publish a workspace preference.
pub(super) fn split_workspace(mut value: Value) -> (Value, Value) {
    let widths = value.as_object_mut().and_then(|v| v.remove("readerWidths"))
        .unwrap_or_else(|| json!({}));
    if value == json!({"version":1}) {
        value = Value::Null;
    }
    (value, widths)
}

pub(super) fn patch_width(value: &mut Value, field: WidthField, width: Option<u32>) -> Result<(), String> {
    if value.is_null() {
        *value = json!({"version":1});
    }
    let name = match field {
        WidthField::Panel => "panel",
        WidthField::Document => "document",
    };
    if value.get("readerWidths").is_none() {
        value["readerWidths"] = json!({});
    }
    let widths = value["readerWidths"].as_object_mut().ok_or(RECOVERY)?;
    match width {
        Some(0) => return Err(WRITE_ERROR.into()),
        Some(px) => { widths.insert(name.into(), json!(px)); }
        None => { widths.remove(name); }
    }
    Ok(())
}

// The v1 root is still the current sheet for existing project consumers.
// Only the live ancestry of each tab is durable. A flat array avoids recursive
// deserialization and keeps the graph undo limit independent of sheet depth.
pub(super) fn valid_workspace(mut value: Value) -> bool {
    let Some(fields) = value.as_object_mut() else {
        return false;
    };
    if let Some(widths) = fields.remove("readerWidths") {
        if !widths.as_object().is_some_and(|entries| entries.iter().all(|(name, v)| {
            matches!(name.as_str(), "panel" | "document")
                && v.as_u64().is_some_and(|w| (1..=u32::MAX as u64).contains(&w))
        })) {
            return false;
        }
        if fields.len() == 1 && fields.get("version") == Some(&json!(1)) {
            return true;
        }
    }
    if let Some(nav) = fields.remove("navigation") {
        let Some(tabs) = nav["tabs"].as_array() else {
            return false;
        };
        let Some(active) = nav["active"].as_u64() else {
            return false;
        };
        let links = nav.get("links");
        if nav.as_object().is_none_or(|o| o.len() != 3 + usize::from(links.is_some()))
            || nav["version"] != 1
            || active >= tabs.len() as u64
            || links.is_some_and(|v| v.as_array().is_none_or(|a| {
                a.len() != tabs.len() || a.iter().any(|id| {
                    !id.is_null() && !id.as_str().is_some_and(canvases::valid_id)
                })
            }))
        {
            return false;
        }
        for (index, path) in tabs.iter().enumerate() {
            let Some(sheets) = path.as_array() else {
                return false;
            };
            if sheets.is_empty() {
                return false;
            }
            for (depth, item) in sheets.iter().enumerate() {
                let canvas = item.get("canvasId");
                if item.as_object().is_none_or(|o| o.len() != 2 + usize::from(canvas.is_some()))
                    || canvas.is_some_and(|id| !id.as_str().is_some_and(canvases::valid_id))
                    || (if depth == 0 {
                        item.get("center") != Some(&Value::Null)
                    } else {
                        item["center"].as_str().is_none_or(|s| s.trim().is_empty())
                    })
                {
                    return false;
                }
                if index == active as usize && depth == sheets.len() - 1 {
                    if item["view"] != value {
                        return false;
                    }
                } else if !serde_json::from_value::<Sheet>(item["view"].clone())
                    .is_ok_and(|s| s.valid())
                {
                    return false;
                }
            }
        }
    }
    serde_json::from_value::<Sheet>(value).is_ok_and(|s| s.valid())
}
