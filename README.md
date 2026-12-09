# Classroom++

A Chrome extension (Manifest V3) that makes the **Classwork** tab of Google Classroom easier to
work with and speeds up marking on the **To review** page.

Not affiliated with, endorsed by, or sponsored by Google. Google Classroom is a trademark of
Google LLC.

## What it does

### Classwork layout

- **5-post topic windows.** Topics with more than 5 posts become their own scroll area showing 5
  posts at a time; shorter topics are left untouched. **View all** / **View fewer** expands a
  topic in place.
- **Everything loaded, without the wait.** The 5-post windows appear straight away and Google's
  hidden "View more" batches stream in afterwards — topics near the screen first, one pipeline per
  topic — so the page is usable immediately and no topic waits on another. Every post ends up
  scrollable and the newest published post is still present. Loading shows as a small status pill
  in the corner, never a modal, and never scrolls the page. It pauses while the tab is hidden and
  picks up again on return, and a topic that is still fetching says **Loading more posts…** beside
  its View all button, so a part-loaded topic never looks like its newest posts were deleted. This
  loading belongs to the **Scroll areas** switch: turn it off and Classwork keeps Google's own
  truncated lists.
- **Newest post centred.** Classroom lists a topic's items newest first, so each topic scrolls so
  the most recent *published* post sits in the middle of the 5-post window, with the newer drafts
  above it visible. When there are fewer than two posts above it — including when it is the first
  post in the topic — it goes as high as the scroll allows instead, which is the top of the window
  (the mirror of this with Reverse order on). A topic lands there when its last batch arrives, even
  if you scrolled it while the rest of its posts were still coming, and again if Classroom
  re-renders the list.
- **One toolbar at the top.** A blue **+**, a search box, a **Collapse all** button, the **Reverse
  order** button and, at the far right, a **Delete** button float together in one pill-shaped panel
  just under Classroom's header row, so they never scroll away with the posts. The **+** opens
  Classroom's Create menu, and clicking it again closes the menu. The panel belongs to the **All
  topics** view: choosing a single topic steps it aside, and choosing **All topics** brings it
  back. The row's own Calendar, Drive and class-settings buttons keep their exact places, the
  panel tightens on narrow windows, and it steps out of the way while a Classroom dialog is open.
- **Delete posts in bulk.** **Delete** puts a checkbox beside every post. Tick one or more —
  shift-click to tick every post between the last one clicked and the one you shift-clicked — and
  the button turns red, with a **Cancel** button appearing on its left; clicking it opens a
  confirmation dialog that says how many posts will go, and each one is deleted through its own
  Classroom menu and confirmation, one at a time. The dialog reports the total when it finishes.
  **Cancel** (or leaving the mode) clears the selection, so ticked posts are never a one-way trip
  into deleting them.
- **Reverse order.** The button flips the post order in every topic; its look is copied from
  Google's own "Collapse all" at runtime.
- **Collapse all, up top.** The header's Collapse all clicks Google's own control beside the topics
  and fades it out where Google drew it — left in place, so nothing beside it shifts — showing the
  same icon and following along when it becomes "Expand all".
- **Search every post.** The search box filters all topics by post title and body. A topic with
  matches opens up so every match is on screen, topics without one are hidden, and the box counts
  the matches; **×** or Esc puts everything back. A search typed during a drag waits until the
  drop, so the list never reflows under the pointer; while a search is active, the per-topic
  **View all** bars step aside because every match is already open.
- **Move posts without dragging.** Hover a post for an up arrow, a down arrow and a topic dot in the
  space beside it. The arrows step the post one place (wrapping at the ends) with a slide animation;
  the dot opens a picker of the page's topics, in page order, so the post can be sent into another
  topic. The overlay takes the course's theme colour and never changes the page's own layout. It is
  shown on the All topics view, where the whole list is visible; choosing a single topic hides it.
- **Drag past the five posts.** Dragging a post to the top or bottom edge of a 5-post window opens
  that topic's **View all**, so Google's own drop line can reach every post in the topic. The topic
  stays open after the drop; **View fewer** puts it back. Classroom rebuilds the list when a drag
  starts, so the extension keeps its **View all** bar in place — and puts it back if Google removes
  it — and the page no longer jumps as the drag begins.
