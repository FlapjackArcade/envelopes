# Envelopes ✉️

A fun, animated envelope budget app for my phone, inspired by the cash envelope system my mom used: every payday, split the money into named envelopes (groceries, rent, gas…), then spend only from what's in each envelope.

## Private by design

- Every number lives only on the phone, in the browser's own storage. Nothing is sent anywhere, and there are no accounts or bank links.
- This repository is public, but it only holds the app's code. Nobody who reads it can see anyone's envelopes.
- An optional 4-digit passcode keeps other people's eyes off the app. It is a lock screen, not encryption.
- Backup files (More > Save a backup file) hold your envelopes in plain text, so keep them somewhere private.

## What it does

- **Payday:** type what came in and the app fills each envelope to its plan, top to bottom, or splits it evenly. Anything left goes to loose cash. Then the cash flies into the envelopes.
- **Tap an envelope:** type an amount, then Spend or Add, all on one screen. Add uses loose cash first.
- **Hold an envelope:** money pours in, faster the longer you hold. Let go to stop, and Undo is one tap away.
- **Drag loose cash:** drag the loose cash pile onto an envelope, then pick how much (it suggests what the envelope needs to reach its plan).
- **Amounts:** every dollar amount opens a big keypad, and holding + or − keeps counting.
- **Spend:** Coins drop out and the balance counts down. If an envelope is short, it offers to cover the gap from another envelope, just like grabbing cash from another envelope.
- **Add and Move:** put loose cash or new money into an envelope, or move money between envelopes.
- **History:** what came in and what was spent since the last payday, with an Undo on every entry.
- **More:** name, paydays, envelope order, passcode, sounds, calm animations, backup and restore.

## Hosting

GitHub Pages, from the `main` branch, root folder. It works offline once it's opened, and it updates itself: every release bumps `VERSION` in `sw.js` and `app.js`, and the phone switches to the new version the next time the app is opened.

## Install on iPhone

Open the site in Safari, tap Share, then **Add to Home Screen**. Use that icon from then on: Safari and the Home Screen app keep separate storage on iPhone.
