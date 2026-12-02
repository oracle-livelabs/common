"""Identify LiveStack records without confusing WMS format type with content family."""

from __future__ import annotations

import re

_TITLE = re.compile(r"\blive\s*stacks?\b", re.IGNORECASE)
_FIELDS = {
    "livestack industry",
    "livestack content role",
    "livestack repository",
    "livestack repository path",
    "livestack github url",
}


def is_live_stack(record: dict) -> bool:
    """Return true for titled LiveStacks or records with explicit LiveStack metadata."""
    if _TITLE.search(str(record.get("title") or "")):
        return True
    for source in (record.get("details"), record.get("values")):
        if not isinstance(source, list):
            continue
        for pair in source:
            if not isinstance(pair, list) or len(pair) < 2:
                continue
            label = str(pair[0] or "").strip().casefold()
            if label in _FIELDS and str(pair[1] or "").strip():
                return True
    return False
