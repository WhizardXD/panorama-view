# Backup file format (version 2)

Panorama View's "Save backup" button writes a JSON file, and "Load backup"
reads one. This page describes the format so that other tools can read and
write it. It is written from the code (`src/background/backup.js`,
`src/common/placeholder.js`, `src/background/closedWindows.js`,
`src/options/options.backup.js`). A machine-readable
[JSON Schema](backup-format.schema.json) (draft 2020-12) goes with it.

Terms: a "writer" is a tool that produces a file, the "importer" is the code
that reads one (`backup.open()`).

## Files

- Name written by Panorama View: `panorama-view-backup-YYYYMMDD-HHMMSS.json`
  (local time). Any name works.
- UTF-8 JSON, written with tab indentation. Any JSON whitespace is fine.
- Loading from a file: the options page accepts a file whose MIME type is
  `application/json` or whose name ends in `.json` (case-insensitive).
  Anything else, or text that is not valid JSON, shows an error.

## Structure

```
{
  "file":    {"type": "panoramaView", "version": 2},
  "windows": [ window, ... ]
}

window = {
  "pinnedTabs": [ tab, ... ],
  "tabGroups":  [ tabGroup, ... ]
}

tabGroup = {
  "title": string,
  "color": string,                       // optional
  "rect":  {"x": n, "y": n, "w": n, "h": n},
  "tabs":  [ tab, ... ]
}

tab = {
  "url":           string,
  "title":         string,               // optional
  "cookieStoreId": string                // optional
}
```

### Fields

Panorama View writes every field. The "On import" column says what the
importer needs. The JSON Schema marks as required what a writer should always
include: the importer-required fields plus `tabGroups`, `title`, `rect` and
`tabs`.

| Field | Type | On import |
|---|---|---|
| `file.type` | string, exactly `"panoramaView"` | **required**, otherwise "Unknown backup type" |
| `file.version` | number `2` | **required**, otherwise "Unknown backup version" (compared loosely, so `"2"` passes) |
| `windows` | array | **required**; not an array gives "Unknown backup type" |
| `windows[].pinnedTabs` | array of tab | optional, missing means none |
| `windows[].tabGroups` | array of tabGroup | optional for the importer (missing means none); always write it |
| `tabGroups[].title` | string | optional; empty or missing becomes the default group name (the localized "Unnamed") |
| `tabGroups[].color` | string | optional, see below |
| `tabGroups[].rect` | object of four numbers | optional, see below |
| `tabGroups[].tabs` | array of tab | optional, missing means none (the group is still created, empty) |
| `tab.url` | string | **required** for a tab to be restored; a tab without a string `url` is skipped |
| `tab.title` | string | optional; used as the title of a tab that is not loaded yet, and on placeholder pages |
| `tab.cookieStoreId` | string | optional |

Unknown extra properties are ignored on import and are lost when Panorama View
saves a backup again. If restoring a window throws, that window is skipped and
the next one is tried.

### `color`

One of the Firefox tab group color names: `blue`, `red`, `yellow`, `green`,
`purple`, `cyan`, `orange`, `pink`, `grey`.

If `color` is missing or is not one of these names, the importer picks a
color from that list by rotation (no error). Files from versions before
native tab groups have no color.

### `rect`

Position and size of the group's box in the overview, as fractions of the
overview's width and height: `x`, `y` are the top left corner, `w`, `h` the
size, and `0..1` spans the whole overview. The default for a new group is
`{"x": 0, "y": 0, "w": 0.5, "h": 0.5}`. On export the same default is written
for a group whose position is unknown.

On import the value is stored as it is, with no range check or clamping.
If `rect` is missing, the overview applies the default the first time it is
shown. Boxes may overlap. A `rect` that lacks some of its members is stored
as given and not repaired, so writers should always give all four numbers.

### Ordering

- `windows`: restored in array order, each into a new browser window.
- Within a window, pinned tabs come first, then the tabs of each group.
- `tabGroups`: restored in array order. The array order also becomes the
  groups' "last used" order: the first group is the least recently used, the
  last one the most recently used. Panorama View writes groups sorted that
  way, oldest first.
- `pinnedTabs` and each group's `tabs`: restored in array order, left to
  right. A tab that can not be restored (see below) leaves no gap.
- The new window's temporary blank tab is removed at the end, which
  activates the first restored tab.

### Pinned tabs

`pinnedTabs` belong to no group and are restored pinned. Tabs in
`tabGroups[].tabs` are never pinned on import.

## URLs on import

For each tab the importer does this:

1. Whitespace around `url` is trimmed.
2. An `about:reader?url=...` address is replaced by the original page in its
   `url` parameter.
3. An address without a scheme (`^[a-z][a-z0-9+.-]*:`) is skipped.
4. Addresses Firefox does not let add-ons open (`about:`, `chrome:`, `file:`,
   `view-source:`, `resource:`, `jar:`) get a placeholder page (below).
   Excepted, and skipped: `about:blank`, `about:newtab`, `about:home`, and
   `about:reader` addresses that could not be unwrapped. Also skipped: empty
   addresses, addresses over 8192 characters, and addresses with control
   characters.
