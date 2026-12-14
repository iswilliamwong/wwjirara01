# Jira Tracker

The public GitHub Pages site contains no tickets. Ticket data is stored in the
private `iswilliamwong/ww-jira-data` repository and backed up in each browser.

## Connect a device

1. In GitHub settings, create a fine-grained personal access token restricted to
   `ww-jira-data` with **Contents: Read and write** permission.
2. Open **Tools & settings → GitHub sync** (or **Connect to GitHub** in the empty
   state), expand **Connection & recovery**, enter the token and select
   **Connect & load**. By default
   the token is held in the current tab only. To reconnect automatically, select
   **Remember token on this browser** before connecting. The token is stored
   unencrypted in browser storage and can be read by scripts on this origin;
   use this option only on a trusted device. **Disconnect** removes it.
3. While connected, edits are backed up in the browser and automatically synced
   to GitHub in 45-second batches while changes are pending. The first pending
   edit starts the interval; continued typing does not restart it.
   **Upload to GitHub** in the status message or sync panel uploads immediately
   without waiting for the next batch.
   Use **Backup JSON** for a separate backup.

While connected, the sync panel shows **Upload to GitHub** first as the primary
action, followed by **Replace with GitHub data**, each with its own tray icon.
**Replace with GitHub data** replaces this browser's tracker data with the remote
version; it does not export a file. Unsynced changes are removed from the current
data after confirmation, with a browser recovery copy kept.
When GitHub changes block uploads, **Replace with GitHub data** in the status
message runs the same action with the same safeguards, even with the sync panel closed.

| Compared content | Upload to GitHub | Replace with GitHub data |
| --- | --- | --- |
| Same | Dimmed | Dimmed |
| Only browser changed | Upload now (also automatic in 45-second batches) | Download, with confirmation and recovery copy |
| GitHub changed, or both changed independently | Disabled to protect GitHub changes | Download; unsynced browser edits require confirmation and recovery copy |
| Checking, offline, unknown, or invalid discussion drafts | Disabled; see status | Disabled; see status |

The comparison includes tickets, discussions, owners, config, shared order and
the discussion canvas (positions, groups and arrows),
not just timestamps or file SHA. Equivalent content with a new SHA does not
create a false conflict or an unnecessary upload. Uploads still use the latest
safe SHA and stop if GitHub changes between checking and writing.
Clean data does not cause uploads. Edits made during an upload remain pending
for the next batch. Remote checks do not restart the batch interval; offline,
conflict, invalid-draft and failed-request protections still pause unsafe writes.

The tracker shows connection/sync status and the last confirmed matching time.
**Synced** means content matched at the latest successful comparison, not a
guarantee that another device cannot change GitHub afterward. The tracker checks
when opening the sync panel, returning to its tab, reconnecting to the internet,
and once per minute while the tab is visible. Both direction actions fetch again
before acting. No background check replaces browser data.

**Connection & recovery** keeps token preferences, **Check for updates**,
**Disconnect**, **Download local recovery**, and the destructive reset out of the
main button row. After an unknown/failed check, use **Check for updates** to retry.
Invalid discussion drafts must be fixed first. Ordinary **Replace with GitHub data**
never deletes existing recovery copies. Cancelling a replacement keeps browser
data and an existing connection, and pauses automatic uploads until you choose
an available upload or download action.

**Reset browser data & reload** fetches GitHub data before replacing this
tracker's browser data. It requires confirmation and removes local recovery
copies, so use **Backup JSON** first if you need to keep local changes. It does
not change the GitHub file, saved token, or view preferences.

If sync fails, automatic sync pauses and the error is shown; check for updates
before retrying or reconnect. If GitHub content changed since loading, sync stops
without overwriting it. Export local changes, download the latest version, then import and
review your backup before syncing. When local and remote data differ, choosing
GitHub saves an additional recovery copy in browser storage, downloadable with
**Download local recovery**; cancelling keeps the current data. Browser storage
can be cleared, so keep JSON backups as well.

## Configuration

Open the **Config** tab to manage **Ticket Status**, **Ticket Type**, **Priority**,
**Discussion topic Status** and **Action owners**. Add options, edit a row and
select **Save**, or remove unused values. Changes apply to filters, inline
editors, new/edit forms and topic conversion.

