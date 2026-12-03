# Step 2: process (offline). Words after a command go to vahtija-process.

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

# Agenda items (§) of meetings with newly extracted text; --all for every meeting
split *args:
    {{ PROCESS }} split "$@"

# Record the size of stored files that have none yet (for the About page's charts)
sizes:
    {{ PROCESS }} sizes

# Re-run the vote keyword filter over all agenda items
filter:
    {{ PROCESS }} filter
