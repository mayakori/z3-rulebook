//! One transaction for each direct edit, including initial publication of a PC fallback.
//! Keep the complete preimages in the prepare record, never in the source directory.
use super::*;
use std::io::Write;
use tempfile::NamedTempFile;

const PENDING: &str = ".pending.json";
const DONE: &str = ".complete.json";
const MAX_RECORD: u64 = 6 * MAX_FILE + 4096;

#[derive(Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
struct Record {
    id: String,
    owner: String,
    entries: BTreeMap<Slot, Entry>,
}
#[derive(Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
struct Entry {
    old: Option<String>,
    next: String,
}
#[derive(Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
struct Journal {
    record: Record,
    checksum: String,
}

fn checksum(record: &Record) -> String {
    digest(&serde_json::to_string(record).expect("serializable record"))
}

fn stage(dir: &Path, text: &str) -> io::Result<NamedTempFile> {
    let mut tmp = NamedTempFile::new_in(dir)?;
    tmp.write_all(text.as_bytes())?;
    tmp.as_file().sync_all()?;
    if storage::read(dir, Path::new(tmp.path().file_name().unwrap()), MAX_RECORD)?
        != text.as_bytes()
    {
        return Err(io::Error::other(RECOVERY));
    }
    Ok(tmp)
}

// Move the actual directory entry to a unique name. A checked read followed
// by an overwriting rename could otherwise discard an intervening editor save.
fn move_new(from: &Path, to: &Path) -> io::Result<()> {
    let mut path = tempfile::TempPath::try_from_path(from)?;
    path.disable_cleanup(true);
    path.persist_noclobber(to).map_err(|e| e.error)
}

fn displaced(id: &str, name: &str) -> String {
    format!(".{id}-{name}.bak")
}

fn replace(
    dir: &Path,
    name: &str,
    old: Option<&str>,
    tmp: NamedTempFile,
    id: &str,
) -> io::Result<()> {
    let target = dir.join(name);
    if let Some(previous) = old {
        let backup = displaced(id, name);
        let moved = dir.join(&backup);
        tmp.as_file()
            .set_permissions(fs::symlink_metadata(&target)?.permissions())?;
        drop(storage::guarded(dir, Path::new(name), previous.as_bytes())?);
        #[cfg(test)]
        if STOP.get() == "external" {
            STOP.set("");
            fs::write(&target, "external")?;
        }
        move_new(&target, &moved)?;
        #[cfg(test)]
        stop("staged");
        let result = (|| {
            let _actual = storage::guarded(dir, Path::new(&backup), previous.as_bytes())?;
            tmp.persist_noclobber(&target).map_err(|e| e.error)?;
            fs::remove_file(&moved)
        })();
        if result.is_err() {
            let _ = move_new(&moved, &target);
        }
        return result;
    } else {
        tmp.persist_noclobber(&target).map_err(|e| e.error)?;
    }
    Ok(())
}
pub(super) fn publish(dir: &Path, name: &str, text: &str) -> io::Result<()> {
    stage(dir, text)?
        .persist_noclobber(dir.join(name))
        .map_err(|e| e.error)?;
    Ok(())
}

