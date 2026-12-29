use serde::{de::MapAccess, de::Visitor, Deserialize, Deserializer, Serialize};
use std::collections::{BTreeMap, BTreeSet};
use std::marker::PhantomData;
use uuid::Uuid;

#[cfg(test)]
mod tests;
mod v2;

type Records<T> = BTreeMap<String, T>;

// Serde normally accepts positional arrays for a struct. The JSON contract
// requires field names, including inside maps and arrays of evidence.
fn object<'de, D: Deserializer<'de>, T: Deserialize<'de>>(d: D) -> Result<T, D::Error> {
    struct Named<T>(PhantomData<T>);
    impl<'de, T: Deserialize<'de>> Visitor<'de> for Named<T> {
        type Value = T;
        fn expecting(&self, f: &mut std::fmt::Formatter) -> std::fmt::Result {
            f.write_str("필드가 있는 객체")
        }
        fn visit_map<A: MapAccess<'de>>(self, map: A) -> Result<T, A::Error> {
            T::deserialize(serde::de::value::MapAccessDeserializer::new(map))
        }
    }
    d.deserialize_map(Named(PhantomData))
}

struct Named<T>(T);
impl<'de, T: Deserialize<'de>> Deserialize<'de> for Named<T> {
    fn deserialize<D: Deserializer<'de>>(d: D) -> Result<Self, D::Error> {
        object(d).map(Self)
    }
}

fn object_records<'de, D: Deserializer<'de>, T: Deserialize<'de>>(
    d: D,
) -> Result<Records<T>, D::Error> {
    let items: Records<Named<T>> = records(d)?;
    Ok(items.into_iter().map(|(id, value)| (id, value.0)).collect())
}

fn object_list<'de, D: Deserializer<'de>, T: Deserialize<'de>>(d: D) -> Result<Vec<T>, D::Error> {
    Ok(Vec::<Named<T>>::deserialize(d)?
        .into_iter()
        .map(|x| x.0)
        .collect())
}

// Decoding through serde_json::Value first would discard duplicate IDs.
fn records<'de, T: Deserialize<'de>, D: Deserializer<'de>>(d: D) -> Result<Records<T>, D::Error> {
    struct Unique<T>(PhantomData<T>);
    impl<'de, T: Deserialize<'de>> Visitor<'de> for Unique<T> {
        type Value = Records<T>;
        fn expecting(&self, f: &mut std::fmt::Formatter) -> std::fmt::Result {
            f.write_str("ID별 객체")
        }
        fn visit_map<A: MapAccess<'de>>(self, mut map: A) -> Result<Self::Value, A::Error> {
            let mut out = Records::new();
            while let Some((id, v)) = map.next_entry::<String, T>()? {
                if id.trim().is_empty() || out.insert(id, v).is_some() {
                    return Err(serde::de::Error::custom("빈 ID 또는 중복 ID"));
                }
            }
            Ok(out)
        }
    }
    d.deserialize_map(Unique(PhantomData))
}

#[derive(Deserialize)]
#[serde(tag = "state", rename_all = "lowercase", deny_unknown_fields)]
enum Envelope {
    Pending {
        v: u8,
        #[serde(rename = "runId")]
        run_id: String,
    },
    Complete {
        v: u8,
        #[serde(rename = "runId")]
        run_id: String,
        #[serde(deserialize_with = "records")]
        sources: Records<String>,
        #[serde(deserialize_with = "object_records")]
        checks: Records<Check>,
        #[serde(deserialize_with = "object_list")]
        issues: Vec<Issue>,
    },
}

fn detail<'de, D: Deserializer<'de>>(d: D) -> Result<String, D::Error> {
    let s = String::deserialize(d)?;
    if s.trim().is_empty() {
        return Err(serde::de::Error::custom("빈 검증 사유"));
    }
    Ok(s)
}

#[derive(Debug, Deserialize, Serialize, Clone)]
#[serde(deny_unknown_fields)]
pub struct Check {
    pub status: String,
    #[serde(default, deserialize_with = "detail")]
    pub detail: String,
}

#[derive(Debug, Deserialize, Serialize, Clone, PartialEq, Eq, Ord, PartialOrd)]
#[serde(deny_unknown_fields)]
pub struct Issue {
    pub kind: String,
    #[serde(
        rename = "queryId",
        default,
        deserialize_with = "detail",
        skip_serializing_if = "String::is_empty"
    )]
    pub query_id: String,
    pub targets: Vec<String>,
    pub related: Vec<String>,
    pub message: String,
    pub evidence: String,
}

#[derive(Debug, Serialize, Clone)]
pub struct Report {
    pub state: &'static str,
    pub message: String,
    pub checks: Records<Check>,
    pub issues: Vec<Issue>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub z3: Option<v2::Evidence>,
}

