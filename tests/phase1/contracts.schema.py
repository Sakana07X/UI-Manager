"""Validate the checked-in v1 contracts offline. Requires Python 3 and jsonschema >= 4.18."""
import json
import os
from pathlib import Path
from jsonschema import Draft202012Validator, FormatChecker

ROOT = Path(__file__).resolve().parents[2]
SCHEMAS = ROOT / "schemas"

def load(path):
    return json.loads(path.read_text(encoding="utf-8-sig"))

def check(schema, doc, name, valid=True):
    validator = Draft202012Validator(schema, format_checker=FormatChecker())
    failure = next(validator.iter_errors(doc), None)
    if valid and failure:
        raise ValueError(f"{name} {failure.json_path}: {failure.message}")
    if not valid and failure is None:
        raise ValueError(f"{name}: invalid example was accepted")

def check_layout(schema):
    doc = load(SCHEMAS / "fixtures/project.valid.json")
    row = doc["pages"][0]["regions"]["main"][0]
    for track in ["240px", "1fr", "2fr", "300px"]:
        row["columns"] = [track]
        check(schema, doc, "valid track")
    row["columns"] = ["minmax(0,1fr)"]
    doc["sharedStyles"] = ["src/shell/chrome.css", "src/footer.less"]
    check(schema, doc, "shared styles and tracks")
    for paths in [None, ["src/a.css", "src/a.css"], ["src/ui-gen/a.css"], ["src/../a.css"], ["src/a.css\n"]]:
        check(schema, {**doc, "sharedStyles": paths}, "invalid shared styles", False)
    for columns in [None, [], ["fr"], ["minmax(0,fr)"], ["1fr", "2fr"], ["1fr;"], ["1fr\n"], [1]]:
        row["columns"] = columns
        check(schema, doc, "invalid tracks", False)

def check_regions(schema):
    doc = load(SCHEMAS / "fixtures/project.valid.json")
    page = doc["pages"][0]
    rows = page["regions"]["main"]
    page["regions"] = {"a" * 120: rows}
    check(schema, doc, "maximum region name")
    for regions in [None, [], {}, {"main": []}, {"main": rows, "side": []}, {"main": {}},
                    {"Main": rows}, {"main\n": rows}, {"side_bar": rows}, {"a" * 121: rows}]:
        page["regions"] = regions
        check(schema, doc, "invalid regions", False)

def main():
    schemas = {}
    for kind in ("asset", "config", "source", "project"):
        schema = load(SCHEMAS / f"{kind}.schema.json")
        schemas[kind] = schema
        Draft202012Validator.check_schema(schema)
        for sample in ("valid", "invalid"):
            fixture = SCHEMAS / "fixtures" / f"{kind}.{sample}.json"
            check(schema, load(fixture), fixture.name, sample == "valid")
    check_layout(schemas["project"])
    check_regions(schemas["project"])
    internal = os.getenv("UI_MANAGER_PUBLIC_CHECK") != "1" and any((ROOT / n).exists() for n in ("sources.yaml", "sync-lock.json"))
    if internal:
        check(schemas["source"], load(ROOT / "sources.yaml"), "sources.yaml")
        check(schemas["source"]["$defs"]["lock"], load(ROOT / "sync-lock.json"), "sync-lock.json")
    assets = sorted((ROOT / "registry/core/shared").rglob("*.json"))
    runtime = ROOT / "registry/core/shared/runtime/engine.json"
    engine = load(runtime)
    if (set(engine) != {"schemaVersion", "version", "colors", "typography", "motion"}
            or engine["schemaVersion"] != 1 or len(set(engine["colors"]["slots"])) != 22):
        raise ValueError("Invalid runtime metadata")
    assets.remove(runtime)
    for path in assets:
        check(schemas["asset"], load(path), path.relative_to(ROOT))
    example = ROOT / "packages/target-vue3/example"
    project = example / ".ui-manager.json"
    if project.is_file():
        check(schemas["project"], load(project), project.name)
    lock = example / ".ui-manager/lock.json"
    if lock.is_file():
        check(schemas["project"]["$defs"]["lock"], load(lock), lock.name)
    print(f"Draft 2020-12: 4 schemas, 8 fixtures, {len(assets)} registry entries, "
          f"maintainer catalog={internal}; live example={project.is_file()}, live project lock={lock.is_file()}")

if __name__ == "__main__":
    main()
