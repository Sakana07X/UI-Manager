"""Exercise optional layout fields against the published project schema."""
import json
from pathlib import Path
from unittest import TestCase, main

from jsonschema import Draft202012Validator

SCHEMAS = Path(__file__).resolve().parents[3] / "schemas"


class LayoutSchema(TestCase):
    def test_optional_layout_fields(self):
        schema = json.loads((SCHEMAS / "project.schema.json").read_text(encoding="utf-8"))
        project = json.loads((SCHEMAS / "fixtures/project.valid.json").read_text(encoding="utf-8"))
        validator = Draft202012Validator(schema)
        validator.validate(project)
        page = project["pages"][0]
        for mode in [None, "wide", "", False, 0]:
            page["layoutMode"] = mode
            self.assertFalse(validator.is_valid(project), mode)
        for mode in ["document", "workbench"]:
            page["layoutMode"] = mode
            validator.validate(project)
        block = page["regions"]["main"][0]["blocks"][0]
        nav = project["appShell"]["navigation"][0]
        for obj, key, limit in [(block, "label", 80), (nav, "group", 64)]:
            for value in [None, 1, "", "　", "\ufeff", "<", ">", "{", "}", "a\nb", "a\x80", "🧭" * (limit + 1)]:
                obj[key] = value
                self.assertFalse(validator.is_valid(project), (key, value))
            obj[key] = "🧭" * limit
            validator.validate(project)


if __name__ == "__main__":
    main()
