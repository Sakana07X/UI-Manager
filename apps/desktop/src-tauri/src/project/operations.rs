use super::*;

impl Project {
    fn operation_summary(&self, op: &str, args: &Value, studio: bool) -> Result<Value> {
        let summary = self.describe()?;
        if summary["ready"] != true {
            return Err("NOT_PROJECT");
        }
        if summary["readOnly"] == true && !(op == "review pull" && args["includeResolved"] == true)
        {
            return Err("ASSET_REMOVED");
        }
        if !studio
            && !summary["pages"]
                .as_array()
                .ok_or(INVALID)?
                .iter()
                .any(|p| p["id"] == args["pageId"])
        {
            return Err(INVALID);
        }
        Ok(summary)
    }

    pub(crate) fn run(
        &self,
        id: &str,
        op: &str,
        payload: Value,
        studio: bool,
        approve: impl FnOnce(&Path, &str) -> bool,
    ) -> Result<Value> {
        self.check(id)?;
        if self.plan.is_some() {
            return Err("NOT_PROJECT");
        }
        let args = validate(op, &payload, studio)?;
        if op == "binding status" {
            trusted(&base()?)?;
            self.check(id)?;
            let evidence =
                commands::dispatch_at(&self.root, &self.home, op, &args).map_err(error)?;
            self.check(id)?;
            return self.public(evidence);
        }
        let summary = self.operation_summary(op, &args, studio)?;
        if matches!(
            op,
            "studio apply" | "studio save" | "studio undo" | "review add"
        ) && !approve(&self.root, op)
        {
            return Err(CANCELLED);
        }
        if matches!(op, "studio preview" | "studio apply" | "studio undo") {
            trusted(&base()?)?
        }
        self.check(id)?;
        if self.describe()?["revision"] != summary["revision"] {
            return Err("STALE_REVISION");
        }
        let value = commands::dispatch_at(&self.root, &self.home, op, &args).map_err(error)?;
        self.public(value)
    }
}

fn valid_brief(payload: &Value) -> bool {
    matches!(payload["lang"].as_str(), Some("zh" | "en"))
        && payload["brief"].as_str().is_some_and(|s| {
            !s.trim().is_empty() && s.len() <= 1024 && !s.chars().any(char::is_control)
        })
}

fn valid_proposal(payload: &Value, object: &serde_json::Map<String, Value>) -> bool {
    object.len()
        == 5 + usize::from(object.contains_key("scenario"))
            + usize::from(object.contains_key("layoutId"))
        && payload["base"]
            .as_str()
            .is_some_and(|v| v.len() == 64 && v.bytes().all(|c| c.is_ascii_hexdigit()))
        && payload["pageId"].as_str().is_some_and(|s| {
            (1..=64).contains(&s.len())
                && s.as_bytes()[0].is_ascii_lowercase()
                && s != "app-shell"
                && !s.ends_with('-')
                && s.bytes()
                    .all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || c == b'-')
        })
        && payload["title"].as_str().is_some_and(|s| {
            !s.is_empty()
                && s.trim() == s
                && s.len() <= 200
                && !s.chars().any(|c| c.is_control() || "<>{}".contains(c))
        })
        && valid_brief(payload)
        && (!object.contains_key("scenario")
            || payload["scenario"]
                .as_str()
                .and_then(|v| v.strip_prefix("uupm-scenario-"))
                .is_some_and(|v| {
                    (1..=4).contains(&v.len()) && v.bytes().all(|c| c.is_ascii_digit())
                }))
}

pub(super) fn validate(op: &str, payload: &Value, studio: bool) -> Result<Value> {
    let object = payload.as_object().ok_or(INVALID)?;
    if payload.to_string().len() > 512 * 1024 {
        return Err(INVALID);
    }
    if matches!(op, "context" | "studio propose")
        && let Some(layout) = payload.get("layoutId")
        && (!payload["scenario"].is_string()
            || object.contains_key("priority")
            || !layout.as_str().is_some_and(|id| {
                (1..=120).contains(&id.len())
                    && id.as_bytes()[0].is_ascii_lowercase()
                    && id
                        .bytes()
                        .all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'-')
            }))
    {
        return Err(INVALID);
    }
    if studio {
        match op {
            "studio read" if object.is_empty() => {}
            "studio synthesize" if payload["seeds"].is_object() => {}
            "studio propose" if valid_proposal(payload, object) => {}
            "studio preview" | "studio save" if payload["base"].is_string() => {}
            "studio apply" | "studio undo"
                if payload["approved"] == true
                    && payload["review"].is_string()
                    && payload["base"].is_string() => {}
            _ => return Err(INVALID),
        }
        return Ok(json!({"payload":payload}));
    }
    validate_review(op, payload, object)
}

fn validate_review(
    op: &str,
    payload: &Value,
    object: &serde_json::Map<String, Value>,
) -> Result<Value> {
    let allowed: &[&str] = match op {
        "context" if object.contains_key("brief") => {
            if !payload["base"].is_string() || !valid_brief(payload) {
                return Err(INVALID);
            }
            &[
                "pageId", "base", "brief", "lang", "priority", "scenario", "layoutId",
            ]
        }
        "context" | "binding status" => &["pageId"],
        "review pull" => &["pageId", "cursor", "limit", "includeResolved"],
        "review add"
            if payload["message"]
                .as_str()
                .is_some_and(|s| !s.trim().is_empty()) =>
        {
            &["pageId", "slot", "message"]
        }
        _ => return Err(INVALID),
    };
    if !payload["pageId"].is_string()
        || object
            .iter()
            .any(|(k, v)| !allowed.contains(&k.as_str()) || !valid_field(k, v))
    {
        return Err(INVALID);
    }
    Ok(payload.clone())
}

fn valid_field(key: &str, value: &Value) -> bool {
    match key {
        "includeResolved" => value == true,
        "limit" => value.as_u64().is_some_and(|n| (1..=100).contains(&n)),
        _ => value
            .as_str()
            .is_some_and(|s| !s.is_empty() && s.len() <= 2048),
    }
}
