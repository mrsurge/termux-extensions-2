"""Demand-loaded terminal parser implementation; no shell or transport ownership."""
from __future__ import annotations

from typing import final

import pyte


@final
class CursorScreen(pyte.HistoryScreen):
    # Only live delivery arms this sink. Replaying a canonical log must
    # never send historical terminal queries back to the foreground job.
    reports: list[str] | None = None

    def report_device_status(self, mode: int, private: bool = False, **kwargs: object) -> None:
        if mode != 6 or self.reports is None:
            return
        row = self.cursor.y + 1
        if pyte.modes.DECOM in self.mode and self.margins is not None:
            row -= self.margins.top
        prefix = "?" if private else ""
        column = min(self.columns, self.cursor.x + 1)
        self.reports.append(f"\x1b[{prefix}{row};{column}R")


@final
class TrackedByteStream(pyte.ByteStream):
    @property
    def parser_neutral(self) -> bool:
        return self._taking_plain_text is True

    def decoder_pending_bytes(self) -> bytes:
        state = self.utf8_decoder.getstate()
        return bytes(state[0])


def create_screen(columns: int, lines: int, history: int) -> tuple[pyte.HistoryScreen, TrackedByteStream]:
    screen = CursorScreen(columns, lines, history=history)
    return screen, TrackedByteStream(screen)
