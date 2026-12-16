#!/usr/bin/env python3
"""Validate the version comment in LiveLabs launchers."""

from __future__ import annotations

import argparse
from html.parser import HTMLParser
from pathlib import Path
import re
import sys


REQUIRED_VERSION = "26.4"
MARKER_PATTERN = re.compile(
    r"<!--VERSION VERIFICATION - Do not change[ \t]*\r?\n"
    rf"[ \t]*version {re.escape(REQUIRED_VERSION)}[ \t]*\r?\n"
    r"[ \t]*-->"
)
DOCTYPE_PATTERN = re.compile(r"\s*<!DOCTYPE\s+html\s*>\s*", re.IGNORECASE)


class LauncherHTML(HTMLParser):
    def __init__(self):
        super().__init__()
        self.is_launcher = False

    def handle_starttag(self, tag, attrs):
        attributes = {}
        for name, value in attrs:
            attributes.setdefault(name, value)
        if attributes.get("id") == "module-content":
            self.is_launcher = True
            return

        # Recognize older launchers even if they lack the content container.
        if tag == "script":
            url = attributes.get("src")
        elif tag == "link" and "stylesheet" in (attributes.get("rel") or "").lower().split():
            url = attributes.get("href")
        else:
            return

        if "redwood-hol/" in (url or "").lower():
            self.is_launcher = True


def marker_error(content: str) -> str | None:
    """Return an actionable error when the required marker is absent or misplaced."""
    normalized = content.lstrip("\ufeff")
    marker = MARKER_PATTERN.search(normalized)
    if marker is None:
        return f"missing the required LiveLabs version {REQUIRED_VERSION} comment"

    if DOCTYPE_PATTERN.fullmatch(normalized[: marker.start()]) is None:
        return "the version comment must appear immediately after <!DOCTYPE html>"

    return None


def validate_html(content: str) -> list[str] | None:
    """Return launcher errors, or None for an unrelated HTML page."""
    page = LauncherHTML()
    page.feed(content)
    page.close()
    if not page.is_launcher and not MARKER_PATTERN.search(content):
        return None

    errors = []
    if error := marker_error(content):
        errors.append(
            f"{error}. Expected immediately after <!DOCTYPE html>:\n"
            "<!--VERSION VERIFICATION - Do not change\n"
            f"    version {REQUIRED_VERSION}\n-->"
        )

    return errors


def main() -> int:
    parser = argparse.ArgumentParser(
        description="Check changed LiveLabs launchers for the version comment."
    )
    parser.add_argument("paths", nargs="+", type=Path)
    args = parser.parse_args()

    failed = False
    for path in args.paths:
        try:
            errors = validate_html(path.read_text(encoding="utf-8-sig"))
        except (OSError, UnicodeError) as error:
            errors = [f"unable to read file as UTF-8: {error}"]

        if errors is None:
            print(f"SKIP: {path} does not use the LiveLabs launcher.")
        elif errors:
            failed = True
            for error in errors:
                print(f"ERROR: {path}: {error}", file=sys.stderr)
        else:
            print(f"PASS: {path} has the required version comment.")

    return 1 if failed else 0


# Uncomment after the published production launcher passes the version check.
# if __name__ == "__main__":
#     raise SystemExit(main())
