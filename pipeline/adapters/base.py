"""Shared types for platform adapters.

Every publication platform gets one adapter implementing
``list_meetings(org)`` and ``fetch_documents(meeting)`` (see vahti-stack.md,
section 3). Adding a body on a known platform is a config row, not code.
"""

from __future__ import annotations

import datetime as dt
from collections.abc import Iterator
from dataclasses import dataclass, field
from typing import Protocol


@dataclass(frozen=True)
class Source:
    """One body to collect, as configured in config/sources.yaml."""

    org: str  # short slug, used in raw store paths, e.g. "pirha"
    org_name_fi: str
    org_kind: str  # 'municipality' | 'county'
    platform: str  # 'cloudnc' | 'tweb'
    base_url: str  # e.g. "https://pirha.cloudnc.fi"
    body_name_fi: str
    body_kind: str  # 'council' | 'board' | 'committee'
    body_path: str  # platform-specific locator for the body
    since: dt.date | None = None  # earliest meeting to collect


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
