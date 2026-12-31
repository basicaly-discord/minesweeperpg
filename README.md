# BVForge Tracker (macOS)
A separate, offline Minesweeper run tracker. It is not part of the website.

**Install:** open `BVForge-Tracker.dmg`, drag the app to Applications. It is not signed with an Apple
developer ID, so the first time, open it, then go to System Settings → Privacy & Security → Open Anyway.
Needs macOS 13 or newer.

**Data:** stored in `~/Library/Application Support/BVForgeTracker/runs.json`.
Import accepts the website's Run History "Export JSON" file and this app's own JSON.

**Build:** `./build.sh`