Drag a row's grip above or below another option in the same list to reorder it.
Alternatively, focus the grip and press Arrow Up / Arrow Down, or use the
up/down buttons on touch screens. Escape cancels a drag. In-use options can be
reordered without renaming them. Moving a row saves its position immediately
but keeps unsaved row edits in the form until you select **Save**.
All five lists use their configured order throughout Jira and Discussion;
special All/unassigned choices keep their fixed positions.

Ticket statuses have an explicit **Done** flag, used by **Show done**, and a
color. Ticket and discussion statuses each have a **Default status** for new
records; conversion uses the default ticket status. New labels have no implied
meaning: a new status named "Closed" is not automatically done or converted
to "Completed". Existing legacy aliases still migrate when old data is loaded.

Priorities have a color and **Sort rank** (lower first). Equal ranks use ticket
number as the tie-breaker; P2 and P2 Inno retain their original equal rank.
Manual ticket order still takes precedence. Types and owners have no special
status or priority semantics. Unassigned owner, type and priority remain
available without adding blank options.
Reordering Priority options changes only the option menus, not their **Sort
rank**, automatic ticket priority sorting, or manual ticket/topic order.

You can rename an action owner in use, including changing only its
capitalization. Saving keeps the owner's position and updates its assignments in
tickets, active discussion topics and the converted topic history stored in
tickets. Existing backup copies and past GitHub revisions are not rewritten.
You cannot remove an owner in use or rename or remove other values in use.
Reassign live records first; converted topic history still protects its values
while its ticket exists. Choose another default before removing a default
status. Duplicate labels are rejected case-insensitively; `none` and `__none__`
are reserved filter values for status, type and priority lists.

Config uses the existing private `tickets.json` sync workflow, not
`settings.json`. Action owners remain in the shared top-level `actionOwners`
list; other lists and their semantics are in `config`. Config-only edits are
backed up and auto-synced just like ticket edits. A conflicting GitHub revision
stops writes; loading GitHub updates keeps the local config in the downloadable
recovery copy.

Shared config was introduced in snapshot version 5 and JSON backup version 7.
The current tracker writes **snapshot version 7** and **JSON backup version 9**
to protect shared canvas data and Heptabase card references.
Refresh old tabs and offline HTML copies before using the feature. Older
trackers reject the new snapshots; do not import new backups into old trackers,
whose JSON importers may not understand config.

Snapshot versions 1–4 load the original defaults and preserve legacy owner
references, including converted history. Old JSON imports use the current
config and reject unsupported values without changing data. New JSON imports
validate their config and all resulting record references before applying
anything, and ask before replacing a different config or owner list order.
New-format backups restore owners in backup order, followed by local-only owners
in their existing order, to preserve local records. Legacy imports keep the
current owner order and append missing owners. Invalid or missing config in a new
format is an error, never a request to reset to defaults. A malformed browser
recovery copy is preserved and blocks config edits until repaired or explicitly
reset from GitHub.

JSON backups and local recovery include all lists, colors, defaults, Done flags,
priority ranks, and ticket/topic order. The public HTML contains only empty
initial data and default options; private values are never embedded in it.
Option order uses the existing list arrays, including top-level `actionOwners`;
no new snapshot or backup version is required. Reload, sync, conflict recovery
and JSON backups preserve it.

## Discussion topics

On screens 700px wide or narrower, Jira tickets and discussion topics start as
compact cards. Select a card's summary to show or hide its editable fields.
Card expansion lasts for the current page session and does not change synced data.
Drag the grip on a compact card to reorder it, or focus the grip and use the
up/down arrow keys. Dragging near the screen edge scrolls the page. Ticket
ordering stays within its Jira Project; filtered-out items keep their positions.

**Discussion topics** are stored with tickets and included in GitHub sync,
browser recovery and JSON backups. Choose the Discussion tab and **Add topic**
to create a topic without a Jira ticket ID. Topics are not assigned to a Jira
Project. A new topic stays visible until filters are changed or re-applied.
Edit fields directly in the table, using the date picker for EDD; invalid
drafts remain in browser recovery and JSON backups
and must be fixed before syncing. Convert a topic by entering its Jira ticket
ID from its Actions menu; its title, priority, owner, dates and remarks carry
over, and the original topic details remain attached to the ticket. Duplicate
ticket IDs are rejected. The resulting ticket's Jira Project comes from its ID.
Filters keep their membership during edits until changed or re-applied.

