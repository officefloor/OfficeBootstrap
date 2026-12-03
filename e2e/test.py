"""Drives OfficeAssistant end to end with the mock AI."""

from __future__ import annotations

import argparse
import json
import time
import urllib.error
import urllib.request
from pathlib import Path
from typing import Any


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--assistant", required=True)
    parser.add_argument("--control", required=True)
    parser.add_argument("--dev", required=True)
    args = parser.parse_args()

    assistant = args.assistant.rstrip("/")
    control = args.control.rstrip("/")
    dev = Path(args.dev)

    wait_for(f"{assistant}/api/status")
    wait_for(f"{control}/health")

    status = get_json(f"{assistant}/api/ai/status")
    assert_equal("mock", status["provider"])
    assert_equal("Mock AI", status["name"])
    assert_equal(True, status["ready"])
    assert_true(status["image"].startswith("data:image/svg+xml;base64,"))

    post_json(f"{control}/reset")
    post_json(
        f"{control}/rules",
        {
            "rules": [
                {"name": "hello", "match": "hello", "reply": "Hello from the mock AI."},
                {
                    "name": "build",
                    "match": "build a page",
                    "reply": "The page is ready.",
                    "writeFiles": [
                        {"path": "site/index.html", "content": "<h1>Mock page</h1>"}
                    ],
                    "mcp": [{"name": "build", "arguments": {"tests": False}}],
                },
                {
                    "name": "ask",
                    "match": "ask me",
                    "question": {"text": "Which colour?", "options": ["Blue", "Green"]},
                    "reply": "You chose {answer}.",
                },
            ]
        },
    )

    session = post_json(f"{assistant}/api/ai/sessions")["id"]
    last = 0
    try:
        events, last = send_and_wait(assistant, session, "hello", last)
        assert_true(any(event["name"] == "message" and event["data"].get("text") == "Hello from the mock AI." for event in events))

        events, last = send_and_wait(assistant, session, "build a page", last)
        assert_true(any(event["name"] == "message" and event["data"].get("text") == "The page is ready." for event in events))
        assert_equal("<h1>Mock page</h1>", (dev / "default" / "site" / "index.html").read_text())
        record = get_json(f"{control}/record")
        build_turn = next(turn for turn in record["turns"] if turn["text"] == "build a page")
        assert_true(len(build_turn["mcp"]) == 1)
        assert_equal("build", build_turn["mcp"][0]["name"])
        assert_true("content" in build_turn["mcp"][0] or "error" in build_turn["mcp"][0])

        post_json(f"{assistant}/api/ai/messages", {"session": session, "text": "ask me"})
        answer, question = wait_for_question(assistant, session, last)
        last = answer["last"]
        sent = post_json(
            f"{assistant}/api/ai/answers",
            {"session": session, "id": question["id"], "answer": "Blue"},
        )
        assert_equal(None, sent)
        events, last = wait_for_done(assistant, session, last)
        assert_true(
            any(event["name"] == "message" and event["data"].get("text") == "You chose Blue." for event in events)
        )

        post_json(f"{control}/ready", {"ready": False})
        assert_equal(False, get_json(f"{assistant}/api/ai/status")["ready"])
        post_json(f"{control}/ready", {"ready": True})
        assert_equal(True, get_json(f"{assistant}/api/ai/status")["ready"])

        record = get_json(f"{control}/record")
        assert_true(len(record["turns"]) >= 3)
        print("officeassistant end to end:", ", ".join(turn["text"] for turn in record["turns"]))
    finally:
        delete(f"{assistant}/api/ai/sessions?session={session}")


def send_and_wait(
    assistant: str, session: str, text: str, after: int
) -> tuple[list[dict[str, Any]], int]:
    post_json(f"{assistant}/api/ai/messages", {"session": session, "text": text})
    return wait_for_done(assistant, session, after)


def wait_for_done(
    assistant: str, session: str, after: int
) -> tuple[list[dict[str, Any]], int]:
    events: list[dict[str, Any]] = []
    deadline = time.time() + 60
    while time.time() < deadline:
        answer = get_json(f"{assistant}/api/ai/events?session={session}&after={after}")
        for event in answer["events"]:
            events.append(event)
            after = max(after, event["id"])
            if event["name"] in ("done", "error"):
                return events, after
        time.sleep(0.25)
    raise AssertionError("The AI did not finish")


def wait_for_question(
    assistant: str, session: str, after: int
) -> tuple[dict[str, Any], dict[str, Any]]:
    deadline = time.time() + 60
    while time.time() < deadline:
        answer = get_json(f"{assistant}/api/ai/events?session={session}&after={after}")
        for event in answer["events"]:
            if event["name"] == "question":
                return answer, event["data"]
        time.sleep(0.25)
    raise AssertionError("The AI did not ask its question")


def wait_for(url: str) -> None:
    deadline = time.time() + 60
    while time.time() < deadline:
        try:
            request("GET", url)
            return
        except Exception:
            time.sleep(1)
    raise AssertionError(f"{url} did not answer")


def get_json(url: str) -> Any:
    return json.loads(request("GET", url))


def post_json(url: str, value: Any = None) -> Any:
    body = None if value is None else json.dumps(value).encode("utf-8")
    raw = request("POST", url, body)
    return None if not raw else json.loads(raw)


def delete(url: str) -> None:
    request("DELETE", url)


def request(method: str, url: str, body: bytes | None = None) -> str:
    headers = {"Content-Type": "application/json"} if body is not None else {}
    req = urllib.request.Request(url, data=body, method=method, headers=headers)
    try:
        with urllib.request.urlopen(req, timeout=30) as response:
            return response.read().decode("utf-8")
    except urllib.error.HTTPError as error:
        detail = error.read().decode("utf-8", "replace")
        raise AssertionError(f"{method} {url} answered {error.code}: {detail}") from None


def assert_true(value: bool, message: str = "") -> None:
    if not value:
        raise AssertionError(message or "Expected true")


def assert_equal(expected: Any, actual: Any) -> None:
    if expected != actual:
        raise AssertionError(f"Expected {expected!r}, got {actual!r}")


if __name__ == "__main__":
    main()
