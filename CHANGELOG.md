# Changelog

## 2.2.1
- Restored the backend fixes lost in the 2.2.0 rollback: server crash on `GET //`, network fingerprint sent to clients, daily board readable before playing, shared-network login lockout, dungeon goal crash, admin and WebSocket hardening, save retries.
- A failure while recording a finished game no longer leaves the board frozen.
- Popup notices no longer block clicks on the board.
- Touch: holding an open number no longer swallows the chord.