**Heptabase card** is an optional free-text reference in Discussion List and the
Add/Edit topic dialog (also opened from Canvas). Enter a card name, ID, or any
other text; a URL is not required. It uses the same inline editor and long-text
expansion as Remarks. The column is not sortable and does not change filters,
manual order, Canvas layout, or Last review. No Heptabase access is performed,
and references are treated as text, never HTML.

References persist as optional `heptabaseCard` strings through reload, GitHub
sync, browser drafts/recovery, JSON backup/import and the original topic history
attached to converted tickets. Missing legacy values remain missing and display
blank; empty strings are valid. Non-text values (including null) are rejected
before importing or applying remote data. Existing import-conflict and sync
protection still applies.
An imported converted topic cannot replace a different existing non-empty
Heptabase reference (including with a missing value from an old backup); that
conflict rejects the entire import without changing records.

Refresh **all old tabs and offline HTML copies before sharing new data**.
Earlier discussion-enabled topic normalizers and edit dialogs preserve unknown
fields, including converted history. However, pre-discussion ticket importers
do not preserve nested topic history, and old clients cannot display/edit
references or read their drafts. Pre-Project-removal clients also reject topics
without the retired Project field. Snapshot 7 and backup 9 make the preceding
clients reject new data rather than rewrite it
without the reference. Do not lower version numbers. Very old pre-config JSON
importers may ignore backup versions: never import new backups into those clients.
Older snapshots 1-6 and backups 1-8 remain readable in this tracker; no manual
data migration is needed. Historical backups and GitHub revisions are not rewritten.

Drag a topic's grip above or below any other visible topic. The up/down buttons
also work on touch screens; focus the grip and use Arrow Up / Arrow Down with a
keyboard. Escape cancels a drag. When filters are active, only visible topics
exchange positions and hidden topics keep their slots. New topics appear last;
editing, deleting or converting a topic keeps the remaining order.

In **List**, select a column heading to sort ascending; select it again for
descending. On mobile, use **Sort topics** and the direction button.
**Manual order** restores the shared order. Priority uses the Config sort rank;
dates sort chronologically, empty values stay last in both directions, and ties
retain manual order. This preference is saved only in this browser's view settings.
Sorting never changes shared topic order, Canvas positions, backups or GitHub data.
Reorder controls are disabled until you return to Manual order.
Inline edits keep rows and filter membership in place while typing; the next
list refresh applies the selected sort to saved values. Invalid drafts remain
visible and recoverable, and filters only refresh when changed or re-applied.

Older snapshots and JSON backups still load. The tracker drops the retired
`project` field from active topics and converted-topic history, and discards
only obsolete Project drafts and filters. Other fields, including Jira ticket
IDs and their Projects, are unaffected. New saves, backups and GitHub uploads
omit the field. Its removal alone does not trigger a GitHub upload or conflict.
Refresh older tabs and offline HTML copies before opening newly saved data
containing topics: those copies still expect the retired field.

Click or right-click the topic's **palette icon** to select one of **12 colors**:
Blue, Purple, Teal, Green, Orange, Pink, Slate, Yellow, Red, Cyan, Lime or Magenta,
or choose **No color**. List and Canvas share the same topic color; group color
does not override it. In Canvas, right-clicking the
non-editable title or top strip also opens the palette. Text editors, selected
text, links and the rest of the page retain their native context menus.
The palette icon under **Actions** remains available. Named radio choices work with Tab,
arrow keys and Space; Escape closes the palette and returns focus. Clicking
outside also dismisses it. The button works with touch and keyboard, without
right-click. The compact icons retain larger touch targets and visible keyboard
focus. The list title area and canvas card are tinted in both themes;
color is independent of Status, Priority, Last review, order and position.

