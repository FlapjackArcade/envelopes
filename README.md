# Envelopes ✉️

A fun, animated envelope budget app for my phone, inspired by the cash envelope system my mom used: every payday, split the money into named envelopes (groceries, rent, gas…), then spend only from what's in each envelope.

## Private by design

- Every number lives only on the phone, in the browser's own storage. Nothing is sent anywhere, and there are no accounts or bank links.
- The bank balance is typed in by hand or read from a bank activity file on the phone itself. The file is never uploaded, and account, card and routing numbers are never kept.
- This repository is public, but it only holds the app's code. Nobody who reads it can see anyone's envelopes.
- A 4-digit passcode keeps other people's eyes off the app. The main screen offers it until it's on, and it sits at the top of More. It is a lock screen, not encryption, and Face ID isn't available to web apps.
- Backup files (More > Save a backup file) hold your envelopes, bank balance and imported bank activity in plain text, so keep them somewhere private.

## What it does

- **Payday:** type what came in and the app fills each envelope to its plan, top to bottom, or splits it evenly. Anything left goes to loose cash. Then the cash flies into the envelopes.
- **Tap an envelope:** type an amount, then Spend or Add, all on one screen. Add uses loose cash first.
- **Hold an envelope:** money pours in, faster the longer you hold. Let go to stop, and Undo is one tap away.
- **Drag loose cash:** drag the loose cash pile onto an envelope, then pick how much (it suggests what the envelope needs to reach its plan).
- **Favorites:** the envelopes used most in the last 45 days sit on top, each with a one-tap + button ($5, $10, $20 or $50, set in More).
- **Quick add:** type an amount, tap an envelope. Turn on More > When I open the app > Show Quick add to land there every time. On Android and desktop, a long press on the app icon also offers Quick add (iPhone doesn't support icon shortcuts for web apps).
- **Bank balance:** type your checking balance, or bring in your bank's activity download (Quicken .qfx includes the balance, .csv has activity only). Envelopes and loose cash can't go over what the bank has, and spending logged in the app lowers the balance until the next update.
- **Charges to sort:** after a bank file comes in, each new charge waits for a tap on the envelope it came out of, and each deposit can become a payday or loose cash. If you already logged a matching spend by hand, it offers to match them so nothing counts twice. Undo puts an entry back in the pile.
- **Amounts:** every dollar amount opens a big keypad, and holding + or − keeps counting.
- **Spend:** Coins drop out and the balance counts down. If an envelope is short, it offers to cover the gap from another envelope, just like grabbing cash from another envelope.
- **Add and Move:** put loose cash or new money into an envelope, or move money between envelopes.
- **History:** what came in and what was spent since the last payday, with an Undo on every entry.
- **More:** name, paydays, envelope order, passcode, sounds, calm animations, backup and restore.

## Hosting

GitHub Pages, from the `main` branch, root folder. It works offline once it's opened, and it updates itself: every release bumps `VERSION` in `sw.js` and `app.js`, and the phone switches to the new version the next time the app is opened.

## Install on iPhone

Open the site in Safari, tap Share, then **Add to Home Screen**. Use that icon from then on: Safari and the Home Screen app keep separate storage on iPhone.
