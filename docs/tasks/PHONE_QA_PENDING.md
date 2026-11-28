# Pending checks on the real phone

Running list of what has only been verified in emulated Chromium (Pixel 7
viewport, 320/412 px) and still needs a pass on the Android phone. Each task
appends its items when it finishes; T157 closes the list for UX phase 2.
Tick an item only with a capture in `docs/tasks/evidence/<task>/phone/`.

## Before starting

- Connect the phone, `adb devices` shows it; enable USB debugging if asked.
- `adb reverse tcp:15173 tcp:15173 && adb reverse tcp:18000 tcp:18000` so the
  phone reaches the dev stack as `localhost`.
- On the phone, **unregister the dev SW** and delete the
  `workbox-precache-v2-http://localhost:15173/` cache first (T149: it served a
  stale `index.html`).
- Fresh seed before the pass:
  `docker compose --env-file .env -f dev/docker-compose.yml exec backend python manage.py seed`.
- Driving the phone: raw CDP to the tab's `webSocketDebuggerUrl` (runner kept
  at `docs/tasks/evidence/T149/phone_run.mjs`); gestures with the CDP-touch
  script (memory: «Android touch QA»).
- Do each check in **Chrome** and in the **installed PWA** (standalone), and in
  light and dark. Text size Normal unless the item says otherwise.

## T150 — Button system and 44 px targets (branch `feat/ux-phase2-buttons`)

- [ ] **Targets by finger**: on Today, Inventory, a product and a routine, every
      icon button (row «Consume 1», row chevron, header icons, the «+») is
      easy to hit with a thumb and never triggers the neighbour.
- [ ] **Invisible tap areas (`.hit`)** respond around the visible control:
      - inventory filter chips (tap just above/below a chip, not on the search
        field);
      - search «×» clears without focusing the field by mistake;
      - password eye on login and in «Change password»;
      - toast «×», the pending badge in the header and its panel «×»;
      - the «?» next to dynamic intervals does not hit the «+» beside it;
      - regulatory chips on a product (each opens its own text);
      - ×s of the share and group-picker modals and the install sheet;
      - the quiet-hours switch label in Settings.
- [ ] **Pressed vs disabled**: press and hold a primary, secondary and danger
      button; the pressed state is darker/tinted and never looks like the
      offline-disabled state (switch to airplane mode to compare).
- [ ] **«← Back to …» links** (product, routine, routine form, product form,
      categories): accent colour, the whole row height reacts to a tap.
- [ ] **Inventory row weight**: the 44 px «Consume 1» squares — check they do
      not crowd the product name at 360–412 px (decide if too heavy).
- [ ] **Delete and share icons** read as active (full colour), not disabled.

## T151 — Bottom bar V2

- [ ] **Safe area**: with gesture navigation and with 3-button navigation, the
      bar sits above the system area, labels not covered; same in the
      installed PWA.
- [ ] **Translucency and blur**: scroll the inventory under the bar; inactive
      labels stay readable over rows and over the red/amber text; blur renders
      (Chrome Android supports `backdrop-filter`).
- [ ] **Four labels** visible at Normal and **Extra large** (Settings → Text
      size), none cut; the pill sits behind the active icon.
- [ ] **Dots**: the pending-routines dot and the notifications dot stay on the
      icon's corner, not on the pill.
- [ ] **Nothing hidden behind the bar**: last card of Today, Inventory,
      History and Settings fully reachable; a toast appears just above the bar;
      focusing a field near the bottom scrolls it clear of the bar.
- [ ] **Offline**: History and Settings tabs show the disabled colour and the
      «needs connection» toast on tap.
- [ ] **Landscape** (phone rotated, short height): the bar becomes static and
      nothing overlaps.

## T126–T127 — Lot choice when confirming a routine (PR #112)

`feat/ux-phase2-buttons` was moved onto `main` with #112 on 2026-11-20, so this
section runs on the phase-2 branch (reseed first).

- [ ] «Replace glucose sensor» (Today, swipe or ✓): logs at once, no picker
      (its stock has an expired lot and one valid lot).
- [ ] «Take Vitamin D»: the picker opens, one row per lot, one confirmation.
- [ ] Offline (airplane mode) confirm «Replace glucose sensor»: queued, no
      picker; back online it syncs and the stock shows SEN-NEW 2 → 1.
- [ ] Product «Paracetamol 1g» → «Consume 1»: the opened box (8) goes to 7.

## T152 — «More» menu and detail headers

- [ ] **«More» by touch** on a product and a routine: opens under the ⋮, every
      item 44 px tall, a tap outside closes it, the Android **back gesture**
      closes it (or note what it does — Phase 3 owns back handling).
- [ ] **Product card actions**: «Consume 1» and «Edit» reachable with the
      thumb; at **Extra large** on the phone's width «Edit» wraps under
      «Consume 1» and nothing is cut.
- [ ] **Offline** (airplane mode): «Edit» and «More → Delete stock» show the
      «not available offline» toast; the menu stays open after the refusal.
