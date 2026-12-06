# Issue plan

A triage of the 52 open issues on the upstream tracker
([photodiode/panorama-view](https://github.com/photodiode/panorama-view/issues)),
as of December 2026, with a proposed order of work.

Version 0.10.0 moves Panorama View to Firefox's native tab groups (see
[Native tab groups](#native-tab-groups-0100) below), which resolves or changes
several of these issues. Those are listed first.

> The summaries of issues #62 to #158 come from an automated read of the
> tracker, so please check the details on GitHub before working on them.

## Native tab groups (0.10.0)

Panorama View keeps its own group list. Empty groups, group positions,
backups and the overview page work as before. Every group that has tabs is
now mirrored to a native Firefox tab group with the same name and a color.

- **Two-way sync.** These tab-bar actions update Panorama View: renaming or
  recoloring a group, dragging a tab into another group, creating a group, and
  expanding a collapsed group (which switches to it).
- **New option: "Inactive groups in the tab bar".**
  - *Hide their tabs*: the classic behaviour. Inactive groups are also
    collapsed.
  - *Show as collapsed tab groups*: nothing is hidden. Inactive groups are
    collapsed native groups, so the tabs stay in Firefox's own session data
    even if the add-on is disabled.
- **First run.** Native groups you made before installing become Panorama
  View groups. Ungrouped tabs go into one "Unnamed" group.
- **Firefox before 139.** Works as before; the option is disabled.
- **Known limitation.** Every non-pinned tab must belong to a group, so
  "Ungroup tabs" in the tab bar gets re-grouped. Pinned tabs and the
  Panorama View tab are never grouped (Firefox unpins tabs it groups).

Tested against a simulated Firefox API (13 scenarios: migration, restart,
first install with existing native groups, moves and renames both ways,
collapse mode, group removal, Firefox without native groups). Run the scenarios with
`node --import ./test/register.mjs test/run.mjs`. **Still needs
a manual test in a real Firefox 139+ before release.** In particular, check
whether Firefox shows the label of a group whose tabs are all hidden.

## Resolved by 0.10.0

| Issue | Title | Status |
|---|---|---|
| #158 | Native Tab Grouping | Done |
| #167 | Add-on breaks in Firefox 139 because of missing tabGroups permission | Fixed: `tabGroups` permission added, and the view no longer depends on whether `browser.tabGroups` exists |
| #159 | Disable the tab hiding behaviour | Done: "Show as collapsed tab groups" option |
| #73 | Interop: tab groups / `tabs.group` | Native groups are the shared definition other add-ons can read |
| #155 | Collapse tab group | Partly: groups collapse in the tab bar. Collapsing inside the Panorama overview is still open |
| #39 | Tab context menu: move to group | Partly: Firefox's own "Add tab to group" menu now works and syncs |

## Priority 1: data loss and broken behaviour

Status (branch `claude/priority-1-data-loss`). Each fix has scenarios in
`test/scenarios/`; all of them still need a check in a real Firefox.

| Version | Issues | What changed |
|---|---|---|
| 0.10.1 | #149 | A window's group data is read again when Firefox restores the window (waiting up to 2 s), merged into the cache, and IDs that collide are remapped. A default group is only made when nothing comes back. |
| 0.10.2 | #148 | Each window's groups and tabs are kept as a snapshot. Closed windows go to a "Recently closed windows" list (10 newest) in Options → Backup, with a Restore button. |
| 0.10.3 | #169 | Startup never merges, drops or reassigns groups when group data is missing or late: it waits, then recreates missing groups with their old IDs. Auto-backup defaults to every 30 minutes, and a backup is taken at startup before anything changes. Empty backups never push good ones out. |
| 0.10.4 | #168 | One function decides a new tab's group, in this order: the group asked for, the tab's saved group, the opener's group, then the active group. |
| 0.10.5 | #166, #142, #165, #147, #152, #163, #162, #143 | Closing tabs (window kept, successor in the same group), the overview tab (moved, pinned, stale tiles), backup save and restore, and tabs opened from pinned tabs. |
| none | #141 | No code: ask for a fresh report on 0.10.5. |

Behaviour changes to check by hand:
- Hide mode: while the active group is down to one visible tab, the Panorama
  View tab stays in the tab strip beside it. While the overview is active, one
  tab of the active group stays visible. Both are needed because Firefox closes
  the window, and discards the hidden tabs, when the last visible tab closes.
- New windows (Ctrl+N) may take up to ~150 ms longer to get their first group.


| Issue | Problem | Likely cause / fix | Size |
|---|---|---|---|
| #149 (13 👍) | Restoring a closed window loses its groups | `windowCreated` always creates a fresh group, and the group cache is only read from session data at startup. On `windows.onCreated`, read the window's `groups` session value (retry briefly, since Firefox restores it after the event), merge it into the cache, and only create a default group if nothing comes back. 0.10.0 also re-adopts the restored native groups. | M |
| #148 | Tabs lost when closing one of several windows | Same code path as #149. Also confirm that the closed window's hidden tabs come back through "Recently closed windows". | M |
| #169 | Lost ~2500 tabs after a restart | Possible startup race (unconfirmed): if the add-on starts before Firefox finishes restoring the session, the window's group data reads as empty. `setupWindows` then creates a fresh group, and `salvageGrouplessTabs` moves every tab into it. Fix: wait for session restore, and never reassign tabs when group data is missing. Turn auto-backup on by default and take one at startup, before any salvage. Collapse mode removes the dependency on hidden tabs. | M |
| #163, #162 | Backups can't be restored / "Save As" does nothing | Probably fixed by 56090e2 (the `cookies` permission, upstream #180). Re-test both and close. | S |
| #165 | Moving the Panorama View tab to another window deletes tabs | Handle `tabs.onAttached` for the view tab: close it and reopen it in the original window. Don't run group logic for it. | S |
| #166 (2 👍) | Closing the last tab of a group closes the window | When the last visible tab closes, open the Panorama View tab, or activate a tab of another group, before Firefox decides the window is empty. | S |
| #142 | Closing a group's last tab jumps to a different group | Use the tab successor API (`tabs.moveInSuccession` / `successorTabId`) so the successor is a tab in the same group, or the Panorama View tab. | S |
| #168 | Tab changes group by itself | New tabs wait up to 100 ms for a group, then fall back to the active group, which races with group switches. Use `openerTabId` to inherit the opener's group, and set the group once, synchronously. In 0.10.0, Firefox also puts link-opened tabs into the opener's native group, and the sync keeps that. | M |
| #143 | Middle-clicking "Back" on a pinned tab opens the tab in the first group | Same area as #168: when the opener is pinned, use the active group. | S |
| #147 | Shortcut doesn't hide tabs when the Panorama tab is pinned | `activated()` skips pinned tabs. Treat the view URL as the view whether pinned or not. | S |
| #152 | Blank tabs in groups that can't be closed | Tab nodes remain in the view after the tab is gone (missed `onRemoved`/`onDetached` messages). Reconcile the view against `tabs.query` when it becomes visible. | S |
| #141 | Groups missing after a 2023 update | Old migration problem. Ask for a fresh report on 0.10.0, otherwise close. | S |

## Priority 2: readability and polish

Status (branch `claude/priority-2-polish`, on top of priority 1). All of it
still needs a check in a real Firefox; the overview and options pages have no
test harness, so only their layout maths and the background code are tested.

| Version | Issues | What changed |
|---|---|---|
| 0.10.6 | #181, #111 | "Text and tab size" option (100% to 200%) scales the overview through one CSS variable and the tile layout. Group and tab titles have more contrast. |
| 0.10.7 | #153, #171, #144, #134, #164, #146, #108, #151, #157, #121 | Light and dark toolbar icons; list view scrolls; options to hide the "+" tiles, add custom CSS, show the group in the window title, and show a group count badge (all off by default); backups restore in order; file:/about: tabs come back as placeholder pages. |
| none | #1, #44 | No code: list view covers #1; #44 is a design task. |


| Issue | Problem | Fix | Size |
|---|---|---|---|
| #153, #171 | Toolbar icon is dark on dark or colorful themes | `gfx/icon.svg` uses `context-fill`, which Firefox only honours for Mozilla-signed add-ons. Ship `icon-light.svg` and `icon-dark.svg` with explicit fills and point `theme_icons` at them. | S |
| #181, #111 | Text and thumbnails too small or low-contrast on 4K | Add a "Size" option (CSS scale variable) and darken the group text color. | M |
| #144, #134 | No scrollbar in crowded list view / out of room | Add `overflow-y: auto` on `.group .tabs.list`. Make `#groups` scroll when groups extend past the viewport. | S |
| #164 | Option to hide the "+" new-tab tiles | Option plus a CSS class on `body`. | S |
| #146 | Custom CSS | Options textarea, injected as a `<style>` element in the view. | S |
| #108 | Group name in the window title | `browser.windows.update(windowId, {titlePreface})` when the active group changes. | S |
| #151 | Badge showing hidden groups | `browserAction.setBadgeText` with the group count, per window. | S |
| #157 | Backup restores tabs in reverse order | Check the `tabs.create` order in `backup.open` (pass an explicit `index`). | S |
| #121 | Backups skip `file://` URLs | Firefox blocks add-ons from opening `file:` URLs. Open a placeholder page that shows the link and title, and document this. | S |
| #1, #44 | Tabs without thumbnails / better thumbnail layout | List view already exists (option "List view for tiny tabs"). Close #1, and keep #44 as a design task. | S |

## Priority 3: features

Status (branch `claude/priority-3-features`, on top of priority 2). Like
priority 2, the overview needs a check in a real Firefox: its keyboard, search
and layout code is tested as plain modules, not in a browser.

| Version | Issues | What changed |
|---|---|---|
| 0.10.8 | #62, #145, #119, #135 | "Arrange Groups" (toolbar button menu and the overview's context menu) lays groups out in a grid that fits the window. New native groups go into free space instead of the centre. |
| 0.10.9 | #78, #20 | Search box in the overview (Ctrl+F, / or just start typing): dims tabs that don't match, the arrow keys step through matches, Enter switches to the selected tab, Escape closes it. |
| 0.10.10 | #63 | Keyboard navigation between groups and tabs, and ARIA roles and labels for screen readers. |
| 0.10.11 | #136 | Next/Previous Tab Group follow a stored group order. Menu entries move the active group earlier or later, or sort groups by position; the native tab bar follows the same order. Optional group numbers with order buttons. |
| 0.10.12 | #154 | Option to show Panorama View in new tabs (off by default). |
| 0.10.13 | #39, #48, #77 | "Move to Group" tab context menu; option to switch groups by clicking a header (off by default); backup format documented in `docs/backup-format.md` with a JSON schema. |
| open | #19 | Asks for the tab bar's whole context menu inside the overview, which is separate from #39. Not started. |
| none | #3 | No code: containers already work (`cookieStoreId` per tab). Ask what's missing. |
| deferred | #122, #156, #53, #137 | Not started (see below). |

| Issue(s) | Feature | Notes | Size |
|---|---|---|---|
| #62, #145, #119, #135 | Auto-arrange / grid layout | One "Arrange groups" action (grid fit) covers all four. Newly adopted native groups also need a better default position than the centre. | M |
| #78, #20 | Search tabs | There's a commented-out search box in `view.html` and `view.js` to start from. | M |
| #39, #19 | Tab context menu (move to group, mirror tab-bar menu) | The move-to-group menu code is already in `background.js`, commented out. Enable it on top of the native sync. | S |
| #63 | Keyboard and screen-reader access | Keyboard navigation in the view, plus ARIA roles. | M |
| #48 | Click a group to open it | Activate the group's most recently used tab. `native.js` already has `activateGroup`. | S |
| #136 | Reorder / renumber groups | Next/previous group follows the stored order. Add drag-to-reorder or sort by position. With native groups, `tabGroups.move` can match the tab-bar order. | M |
| #154 | Panorama View as the new tab page | Optional `chrome_url_overrides`. Conflicts with other new-tab add-ons, so it needs care. | M |
| #122 | Pinned tabs per group | Large model change. Defer. | L |
| #156 | Tree Style Tab: show only top-level tabs | Needs TST's API. Defer. | M |
| #53 | Bookmarks folder per group | Defer. | M |
| #137 | Sync groups between devices | Defer. Firefox Sync doesn't cover add-on session data. | L |
| #77 | Standard backup format | Document the version 2 format (now with `color`). | S |
| #3 | Containers compatibility | Already supported (`cookieStoreId` per tab). Ask what's missing. | S |

## Close with an answer

- **#160** (how to export and import): Options → Backup → "Save As…" and "Load a Backup".
- **#158, #167**: fixed in 0.10.0.
- **#73**: native tab groups have landed in Firefox.

## Suggested order

1. Test 0.10.0 by hand in Firefox 139+ and release it. It closes #158 and #167.
2. Data-loss fixes: done in 0.10.1 to 0.10.5 (see above); test by hand.
3. Quick wins: done in 0.10.6 and 0.10.7 (see above); test by hand.
4. Re-test and close #163, #162, #141, #160, #1, #73.
5. Features: done in 0.10.8 to 0.10.13 (see above); test by hand, then close #62, #145, #119, #135, #78, #20, #63, #136, #154, #39, #48, #77, and answer #3.
6. Later: #19, then the deferred features (#122, #156, #53, #137).