- **Editing stays visible.** Opening a post grows its scroll area by exactly the amount the post
  grew, so the whole post is visible.
- **Search archived classes.** The **Archived Classes** page gets its own search island at the
  top. It filters the class cards by title, keeping the matches and hiding the rest, with a count
  beside the box; **×** or Esc brings every class back. The island sits in Classroom's top bar
  above the cards, so it never covers one.
- **Works in every class.** Enhancement is applied in any class, archived ones included. Entering
  Classwork never forces a page reload: the view mounts fresh, so its posts come from Classroom, and
  revisiting a class keeps its layout and does not fetch anything twice.

### Reuse post: search classes and posts

**Create > Reuse post** gets the same kind of search box, laid over the top of the list: on the class
picker it filters classes by name, and once a class is chosen it stays put and filters that class's
posts by title and content. The chosen class's whole post list is fetched — a thin progress line and a
**Loading posts…** toast with a running count are the only signs — so a post on a later page can still
be found. Going back and choosing another class loads that class in full too. The box appears only in
this dialog; the Assignment editor never gets one.

### To review: bulk select

- A checkbox on every assignment that can be marked reviewed, with **Select all** and a floating
  action bar.
- **Mark N as reviewed** clicks the same "Mark as reviewed" menu item you would click, one row at a
  time, then reports how many were marked.
- **Shift-click** selects a continuous range of rows; shift-clicking a checked row clears the range.
- Rows already reviewed, and the To-do sidebar, are never touched.

### Settings

Four switches in the popup, stored in `chrome.storage.sync` (the search boxes are always available):

| Switch | Effect |
| --- | --- |
| **Scroll areas** | 5-post scroll windows, loading every post, centring the newest post, View all / View fewer. Off leaves Classwork exactly as Google renders it, with posts still behind "View more" |
| **Move overlay** | The up arrow, topic dot and down arrow beside each post |
| **Reverse order button** | The Reverse order button in the toolbar at the top of Classwork |
| **Bulk Select on To Review** | The checkboxes and action bar on the To review page |

Changing a switch refreshes any open Classroom tabs so the new layout is live immediately. A
Classwork feature that has never been switched on its own follows the old single **Classwork
Layout** setting, so an existing choice is kept.

## Scope and privacy

- Runs **only** on `https://classroom.google.com/*`, and only after you allow it. Site access is
  **optional**: nothing is requested or injected at install. Click **Enable on Google Classroom**
  on the welcome page or in the popup, and Chrome asks for that one site. The extension declares
  `storage` and `scripting` (to register the content script once access is granted); revoking the
  site in Chrome turns it off again.
- Home, Stream, Calendar, People and the To-do page are left exactly as Google renders them.
- No analytics, no accounts, no network requests, no remote code or fonts — everything ships in the
  package and runs locally. See [PRIVACY.md](PRIVACY.md).

## Install (developer mode)

1. Open `chrome://extensions` and enable **Developer mode**.
2. Click **Load unpacked** and select this directory (the one containing `manifest.json`).
3. The welcome page opens: click **Enable on Google Classroom** and accept Chrome's prompt. The
   same button is in the popup if you skip it. Nothing is injected until you do this.
4. Open any Google Classroom **Classwork** page.

> Granting access reloads any Classroom tab that is already open, so the extension starts working
> without a manual refresh.

> After changing code, press the ⟳ reload button on the Classroom++ card, then refresh Classroom.

## Testing

```sh
sh tests/run.sh
```

Runs every headless-Chrome fixture suite and prints PASS/FAIL for each assertion:

