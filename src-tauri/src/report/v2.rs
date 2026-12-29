//! Only read solver output. No formula, command or model reference in a
//! verification file is executable. See docs/verification-result-v2.schema.json.
use super::{
    detail, object, object_list, object_records, records, sources_match, validate_run, Check,
    Issue, Records, Report,
};
use serde::{Deserialize, Deserializer, Serialize};
use std::collections::{BTreeMap, BTreeSet};

#[derive(Deserialize)]
#[serde(tag = "state", rename_all = "lowercase", deny_unknown_fields)]
enum Packet {
    Pending {
        v: u8,
        #[serde(rename = "runId")]
        run_id: String,
    },
    Complete {
        v: u8,
        #[serde(rename = "runId")]
        run_id: String,
        #[serde(deserialize_with = "object")]
        engine: Engine,
        #[serde(deserialize_with = "records")]
        sources: Records<String>,
        #[serde(deserialize_with = "object_records")]
        scopes: Records<Scope>,
        #[serde(deserialize_with = "object_records")]
        checks: Records<Binding>,
        #[serde(deserialize_with = "object_records")]
        queries: Records<Query>,
        #[serde(deserialize_with = "object_list")]
        issues: Vec<Issue>,
    },
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Evidence {
    run_id: String,
    engine: Engine,
    scopes: Records<Scope>,
    bindings: Records<Binding>,
    queries: Records<Query>,
}

#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
struct Engine {
    name: String,
    #[serde(deserialize_with = "detail")]
    version: String,
    #[serde(deserialize_with = "detail")]
    model_ref: String,
}

#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
struct Scope {
    #[serde(deserialize_with = "detail")]
    context: String,
    #[serde(deserialize_with = "detail")]
    bounds: String,
}

#[derive(Copy, Clone, Debug, Deserialize, Serialize, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
enum Role {
    Constraint,
    Property,
    Unlinked,
}

#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
struct Binding {
    #[serde(deserialize_with = "token")]
    role: Role,
    scopes: Vec<String>,
    #[serde(
        default,
        deserialize_with = "detail",
        skip_serializing_if = "String::is_empty"
    )]
    when: String,
    #[serde(
        default,
        deserialize_with = "detail",
        skip_serializing_if = "String::is_empty"
    )]
    reason: String,
}

#[derive(Copy, Clone, Debug, Deserialize, Serialize, PartialEq, Eq, Ord, PartialOrd)]
#[serde(rename_all = "lowercase")]
enum Kind {
    Domain,
    Consistency,
    Feasibility,
    Counterexample,
}

#[derive(Copy, Clone, Debug, Deserialize, Serialize, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
enum Answer {
    Sat,
    Unsat,
    Unknown,
    Error,
    Blocked,
}

// Optional fields may be absent, never null. Empty and absent have different
// meanings for evidence, especially when the producer cannot replay a model.
fn present<'de, D: Deserializer<'de>, T: Deserialize<'de>>(d: D) -> Result<Option<T>, D::Error> {
    T::deserialize(d).map(Some)
}

fn model<'de, D: Deserializer<'de>>(d: D) -> Result<Option<Records<Value>>, D::Error> {
    object_records(d).map(Some)
}

fn core<'de, D: Deserializer<'de>>(d: D) -> Result<Option<Vec<Tracker>>, D::Error> {
    object_list(d).map(Some)
}

fn token<'de, D: Deserializer<'de>, T: Deserialize<'de>>(d: D) -> Result<T, D::Error> {
    use serde::de::IntoDeserializer;
    T::deserialize(String::deserialize(d)?.into_deserializer())
}

#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
struct Value {
    #[serde(deserialize_with = "detail")]
    label: String,
    #[serde(deserialize_with = "detail")]
    sort: String,
    #[serde(deserialize_with = "detail")]
    value: String,
    #[serde(
        default,
        deserialize_with = "detail",
        skip_serializing_if = "String::is_empty"
    )]
    unit: String,
    #[serde(
        default,
        deserialize_with = "detail",
        skip_serializing_if = "String::is_empty"
    )]
    node_id: String,
    #[serde(
        default,
        deserialize_with = "present",
        skip_serializing_if = "Option::is_none"
    )]
    step: Option<u64>,
}

#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
struct Tracker {
    #[serde(deserialize_with = "detail")]
    label: String,
    #[serde(deserialize_with = "detail")]
    claim_id: String,
}

