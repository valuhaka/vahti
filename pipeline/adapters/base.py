"""Shared types for platform adapters.

Every publication platform gets one adapter implementing
``list_meetings(org)`` and ``fetch_documents(meeting)`` (see vahti-stack.md,
section 3). Adding a body on a known platform is a config row, not code.
"""

from __future__ import annotations

import datetime as dt
import re
from collections.abc import Iterator
from dataclasses import dataclass, field
from typing import Protocol

_META_CHARSET = re.compile(rb"""<meta[^>]+charset\s*=\s*["']?([A-Za-z0-9_-]+)""", re.IGNORECASE)


def decode_html(content: bytes, declared: str | None = None) -> str:
    """Decode an HTML page whatever its charset.

    CloudNC serves UTF-8; older Dynasty sites may serve ISO-8859-1 or
    windows-1252. Order: BOM, the HTTP header's charset, a <meta> charset,
    strict UTF-8, then windows-1252 (which never fails on Finnish text).
    """
    if content.startswith(b"\xef\xbb\xbf"):
        return content[3:].decode("utf-8", errors="replace")
    candidates = [declared] if declared else []
    m = _META_CHARSET.search(content[:4096])
    if m:
        candidates.append(m.group(1).decode("ascii"))
    for enc in candidates:
        try:
            return content.decode(enc)
        except (LookupError, UnicodeDecodeError):
            continue
    try:
        return content.decode("utf-8")
    except UnicodeDecodeError:
        return content.decode("cp1252", errors="replace")


@dataclass(frozen=True)
class Source:
    """One body to collect, as configured in config/sources.yaml."""

    org: str  # short slug, used in raw store paths, e.g. "pirha"
    org_name_fi: str
    org_kind: str  # 'municipality' | 'county' | 'parliament'
    # 'cloudnc' | 'dynasty' (document adapters) | 'eduskunta' (structured import)
    platform: str
    base_url: str  # e.g. "https://pirha.cloudnc.fi"
    body_name_fi: str
    body_kind: str  # 'council' | 'board' | 'committee' | 'plenary'
    body_path: str = ""  # platform-specific locator for the body
    since: dt.date | None = None  # earliest meeting to collect
    org_name_sv: str | None = None
    body_name_sv: str | None = None


@dataclass(frozen=True)
class Meeting:
    source: Source
    held_on: dt.date
    source_url: str
    # 'minutes' | 'minutes_unchecked' | 'agenda'
    status: str
    title: str = ""


@dataclass(frozen=True)
class DocumentRef:
    """A document found on the platform, not yet downloaded."""

    # 'minutes' | 'agenda' | 'item' | 'attachment' | 'meeting_page'
    kind: str
    source_url: str
    title: str = ""
    section_no: str | None = None  # '§ 104' -> '104' for items


@dataclass
class FetchedDocument:
    ref: DocumentRef
    content: bytes
    content_type: str
    filename: str | None = None
    extra: dict = field(default_factory=dict)


class Adapter(Protocol):
    def list_meetings(self, source: Source) -> Iterator[Meeting]: ...

    def fetch_documents(self, meeting: Meeting) -> Iterator[FetchedDocument]: ...