Topic color is an optional `color` field containing a lowercase palette name.
**No color** removes that field, and topics without it remain neutral. Invalid
color values are rejected before loading or importing data. Color follows the
topic through browser recovery, GitHub sync/conflict recovery and JSON backups,
and is retained in the original topic history when converted to a ticket.
Importing the same topic ID with different content (including color) still
reports a conflict rather than silently replacing it.
Refresh all tabs and offline HTML copies before using the additional colors:
older clients with the six-color palette reject newer names, including in
converted-topic history. The data format version is unchanged.

Color itself remains an optional topic field, readable from earlier formats.
The canvas requires the newer formats described below. Refresh existing tabs
and offline HTML copies before sharing canvas data.

### Freeform canvas

The toolbar's **Canvas shortcuts** icon opens a short, on-demand shortcut list.
Press it again, click outside or press Escape to close; in expanded view,
Escape closes the list before restoring the canvas. Full interaction details
are below.

Choose **List / Canvas** within Discussion. List retains its inline editors and
reorder controls. Canvas shows bounded title/remarks previews; double-click a
card's content or use its pencil icon to open the same full topic editor.
Buttons, checkboxes and connection points do not open the editor on double-click.
**Actions** retains conversion and deletion. Its trigger stays in place:
press it again, click outside, or press Escape to close. Opening another card's
Actions closes the previous menu; choosing an action closes it too.
Escape returns focus to the trigger before restoring an expanded canvas.
Invalid list drafts remain recoverable and offer **Fix draft in List**.

Canvas cards fit their content, with larger title/status/remarks previews and
one compact row of selection, color, edit and Actions controls. Long titles
and remarks remain bounded to two lines; the editor retains the full text.
This does not change List, your zoom, saved positions or existing group sizes.
Arrows and connection points follow the visible card edges. Shared placement,
group containment and movement bounds retain the original 300-by-256 layout
envelope for compatibility with older clients, so groups can retain some space
below shorter cards. Viewing the denser cards never compacts or uploads layouts.

**Auto-layout** arranges selected visible cards, or all visible cards when none
are selected, into aligned rows and columns. It uses the current approximate
visual reading order (top to bottom, then left to right), not arrow direction.
The current column bands and top-left extent are preferred, but other column
counts and free regions are tried automatically. Rows have aligned top edges;
columns and rows use a 24px gap, with each row's tallest rendered card determining
the next row's start. Entire rows can skip reserved space.
Each group's selected/visible cards and ungrouped cards are arranged separately.
An affected group can grow without shrinking, or move as a whole if expansion is
blocked. Its unselected or filtered members keep their exact positions relative
to the frame and only translate with it; they do not participate in rearrangement.
Unrelated groups, collapsed groups and unselected ungrouped cards never move.
Their full shared footprints remain reserved, including collapsed frames' expanded
bounds. Memberships, arrows, colors and List order stay unchanged.
Planning first preserves affected groups' old locations, then retries available
space without those old reservations and with larger frames placed first.
It prefers 24px clearance around obstacles but permits touching edges when that
is the only fit; cards and frames must never overlap. Alternate anchors, columns
and group placements are bounded by the shared 8000-by-8000 canvas. If these
automatic attempts cannot fit the whole layout, nothing is saved and a short
notification reports the canvas-space limit, not a request to resize manually.
A successful layout is saved once through normal automatic sync. Repeating the
action on an unchanged layout does not write again. Zoom and viewport size do
not determine the layout.
Update older tabs/offline HTML before using compact spacing: clients that still
draw fixed-height cards can show overlaps even though the saved layout is valid.

Drag a card's body with mouse or touch; buttons and other interactive controls
retain their normal behavior. Hold Shift while dragging
to select text instead. Empty canvas space uses the hand tool by default:
press and drag to pan, with no tool switch or Space key required. Escape cancels
the current mouse pan. Clicking empty space clears selection. Touch keeps native
swipe scrolling; scrollbars and keyboard scrolling also remain available.
Panning only changes the local viewport, never shared positions or uploads.
With a keyboard, focus the card,
press Space or Enter to pick up, then use arrow keys (20px steps; Shift: 100px).
Enter or Space saves; Escape cancels. Losing pointer capture, cancelling a
touch, switching views or losing window focus also cancels. Previews are not
saved or uploaded until the move finishes.