#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
struct Query {
    #[serde(deserialize_with = "detail")]
    scope: String,
    #[serde(deserialize_with = "token")]
    kind: Kind,
    #[serde(deserialize_with = "token")]
    result: Answer,
    #[serde(
        default,
        deserialize_with = "detail",
        skip_serializing_if = "String::is_empty"
    )]
    target: String,
    #[serde(
        default,
        deserialize_with = "detail",
        skip_serializing_if = "String::is_empty"
    )]
    reason: String,
    #[serde(
        default,
        deserialize_with = "model",
        skip_serializing_if = "Option::is_none"
    )]
    model: Option<Records<Value>>,
    #[serde(
        default,
        deserialize_with = "core",
        skip_serializing_if = "Option::is_none"
    )]
    core: Option<Vec<Tracker>>,
}

impl Query {
    fn valid_shape(&self) -> bool {
        use Answer::*;
        use Kind::*;
        let reason = !self.reason.is_empty();
        let model = self.model.is_some();
        let core = self.core.is_some();
        if matches!(self.kind, Feasibility | Counterexample) == self.target.is_empty()
            || self.model.as_ref().is_some_and(Records::is_empty)
            || self.core.as_ref().is_some_and(Vec::is_empty)
        {
            return false;
        }
        match (self.kind, self.result) {
            (Domain, Blocked) => false,
            (Counterexample, Sat) => !core && (model != reason),
            (Consistency, Unsat) => !model && (core != reason),
            (Domain | Feasibility, Unsat) | (_, Unknown | Error | Blocked) => {
                reason && !model && !core
            }
            _ => !reason && !model && !core,
        }
    }

    fn validate_witness(
        &self,
        sources: &Records<String>,
        claims: &BTreeSet<String>,
    ) -> Result<(), String> {
        if let Some(values) = &self.model {
            for v in values.values() {
                if !v.node_id.is_empty()
                    && (!sources.contains_key(&v.node_id) || claims.contains(&v.node_id))
                {
                    return Err("반례의 노드 ID를 원본에서 찾을 수 없습니다.".into());
                }
            }
        }
        Ok(())
    }
}

#[derive(Default)]
struct Members<'a> {
    linked: BTreeSet<&'a str>,
    unlinked: bool,
}

impl Evidence {
    fn membership(&self) -> Result<BTreeMap<&str, Members<'_>>, String> {
        let mut groups = BTreeMap::<&str, Members>::new();
        for (id, binding) in &self.bindings {
            if binding.scopes.is_empty()
                || (binding.role == Role::Property) == binding.when.is_empty()
                || (binding.role == Role::Unlinked) == binding.reason.is_empty()
            {
                return Err(format!("명제 {id}의 역할과 적용 조건을 확인하세요."));
            }
            let mut seen = BTreeSet::new();
            for name in &binding.scopes {
                if !self.scopes.contains_key(name) || !seen.insert(name) {
                    return Err(format!("명제 {id}의 검사 범위가 없거나 중복됩니다."));
                }
                let members = groups.entry(name).or_default();
                if binding.role == Role::Unlinked {
                    members.unlinked = true;
                } else {
                    members.linked.insert(id);
                }
            }
        }
        if groups.len() != self.scopes.len() {
            return Err("참여 명제가 없는 검사 범위입니다.".into());
        }
        Ok(groups)
    }
}

// Use the query's actual role and scope, never the spelling or order of its ID.
type Index<'a> = BTreeMap<(&'a str, Kind, &'a str), &'a Query>;

fn take<'a>(
    index: &mut Index<'a>,
    scope: &'a str,
    kind: Kind,
    target: &'a str,
    blocked: bool,
) -> Result<&'a Query, String> {
    let q = index
        .remove(&(scope, kind, target))
        .ok_or("필수 검증 질의가 누락되었습니다.")?;
    if (q.result == Answer::Blocked) != blocked {
        return Err("선행 질의의 판정과 후속 검사 상태가 일치하지 않습니다.".into());
    }
    Ok(q)
}

