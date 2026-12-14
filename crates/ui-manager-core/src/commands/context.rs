use super::*;

pub fn components(store: &Store) -> Result<Value> {
    let mut paths = Vec::new();
    collect(&store.root, "src/components", &mut paths)?;
    paths.sort();
    let mut names = json!({});
    for p in paths
        .iter()
        .filter(|s| s.ends_with(".vue") || s.ends_with(".html"))
    {
        let stem = Path::new(p).file_stem().unwrap().to_string_lossy();
        let mut key = String::new();
        for c in stem.chars() {
            if c.is_uppercase() && !key.is_empty() {
                key.push('-')
            }
            key.push(c.to_ascii_lowercase());
        }
        if names.get(&key).is_some() {
            return Err(invalid("Ambiguous component name"));
        }
        names[key] = json!({"path":p,"digest":sha(fs::read(store.root.join(p))?)})
    }
    Ok(names)
}

fn extract(page: &Value) -> Result<(Vec<Value>, Value)> {
    let mut rows = vec![];
    let mut actions = json!({});
    for region in page["regions"]
        .as_object()
        .ok_or_else(|| invalid("Missing regions"))?
        .values()
    {
        for row in array(region) {
            let blocks = array(&row["blocks"]);
            let ids: Vec<_> = blocks.iter().map(|b| b["id"].clone()).collect();
            rows.push(json!(ids));
            for b in blocks {
                let targets: Vec<_> = array(&b["interactions"])
                    .iter()
                    .map(|s| s["target"].clone())
                    .collect();
                if !targets.is_empty() {
                    actions[required(b, "id")?] = if targets.len() == 1 {
                        targets[0].clone()
                    } else {
                        json!(targets)
                    }
                }
            }
        }
    }
    Ok((rows, actions))
}

pub fn current(store: &Store, brief: &Value, a: &Value) -> Result<(Value, String)> {
    let page = page(brief, required(a, "pageId")?)?;
    let (rows, actions) = extract(page)?;
    let notes = super::review::open(store, a)?;
    let reuse = components(store)?;
    let overlays: Vec<_> = array(&page["overlays"])
        .iter()
        .map(|x| x["id"].clone())
        .collect();
    let mut data = json!({"target":brief["target"],"layout":brief["appShell"]["blueprint"],"rows":rows,
        "theme":brief["palette"]["preset"],"tokens":["--ui-brand"],"motion":brief["motionLevel"],
        "icons":brief["icons"]["pack"],"view":page["view"],"notes":notes.len(),"gate":brief["gateLevel"]});
    let mut decorations = json!({});
    for region in page["regions"]
        .as_object()
        .into_iter()
        .flat_map(|o| o.values())
    {
        for block in array(region).iter().flat_map(|row| array(&row["blocks"])) {
            if let Some(name) = block.get("icon") {
                decorations[required(block, "id")?] = name.clone()
            }
        }
    }
    if decorations != json!({}) {
        data["blockIcons"] = decorations;
    }
    if page["bindingPending"] == true {
        data["binding"] = json!({"layout":format!("src/ui-gen/{}.layout.vue",required(page,"id")?),
            "slots":data["rows"],"requiresVerification":true});
    }
    if !overlays.is_empty() {
        data["overlays"] = json!(overlays)
    }
    if actions != json!({}) {
        data["actions"] = actions
    }
    if !reuse.as_object().unwrap().is_empty() {
        data["reuse"] = Value::Array(
            reuse
                .as_object()
                .unwrap()
                .values()
                .map(|x| x["path"].clone())
                .collect(),
        );
    }
    let lock = under(&store.root, ".ui-manager/lock.json")?;
    let mut effective = brief.clone();
    effective["pages"] = json!([page]);
    let mut extra = vec![];
    collect(&store.root, ".ui-manager/overrides", &mut extra)?;
    extra.sort();
    let mut local = json!({});
    for file in extra {
        local[&file] = sha(fs::read(under(&store.root, &file)?)?).into();
    }
    let mut rev_input = json!([
        store.id,
        language(brief, a),
        effective,
        reuse,
        notes,
        read(&lock)?,
        local,
        1
    ]);
    rev_input.sort_all_objects();
    Ok((data, short(&rev_input)))
}

pub fn revision(store: &Store, brief: &Value, a: &Value) -> Result<String> {
    if a.get("pageId").is_some() {
        Ok(current(store, brief, a)?.1)
    } else {
        Ok(short(brief))
    }
}

fn diff(previous: &Value, current: &Value) -> Value {
    let mut set = json!({});
    let mut remove = vec![];
    for (k, v) in current.as_object().unwrap() {
        if previous.get(k) != Some(v) {
            set[k] = v.clone()
        }
    }
    for key in previous.as_object().unwrap().keys() {
        if current.get(key).is_none() {
            remove.push(key)
        }
    }
    json!({"set":set,"remove":remove})
}

fn baseline(a: &Value, rev: &str) -> String {
    format!("context:{}:{rev}", a["task"])
}
pub fn context(store: &Store, brief: &Value, a: &Value) -> Result<Value> {
    if a.get("query").is_some() {
        return super::details::decisions(store, brief, a);
    }
    if let Some(id) = a["assetId"].as_str() {
        return super::details::detail(store, brief, a, id);
    }
    let (mut current, rev) = current(store, brief, a)?;
    let key = baseline(a, &rev);
    let mut envelope =
        json!({"task":a["task"],"page":a["pageId"],"mode":"full","rev":rev,"complete":true});
    let prev = a["since"].as_str().map(|r| baseline(a, r));
    let prior = prev
        .as_ref()
        .and_then(|k| store.baseline(k).ok().flatten())
        .filter(Value::is_object);
    if prior.is_some() && a["since"] == rev && a.get("cursor").is_none() {
        return Ok(json!({"task":a["task"],"mode":"unchanged","rev":rev}));
    }
    let rows = array(&current["rows"]);
    let scope = json!([a["pageId"], a["since"], rev]);
    let slice = paginate(a, rows, &scope, 16)?;
    if slice["complete"] == true {
        let _ = store.put_baseline(&key, &current);
    }
    if a.get("cursor").is_some() || slice["complete"] != true {
        current["rows"] = slice["items"].clone();
        envelope["complete"] = slice["complete"].clone();
        for k in ["cursor", "remaining"] {
            if let Some(v) = slice.get(k) {
                envelope[k] = v.clone()
            }
        }
    } else if let Some(old) = prior {
        let delta = diff(&old, &current);
        if delta.to_string().len() < current.to_string().len() {
            return Ok(
                json!({"task":a["task"],"mode":"delta","base":a["since"],"rev":rev,
                "complete":true,"set":delta["set"],"remove":delta["remove"]}),
            );
        }
    } else if prev.is_some() {
        envelope["reason"] = "baseline-unavailable".into()
    }
    envelope
        .as_object_mut()
        .unwrap()
        .extend(current.as_object().unwrap().clone());
    Ok(envelope)
}
