# Envelopes ✉️

A fun, animated envelope budget app for my phone, inspired by the cash envelope system my mom used: every payday, split the money into named envelopes (groceries, rent, gas…), then spend only from what's in each envelope.

## Private by design

- Every number lives only on the phone, in the browser's own storage. There's no server and no account with this app.
- The bank balance is typed in by hand, read from a bank activity file on the phone itself, or fetched live through SimpleFIN (optional). A file is never uploaded, and account, card and routing numbers are never kept.
- Live bank (optional): the phone asks [SimpleFIN Bridge](https://beta-bridge.simplefin.org) for the balance and posted charges directly, with no server in between. SimpleFIN holds the bank login; this app only keeps SimpleFIN's access key, in its own spot on the phone, left out of backups. The free demo button uses SimpleFIN's pretend bank to check that the phone can connect before paying for SimpleFIN.
- This repository is public, but it only holds the app's code. Nobody who reads it can see anyone's envelopes.
- A 4-digit passcode keeps other people's eyes off the app. The main screen offers it until it's on, and it sits at the top of More. It is a lock screen, not encryption, and Face ID isn't available to web apps.
- Backup files (More > Save a backup file) hold your envelopes, bank balance and imported bank activity in plain text, so keep them somewhere private.

## What it does

- **Payday:** type what came in and the app fills each envelope to its plan, top to bottom, or splits it evenly. Anything left goes to loose cash. Then the cash flies into the envelopes.
- **Tap an envelope:** type an amount, then Spend or Add, all on one screen. Add uses loose cash first.
- **Swipe an envelope:** swipe right to add money or left to spend, straight to the keypad.
- **Hold an envelope:** money pours in, faster the longer you hold. Let go to stop, and Undo is one tap away.
- **Drag loose cash:** drag the loose cash pile onto an envelope, then pick how much (it suggests what the envelope needs to reach its plan).
- **Favorites:** the envelopes used most in the last 45 days sit on top, each with a one-tap + button ($5, $10, $20 or $50, set in More).
- **Quick add:** type an amount, tap an envelope. Turn on More > When I open the app > Show Quick add to land there every time. On Android and desktop, a long press on the app icon also offers Quick add (iPhone doesn't support icon shortcuts for web apps).
- **Bank balance:** type your checking balance, or bring in your bank's activity download (Quicken .qfx includes the balance, .csv has activity only). Envelopes and loose cash can't go over what the bank has, and spending logged in the app lowers the balance until the next update.
- **Live from your bank:** connect SimpleFIN with a setup token and the balance and posted charges update when the app opens, every few hours (SimpleFIN itself refreshes about once a day). Pick which account feeds the envelopes if there's more than one.
- **Fresh start:** More > Fresh start keeps your envelopes, empties them, clears history, and puts your bank balance in loose cash, so a messy first week lines up with the bank. A setup guide on the main screen walks through it.
- **Bills:** any envelope can be a monthly bill with an amount and due day. Your bills shows common bills (rent, phone, insurance and more): tap one, type the amount, pick the due day. It also spots charges that come back monthly, every 2 weeks or weekly in your bank activity (90 days through SimpleFIN), cleans up the bank's names, merges near-duplicate amounts and leaves out one-offs, gas and groceries. Rename a suggestion or mark it Not a bill and it's remembered.
- **Payday plan:** set your next payday in More > Paydays. Bills and payday plan shows what's due before then and covers it from loose cash in one tap. On payday, Fill to plan pays bills first, soonest due first, and splits big bills like rent across the paychecks before they're due.
- **Look:** tap or pull down the small tab at the top of the screen for a shelf with day and night (auto follows your phone; hold to go back to auto), themes (Classic green, Kraft paper, Night ledger, Fresh mint, each with a night version), Simple mode (flat colors, no shadows, bigger text), layout (Cards, or a File box where envelopes stand like tabbed folders so about twice as many fit; tap one to pull it up) and sound. Money going into an envelope sparkles and clinks, a covered bill gets a bigger burst, and buttons press in and spring back. Sounds are low, soft and warm, made to stay pleasant when you hear them all day.
- **Receipts to sort:** after a bank file or live update comes in, each new charge shows up as a paper receipt on a pile. Flick or drag it into the envelope it came out of, or tap the envelope, and each deposit can become a payday or loose cash. If you already logged a matching spend by hand, it offers to match them so nothing counts twice. Undo puts an entry back in the pile.
- **Basket receipts (Close the Loop):** after shopping, Basket can copy a small receipt (what you paid, the day, how many lines). Check a purchase > Add a receipt from Basket shows a preview: the estimate it replaces, what you paid and where it comes from (the grocery envelope first, then loose cash). Record it and the estimate stops counting, the shop is logged as one spend, and Undo puts everything back. The same receipt can't count twice, and I already logged it closes the estimate without moving money.
- **Hours check (optional):** on the Payday screen, a Paycheck can open Check the hours on this check. Type the hours (and overtime, counted at time and a half) and the hourly rate, and optionally the before-taxes pay from the stub. It shows hours × rate, what came in and the share you kept, and points out a stub that doesn't match or a check that kept much less than usual. It never blocks payday, and the rate and usual hours are remembered.
- **Amounts:** every dollar amount opens a big keypad, and holding + or − keeps counting.
- **Spend:** Coins drop out and the balance counts down. If an envelope is short, it offers to cover the gap from another envelope, just like grabbing cash from another envelope.
- **Add and Move:** put loose cash or new money into an envelope, or move money between envelopes.
- **History:** a lined ledger page for each pay period, written in by hand, with a payday stamp at the top and what came in, what was spent and where it went at the bottom. Turn the page (swipe or the arrows) to see earlier pay periods. Tap any entry to undo it.
- **More:** name, paydays, envelope order, passcode, sounds, calm animations, backup and restore.
- **Morning Prep status:** More > Morning Prep status copies or saves one word for Morning Prep: whether a purchase waiting for payday is still waiting, ready to review, or there's nothing waiting. It carries no balances, amounts, envelope names, notes or passcode (`envelopes.payday-status` v1 in Morning Prep's contracts).

## Hosting

GitHub Pages, from the `main` branch, root folder. It works offline once it's opened, and it updates itself: every release bumps `VERSION` in `sw.js` and `app.js`, and the phone switches to the new version the next time the app is opened.

## Install on iPhone

Open the site in Safari, tap Share, then **Add to Home Screen**. Use that icon from then on: Safari and the Home Screen app keep separate storage on iPhone.
