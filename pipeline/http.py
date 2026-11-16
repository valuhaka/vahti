"""Polite HTTP client shared by all adapters.

Rules from vahti-stack.md, section 3:
- respect robots.txt,
- at most 1 request per second per host,
- identify the bot with a contact address in the User-Agent.
"""

from __future__ import annotations

import logging
import time
import urllib.robotparser
from urllib.parse import urlsplit

import httpx

log = logging.getLogger(__name__)

USER_AGENT_TEMPLATE = "VahtiBot/0.1 (+mailto:{contact})"


class RobotsDisallowed(Exception):
    pass


class PoliteClient:
    def __init__(
        self,
        contact: str,
        *,
        min_interval: float = 1.0,
        timeout: float = 60.0,
        max_retries: int = 4,
        transport: httpx.BaseTransport | None = None,
        sleep=time.sleep,
        clock=time.monotonic,
    ) -> None:
        if not contact or "@" not in contact:
            raise ValueError(
                "A contact email is required for the User-Agent "
                "(set VAHTI_CONTACT or pass --contact)."
            )
        self.user_agent = USER_AGENT_TEMPLATE.format(contact=contact)
        self.min_interval = min_interval
        self.max_retries = max_retries
        self._sleep = sleep
        self._clock = clock
        self._last_request: dict[str, float] = {}
        self._robots: dict[str, urllib.robotparser.RobotFileParser] = {}
        self._client = httpx.Client(
            headers={"User-Agent": self.user_agent},
            timeout=timeout,
            follow_redirects=True,
            transport=transport,
        )

    def close(self) -> None:
        self._client.close()

    def __enter__(self) -> "PoliteClient":
        return self

    def __exit__(self, *exc) -> None:
        self.close()

    # -- internals ---------------------------------------------------------

    def _throttle(self, host: str) -> None:
        last = self._last_request.get(host)
        if last is not None:
            wait = self.min_interval - (self._clock() - last)
            if wait > 0:
                self._sleep(wait)
        self._last_request[host] = self._clock()

    def _raw_get(self, url: str) -> httpx.Response:
        host = urlsplit(url).netloc
        attempt = 0
        while True:
            self._throttle(host)
            try:
                resp = self._client.get(url)
            except httpx.TransportError as exc:
                if attempt >= self.max_retries:
                    raise
                log.warning("GET %s failed (%s), retrying", url, exc)
            else:
                if resp.status_code not in (429, 500, 502, 503, 504):
                    return resp
                if attempt >= self.max_retries:
                    return resp
                log.warning("GET %s -> %s, retrying", url, resp.status_code)
            attempt += 1
            self._sleep(min(60.0, 2.0**attempt))

    def _robots_for(self, url: str) -> urllib.robotparser.RobotFileParser:
        parts = urlsplit(url)
        origin = f"{parts.scheme}://{parts.netloc}"
        rp = self._robots.get(origin)
        if rp is None:
            rp = urllib.robotparser.RobotFileParser()
            resp = self._raw_get(origin + "/robots.txt")
            if resp.status_code >= 400:
                rp.parse([])  # no robots.txt: everything allowed
            else:
                rp.parse(resp.text.splitlines())
            self._robots[origin] = rp
        return rp

    # -- public ------------------------------------------------------------

    def get(self, url: str) -> httpx.Response:
        if not self._robots_for(url).can_fetch(self.user_agent, url):
            raise RobotsDisallowed(url)
        resp = self._raw_get(url)
        resp.raise_for_status()
        return resp