fn check_issue<'a>(
    issue: &'a Issue,
    query: &'a Query,
    members: &Members<'_>,
) -> Result<(), String> {
    let targets: BTreeSet<_> = issue.targets.iter().map(String::as_str).collect();
    let related: BTreeSet<_> = issue.related.iter().map(String::as_str).collect();
    if targets.len() != issue.targets.len()
        || related.len() != issue.related.len()
        || !targets.is_disjoint(&related)
        || !targets.is_subset(&members.linked)
        || !related.is_subset(&members.linked)
        || issue.message.trim().is_empty()
        || issue.evidence.trim().is_empty()
    {
        return Err("문제의 대상, 관련 명제 또는 근거가 잘못되었습니다.".into());
    }
    if let Some(core) = &query.core {
        let labels: BTreeSet<_> = core.iter().map(|entry| &entry.label).collect();
        let ids: BTreeSet<_> = core.iter().map(|entry| entry.claim_id.as_str()).collect();
        let kind = if ids.len() == 1 {
            "self_conflict"
        } else {
            "contradiction"
        };
        if labels.len() != core.len() || ids != targets || issue.kind != kind {
            return Err("Z3의 모순 집합과 문제 명제가 일치하지 않습니다.".into());
        }
    } else if query.model.is_none()
        || issue.kind != "violation"
        || targets.len() != 1
        || !targets.contains(query.target.as_str())
    {
        return Err("Z3 반례와 위반 명제가 일치하지 않습니다.".into());
    }
    Ok(())
}

// Keep one concise badge per claim, and preserve the underlying queries so the
// reader can show every scope (including a warning alongside a real issue).
#[derive(Clone, Copy, Eq, PartialEq, Ord, PartialOrd)]
enum Mark {
    Consistent,
    Satisfied,
    Blocked,
    Inactive,
    Unconfirmed,
    Unknown,
    Impossible,
    Error,
    Unlinked,
}

impl Mark {
    fn code(self) -> &'static str {
        match self {
            Self::Consistent => "consistent",
            Self::Satisfied => "satisfied",
            Self::Blocked => "blocked",
            Self::Inactive => "inactive",
            Self::Unconfirmed => "unverified",
            Self::Unknown => "unknown",
            Self::Impossible => "impossible",
            Self::Error => "error",
            Self::Unlinked => "unlinked",
        }
    }
}

fn mark(q: &Query) -> Mark {
    match (q.kind, q.result) {
        (_, Answer::Unknown) => Mark::Unknown,
        (_, Answer::Error) => Mark::Error,
        (Kind::Domain, Answer::Unsat) => Mark::Impossible,
        (Kind::Feasibility, Answer::Unsat) => Mark::Inactive,
        (Kind::Counterexample, Answer::Unsat) => Mark::Satisfied,
        (Kind::Consistency, Answer::Sat) => Mark::Consistent,
        _ if !q.reason.is_empty() && q.result != Answer::Blocked => Mark::Unconfirmed,
        _ => Mark::Blocked,
    }
}

impl Evidence {
    fn validate(
        &self,
        issues: &[Issue],
        sources: &Records<String>,
        claims: &BTreeSet<String>,
    ) -> Result<Records<Check>, String> {
        let groups = self.membership()?;
        let mut by_query = BTreeMap::new();
        let mut affected = BTreeSet::new();
        for issue in issues {
            if by_query.insert(issue.query_id.as_str(), issue).is_some() {
                return Err("같은 질의에 문제가 중복되었습니다.".into());
            }
            affected.extend(issue.targets.iter().map(String::as_str));
        }
        let mut index = Index::new();
        for (id, q) in &self.queries {
            let members = groups
                .get(q.scope.as_str())
                .ok_or("질의의 검사 범위가 없습니다.")?;
            if !q.valid_shape()
                || index
                    .insert((q.scope.as_str(), q.kind, q.target.as_str()), q)
                    .is_some()
            {
                return Err(format!(
                    "질의 {id}의 유형, 판정, 근거가 잘못됐거나 중복됩니다."
                ));
            }
            q.validate_witness(sources, claims)?;
            if q.model.is_some() || q.core.is_some() {
                let issue = by_query
                    .remove(id.as_str())
                    .ok_or("확인된 근거에 대응하는 문제가 없습니다.")?;
                check_issue(issue, q, members)?;
            }
        }
        if !by_query.is_empty() {
            return Err("문제의 출처가 되는 질의 또는 근거가 없습니다.".into());
        }

        let mut marks = BTreeMap::<&str, Mark>::new();
        for (scope, group) in groups {
            let domain = take(&mut index, scope, Kind::Domain, "", false)?;
            let all = take(
                &mut index,
                scope,
                Kind::Consistency,
                "",
                group.unlinked || domain.result != Answer::Sat,
            )?;
            let stop = all.result != Answer::Sat;
            let base = if domain.result != Answer::Sat {
                mark(domain)
            } else {
                mark(all)
            };
            for id in group.linked {
                let status = if self.bindings[id].role == Role::Property {
                    let guard = take(&mut index, scope, Kind::Feasibility, id, stop)?;
                    let test = take(
                        &mut index,
                        scope,
                        Kind::Counterexample,
                        id,
                        guard.result != Answer::Sat,
                    )?;
                    if stop {
                        base
                    } else if guard.result != Answer::Sat {
                        mark(guard)
                    } else {
                        mark(test)
                    }
                } else {
                    base
                };
                let entry = marks.entry(id).or_insert(status);
                *entry = (*entry).max(status);
            }
        }
        if !index.is_empty() {
            return Err("검사할 명제와 일치하지 않는 질의가 있습니다.".into());
        }

        Ok(self
            .bindings
            .iter()
            .map(|(id, b)| {
                let state = marks.get(id.as_str()).copied().unwrap_or(Mark::Unlinked);
                let status = if affected.contains(id.as_str()) && state <= Mark::Blocked {
                    "failed"
                } else {
                    state.code()
                };
                (
                    id.clone(),
                    Check {
                        status: status.into(),
                        detail: b.reason.clone(),
                    },
                )
            })
            .collect())
    }