- [ ] **TalkBack** (if time allows): the ⋮ reads «More actions, menu»,
      items read as menu items, «Delete stock / Delete routine» in danger.
- [ ] Routine as a **recipient** (log in as María, a routine Cibrán shares):
      no «Edit», «More» only has «View history».

## T153 — «Edit» mode on lots and contacts

- [ ] **At rest**: a product's lots (Metformin, expand MET-A) and Settings →
      Contacts show no trash / × on any row.
- [ ] **«Edit» → «Done»**: tapping it reveals a delete on every row (and on
      each box of an expanded group); «Done» hides them again; deleting the
      last lot/contact leaves the mode by itself.
- [ ] **Targets**: the trash and × are easy to hit and never trigger the
      expander or the row next to it.
- [ ] **Offline** (airplane mode): «Edit» shows the toast and does not open;
      if the connection drops while editing, the deletes turn disabled and
      refuse with the toast, «Done» still works.
- [ ] **Lot rows at Extra large** on the phone's width: quantity, expiry and
      lot never overlap (fixed in this task at 320 px in Chromium).
- [ ] **TalkBack** (if time allows): the toggle reads «Edit: Lots» /
      «Done: Lots»; each delete names its lot, box or contact.

## T154 — Categories: «Edit» with Up / Down (DoD 4 of T154 needs this)

- [ ] **Reorder by finger** in the installed PWA: Inventory → Categories →
      «Edit», move a category up and down; leave and come back: the order
      stayed; the inventory's groups follow it. **Capture required**
      (`docs/tasks/evidence/T154/phone_reorder.png`) — T154 stays open for it.
- [ ] **Quick taps**: tap Down three times fast on the same category; the list
      ends in the right order (a race fixed in this task showed the earlier
      move undone).
- [ ] **No drag affordance** left: no grip icon, long-press does nothing odd.
- [ ] At rest only the pencil per row; rename still works (tap, type, Enter).
- [ ] **TalkBack** (if time allows): «Move Diabetes down», then «Diabetes,
      moved to position 2 of 4» is read after the move.

## T155 — One notice slot and a dismissible install banner

- [ ] **Install ×** in Chrome on the phone (not installed): tap the ×, the
      install suggestion disappears; close and reopen Chrome on Nudge — it does
      not come back; Settings → Install still offers it. «Notifications are
      off» takes the slot if push is off.
- [ ] **One notice at a time**: airplane mode while the install suggestion
      shows → only the offline notice; back online → the install one again.
- [ ] **Sync errors**: hard to force on the phone; if a change ever fails to
      save, the red «could not be saved · Review» notice opens the pending
      panel.
- [ ] **Look**: notices no longer full logo-yellow; readable in light and dark;
      the × and the message are easy to tap separately (the × is 44 px).
- [ ] **Sticky**: scroll Today and Inventory — the notice stays under the
      header and does not cover the inventory search bar.

## T156 — Empty states, scanner icon, two-line names

- [ ] **Names**: on Inventory and Today, long names take two lines before «…»;
      no word breaks in the middle. At **Extra large** on the phone's width, if
      the row is too narrow the name gets its own line, quantity and buttons
      below it.
- [ ] **Scanner** (phone with several rear cameras): «Switch camera» shows the
      icon and text, no emoji, and really changes lens.
- [ ] **Empty states** (log in as Laura, no products or routines): «Create
      routine» and «Add product» work; offline they show the toast.

## Phone feedback fixes (2026-11-22)

- [ ] Install notice: filled bar, states why it matters, visible «Install» button; check light, dark and Extra large.
- [ ] Undo on a routine shared with you (Descale coffee machine as Cibrán): the routine and its stock return.
- [ ] Undo on your own upcoming routine (Replace glucose sensor).
- [ ] Back arrow on routine detail/form, product detail/form and groups: large enough and easy to tap.
- [ ] Android, secure origin: «Install» opens Chrome's own install dialog, not the instructions; cancel it and tap again.
- [ ] Card shadow on every box (routines, inventory, history, settings, detail, forms, login), light and dark; swipe a routine card.
- [ ] Bottom bar: active tab keeps icon and label in place, solid yellow on a navy rounded tile (8 px radius, 2 px inset) sliding between tabs; labels in Nudge blue; check light, dark, Extra large and the dot on Routines.
- [ ] Bottom bar with the system bar: same space above and below the active icon; solid icons, opaque bar, dot only on Routines, Routines stays marked inside a routine. Check on iPhone too (safe area and solid icons).
- [ ] Install and notifications notices: navy rounded tile, yellow icon and action, in light, dark and Extra large; it stays put while scrolling.
- [ ] Pending actions: non-closable notice on every screen but Settings, leads to the panel at the top of Settings with each action and its risk. Over HTTPS/localhost: Install opens Chrome's dialog, Turn on asks permission in one tap, and the notice disappears when both are done (also blocked state).

## Real phone run (2026-11-22, Galaxy S23+, Android 17, gesture navigation, Chrome over USB)

