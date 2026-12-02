"""Terminal output shared by the pipeline commands.

``setup_logging`` gives every command the same short log lines: the time,
then the message, with warnings and errors marked so they stand out in a
long run. ``Progress`` prints how far a long loop has got, so a step that
runs for hours still says what it is doing.
"""

from __future__ import annotations

import logging
import sys
import time
from typing import TextIO

_MARKS = {logging.WARNING: "! ", logging.ERROR: "!! ", logging.CRITICAL: "!! "}


class _Formatter(logging.Formatter):
    def __init__(self, verbose: bool) -> None:
        super().__init__(datefmt="%H:%M:%S")
        self.verbose = verbose

    def format(self, record: logging.LogRecord) -> str:
        mark = _MARKS.get(record.levelno, "")
        where = f"{record.name}: " if self.verbose else ""
        line = f"{self.formatTime(record, self.datefmt)}  {mark}{where}{record.getMessage()}"
        # A traceback only with -v, or for an error nobody expected
        # (logged with log.exception and not marked as known).
        if record.exc_info and (self.verbose or not getattr(record, "brief", False)):
            line += "\n" + self.formatException(record.exc_info)
        return line


class _Handler(logging.StreamHandler):
    """Clears a progress line drawn in place before a log line, and draws it again after."""

    def emit(self, record: logging.LogRecord) -> None:
        bar = Progress.active
        redraw = bar is not None and bar.tty and bar.shown
        if redraw:
            bar.stream.write("\r\033[K")
        super().emit(record)
        if redraw:
            bar._write()


def setup_logging(verbose: bool = False) -> None:
    handler = _Handler()
    handler.setFormatter(_Formatter(verbose))
    root = logging.getLogger()
    # Replaces only an earlier call's handler, so pytest's caplog keeps its own.
    root.handlers[:] = [h for h in root.handlers if not isinstance(h, _Handler)] + [handler]
    root.setLevel(logging.DEBUG if verbose else logging.INFO)
    logging.getLogger("httpx").setLevel(logging.WARNING)
    logging.getLogger("httpcore").setLevel(logging.WARNING)


def _duration(seconds: float) -> str:
    seconds = int(seconds)
    if seconds < 60:
        return f"{seconds} s"
    if seconds < 3600:
        return f"{seconds // 60} min {seconds % 60:02d} s"
    return f"{seconds // 3600} h {seconds % 3600 // 60:02d} min"


class Progress:
    """``extract: 1200 of 5400 documents (22%), 3.1 a second, about 23 min left``.

    On a terminal the line is rewritten in place a few times a second at
    most; into a file or a pipe a new line is written every ``every``
    seconds, so a log stays short. ``done`` ends the line.
    """

    active: Progress | None = None  # the one being drawn, for _Handler

    def __init__(
        self,
        label: str,
        total: int,
        unit: str = "",
        *,
        every: float = 30.0,
        stream: TextIO | None = None,
        clock=time.monotonic,
    ) -> None:
        self.label = label
        self.total = total
        self.unit = f" {unit}" if unit else ""
        self.stream = stream or sys.stderr
        self.tty = self.stream.isatty()
        self.every = 0.25 if self.tty else every
        self.clock = clock
        self.started = clock()
        self.last = self.started
        self.count = 0
        self.shown = False
        Progress.active = self

    def line(self) -> str:
        elapsed = self.clock() - self.started
        text = f"{self.label}: {self.count} of {self.total}{self.unit}"
        if self.total:
            text += f" ({100 * self.count // self.total}%)"
        if self.count and elapsed > 1:
            rate = self.count / elapsed
            text += f", {rate:.1f} a second" if rate >= 1 else f", {60 * rate:.1f} a minute"
            left = (self.total - self.count) / rate
            if self.count < self.total:
                text += f", about {_duration(left)} left"
        return text

    def step(self, n: int = 1) -> None:
        self.count += n
        now = self.clock()
        if now - self.last < self.every:
            return
        self.last = now
        self._write()

    def _write(self) -> None:
        if self.tty:
            self.stream.write("\r\033[K" + self.line())
        else:
            self.stream.write(self.line() + "\n")
        self.stream.flush()
        self.shown = True

    def done(self) -> None:
        """Clear the in-place line, so the caller's summary takes its place."""
        if Progress.active is self:
            Progress.active = None
        if self.tty and self.shown:
            self.stream.write("\r\033[K")
            self.stream.flush()

    def __enter__(self) -> Progress:
        return self

    def __exit__(self, *exc) -> None:
        self.done()