Shift-click a card to add or remove it from the selection, or use its checkbox
with touch or keyboard. Shift+Space / Shift+Enter toggles a focused card.
Dragging a selected card moves the selection together, preserving relative
positions. Multi-card moves stay within the canvas and each member's existing
group, without changing membership or absorbing ungrouped cards into frames.
Filtered-out cards leave the selection; zoom keeps it. Selection is local and
never uploads. There are no batch delete or batch color actions.

With two or more visible cards selected, **Group selected** creates a frame
around those cards and focuses its name. It preserves their positions unless
the group title needs room at the top canvas edge; then the selection shifts
down together by the minimum amount. If it cannot fit, an error leaves all data
unchanged. Selected cards move out of their previous groups, but those frames
and unselected members remain; overlapping cards are not automatically added.
With fewer than two selected cards, **+ Group** creates an empty named frame
below the existing content and focuses its name.
Drag a card into a frame to join it, or outside to leave. Alternatively,
choose a group under the card's **Actions**; **No group** places it in a free
spot outside frames. The group grows as needed when cards are assigned through
the menu. A group's four-direction icon moves all members, including filtered-out
topics. **Remove group** keeps its topics and their positions. Groups are not
nested and do not change a topic's status.

Drag the group's bottom-right corner to resize it. With a keyboard, focus that
handle, press Space, adjust with arrows (Shift: 100px), then Enter to save or
Escape to cancel. Resizing keeps all members and their coordinates, including
hidden topics. Minimum dimensions are 340 × 320 or larger to contain members;
the frame must remain inside the canvas. Growing a frame does not add members.

A group's chevron collapses it to its name and an expand button at the same
position. Its cards and their arrows are hidden, and the hidden frame does not
accept drops. Expanding restores the saved geometry, colors and connections,
subject to the current filters. Collapse state is saved only in this browser
by group ID, survives reload and never uploads. Hidden members leave the
temporary selection and cannot be included by **Group selected**.
Drag the collapsed group's name strip with mouse or touch to move the entire
group, including hidden and filtered-out members. With the strip focused, press
Space, use arrow keys (Shift for larger steps), then Enter to save or Escape
to cancel. The expanded frame's full size determines movement bounds.

A group's palette icon offers the same **12 colors** plus **No color**. Group
color never changes the colors of its topics. It follows the existing shared
save, sync, backup/import and conflict recovery flow as optional `group.color`,
without a format-version change; older groups without it are neutral. Refresh
all existing tabs and offline HTML copies before using group colors: older
clients can drop this optional field when saving or reject newer color names.

Hover over or select a card to reveal circular connection points on its edges.
Drag a point onto another card to create a directed arrow. For touch or keyboard,
activate a connection point, then tap the destination card or Tab to it and press
Enter. Escape cancels; self-connections, duplicates and drops outside another
card do not add arrows. Connection points keep their hit size when zoomed out.

Click or tap an arrow to select it, then use the **trash icon** beside the zoom
controls, or press Delete / Backspace. With a keyboard, Tab to a connection to
select it. Only that arrow is removed; its topics and other connections stay.
Escape, clicking elsewhere or focusing an editor clears selection. Delete and
Backspace never remove an arrow while editing text. Arrow selection is local,
while deletion uses the usual shared save/sync flow. The source card's
**Actions → Remove arrow to …** remains available, including for overlapping
connections. Hit areas follow zoom without covering cards or group controls.

Arrows follow their endpoints, including group moves. Deleting or converting a
topic removes its position and incident arrows; converted topic history and
color remain on the ticket. Filtering hides a connection if either endpoint is
hidden, without deleting it. Connectors choose endpoint sides automatically
using simple right-angle routes; the dragged edge is not pinned. There is no
obstacle avoidance, so overlapping cards or other frames may obscure a route.

Use **− / +** to zoom in 5-percentage-point steps from 25% to 200%;
the percentage button resets to 100%. After wheel zoom, the buttons add or
subtract 5 percentage points from the current value without snapping to a multiple of 5.
Ctrl/Cmd+wheel zooms around the pointer. Zoom is browser-only and never changes
shared coordinates or triggers an upload. Dragging and arrows use the same
world coordinates at every zoom level.

The **Expand canvas** corner icon opens a larger in-page workspace with a small
margin and the canvas controls; it is not browser/system fullscreen. Use the
same icon to restore it. Escape first cancels an active drag, connection,
palette, menu or dialog, then restores the canvas on the next press. Zoom,
view position (within scroll bounds), selection and unfinished editors are
retained. Expanding or restoring does not change shared data or upload.