    fn summary(&self, issues: &[Issue]) -> String {
        let mut parts = Vec::new();
        if let Some(first) = issues.first() {
            let label = if issues.iter().all(|i| i.kind == first.kind) {
                match first.kind.as_str() {
                    "violation" => "제약 위반",
                    "contradiction" => "명제 간 모순",
                    _ => "명제 자체 모순",
                }
            } else {
                "문제"
            };
            parts.push(format!("{label} {}건", issues.len()));
        }
        // Count unresolved causes, not every dependent query blocked by one cause.
        let mut counts = BTreeMap::new();
        for q in self.queries.values() {
            let label = match mark(q) {
                Mark::Unknown => "미판정",
                Mark::Impossible => "입력 조건 불가",
                Mark::Error => "오류",
                Mark::Inactive => "전제 불충족",
                Mark::Unconfirmed => "근거 미확인",
                _ => continue,
            };
            *counts.entry(label).or_insert(0usize) += 1;
        }
        parts.extend(
            counts
                .into_iter()
                .map(|(label, n)| format!("{label} {n}건")),
        );
        let missing = self
            .bindings
            .values()
            .filter(|b| b.role == Role::Unlinked)
            .count();
        if missing > 0 {
            parts.push(format!("미연결 {missing}개"));
        }
        if !parts.is_empty() {
            parts.join(" · ")
        } else if self.bindings.values().any(|b| b.role == Role::Property) {
            "검사 범위 내 이상 없음".into()
        } else {
            "전체 제약 양립 가능".into()
        }
    }
}

pub(super) fn read(
    bytes: &[u8],
    current: &Records<String>,
    claims: &BTreeSet<String>,
) -> Result<Report, String> {
    let packet: Packet =
        serde_json::from_slice(bytes).map_err(|e| format!("Z3 결과 형식 오류 · {e}"))?;
    let (v, id) = match &packet {
        Packet::Pending { v, run_id } | Packet::Complete { v, run_id, .. } => (*v, run_id),
    };
    if v != 2 {
        return Err("지원하지 않는 검증 결과 버전입니다.".into());
    }
    validate_run(id)?;
    let Packet::Complete {
        run_id,
        engine,
        sources,
        scopes,
        checks: bindings,
        queries,
        issues,
        ..
    } = packet
    else {
        return Ok(Report::empty("pending", "결과 갱신 대기"));
    };
    if engine.name != "z3" {
        return Err("v2 검증기의 이름이 z3가 아닙니다.".into());
    }
    if !sources_match(&sources, current)? {
        return Ok(Report::empty("stale", "원본 변경 · 재검증 필요"));
    }
    if !bindings.keys().eq(claims.iter()) {
        return Err("검증 결과와 원본의 명제 ID 목록이 다릅니다.".into());
    }
    let z3 = Evidence {
        run_id,
        engine,
        scopes,
        bindings,
        queries,
    };
    let checks = z3.validate(&issues, &sources, claims)?;
    if claims.is_empty() {
        return Ok(Report::empty("none", "검증할 명제 없음"));
    }
    let message = z3.summary(&issues);
    Ok(Report {
        state: "complete",
        message,
        checks,
        issues,
        z3: Some(z3),
    })
}
