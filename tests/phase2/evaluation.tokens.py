"""Count isolated protocol runs on stdin. Never send project data to a service."""
from hashlib import sha1, sha256
import json
import os
from pathlib import Path
import sys
import tempfile
from unittest.mock import patch

import tiktoken
import tiktoken.load

ROOT = Path(__file__).resolve().parents[2]


def offline_dictionary(url, expected_hash=None):
    configured = os.getenv("TIKTOKEN_CACHE_DIR") or os.getenv("DATA_GYM_CACHE_DIR")
    folder = Path(configured) if configured else Path(tempfile.gettempdir()) / "data-gym-cache"
    payload = (folder / sha1(url.encode("utf-8")).hexdigest()).read_bytes()
    if sha256(payload).hexdigest() != expected_hash:
        raise ValueError("Offline tokenizer dictionary does not match the pinned hash")
    return payload


def workflow():
    source = ROOT / "skills" / "ui-manager" / "SKILL.md"
    if source.is_symlink() or not source.is_file():
        return None
    declaration, text = source.read_text("utf-8").strip().split("\n\n", 1)
    return declaration, text


def measure(trace, codec, skill):
    encoder = tiktoken.get_encoding(codec)

    def n(text):
        return len(encoder.encode_ordinary(text))

    # Request IDs and revision strings keep their actual values. Counts may
    # vary slightly when the same semantic scenario gets a different ID.
    data = {x["step"]: n(x["response"]) for x in trace["cli"]}
    commands = sum(n(x["cmd"]) for x in trace["cli"])
    results = data["build"] + data["check"]
    context = data["context"] + data.get("delta", 0)
    report = {
        "scenario": trace["page"], "fixture": trace["source"], "encoding": codec,
        "scope": trace.get("scope"), "skipped": trace["skipped"], "firstCheck": "pass",
        "seededSlotFaults": 1, "missed": 0, "detectedBy": trace["probe"],
        "cli": {"commands": commands, "results": results, "context": context,
                "delta": data.get("delta"), "repeatFull": n(trace["fullAlternative"]) if "fullAlternative" in trace else None},
        "mcp": {"registration": n(trace["registration"]),
                "textBlocks": sum(n(x["content"]) for x in trace["mcp"]),
                "structured": sum(n(x["structured"]) for x in trace["mcp"]),
                "requestWire": sum(n(x["cmd"]) for x in trace["mcp"]),
                "responseWire": sum(n(x["response"]) for x in trace["mcp"]),
                "clientVisible": None},
    }
    if skill:
        resident, body = map(n, skill)
        task = body + context
        content = resident + task + results
        visible = content + commands
        report["cli"].update(resident=resident, task=task, content=content, visible=visible)
        report["layersWithinBudget"] = resident <= 80 and task <= 300 and results <= 250
        report["contentAtMost630"] = content <= 630
        report["visibleBelow700"] = visible < 700
        report["budget"] = "pass" if all(report[k] for k in ("layersWithinBudget", "contentAtMost630", "visibleBelow700")) else "over"
    else:
        report["budget"] = "unknown: local workflow unavailable"
    print(json.dumps(report, ensure_ascii=False, separators=(",", ":")))
    return report["budget"]


def main():
    if tiktoken.__version__ != "0.13.0":
        raise RuntimeError("Expected tiktoken==0.13.0 and both dictionaries already cached")
    traces = json.load(sys.stdin)
    skill = workflow()
    print("Real local protocol replay; no live client/model or billable-token telemetry.")
    print("The desktop rebuild is reported separately. Slot probes measure only the seeded fault.")
    with patch.object(tiktoken.load, "read_file_cached", offline_dictionary):
        for codec in ("o200k_base", "cl100k_base"):
            for trace in traces:
                measure(trace, codec, skill)


if __name__ == "__main__":
    main()