The canvas scrolls inside the page, including on narrow screens. It is not an
infinite whiteboard: no nested groups or freehand drawing. Coordinates
are integer CSS pixels within an 8000 × 8000 surface. A 300 × 256 card's origin
is bounded to x=0–7700 and y=0–7744; frames and their members must fit within
the surface. The viewport expands with the layout, up to these bounds.
First opening Canvas assigns and saves stable free positions for all topics,
including filtered-out topics. New topics take free spots; filtering, editing,
list reordering, deleting and switching views never rearrange other cards.
List/Canvas preference is browser-only.

Positions, named frames, membership and directed arrows are in the shared
`discussionCanvas` object (`positions`, `groups`, `arrows`). They use the same
45-second batch upload, two-direction GitHub comparison, SHA conflict
protection, browser recovery and JSON backup/import flow as topics. This is
shared snapshot sync, not real-time collaborative editing.

Snapshots **6-7** and backups **8-9** require a valid canvas object. Missing or
malformed new-format data, non-integer/out-of-bounds coordinates, duplicate
IDs/edges, invalid membership and dangling references are rejected atomically;
they do not silently reset positions. Earlier snapshots 1–5 and backups 1–7
remain readable, with an empty canvas until positions are assigned. Imports
merge non-conflicting canvas records and reject different positions or frames
with the same identity without modifying local data. Restore a conflicting
backup in an empty tracker or resolve the conflict explicitly first.

**Update every tab and offline HTML copy before using shared canvas data.**
The pre-canvas tracker rejects snapshot 6 and backup 8, preventing it from
silently dropping the top-level canvas. Do not lower version numbers to work
around that protection. Older pre-config importers may not check new backup
versions: never import these backups into them.

The topic order is included in browser recovery, GitHub sync and JSON backups.
When importing a JSON backup, its topics are restored in their saved relative
order; topics absent from the backup keep their existing slots. The existing
snapshot and backup formats already carry this order, so older saved data
continues to load in its original order.

Discussion priority uses snapshot version 3. Older tracker versions reject
these snapshots rather than overwrite topics or priority; refresh older tabs
and update offline HTML copies before using them again. Version 1 and 2
snapshots and older JSON backups remain readable.

## Long text fields

Ticket descriptions and remarks, and discussion topic titles and remarks, show
up to four lines in the table. Longer fields offer **Expand** / **Collapse**;
expanded editors remain height-limited and scroll internally. All text stays
editable and is saved in full. Expansion survives table refreshes in the current
tab; reloading the page starts collapsed.

## Ticket order

Drag the grip below a ticket ID onto the upper or lower half of another ticket
to place it before or after that ticket. Tickets can only move within their
current **Jira Project**. Use the up/down buttons on touch screens, or focus the
grip and press Arrow Up / Arrow Down with a keyboard. Escape cancels a drag.

Reordering uses the same browser backup and GitHub sync workflow as edits:
connect and sync to share the order; other devices load GitHub updates to see it.
While filtering, only visible tickets exchange positions; hidden tickets keep
their slots. Unchanged projects still sort by priority, then ticket number.
Once manually ordered, a project keeps that order when priorities change.
New tickets (including converted discussion topics) follow manually ordered
tickets, using the usual priority/number order among themselves. Deleting a
ticket does not change the remaining tickets' relative order.

JSON backups preserve order. Importing JSON merges explicit order values;
tickets without an order retain any existing order. Equal imported order values
use priority/number as a tie-breaker. Markdown exports and copied filtered IDs
follow the displayed order, but markdown/CSV imports do not carry manual order.

Manual order was introduced in snapshot version 4 and JSON backup version 6. Snapshot versions
1–3 and older backups remain readable. Refresh older tabs and update offline HTML
copies before loading ordered data: older trackers reject version 4 snapshots,
and older JSON importers do not preserve manual order.

The Jira browse URL is loaded from private `settings.json` on connection and
cached in the browser for offline use. The tracker can also save a browser-only
override. The URL is not published with the interface. HTML file autosave is
disabled; use GitHub sync and JSON backups to save changes.

