from .base import Adapter, DocumentRef, FetchedDocument, Meeting, Source
from .cloudnc import CloudNCAdapter

ADAPTERS = {"cloudnc": CloudNCAdapter}

__all__ = [
    "ADAPTERS",
    "Adapter",
    "CloudNCAdapter",
    "DocumentRef",
    "FetchedDocument",
    "Meeting",
    "Source",
]