fn validate_run(id: &str) -> Result<(), String> {
    if Uuid::parse_str(id).is_ok_and(|u| {
        u.get_version_num() == 4 && u.get_variant() == uuid::Variant::RFC4122 && u.to_string() == id
    }) {
        Ok(())
    } else {
        Err("실행 ID가 잘못되었습니다.".into())
    }
}

fn sources_match(sources: &Records<String>, current: &Records<String>) -> Result<bool, String> {
    if sources.values().any(|h| {
        h.len() != 64
            || !h
                .bytes()
                .all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b))
    }) {
        return Err("원본 지문 형식이 잘못되었습니다.".into());
    }
    Ok(sources == current)
}

impl Report {
    pub fn empty(state: &'static str, message: impl Into<String>) -> Self {
        Self {
            state,
            message: message.into(),
            checks: Records::new(),
            issues: vec![],
            z3: None,
        }
    }

    pub fn parse(
        bytes: Option<&[u8]>,
        sources: &Records<String>,
        claims: &BTreeSet<String>,
    ) -> Self {
        let Some(bytes) = bytes else {
            return Self::empty("none", "결과 없음");
        };
        match Self::validated(bytes, sources, claims) {
            Ok(report) => report,
            Err(reason) => Self::empty("invalid", reason),
        }
    }

    fn validated(
        bytes: &[u8],
        current: &Records<String>,
        claims: &BTreeSet<String>,
    ) -> Result<Self, String> {
        // Peek at the version only. Parse the original bytes again so duplicate
        // keys in nested maps cannot disappear during version dispatch.
        #[derive(Deserialize)]
        struct Version {
            v: u8,
        }
        let version: Version =
            serde_json::from_slice(bytes).map_err(|e| format!("검증 결과 형식 오류 · {e}"))?;
        match version.v {
            1 => (),
            2 => return v2::read(bytes, current, claims),
            _ => return Err("지원하지 않는 검증 결과 버전입니다.".into()),
        }
        let env: Envelope =
            serde_json::from_slice(bytes).map_err(|e| format!("검증 결과 형식 오류 · {e}"))?;
        let (v, id) = match &env {
            Envelope::Pending { v, run_id } | Envelope::Complete { v, run_id, .. } => (*v, run_id),
        };
        if v != 1 {
            return Err("지원하지 않는 검증 결과 버전입니다.".into());
        }
        validate_run(id)?;
        let Envelope::Complete {
            sources,
            checks,
            issues,
            ..
        } = env
        else {
            return Ok(Self::empty("pending", "결과 갱신 대기"));
        };
        if !sources_match(&sources, current)? {
            return Ok(Self::empty("stale", "원본 변경 · 재검증 필요"));
        }
        if !checks.keys().eq(claims.iter()) {
            return Err("검증 결과와 원본의 명제 ID 목록이 다릅니다.".into());
        }
        for c in checks.values() {
            match c.status.as_str() {
                "verified" => {}
                "unlinked" | "incomplete" | "failed" | "error" | "unverified"
                    if !c.detail.trim().is_empty() => {}
                _ => return Err("검증 상태가 잘못됐거나 확인하지 못한 이유가 없습니다.".into()),
            }
        }
        let mut unique = BTreeSet::new();
        for i in &issues {
            let correct = match i.kind.as_str() {
                "violation" => i.targets.len() == 1,
                "contradiction" => i.targets.len() >= 2,
                _ => false,
            };
            let mut refs = BTreeSet::new();
            if !correct
                || !i.query_id.is_empty()
                || i.message.trim().is_empty()
                || i.evidence.trim().is_empty()
                || !unique.insert(i)
                || !i
                    .targets
                    .iter()
                    .chain(&i.related)
                    .all(|k| claims.contains(k) && refs.insert(k))
            {
                return Err("문제의 대상, 근거 또는 관련 명제 ID가 잘못되었습니다.".into());
            }
        }
        if claims.is_empty() {
            return Ok(Self::empty("none", "검증할 명제 없음"));
        }
        let targets: BTreeSet<_> = issues
            .iter()
            .flat_map(|issue| issue.targets.iter())
            .collect();
        let unknown = checks
            .iter()
            .filter(|(id, c)| {
                c.status != "verified" && !(c.status == "failed" && targets.contains(id))
            })
            .count();
        let message = match (issues.len(), unknown) {
            (0, 0) => format!("전체 확인 · {}개", claims.len()),
            (0, n) => format!("검증 미완료 {n}개"),
            (n, 0) => format!("문제 {n}건"),
            (n, k) => format!("문제 {n}건 · 검증 미완료 {k}개"),
        };
        Ok(Self {
            state: "complete",
            message,
            checks,
            issues,
            z3: None,
        })
    }
}
