#!/usr/bin/env python3
"""Static IPC contract check between the Rust commands and the TS invoke layer.

Why this exists: Tauri v2 matches command arguments BY NAME. Rust command
parameters are snake_case (e.g. `doc_type`), but the JavaScript side must
send camelCase keys (`docType`) — Tauri does NOT translate them. A payload
sent with snake_case keys fails at runtime with
`invalid args ... missing required key ...`, which no typecheck catches
because `invoke` payloads are untyped. This script closes that hole:

  1. Parse every `#[tauri::command]` signature under src-tauri/src.
     Injected arguments (State, AppHandle, Window, …) are skipped;
     `Option<T>` parameters count as optional.
  2. Parse every `invoke("command", { … })` call under src/.
     Both `key: value` and shorthand `{ key }` payload keys are collected.
     Calls that spread (`{ ...args }`) are skipped — not statically known.
  3. Fail if a required parameter is missing, a payload uses a snake_case
     key, or a command is invoked that Rust does not define.

Exit code 0 = contract clean, 1 = mismatches (each printed with a hint).
Run it from the repository root:  python3 scripts/check-ipc-contracts.py
"""

from __future__ import annotations

import re
import sys
from pathlib import Path

REPO = Path(__file__).resolve().parent.parent
RUST_DIR = REPO / "src-tauri" / "src"
TS_DIR = REPO / "src"

# Argument types Tauri injects server-side; they never come from JS.
INJECTED_TYPES = {
    "State",
    "AppHandle",
    "Window",
    "WebviewWindow",
    "Webview",
    "Manager",
    "Request",
    "EventHandler",
    "Runtime",
}

COMMAND_ATTR = re.compile(
    r"#\[\s*tauri::command\s*(?:\((?P<opts>[^)]*)\))?\s*\]"
    r"(?P<between>(?:\s*#\[[^\]]*\])*\s*)"
    r"(?:pub\s+)?(?:async\s+)?fn\s+(?P<name>\w+)\s*\("
)


def to_camel(snake: str) -> str:
    head, *rest = snake.split("_")
    return head + "".join(part[:1].upper() + part[1:] for part in rest)


def split_top_level(text: str, sep: str = ",") -> list[str]:
    parts, depth, cur = [], 0, ""
    for ch in text:
        if ch in "<([{":
            depth += 1
        elif ch in ">)]}":
            depth -= 1
        if ch == sep and depth == 0:
            parts.append(cur)
            cur = ""
        else:
            cur += ch
    if cur.strip():
        parts.append(cur)
    return [p.strip() for p in parts if p.strip()]


def balanced(text: str, start: int, open_ch: str, close_ch: str) -> int:
    """Index of the close_ch matching the open_ch at `start`."""
    depth = 0
    i = start
    while i < len(text):
        if text[i] == open_ch:
            depth += 1
        elif text[i] == close_ch:
            depth -= 1
            if depth == 0:
                return i
        i += 1
    raise ValueError("unbalanced")


def parse_rust_commands() -> dict[str, dict]:
    """command name -> {"required": [...camelCase...], "optional": [...]}"""
    commands: dict[str, dict] = {}
    for path in sorted(RUST_DIR.rglob("*.rs")):
        src = path.read_text(encoding="utf-8")
        for m in COMMAND_ATTR.finditer(src):
            opts = m.group("opts") or ""
            if "rename_all" in opts and "camelCase" not in opts:
                sys.exit(
                    f"{path}: command '{m.group('name')}' uses "
                    f"rename_all — this checker assumes the Tauri default "
                    "(camelCase from JS). Update the checker if that changes."
                )
            open_paren = m.end() - 1
            close_paren = balanced(src, open_paren, "(", ")")
            params_src = src[open_paren + 1 : close_paren]

            required: list[str] = []
            optional: list[str] = []
            for param in split_top_level(params_src):
                if param.startswith("#"):
                    continue
                pm = re.match(r"^(\w+)\s*:\s*(.+)$", param, re.S)
                if not pm:
                    continue  # not a name: type param (shouldn't happen)
                name, ptype = pm.group(1), pm.group(2).strip()
                base = re.sub(r"<.*", "", ptype, flags=re.S)
                base = base.replace("tauri::", "").strip()
                if base in INJECTED_TYPES:
                    continue
                key = to_camel(name)
                if ptype.startswith("Option<"):
                    optional.append(key)
                else:
                    required.append(key)
            commands[m.group("name")] = {
                "required": required,
                "optional": optional,
                "file": str(path.relative_to(REPO)),
            }
    return commands


INVOKE_RE = re.compile(
    r"\binvoke(?:<[^\"()]*>)?\s*\(\s*\"(?P<cmd>[^\"]+)\""
)
KEY_RE = re.compile(r"(?<![\w.$])([A-Za-z_$][\w$]*)\s*:")
SHORTHAND_RE = re.compile(r"[{,]\s*([A-Za-z_$][\w$]*)\s*(?=[,}])")


def parse_payload(src: str, after_cmd: int) -> tuple[set[str], bool]:
    """Return (keys, has_spread) for the payload object following the cmd."""
    i = after_cmd
    while i < len(src) and src[i] in " \t\r\n":
        i += 1
    if i >= len(src) or src[i] != ",":
        return set(), False  # invoke("cmd") — no payload
    i += 1
    while i < len(src) and src[i] in " \t\r\n":
        i += 1
    if i >= len(src) or src[i] != "{":
        return set(), True  # payload is a variable — not statically known
    close = balanced(src, i, "{", "}")
    body = src[i + 1 : close]
    if "..." in body:
        return set(), True  # spread — skip
    # Shorthand keys (`{ root, id }`) need the enclosing braces to match.
    keys = set(KEY_RE.findall(body)) | set(
        SHORTHAND_RE.findall("{" + body + "}")
    )
    return keys, False


def main() -> int:
    commands = parse_rust_commands()
    problems: list[str] = []
    invoked: set[str] = set()

    for path in sorted(TS_DIR.rglob("*.ts")) + sorted(TS_DIR.rglob("*.tsx")):
        src = path.read_text(encoding="utf-8")
        for m in INVOKE_RE.finditer(src):
            cmd = m.group("cmd")
            invoked.add(cmd)
            rel = path.relative_to(REPO)
            line = src[: m.start()].count("\n") + 1
            if cmd not in commands:
                problems.append(
                    f"{rel}:{line}: invoke(\"{cmd}\") — no such #[tauri::command]"
                )
                continue
            spec = commands[cmd]
            keys, unknown = parse_payload(src, m.end())
            if unknown:
                continue  # dynamically built payload; nothing to verify
            missing = [k for k in spec["required"] if k not in keys]
            if missing:
                problems.append(
                    f"{rel}:{line}: invoke(\"{cmd}\") missing required "
                    f"camelCase key(s): {', '.join(missing)}"
                )
            snake = sorted(k for k in keys if "_" in k)
            if snake:
                problems.append(
                    f"{rel}:{line}: invoke(\"{cmd}\") sends snake_case key(s) "
                    f"{', '.join(snake)} — Tauri expects camelCase"
                )

    never = sorted(set(commands) - invoked)
    for cmd in never:
        print(f"note: command '{cmd}' ({commands[cmd]['file']}) is never invoked")

    if problems:
        print()
        for problem in problems:
            print(f"MISMATCH  {problem}")
        print(f"\n{len(problems)} IPC contract problem(s).")
        return 1
    print(f"\nIPC contract OK: {len(invoked)} invoked commands verified.")
    return 0


if __name__ == "__main__":
    sys.exit(main())
