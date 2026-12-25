#!/usr/bin/python3
"""Fixture for both CLI protocols, run via copies named codex and agy."""
import json
import os
from pathlib import Path
import sys
import time

provider = Path(sys.argv[0]).name
args = sys.argv[1:]
assert Path.cwd().name.startswith("MarginAsk-")
assert not list(Path.cwd().iterdir())
assert not any("API_KEY" in key for key in os.environ)
assert all("question" not in a and "研究材料" not in a and "Attention" not in a for a in args)
assert "--dangerously-skip-permissions" not in args
# Exercise concurrent draining of stderr before accepting more than a pipe of input.
sys.stderr.write("X" * 120000)
sys.stderr.flush()
if provider == "codex":
    assert "exec" in args and args[-1] == "-" and "--ephemeral" in args
    assert "--ignore-user-config" in args and "read-only" in args and "shell_tool" in args
    prompt = sys.stdin.read()
else:
    assert provider == "agy"
    assert args.count("stream-json") == 2 and "plan" in args and "--sandbox" in args
    assert "command(*)" in json.loads(args[args.index("--settings")+1])["permissions"]["deny"]
    message = json.loads(sys.stdin.read())
    assert message["event"] == "user"
    prompt = message["message"]["content"]
    print(json.dumps({"event": "step_update", "step_update": {"text_delta": "Never show this"}}))
params = json.loads(prompt.splitlines()[-1])
q = params["question"]
context = params["context"]
assert "[p.1]" in context
if "Attention Is All You Need" in context:
    assert "解释" in q and not params["history"]
    assert "选段" in context and "Abstract" not in context
    text = "这是论文的标题。见原文 [p.1]。"
else:
    assert "$(touch SHOULD_NOT_RUN)" in context
    assert not Path("SHOULD_NOT_RUN").exists()
    assert [m["text"] for m in params["history"]] == ["turn %d" % n for n in range(1, 7)]
    text = "见 [p.1]"
if q == "wait":
    time.sleep(25)
if q == "invalid":
    sys.exit(0)
if q == "denied":
    print("Please login. Never show raw diagnostics", file=sys.stderr)
    sys.exit(1)
if q == "earlyExit":
    sys.exit(9)
if q == "tooBig":
    print("0" * 5000000)
elif provider == "codex":
    print(text)
else:
    print(json.dumps({"event": "result", "result": {"status": "SUCCESS", "response": text}}))
