# Envelopes tests (1.14.0 with Payday Rules switched off)

Needs Node 22 with jsdom 24 and fake-indexeddb 6 installed next to the tests (or NODE_PATH pointing at them). Run with TZ=America/Denver (any fixed zone; dates in the tests assume one with no December clock change). Fictional data only.

- `node tests/payday-rules-test.js .` - rules off by default, integer cents, the owner's Dec 19 choices, Undo, Movies, upgrade, backups (53).
- `node tests/payday-status-test.js . ../morning-prep` - 1.12 Morning Prep status against Morning Prep's own reader (`dist/signals.js`) and its contract sample, Copy, Save, the unchanged backup (49). Needs a Morning Prep checkout.
- `node tests/hours-check-test.js . [older folder] [Morning Prep 0.5 app folder]` - 1.13 paycheck hours check: whole hundredths and cents, never blocks payday, remembered rate, usual take-home, Undo, backups; with the optional folders, the older version opens 1.13 data and Morning Prep's backup reader still reads the backup (41; set VER for another version).
- `node tests/receipt-test.js . [older folder] [Morning Prep 0.5 app folder]` - 1.14 Close the Loop: Basket receipts (contract A) replace the estimate once, preview, Undo, I already logged it, shops with no estimate, loose cash below zero, refused files, backups and older versions (43).
- `node tests/split-test.js .` - r2 Payday Rules checks with rules switched on in the test's own copy (56).
- `VER=1.14.0 node tests/older/testN.js .` (N = 1 to 8) - the older Envelopes tests, rules off (258 in all).
- `VER=1.14.0 node tests/older/swtest.js sw.js` and `node tests/older/sndtest.js .` - offline cache and sounds.
- `node tests/older/rollback-check.js <app folder>` - opens data saved by this build in that build (use live 1.10 to check rollback).

Payday Rules are off unless a test sets `window.__envelopesFeatures = {payRules:true}` before app.js runs.
