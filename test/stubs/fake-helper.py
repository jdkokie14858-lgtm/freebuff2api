#!/usr/bin/env python3
"""Stub "python3" for bridge tests.

src/cli.ts spawns the helper with `--prompt=...` and `--model-key=...`
arguments. This stub ignores everything else and prints the newline-delimited
JSON events the real PTY helper would print, so tests never touch a real CLI.
"""

import json
import os
import sys

PROMPT = ""
EFFORT = ""
for arg in sys.argv[1:]:
    if arg.startswith("--prompt="):
        PROMPT = arg[len("--prompt="):]
    elif arg.startswith("--effort="):
        EFFORT = arg[len("--effort="):]

CONTINUE_ID = os.environ.get("FAKE_HELPER_CONVERSATION_ID", "fake-chat-0001")
FAIL = os.environ.get("FAKE_HELPER_FAIL") == "1"

if FAIL:
    print(json.dumps({
        "type": "result",
        "ok": False,
        "text": "",
        "error": "stub CLI failure",
        "conversationId": "",
        "exitCode": 1,
    }))
    sys.exit(0)

print(json.dumps({"type": "reasoning", "text": "thinking about it "}))
print(json.dumps({"type": "content", "text": f"Echo: {PROMPT[:40]}. "}))
if EFFORT:
    print(json.dumps({"type": "content", "text": f"Effort: {EFFORT}. "}))
print(json.dumps({"type": "activity", "text": "GEAR read-file -- README.md"}))
print(json.dumps({"type": "content", "text": "Done."}))
print(json.dumps({
    "type": "result",
    "ok": True,
    "text": f"Echo: {PROMPT[:40]}. " + (f"Effort: {EFFORT}. " if EFFORT else "") + "Done.",
    "error": "",
    "conversationId": CONTINUE_ID,
    "exitCode": 0,
}))