#[cfg(test)]
thread_local! { static STOP:std::cell::Cell<&'static str>=const {std::cell::Cell::new("")}; }
#[cfg(test)]
pub(crate) fn interrupt(stage: &'static str) {
    STOP.set(stage);
}
#[cfg(test)]
pub(crate) fn stop(stage: &str) {
    if STOP.get() == stage {
        STOP.set("");
        panic!("interruption after {stage}");
    }
}

pub(super) fn pending(dir: &Path) -> io::Result<bool> {
    Ok(optional(dir, PENDING, MAX_RECORD)?.is_some() || optional(dir, DONE, 1024)?.is_some())
}

fn marker(record: &Record) -> String {
    format!("{}:{}", record.id, checksum(record))
}

// Verify the whole transaction before touching any entry. Cleanup order makes
// a second interruption harmless even if only the commit marker is left.
pub(super) fn recover(
    dir: &Path,
    owner: &str,
    check: &impl Fn() -> Result<(), String>,
) -> Result<Option<bool>, String> {
    let raw = optional(dir, PENDING, MAX_RECORD).map_err(|_| RECOVERY)?;
    let done = optional(dir, DONE, 1024).map_err(|_| RECOVERY)?;
    let Some(raw) = raw else {
        if let Some(left) = done {
            let (id, hash) = left.split_once(':').ok_or(RECOVERY)?;
            if Uuid::parse_str(id).is_err()
                || hash.len() != 64
                || !hash.bytes().all(|b| b.is_ascii_hexdigit())
            {
                return Err(RECOVERY.into());
            }
            check()?;
            fs::remove_file(dir.join(DONE)).map_err(|_| RECOVERY)?;
        }
        return Ok(None);
    };
    check()?;
    let Journal {
        record,
        checksum: expected,
    } = serde_json::from_str(&raw).map_err(|_| RECOVERY)?;
    if record.owner != owner
        || Uuid::parse_str(&record.id).is_err()
        || record.entries.is_empty()
        || checksum(&record) != expected
        || done.as_ref().is_some_and(|m| m != &marker(&record))
    {
        return Err(RECOVERY.into());
    }
    let committed = done.is_some();
    let mut rollback = vec![];
    for (key, entry) in &record.entries {
        if entry.old.as_ref().is_some_and(|old| !key.valid(old, owner)) {
            return Err(RECOVERY.into());
        }
        let mut now = optional(dir, key.name(), MAX_FILE).map_err(|_| RECOVERY)?;
        let backup = displaced(&record.id, key.name());
        if let Some(bytes) = optional(dir, &backup, MAX_FILE).map_err(|_| RECOVERY)? {
            let known = |v: &str| entry.old.as_deref() == Some(v) || digest(v) == entry.next;
            if committed || !known(&bytes) || now.as_deref().is_some_and(|v| !known(v)) {
                return Err(RECOVERY.into());
            }
            check()?;
            let staged = dir.join(&backup);
            if now.is_none() {
                move_new(&staged, &dir.join(key.name())).map_err(|_| RECOVERY)?;
                now = optional(dir, key.name(), MAX_FILE).map_err(|_| RECOVERY)?;
            } else {
                let _guard = storage::guarded(dir, Path::new(&backup), bytes.as_bytes())
                    .map_err(|_| RECOVERY)?;
                fs::remove_file(staged).map_err(|_| RECOVERY)?;
            }
        }
        if !committed && now == entry.old {
            continue;
        }
        let actual = now.ok_or(RECOVERY)?;
        if digest(&actual) != entry.next || !key.valid(&actual, owner) {
            return Err(RECOVERY.into());
        }
        if !committed {
            rollback.push((key, entry, actual));
        }
    }
    for (key, entry, actual) in rollback {
        check()?;
        if let Some(old) = &entry.old {
            let tmp = stage(dir, old).map_err(|_| RECOVERY)?;
            replace(dir, key.name(), Some(&actual), tmp, &record.id).map_err(|_| RECOVERY)?;
        } else {
            let name = displaced(&record.id, key.name());
            let moved = dir.join(&name);
            let target = dir.join(key.name());
            move_new(&target, &moved).map_err(|_| RECOVERY)?;
            let _guard =
                storage::guarded(dir, Path::new(&name), actual.as_bytes()).map_err(|_| {
                    let _ = move_new(&moved, &target);
                    RECOVERY
                })?;
            fs::remove_file(moved).map_err(|_| RECOVERY)?;
        }
    }
    for (key, entry) in &record.entries {
        let now = optional(dir, key.name(), MAX_FILE).map_err(|_| RECOVERY)?;
        let matches = if committed {
            now.as_deref().map(digest).as_ref() == Some(&entry.next)
        } else {
            now == entry.old
        };
        if !matches {
            return Err(RECOVERY.into());
        }
    }
    check()?;
    let _guard = storage::guarded(dir, Path::new(PENDING), raw.as_bytes()).map_err(|_| RECOVERY)?;
    fs::remove_file(dir.join(PENDING)).map_err(|_| RECOVERY)?;
    if let Some(marker) = done {
        let _guard =
            storage::guarded(dir, Path::new(DONE), marker.as_bytes()).map_err(|_| RECOVERY)?;
        fs::remove_file(dir.join(DONE)).map_err(|_| RECOVERY)?;
    }
    Ok(Some(committed))
}

pub(super) fn commit(
    dir: &Path,
    owner: &str,
    old: &Files,
    changes: &Files,
    check: impl Fn() -> Result<(), String>,
) -> Result<(), String> {
    commit_checked(dir, owner, old, changes, check, || Ok(()))
}

// A changed source can veto publication, never rollback of the destination.
pub(super) fn commit_checked(
    dir: &Path,
    owner: &str,
    old: &Files,
    changes: &Files,
    verify_target: impl Fn() -> Result<(), String>,
    verify_source: impl Fn() -> Result<(), String>,
) -> Result<(), String> {
    let check = || { verify_target()?; verify_source() };
    if pending(dir).map_err(|_| RECOVERY)? {
        return Err(RECOVERY.into());
    }
    let mut record = Record {
        id: Uuid::new_v4().to_string(),
        owner: owner.into(),
        entries: BTreeMap::new(),
    };
    let mut staged = vec![];
    for (&key, next) in changes {
        let before = old.get(&key);
        if !key.valid(next, owner)
            || optional(dir, key.name(), MAX_FILE)
                .map_err(|_| RECOVERY)?
                .as_ref()
                != before
        {
            return Err(RECOVERY.into());
        }
        if Some(next) == before {
            continue;
        }
        record.entries.insert(
            key,
            Entry {
                old: before.cloned(),
                next: digest(next),
            },
        );
        staged.push((key, stage(dir, next).map_err(|_| WRITE_ERROR)?));
    }
    if staged.is_empty() {
        return Ok(());
    }
    let done = marker(&record);
    let journal = Journal {
        checksum: checksum(&record),
        record,
    };
    let raw = serde_json::to_string(&journal).map_err(|_| WRITE_ERROR)?;
    if raw.len() as u64 > MAX_RECORD {
        return Err(WRITE_ERROR.into());
    }
    check()?;
    publish(dir, PENDING, &raw).map_err(|_| WRITE_ERROR)?;
    let result = (|| -> Result<(), String> {
        for (key, tmp) in staged {
            check()?;
            replace(
                dir,
                key.name(),
                old.get(&key).map(String::as_str),
                tmp,
                &journal.record.id,
            )
            .map_err(|_| WRITE_ERROR)?;
        }
        #[cfg(test)]
        {
            stop("replaced");
            if STOP.get() == "error" {
                STOP.set("");
                return Err(WRITE_ERROR.into());
            }
        }
        check()?;
        for (key, expected) in changes {
            if optional(dir, key.name(), MAX_FILE)
                .map_err(|_| RECOVERY)?
                .as_ref()
                != Some(expected)
            {
                return Err(RECOVERY.into());
            }
        }
        if optional(dir, PENDING, MAX_RECORD)
            .map_err(|_| RECOVERY)?
            .as_ref()
            != Some(&raw)
        {
            return Err(RECOVERY.into());
        }
        publish(dir, DONE, &done).map_err(|_| WRITE_ERROR)?;
        #[cfg(test)]
        stop("committed");
        Ok(())
    })();
    match recover(dir, owner, &verify_target)? {
        Some(true) => Ok(()),
        Some(false) => Err(result.err().unwrap_or_else(|| WRITE_ERROR.into())),
        None => Err(RECOVERY.into()),
    }
}
