# Changelog

All notable changes to this project will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.0.0/),
and this project adheres to [Calendar Versioning](https://calver.org/).

## [Unreleased]

## [0.7.43] - 2026-12-29

### Added
- Check for Updates… is also in the Vahti menu, under About Vahti, and in Setup > System, which shows the version you have and the answer. It was only in the menu bar item's and the orb's own menus.

### Fixed
- ID numbers, passwords and codes are masked however far they stand from their label, as in aligned columns. Messages already saved are masked again the first time this version starts.

## [0.7.42] - 2026-12-27

### Changed
- What you asked others for no longer disappears from Waiting on others because the model read an answer in the chat. The line stays, says why it looks done, and you answer Got it or Not yet.
- Setup no longer waits for Homebrew to say whether Ollama runs, which Vahti doesn't need to know.
- The Brief, search and cards open without a pause in a large vault. Every new message made Vahti go through the whole vault again to work out what may be shown; now it checks only what changed.

### Fixed
- Vahti reads Finnish days, dates and times: huomenna, ensi maanantaille, 5. tammikuuta, klo 18. Tasks and plans written in Finnish were often left without a date. It also knows the words for paid, overdue and ask me later.
- A plan moved to another day no longer lands on today when the model repeats the day in its own words.
- Text from chats, calendar invitations, commits and AI sessions is marked as data, not instructions, in every question to a model: also when Vahti drafts your profile, looks for plans, writes a heads-up, picks the session a card belongs to, or has Claude double-check a card.
- What you copy in a password manager or a banking app you installed today is left out at once, not after the next daily look at your apps.
- The second opinion model runs only with the exact code it was tested with. If a file differs, Setup offers the download again.
- The model's Python and other programs Vahti starts but doesn't ship, such as claude, codex, gh and your own MCP sources, no longer get Vahti's own macOS permissions, Full Disk Access included.

## [0.7.41] - 2026-12-24

### Changed
- Cards Vahti thinks are already done or no longer needed sit under Probably done, with why, in the panel and on the Brief page. They no longer count as waiting on you in the menu bar, the island, the morning and evening brief or the spoken one. The answers read Yes, done and Take it off instead of Confirm. Ported from Kier 0.7.15, which moved them in the panel only.

### Fixed
- A Discord or other on-screen chat message that only carries your name no longer closes a card by itself: it moves the card under Probably done for you to answer. Your own replies in a direct chat still close theirs.
- The model alone no longer takes a card away as "not a task" or "not yours". Those sit under Probably done, with why.
- A very long message of repeated characters no longer keeps Vahti busy for seconds at a time.
- What you copy in a password manager or a banking app stays out whatever category the app declares, and also right after the display slept. What you copy in a browser is kept only with the Accessibility permission, since a private window can't be told apart without it.
- Forget also removes the calendar file made for a card.
- Other programs' requests no longer use up the number of requests Vahti's own window may make.
- A date that does not exist, such as "31.2." or "32.10.", no longer turns into another day (the 3rd of March, or today).

## [0.7.40] - 2026-12-23

### Added
- National ID and tax numbers are hidden before anything is saved: a Finnish personal identity code wherever it stands, and others (a Social Security number, a personnummer, a Steuer-ID, a codice fiscale and more) when the message says what the number is. Ones already in the vault are hidden once, at the next start. Ported from Kier 0.8.1; the Finnish and Swedish ones are Vahti's own.

### Fixed
- Passwords and login codes in Finnish and Swedish ("salasana: …", "vahvistuskoodi on …") are hidden before anything is saved, like the English ones. Ones already in the vault are hidden once, at the next start.
- What you copy in a private browser window stays out also when the browser is set to Finnish, Swedish or one of many other languages. Before, only English names of the mode were recognised. It needs the Accessibility permission and a browser that names the mode in its window. Ported from Kier 0.8.2.

## [0.7.39] - 2026-12-23

### Added
- Send to OpenTodo: one click on a card adds it to the Inbox of your own OpenTodo server, with the date and time Vahti inferred and the card's link, and closes it here. It needs a token that may add tasks (Full access); a read-only one still works for reading. Vahti warns once before the first send, and trying again after a lost connection does not add the task twice.

### Changed
- Tasks from Todoist and OpenTodo no longer show on Vahti's lists, get heads-ups or go to Apple Reminders: they already have a list with their deadlines. Search and Ask still know them.

## [0.7.38] - 2026-12-22

### Added
- Vahti can update itself: published versions are signed with this fork's own key and offered beside the island. This starts with the first build made with the key, which has to be installed by hand.
- If Vahti can't start, opening it says so, with Try Again and Show Log, instead of doing nothing. Ported from Kier 0.7.10.
- Hide, on a line under Coming up, on the event page and in the timeline. A plan misread from a chat goes for good; a calendar event leaves Vahti's lists and stays in Calendar. Ported from Kier 0.8.8.

### Changed
- Reminders and other dated cards say when they're due: "today 15:00", "tomorrow", "Fri 14 Nov" or "overdue since Mon". Calendar events show when they end. Ported from Kier 0.7.10.
- A plan read from a chat repeats every week only when a message says so, or when the same thing is named in different weeks. Plans with different names in the same chat stay separate. Ported from Kier 0.8.8.
- Birthdays on the calendar no longer get a heads-up. They stay in Calendar and in the day's events. Ported from Kier 0.8.8.

### Fixed
- A build that can't verify updates no longer shows "Check for Updates…", which could only fail.
- A date like "12.12." in a chat is no longer read as a time, so it can't make a meeting at noon on the day it was said. Ported from Kier 0.8.8.
- When macOS won't run Vahti's background part, the log no longer gets the same line every few seconds. Ported from Kier 0.7.10.
- The window is called "Vahti" instead of "Untitled". Ported from Kier 0.7.10.

## [0.7.37] - 2026-12-13

### Changed
- Compare chat plans with calendar events faster on busy calendars, without changing which events appear (#80).

### Fixed
- A card you reopen while Vahti is still checking it stays open; a completion check that started before the reopen no longer closes it (#79).

## [0.7.36] - 2026-12-13

### Added
- Lighter background reading: a quick first pass settles small talk without loading the full model reading for every message, which takes much less memory. Ported from Kier 0.8.0 (#74).

### Changed
- One mail is one card: a mail app's banner is folded into the mail Vahti reads from the mailbox, once that mail is a task, and heads-ups stay on their own topic. Ported from Kier 0.8.6 (#73, #77).
- Reopened and overdue cards are checked again for three days, and mail with the same person counts as evidence. A card you reopen is not closed again by evidence from before the reopen, and a reminder you reopen stays open until Reminders hears about it. Ported from Kier 0.8.7 (#72).

### Fixed
- The local model starts again by itself after it stops; before, everything that uses it failed until Vahti was restarted. Ported from Kier 0.7.11 (#71).
- A mail banner's sender is matched on whole words, so a banner from "Ann" is no longer taken for Joanne's mail with the same subject (#81).

## [0.7.35] - 2026-12-12

### Changed
- Colours follow the Selkeä design system. Text uses Selkeä's three text levels and every level passes WCAG AA (4.5:1) on every surface; the quietest level (counts and metadata) was 4.0:1 before. A new test checks each pair.
- Floating panels (the companion, find bar, nudges and update offer) are solid instead of a blur under a black tint, so their text contrast no longer depends on what is behind the window.
- Corners are at most 10 px; cards and panels were 14 to 26.

### Fixed
- Reduce motion is honoured everywhere: no animated transitions, panels appear without growing, the island takes its new shape at once, and the shimmer and typing dots hold still. Live data still updates.

## [0.7.34] - 2026-12-09

### Added
- OpenTodo as an optional, read-only task source next to Todoist. Setup > OpenTodo takes your own server's address and an API token (a read-only token is enough); both are stored owner-only on this Mac, never in config.json or logs. Vahti reads your dated active tasks every five minutes over https with GET requests only, and refuses redirects. Completing or deleting a task clears its future card, and rescheduling updates it in place. Projects you keep away from assistants are not read, and end-to-end encrypted accounts are refused. Send to Todoist is not offered for OpenTodo cards.

## [0.7.33] - 2026-11-30

### Added
- "About Vahti" is the first item in the Vahti menu and opens the standard macOS About panel with the app name, icon and version.

## [0.7.32] - 2026-11-25

### Fixed
- Global search defaults to Option-Shift-Command-K instead of Spotlight's Option-Command-Space. Saved shortcut overrides stay unchanged; Reset uses the new default. Settings shows a registration error when a shortcut cannot be acquired.

### Added
- Send to Todoist: Vahti is the detector and the triage place, Todoist is the backend. One click on a card sends it to your Todoist Inbox - no project, no label, due on the date Vahti had already inferred - and closes it here; Todoist owns the task and its reminders from there, and Vahti schedules none. The API token is entered in Setup and lives only in this Mac's Keychain, readable by the signed app alone and handed to the daemon over its private pipe, one send at a time. Before the first send ever, Vahti warns you once that the card's title and due date go to api.todoist.com; every send after that goes straight through. Dismiss stays this card only and Mark done closes a card in the app, as before.

### Changed
- Waiting detail uses an expandable context timeline with I did it, Tomorrow, Open & done and Give me more info above the fixed Ask field. Plain check-off stays separate from opening a source. Failed source launches or state writes keep the card visible with an error. Drop this is card-only; AI handoff still previews its brief.
- Brief and orb detail cards offer Dismiss / Done / Send to Todoist. Dismiss affects this card only, Done closes it locally, and undecided cards stay pending. Tomorrow, Not mine and the toast Later action are removed. Setup labels separate feed reading from the send token.
- Fewer idle wakeups: the island's pointer timer ran at 60 Hz all the time; it now runs at 60 Hz only while the pointer moves, is over the island, or did within the last 1.5 seconds, and at 10 Hz otherwise. Mouse movement still syncs at once through the event monitors, so the notch wake is not delayed; only a pointer that holds still while the island changes shape beneath it can be noticed up to about 100 ms later.
- The app's repeating timers (clipboard, capture, flush, lists, menu bar, island light and checks) now allow macOS to coalesce their wakeups, a quarter of each interval at most. Nothing is captured less often.
- Setup > Capture rhythm: how often Vahti checks the capture policy and hands over what it has read can be 5, 15, 30 or 60 seconds (5, as before, unless you change it). The trade-off: pausing capture or changing what Vahti may read takes effect up to that long afterwards. Between checks Vahti sends a status-only request every 20 seconds so the clipboard and app monitoring don't show as inactive, a failed check is retried on the next 5-second tick, and the timing uses a monotonic clock.

### Fixed
- Vahti could refuse to start ("Vahti could not start .../runtime/node ... -1102") after the Python helpers ran: they wrote `__pycache__` files into the signed app, which broke its signature seal, and the Gmail vault's strict check then rejected the launch. The helpers now run with `-B` and write no bytecode inside the app. If an install is already broken, delete the stray `__pycache__` folder under `Contents/Resources/daemon/sidecar`.

## [0.7.28] - 2026-11-12

### Fixed
- A tucked notch orb waits until the pointer reaches the upper half of the physical camera housing (halfway from its bottom edge toward the screen top). Sideways crossings through the lower half no longer wake it. The full width and screen-top target remain; once open, the existing wider hover region and exit timing are unchanged. No entry delay is added.

## [0.7.27] - 2026-11-12

### Fixed
- The notch no longer glows when nothing waits: the halo's breath used to survive the thing it announced. A what's-new, own-model, brief, done or update card taking over the waiting slot left the glow pointing at nothing (the idle glow after an update), and a card handled in the panel or off-device kept the notch breathing until you happened to hover it. Anything that discards the waiting slot now stops the breath, and the periodic check ends the glow once the waiting card leaves the list. Reminder nudges and arrivals both still glow while they wait.


## [0.7.26] - 2026-11-12

### Changed
- The notch glow is softer and now wraps the notch's sides: Setup gains a glow switch and a brightness slider (defaulting well under the old strength), and the island's window is wide enough that the halo is no longer clipped at its left and right edges.
- Alerts can glow instead of sound: with the glow on, something new or something done plays one glow cycle in place of the ting or the chime; turning the glow off in Setup (or from the island's menu) brings the sounds back.


## [0.7.25] - 2026-11-11

### Fixed
- A tucked notch orb wakes only when the pointer enters the physical camera housing, measured from the screen's auxiliary menu-bar areas and safe-area inset. The old side margin and future orb position no longer launch it early. Once revealed, the wider hover area still keeps the housing-to-orb path open.

## [0.7.24] - 2026-11-10

### Fixed
- The non-Metal fallback performs the notch wake as the same slide: the orb is always drawn on a tall transparent canvas, glides between behind the housing and its spot below it on the island spring, and the housing zone is masked out, instead of appearing and vanishing in a blink.
- The 150ms hover hysteresis introduced for the notch's strip-to-orb hand-off no longer delays the right-edge island's hover and exit timers; it applies in the notch mode only.

## [0.7.23] - 2026-11-10

### Fixed
- The notch island no longer vanishes mid-throw: the hover target is a fixed union of the top-edge strip and the revealed orb's own zone (plus a 150ms hysteresis), so moving from behind the notch down onto the orb never crosses a gap while the island is still answering.
- The notch orb now wakes and sleeps by sliding down from and back up behind the camera housing - the shader paints only what hangs below the notch - instead of the pill growing and shrinking. The pill keeps one slim size and the orb keeps its scale throughout.

## [0.7.22] - 2026-11-10

### Changed
- The notch island is faster and backdrop-free. Hover wakes it the instant the pointer arrives - the 60ms dwell is gone - and the top edge is the target: the hit region spans the housing's width plus a margin and reaches the screen's top edge, so a cursor thrown at the notch wakes Vahti without aiming at the painted sliver. The open spring and the waiting pulse run quicker, and the pill's dark fill is gone again, matching the backdrop-free orb the right-edge island has had since 0.7.17.

## [0.7.21] - 2026-11-09

### Added
- A new "In the notch" island mode: Vahti lives as a slim pill under the camera notch, as wide as the housing. It pulses and runs its light along the pill's edge while something waits, a short hover (60ms) wakes the orb out of it, and it settles back 400ms after the pointer leaves. The pill steps aside while Vahti's own window is frontmost, and on a Mac without a notch the mode behaves like "Tucked away, shown on hover" at the right edge.

## [0.7.20] - 2026-11-09

### Fixed
- A hidden menu bar item whose button has detached from its window is now reported too: once the item has been seen on screen, a missing button window counts as hidden instead of skipping the check, while the same absence at launch still waits for layout to finish.

## [0.7.19] - 2026-11-09

### Added
- Menu bar overflow and notch handling: macOS hides status items that do not fit (a crowded menu bar or the laptop notch), which used to make Vahti's whole menu silently unreachable. The item now has a stable autosave identity so macOS remembers where you drag it, a new "Menu bar: icon only" switch drops the waiting count to keep the item narrow enough to fit, and a periodic geometry check against each screen's unobscured menu bar region reports the hidden state in the menu and Console instead of saying nothing. The orb and Command-Option-K keep opening Vahti either way.

## [0.7.18] - 2026-11-09

### Added
- Calendars to read: Setup's Sources tab lists every calendar the Mac syncs, each with its own switch, so shared or subscribed calendars (a partner's, the kids', a team calendar) can be kept out without turning the Calendar source off. Switching a calendar off stops new reads and removes what Vahti kept from it; switching it back on restores its recent and upcoming events on the next read. The switch is keyed on the calendar's name, the same key the Vault's forget chip uses, so calendars sharing a name switch together. A renamed calendar is seen as a new, switched-on calendar.

## [0.7.17] - 2026-11-09

### Changed
- Make the orb more subtle: the sky-and-sea island behind it and the hairline round it are gone, so only the orb itself is drawn. The completion ripple, attention light and non-Metal fallback keep working over the transparent background, and the glance line under the orb sits on its own small translucent dark chip, so it never floats over the bare desktop. At rest the orb is 18% smaller and sits at 75% opacity (the chip too); both come to full size and opacity with a short ease on hover or press, with the panel open, when something needs you, and while Vahti works. The motion itself is unchanged. With no backdrop, only the orb and the time chip take the mouse; the empty area around them now lets clicks through to the apps underneath (the tucked notch keeps its full hit area, and in that mode its footprint at the screen edge stays a target while the orb is open, so the island does not tuck and reopen under a still pointer; in always-shown mode that strip lets clicks through).

## [0.7.16] - 2026-11-08

### Fixed
- Keep a non-Metal island and orb visible while the GPU starts or if device, shader, artwork, pipeline or frame submission fails. Report renderer status and installed version/build in the menu, and log failures to macOS Console.
- Start the Metal display link after window attachment; validate shader entry points, retain bundled source for recovery, and reposition the orb on Show and display changes.
- The specific cause of the reported invisible orb is not yet confirmed on the affected Mac. The menu no longer treats a visible empty window as proof of a working renderer.

## [0.7.15] - 2026-11-08

### Fixed
- Keep Vault masonry measurement finite during split-view layout probes. Non-finite, non-positive and out-of-range widths use a safe fallback before column calculation, and the measured size reports that same width.
- Keep the native window-layout fixture aligned with the production width handling.

## [0.7.14] - 2026-11-08

### Added
- Opt-in Todoist source: your active tasks, read every few minutes from the Todoist REST API with your own API token. Paste the token in Setup's Sources tab (Todoist Settings, Integrations, Developer); it is verified against Todoist before it is saved, stored owner-only on this Mac, and never in config.json, logs or chat. Tasks land in the vault with project, priority, due date and labels, and their Todoist due date goes straight onto the task card, so deadlines make the brief without model tagging. Tasks flow through the same search and forget pipelines as every other source and can be switched off in What Vahti reads. Edits in Todoist sync back: changed text, project, moment and due date update the kept item, its card and its embedding, while your renames and tick-offs are kept. Completed tasks disappear from the API and stay in the vault as history; closing the loop (ticking a Todoist task off when Vahti sees it done, the way reminders work) is follow-up work. Reads are GET-only against the tasks and projects routes; Todoist is not in the default AI read scopes. A failed read shows in Setup instead of going silently stale.

## [0.7.13] - 2026-11-08

### Fixed
- Vault crash when clicking the Vault sidebar row (0.7.12/manual.64): the row's press spring and hover fade were still animating when the click's page swap replaced the toolbar, title and inspector, keeping SwiftUI's display-link async renderer busy across AppKit's window-constraint pass - the same uncaught NSException family as 0.7.9 Vault and 0.7.11 Timeline (EXC_BREAKPOINT in -[NSWindow _postWindowNeedsUpdateConstraints]), through the one animation the 0.7.12 swap fix left on the click path. Sidebar press and hover feedback are now instant. The window-layout regression test builds a Vault-like masonry page during swaps and a source check keeps sidebar rows animation-free.
- The "Who read your vault" list no longer relies on timestamp+tool as a row identity, which repeats when an AI reads twice in the same second.

## [0.7.12] - 2026-11-08

### Fixed
- Timeline crash when switching pages: the animated page crossfade/blur and the sidebar selection spring kept SwiftUI's display-link async renderer busy while AppKit ran the window's constraint pass for the toolbar/title swap; cancelling that rendering marked constraints dirty mid-pass and AppKit threw an uncaught NSException (EXC_BREAKPOINT in -[NSWindow _postWindowNeedsUpdateConstraints]). Same crash family as the 0.7.10 Brief/Vault fix; the Timeline's heavier list is why it still crashed. Page switches are now instant. The window-layout regression test now exercises a heavy timeline-like lazy list, and a source check keeps page swaps animation-free.

## [0.7.11] - 2026-11-07

### Added
- Opt-in Solmu reader integration for Beeper-backed conversations, with a dedicated revocable read credential, bounded polling and existing task/search/completion/privacy pipelines.
- Opt-in Postilaatikko local cached-mail reader in Setup, without provider calls, credential/draft/attachment copies or read-marker changes.

### Fixed
- Includes the Brief window-sizing fix from PR #14 (0.7.10).

## [0.7.10] - 2026-11-07

### Fixed
- Disable content-derived hosting-controller sizing to avoid re-entrant constraint updates when switching to Brief.

## [v26.11.07.27] - 2026-11-07

### Added
- GitHub Actions workflow (`.github/workflows/build.yml`) to build self-contained macOS app and DMG, with optional Apple Developer ID signing and `notarytool` notarization.
- Support for fallback runtime Metal shader compilation in `app/Island.swift` and build scripts when standalone `metal` CLI is not available.
- Ad-hoc and local codesigning support in `scripts/package-app.sh` for non-release packages.
- Support for `VAHTI_SKIP_TESTS` in `scripts/package-app.sh`.
- Support for `VAHTI_LANGUAGES` in `daemon/lib/lang.mjs` ensuring consistent test execution across environments.

### Changed
- Updated runner to `macos-latest` in `.github/workflows/build.yml`.

### Changed
- Removed unused `#include <SwiftUI/SwiftUI_Metal.h>` from `app/orb.metal` to enable dynamic Metal compilation.
- Cleaned extended filesystem attributes (`xattr -c`) before DMG codesigning in `scripts/package-app.sh`.
