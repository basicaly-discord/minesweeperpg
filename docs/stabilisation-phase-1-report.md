# BVForge Stabilisation Phase 1 - report

Branch `stabilisation-phase-1`, based on `a83cc06`. (Integrated with the rehaul on `integration/rehaul-plus-phase1`: after integration the static checks number 61 and the automated tests 27, all passing; the figures below describe Phase 1 on its own.) Backend and tests only. No frontend file changed, no data touched, nothing pushed.

## 1. Files modified

| File | Change |
|---|---|
| `server.js` | All fixes below |
| `package.json` | `npm test` now runs the static checks and the new automated tests (`test:unit` script added). No dependency added |
| `README.md` | Documented `TRUST_PROXY`, the new `TRUST_PROXY_HOPS`, the tests, and corrected the multi-instance sentence (see risks) |
| `test/helpers.js`, `test/unit.test.js`, `test/integration.test.js` | New: 26 tests |
| `docs/frontend-bugs-phase1.md` | New: the separate frontend bug list you asked for |
| `docs/stabilisation-phase-1-report.md` | This report |
| `.gitignore` | New: `node_modules/`, `data.json` |

## 2. Bugs fixed

| # | Bug | How it was confirmed | Fix |
|---|-----|----------------------|-----|
| 1 | Every player's `ipFingerprint` was sent to clients inside the `me` payload | Read the code; the test scans every message a client receives | Stripped in `profile()` |
| 2 | Today's daily board could be read before playing: any player could open another player's replay of it (`game_get`), and the daily leaderboard linked to it | Integration test fails on the original | `dailyReplayLocked()`: a replay of today's daily is hidden from everyone except its owner until the viewer has finished their own try. The leaderboard now links only to a replay from today's board |
| 3 | `bonusGems` ReferenceError when a dungeon floor goal was met | Unit test throws `ReferenceError` on the original | Variable declared, the gem is awarded, and the message is accurate |
| 4 | **`GET //` (and similar malformed URLs) crashed the whole server** by throwing inside the request handler. Anyone could take the site down with one request | Raw-socket test: the process dies on the original | Handler wrapped, answers 400; file-stream errors handled |
| 5 | Login lockout hit shared networks: every auth message, including normal logins and session resumes, counted toward 30 per 10 minutes per address | Test: the 30th normal login on one address is refused on the original | Only failures count: 60 per address and 10 per account+address per 10 minutes; successful logins reset the account counter. New cap of 10 registration attempts per address |
| 6 | Prototype-key lookups: `db.users[msg.id]` with `"__proto__"` returned `Object.prototype`. Admin actions on it would modify `Object.prototype`; friend and DM actions stored `undefined` | Unit test | `userById()` (own keys only) used for all five user lookups; `isMode()` for mode names; `equip` checks the kind with `hasOwn` |
| 7 | Reset look stored an invalid number font (`courier`) | Read the code | Handler now stores `sans`, the value new accounts get. Existing stored values untouched (see "needs approval") |
| 8 | A bug inside any message handler vanished silently (and counted toward closing the socket) | Found while testing | Logged (parse errors still silent) |

## 3. Security improvements

- **Auth:** constant-time comparison for session tokens and passwords; unknown names still cost one hash, so timing does not reveal which accounts exist; token length capped; failures counted per address and per account, not per message.
- **Admin:** one central gate rejects every `admin_*` message from a non-admin (on top of the per-handler checks). `admin_claim` is now constant-time and locks a player out for 10 minutes after 5 wrong secrets (the lock is written to the mod log, the secret never is). Admins can only act on admins ranked below them (configured `ADMIN_USERS` > claimed admins > players), and nobody can ban or mute themselves.
- **Password change and account delete:** 5 wrong password attempts per 10 minutes.
- **WebSocket:** binary frames rejected; `t` longer than 40 characters is invalid; unauthenticated sockets are closed after 5 minutes; failed handler calls are logged.
- **Proxy:** optional `TRUST_PROXY_HOPS`. The old behaviour trusts the first `X-Forwarded-For` entry, which a visitor can forge when the proxy appends rather than overwrites. Default unchanged.
- **Logs:** the Redis token is stripped from every error message written to the log.

## 4. Reliability

- **Failed writes are never dropped.** The old code re-queued users, clubs and replays after a failure but only retried on the 15 s timer. Now a failed save retries with a growing delay (2 s up to 30 s) and logs how many records are waiting.
- **Public replays** that fail to reach Redis are kept in a queue (up to 200) and retried; before, the failure was a log line and the public replay link was lost.
- **Shutdown:** the old handler could exit with code 0 even when the final save had failed. Now it tries up to 5 times, exits 1 and logs the count if records remain, and has a 15 s hard stop. `uncaughtException` triggers the same save-then-exit; unhandled promise rejections are logged.
- **Registration race:** checked and found safe inside one process. The duplicate-name check and the insert run in the same tick with no `await` between them. A test fires two simultaneous sign-ups and expects exactly one account. Across two server processes a race is still possible (see risks).
- Redis key names and stored formats are unchanged.