- [x] Swipe: a short drag and a quick flick consume nothing; reaching the stop consumes 1; Undo restores it.
- [x] Install: the button opens Chrome's native dialog; after Cancel the notice stays and the button opens it again.
- [ ] Vibration at the stop: needs a finger on the phone.
- [ ] **Swipe from the left edge:** starting within about 50 physical px (x = 3, 25, 50) Android takes it as «back» and leaves Chrome; from x = 80 it consumes normally. A web page cannot opt out of this zone.
- [ ] **Turn on notifications:** Chrome showed no dialog, only a muted bell in the address bar (quiet permission UI), and the permission stayed `default`. The app gives no feedback.

**Follow-up, same run, installed as a PWA (WebAPK):**

- [x] Install: accepted in Chrome's dialog; the app opens standalone and the notice drops to 1 action.
- [x] Turn on: one tap, no dialog; permission `granted`, Settings shows «Active» and the pending panel disappears.
- [x] A real notification reaches the system on the installed app (confirmed by the user, 2026-11-22).
- The muted bell only happens in the Chrome tab. Decision: no change to this flow.

## Offline queue retry loop (2026-11-22, fixed on `fix/offline-sync-loop`)

- [x] Real phone, installed app, server unreachable with Wi-Fi on: the pending row stays on «Waiting for connection» for 10 s, with 0 status changes.
- [x] Server back: the queue drains in about 5 s and the unit reaches the server once.

## T157 — Phase 2 pass on the real phone (2026-11-23, installed app)

- [x] UX-012: four labels fit; content runs behind the bar.
- [x] UX-018 / 034: «Consume 1» and «Edit» on the card; «More» opens.
- [ ] **«More» and Android back:** back leaves the screen instead of closing the menu. Moved to UX phase 3.
- [x] UX-036: no trash at rest; «Edit» reveals it on lots and contacts.
- [x] UX-017: Up / Down with real taps, order restored.
- [x] UX-035: empty Today and Inventory with their action (Laura).
- [x] UX-037: the scanner opens, switch-camera icon, no emoji.
- [x] Light, dark, Normal and Extra large on the inventory: no overflow.
- [ ] **Still needs a finger:** vibration at the stop, pressed states, how the tap areas feel, TalkBack, landscape.

## T207–T210 — Android back on overlays (branch `feat/ux-phase3-overlays`)

The phone was not connected on 2026-11-23. All of this passed in emulated Chromium (`overlay-back.spec.js`). Check each in Chrome and in the installed PWA, with the back button and with the back gesture.

- [ ] **Modal:** back closes it and stays on the screen; a second back leaves.
- [ ] **Modal with the keyboard open** (Change password): the first back closes the keyboard, the second closes the modal.
- [ ] **«More» menu:** back closes it and stays on the screen (the T157 failure).
- [ ] **Pending-changes panel** and **date picker** (History): back closes them.
- [ ] **Scanner:** back closes it and the camera light goes off.
- [ ] **Typed text:** a tap outside Change password keeps the modal; the ✕ closes it.
- [ ] **After deleting a product:** back does not reopen the confirmation.
- [ ] **Installed PWA:** back on the first screen with no overlay still exits the app.

## T211–T212 — Keyboard and button order (branch `feat/ux-phase3-keyboard-actions`)

Verified with a reduced viewport in emulated Chromium; a real keyboard still has to confirm it.

- [ ] **Change password with the keyboard up:** the field in use and the buttons can be reached.
- [ ] **Product form with the keyboard up:** scrolling reaches «Create».
- [ ] **Bottom bar:** hidden while the keyboard is up, back when it closes, with no jump in the page.
- [ ] **Browser toolbar collapsing** on scroll does not hide the bar; neither does rotating or pinch zoom.
- [ ] **Button order:** Cancel on the left and the main action on the right in forms and modals.

## T213–T214 — Forms and phase 3 close (branch `feat/ux-phase3-forms`)

- [ ] **No keyboard on arrival:** login, new product, new routine and Change password open without the keyboard.
- [ ] **Failed submit:** an empty product name brings focus and scroll to the field, with the keyboard.
- [ ] **Change password:** labels stay visible while typing; a mismatch goes to «Confirm».
- [ ] **Login code:** tapping the digits opens the numeric keyboard, now that it is not automatic.
- [ ] **Rename a category and edit a history note:** these two still open the keyboard at once.
- [ ] **TalkBack in a modal:** announces the title, stays inside, and returns to the button on close.

## T219 — i18next 27 / react-i18next 18 (branch `chore/upgrade-i18next-27`)

Verified in Chromium (51 scenes × en/es/gl, production flows); still to see on the phone:

- [ ] **Phone in Galician / Spanish, signed out:** the login screen comes up in the phone's language; with the phone in another language (e.g. French) it comes up in English.
- [ ] **Profile language at sign-in:** a user whose profile is Galician sees Galician right after signing in, whatever the phone's language.
- [ ] **Settings → Language:** the screen changes language as soon as the option is tapped (not after a pause), and stays after closing and reopening the installed app.
- [ ] **A quick look in es and gl** at Today, Inventory, a product, History and Settings: no `some.key` text and no empty button or label.
