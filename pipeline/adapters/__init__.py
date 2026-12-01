from .ahjo import AhjoAdapter
from .base import Adapter, DocumentRef, FetchedDocument, Meeting, Source
from .cloudnc import CloudNCAdapter
from .dynasty import DynastyAdapter
from .tweb import TwebAdapter

# Document platforms: list meetings, download their files (step 1), then
# extract text, split and filter (step 2). Structured sources that need no
# documents, such as Eduskunta, are in pipeline.backfill.IMPORTERS.
ADAPTERS = {
    "ahjo": AhjoAdapter,
    "cloudnc": CloudNCAdapter,
    "dynasty": DynastyAdapter,
    "tweb": TwebAdapter,
}

__all__ = [
    "ADAPTERS",
    "AhjoAdapter",
    "Adapter",
    "CloudNCAdapter",
    "DocumentRef",
    "DynastyAdapter",
    "FetchedDocument",
    "Meeting",
    "Source",
    "TwebAdapter",
]