Completed, KIV and Cancelled are the default Done statuses; use **Show done**
to reveal tickets marked done by the shared config. The Action owner filter supports multiple owners and unassigned
tickets. When filters are active, ticket membership stays fixed during edits.
Change, reset, or re-apply filters to recalculate it.

Search, status, Jira Project, Action owner and EDD month filters stay visible.
The outlined **FO Dashboard** checkbox sits at the far right, before **More filters**,
and stays right-aligned when the filters wrap. A tinted background marks an active FO filter.
Check **FO Dashboard** for Y tickets; uncheck it to remove only the FO restriction.
The checkbox shares the saved **FO Dashboard: All / Yes / No** filter in
**More filters**. Selecting **No** there shows a mixed checkbox; checking it
switches to Yes, and unchecking clears the restriction. Reset clears both controls.
Open **More filters** for type, priority, FO Dashboard and Last review filters;
its active count includes filters inside the collapsed section. Export, backup, view and
connection controls remain available under **Tools & settings**.
An empty tracker offers add, import and connect actions; when loaded items are
hidden by filters, **Reset filters** shows them again without changing data.

## Development checks

The app remains a standalone `index.html`; no build is required. With Node.js
20 or newer, run `npm ci`, `npx playwright install chromium`, then `npm test`.
The browser tests use synthetic tickets and intercept all network requests,
including GitHub reads and writes; no private repository data or token is needed.
They cover configuration CRUD and reference guards, defaults and Done behavior,
priority ranking, cross-device sync and conflicts, backup/import/recovery,
legacy formats, malformed config rejection, desktop/mobile layouts, and ticket
and topic reordering, bounded long-text editors, and batched layout on tab switches.
Config reorder checks cover drag, keyboard and touch controls, in-use values,
unsaved edits, option order propagation, and owner order import/sync/recovery.
Topic color checks cover assignment/reset, keyboard selection, both themes'
contrast and desktop/mobile layouts, legacy field preservation, malformed data,
reload, backup/import, conversion history, autosync and conflict recovery.
Canvas checks use synthetic fixtures for direct context menus and native
editing, view switching, bounded long content, mouse/touch/keyboard movement
and cancellation, group membership/movement/removal, arrow CRUD and cleanup,
independent filtering/list order, reload, shared sync, backups/import/conflict
recovery and atomic malformed-data rejection. Direct-interaction checks include
body dragging versus text selection and child controls, zoomed dragging and
connections, touch/keyboard connection alternatives, and browser-only zoom.
Screenshots cover desktop/mobile
light and dark themes. Touch input is Chromium-emulated, not physical-device
or Safari verification.
Sync checks cover both direction buttons, equivalent content, local/remote edits,
fixed 45-second uploads during continuous editing, immediate manual uploads
without duplicate writes, remote checks preserving deadlines, clean-data
suppression, conflicts and stale-SHA races, in-flight edits,
offline/check failures, connection/disconnection, confirmation cancellation,
invalid drafts, recovery downloads, storage rollback, and desktop/mobile layouts
in light and dark modes.

The opt-in Jira switch benchmark uses 50, 100 and 200 synthetic tickets across
five projects, with 80% containing 20-line descriptions and remarks (2,260
characters each), plus 20 discussion topics. It intercepts all network traffic
and uses fresh browser storage. At both 1400px and 390px widths it discards one
warm-up switch and reports five samples and their median. Timing starts at the
actual Jira button click and ends after two animation frames, a subsequent task,
and checking that every editor is visible and sized; it includes rendering, not
just scheduling. Chromium layout counts and durations help detect forced reflows.

In PowerShell:

```powershell
$env:TRACKER_BENCHMARK = '1'
npm.cmd test -- --grep 'Jira switch benchmark' --workers=1 --reporter=line
Remove-Item Env:\TRACKER_BENCHMARK
```

Set `TRACKER_BENCHMARK_HTML` to an absolute path to a baseline HTML copy to
compare the same fixtures against an earlier version. `TRACKER_CPU_RATE=4`
optionally adds Chromium CPU throttling; the default is unthrottled. Run
comparisons sequentially on the same machine without other test runs. These are
local headless-browser measurements, not real-device or production INP results.