| Fixture | Covers |
| --- | --- |
| `tests/classwork-fixture.html` | Windows, centring on the most recent post, newer drafts, View all/fewer, collapse anchoring, drag stability and edge expansion, loading labels, class switches, parked views, the feature switches, the move overlay, bulk select and delete |
| `tests/to-review-fixture.html` | Bulk select, shift-range, select all, marking reviewed, the popup switch |
| `tests/stream-fixture.html` | Class Stream is never enhanced; parked Classwork views keep their layout |
| `tests/archived-classwork-fixture.html` | Archived class with no topics and no selected tab is still enhanced |
| `tests/archived-classes-fixture.html` | The Archived Classes search island: title filtering, match count, clearing, and its top-bar placement |
| `tests/interrupted-load-fixture.html` | A load paused by a tab switch resumes and finishes, with the next "View more" rendered late |
| `tests/many-posts-fixture.html` | 12 topics × 50 posts: usable before any batch lands, a non-blocking status pill, no forced scroll, viewport-first loading, per-topic load timing, and every finished topic opening on its newest post |
| `tests/inert-view-more-fixture.html` | A topic whose last batch leaves an enabled but inert "View more" button is retried once, not once per load run |
| `tests/search-fixture.html` | The toolbar panel (search, Collapse all, Reverse order), Classwork search (title and body matches, window stand-down, no-match state, clear/Esc) and the Reuse post search box (class picker and post list sharing one box, every query starting over instead of stacking, one box that stays put across rescans and class switches, the whole class loaded with a progress line and a **Loading posts…** toast, a second class loaded in full, no box in an Assignment dialog, disappears with the dialog) |

To measure a real class, use the page console (a content script's globals live in their own
world, so `__classroomPlusPlus` is only visible after switching the console's context to
Classroom++):

```js
document.dispatchEvent(new Event('cpp-load-stats'));
document.documentElement.getAttribute('data-cpp-load-stats'); // raw JSON string
JSON.parse(document.documentElement.getAttribute('data-cpp-load-stats'));
```

If the raw attribute is missing, the tab is still running an older copy of the content script:
reload the extension and refresh the Classroom tab. The payload carries `statsVersion` (currently
3) and a `runs` array, which a build without the mirror does not have.

It reports batches, time per topic, full-scan count and time, and when the first 5-post window
appeared. `runs` keeps every load run of the page (newest last, 20 max), so a later single-topic
refetch cannot hide the initial load, and `totals` sums each topic's runs. With the console
context switched to Classroom++ you can instead call `__classroomPlusPlus.getLoadStats()` or
`__classroomPlusPlus.diagnose().load`.

### Inspecting a live class

```sh
sh tools/debug-chrome.sh                       # separate Chrome window, DevTools on :9222
node tools/cdp-eval.mjs "document.title"       # read-only expression in the open tab
node tools/cdp-eval.mjs "location.href" "classwork"   # pick the tab by URL
```

The script opens its own profile in `.chrome-debug-profile/` (gitignored), so the Chrome you use
every day is left alone. Load this folder as an unpacked extension in that window once, sign in,
and any open Classroom tab can then be read from the terminal. Chrome 158 no longer accepts the
`--load-extension` flag, hence the one-time manual load. The endpoint stays on
`http://127.0.0.1:9222` while the window is open; `CPP_DEBUG_PORT` changes it.

## Packaging for the Chrome Web Store

```sh
sh tools/package.sh     # -> dist/classroom-plus-plus-<version>.zip
```

Upload that `.zip` as-is. The script names the runtime files explicitly (manifest, popup,
background, onboarding, changelog, icons, `src/`), so `manifest.json` sits at the archive root, and
test fixtures, screenshots, developer docs and local Classroom captures are left out.

Do **not** upload a zip of the project folder itself: the store needs `manifest.json` at the root,
and a compressed folder puts it one level down, which fails as an invalid package.

Submission copy, permission justifications, data-usage answers and the review checklist live in
[`store/listing.md`](store/listing.md).

## Files

| Path | Purpose |
| --- | --- |
| `manifest.json` | Manifest V3 definition, permissions, CSP |
| `background.js` | Content-script registration after access is granted, install/update lifecycle (defaults, welcome screen, changelog) |
| `src/content.js` | All page behaviour: detection, Create menu, archived-class search, 5-post windows, loading, dragging, To review bulk select |
| `src/content.css` | Scoped styles for the windows, toggles, overlay and To review UI |
| `popup.html` / `popup.js` | The extension popup with the four switches |
| `onboarding.html` / `onboarding.js` | Welcome screen |
| `changelog.html` / `changelog.js` | Changelog |
| `icons/` | 16/32/48/128 px icons |
| `tests/` | Fixture suites and the runner |
| `tools/package.sh` | Builds the Web Store upload zip in `dist/` |
| `tools/make-icons.py` | Regenerates the icon set |
| `tools/debug-chrome.sh` | Opens a separate Chrome window with a DevTools endpoint for live inspection |
| `tools/cdp-eval.mjs` | Runs a read-only expression in a tab of that debug Chrome |