## 5. Tests added (26) and results

`npm test` = 66 existing static checks + 26 new tests. **All 92 pass.**

| Area | Tests |
|---|---|
| Registration, login | validation, duplicate names in any case, 2-per-network rule, simultaneous same-name sign-up, wrong password |
| Session restoration | resume, forged/truncated tokens, log in elsewhere replaces the old session, log-out-everywhere, session survives a server restart |
| Shared network | 35 normal logins from one address succeed; 10 wrong passwords lock only that account on that address |
| Profile privacy | private profile (friends only), hidden stats and country, no `ipFingerprint`/credential fields in any payload |
| Daily board | same board all day, 16x16 with 40 mines, safe first square, correct numbers, depends on the secret; replay locked until your own try is over, unlocked after, owner always allowed, old days unaffected |
| Replay access | `replay_get` returns only your own replays |
| Dungeon floor completion | every room x every goal type x 30 floors, no errors, notes never print `undefined` |
| Currency rewards | win-popup gains equal the balance change (dungeon and solo); assisted runs pay about half |
| Admin permissions | players get nothing from any admin message; claim lockout; rank rules; self-ban blocked; actions are logged |
| WebSocket validation | junk and prototype-key messages ignored, invalid JSON/binary/non-object closes the socket, 300 KB frame closed, flood closed, unauthenticated sockets get nothing, server survives |
| HTTP | malformed URLs do not crash the server |
| Persistence | failed file write is retried and nothing is lost; failed Redis replay write is queued; clean exit code 0 after SIGTERM with data on disk; old-format account loads and keeps its data |

**Regression check:** I ran the same tests against the original `server.js`. 11 of 13 unit tests and 4 of 4 selected integration tests fail there (dungeon crash, fingerprint leak, daily leak, shared-network lockout at login 30, server killed by `GET //`). The two unit tests of behaviour that was already correct (solo rewards, daily board) pass on both, which is the compatibility check.

## 6. Needs your approval

1. Accounts that pressed "Reset look" before the fix still store `numFont: "courier"` (not an offered font). I did not rewrite stored data.
2. Frontend fixes (`docs/frontend-bugs-phase1.md`).
3. Setting `TRUST_PROXY_HOPS` on Render once you confirm how many proxies sit in front (I could not see the deployment).

## 7. Risks and compatibility

- **Admin rank rules change behaviour.** If `ADMIN_USERS` is empty and admins only exist through `ADMIN_SECRET`, they are all the same rank and can no longer ban or mute each other (they can still moderate players). Configured admins can moderate everyone.
- **Login limits are different, not simply stricter.** Normal use is no longer limited; guessing is limited per account and address. A deliberate attacker can still lock a victim's account from that attacker's own address only, not from the victim's.
- **Idle login screens:** a socket that never logs in is closed after 5 minutes. The page reconnects by itself (it treats this close like any other), but I only read that code; I did not test it in a browser.
- **No browser test was run in this phase.** Server behaviour was tested over real WebSockets; the frontend was not touched or exercised.
- **Not tested against your real Upstash:** Redis failure paths were tested against an unreachable address, not a real outage.

## 8. Remaining problems (not fixed, by your rules)

- State lives in one process. Do **not** run two instances: each keeps its own copy of every account and would overwrite the other's saves. The README previously suggested otherwise; I corrected it.
- One session per account: logging in elsewhere ends the first session. Tokens never expire and are kept in the browser's `localStorage`.
- `crypto.scryptSync` blocks the server for the duration of each hash. Failure limits reduce the exposure; making it asynchronous needs care around the registration race and is better done in the restructuring phase.
- No Content-Security-Policy; the page relies on `esc()` for every user value. I did not audit the whole frontend for XSS.
- A custom avatar (up to 120 KB) is copied into every chat line sent to everyone; at the chat rate limit that is a bandwidth and memory multiplier.
- Anyone logged in can open any non-daily replay by id (a feature, but there is no ownership model).
- The password minimum is 6 at sign-up and 8 when changing it.
- When no Redis token is set (local development), the daily board is generated with a fixed key and is predictable from the source.
- Heavy requests (`board`, `online`) share only the general message rate limit.
- Redis writes are not transactional across keys, and a crash can still lose up to the unsaved batch (about 15 s of play).
- No anti-cheat beyond keeping the board secret on the server.
