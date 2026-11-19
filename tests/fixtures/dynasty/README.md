Hand-written fixtures that mirror luhva-d10julk.oncloudos.com (Länsi-Uudenmaan
hyvinvointialue, Dynasty 10) as described in November 2026: URL patterns,
link texts, table layout and headings. They are not saved copies of the live
pages, because the build environment could not reach the site; the item text
is shortened and the attachment titles are made up. Replace them with real
saved pages after the first live run if the parser needs work.

`meeting_2025458.html` is saved as ISO-8859-1 with a matching `<meta>`
charset, to test that the adapter and the text extractor decode it.
`robots.txt` is a stand-in that allows everything.

`meeting_handlers.html` mirrors a body list (`?page=meeting_handlers`) with
the row names seen on kpshp-hva.oncloudos.com (Keski-Pohjanmaa) in November
2026, plus a plain "Aluevaltuusto" row; the ids other than 9314 and 9611 are
made up. It tests looking a body up by name when its id is not configured.