5. `data:`, `javascript:` and `blob:` are skipped (logged, not restored).
6. Everything else (`https:`, `http:`, `ftp:`, `moz-extension:`, ...) is
   handed to Firefox; if Firefox refuses it, the tab is skipped.
   `http:`, `https:` and `ftp:` tabs are created discarded (loaded when
   selected) and show `title`; other schemes are opened normally.

Scheme matching is case-insensitive.

### Placeholder pages

A placeholder is a page of the add-on:
`moz-extension://<id>/placeholder/placeholder.html?url=<address>&title=<title>`
(title cut to 500 characters). It shows the address so the user can copy it.

Backups never contain placeholder URLs: when exporting (and when taking the
closed window snapshots) a placeholder tab is written with its original `url`
and `title`. If a file does contain a placeholder URL it is treated as an
ordinary extension page and restored as is, which only works for the same
installation. Writers should not produce them.

## Containers

`cookieStoreId` names a Firefox container (for example
`firefox-container-1`). IDs belong to one Firefox profile.

- Missing, empty or `firefox-default`: the tab is opened without a container.
- A container that exists in the profile: used.
- A container that does not exist (deleted, or the file comes from another
  profile), or containers are turned off: the tab is opened without a
  container. Nothing else is lost and no container is created.

## Older files

The importer only accepts version 2. The options page converts two older
formats first:

- Panorama View version 1 (`file.version` 1, windows with flat `groups[]` and
  `tabs[]`): converted to version 2 with container `firefox-default` and no
  color.
- Tab Groups session files (`version` is `["tabGroups", 1]` or
  `["sessionrestore", 1]`): converted to version 1, then to version 2.

The conversion is done in the options page, so a version 1 file given
directly to `backup.open()` is rejected. Writers should write version 2.

## Examples

Minimal valid file (one window, one group, one tab):

```json
{
	"file": {"type": "panoramaView", "version": 2},
	"windows": [
		{
			"tabGroups": [
				{
					"title": "Reading",
					"rect": {"x": 0, "y": 0, "w": 0.5, "h": 0.5},
					"tabs": [{"url": "https://example.com/"}]
				}
			]
		}
	]
}
```

A fuller file:

```json
{
	"file": {"type": "panoramaView", "version": 2},
	"windows": [
		{
			"pinnedTabs": [
				{"url": "https://mail.example.com/", "title": "Mail", "cookieStoreId": "firefox-default"}
			],
			"tabGroups": [
				{
					"title": "Work",
					"color": "blue",
					"rect": {"x": 0, "y": 0, "w": 0.6, "h": 0.5},
					"tabs": [
						{"url": "https://example.com/tickets", "title": "Tickets", "cookieStoreId": "firefox-container-1"},
						{"url": "file:///home/me/notes.html", "title": "Notes", "cookieStoreId": "firefox-default"}
					]
				},
				{
					"title": "Later",
					"color": "grey",
					"rect": {"x": 0.6, "y": 0, "w": 0.4, "h": 0.5},
					"tabs": []
				}
			]
		}
	]
}
```

Restoring the second file opens one window with the pinned "Mail" tab, then
a group "Work" (blue) with the Tickets tab (in container 1 if it exists) and a
placeholder tab showing `file:///home/me/notes.html`, then an empty group
"Later" (grey), which is the most recently used group.

## What Panorama View keeps by itself

### Automatic backups

`browser.storage.local` key `autoBackup`: an array, newest first, of

```
{"time": <ms since epoch>, "data": <a complete backup file as above>}
```

Related keys: `autoBackupInterval` (minutes, `0` is off, default 30) and
`autoBackupMaxCount` (1 to 20, default 3). A new entry is not stored if its
data is identical to the newest entry, or if it has no tabs while the newest
entry has some. Entries beyond the maximum are dropped from the end.

### Recently closed windows

`browser.storage.local` key `closedWindows`: an array, newest first, at most
10, of

```
{
  "id": string, "time": <ms>, "title": string,
  "groupCount": number, "tabCount": number,
  "window": {"pinnedTabs": [...], "tabGroups": [...]}
}
```

`window` is one entry of `windows[]` in the format above. Restoring wraps it
in a version 2 file and opens it with the normal importer, so all rules above
apply. Private windows, and windows with one group and at most one tab, are
not kept.

## Stable contract or implementation detail

- Stable: the file format above (`file`, `windows`, `pinnedTabs`,
  `tabGroups`, `title`, `color`, `rect`, `tabs`, `url`, `cookieStoreId`), the
  version number and the import rules.
- Implementation detail, may change: the `storage.local` keys and shapes
  (`autoBackup`, `closedWindows`, and fields such as `id`, `groupCount`,
  `tabCount`), the placeholder page URL, the 8192 and 500 character limits,
  the default `rect`, and the rotation that picks a missing color. Tools
  should use files from "Save backup" rather than read `storage.local`.
