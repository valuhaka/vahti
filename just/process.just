# Step 2: process (offline). Words after a command go to vahti-process.

set working-directory := ".."
set positional-arguments
set shell := ["bash", "-euo", "pipefail", "-c"]

import "common.just"

# Extract text, split into § items, flag possible votes
[default]
all *args:
    {{ PROCESS }} all "$@"

# Text from new documents only; --redo error retries failures
text *args:
    {{ PROCESS }} extract "$@"

# Retry scanned PDFs with local Tesseract (needs tesseract + fin/swe)
ocr *args:
    {{ PROCESS }} extract --ocr --redo needs_ocr "$@"

# Rebuild agenda items (§) from extracted text
split:
    {{ PROCESS }} split

# Re-run the vote keyword filter over all agenda items
filter:
    {{ PROCESS }} filter
