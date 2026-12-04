# reader

Offline epub + pdf reader. One `index.html`, vanilla JS, no build step. Terminal-style UI, works on phone and desktop, syncs to a private GitHub repo.

## files
- `index.html` the whole app
- `lib/` pinned copies of epub.js, JSZip and pdf.js (+ worker), served with the app; licenses in `lib/LICENSES.md`
- `tests/reader.test.js` browser tests (not shipped, see "working on it")
- `sw.js`, `manifest.json`, `icon.svg`, `icon-192.png`, `icon-512.png`, `apple-touch-icon.png` install + offline
- `kaikki_to_ndjson.py` turns a Wiktionary dump into the offline dictionary file

## run
Put all files in one folder on any static host (https, or localhost). `index.html` loads at the bare address.
In a Claude artifact preview it runs, but sync and the service worker are blocked.

## stack
epub.js 0.3.93, pdf.js 3.11.174, JSZip 3.10.1, all served from `lib/` (unmodified npm builds), so the app needs no cdn, even on first load. Books live in IndexedDB; settings in localStorage. Sync uses the GitHub contents API with a fine-grained PAT (Contents: read and write, scoped to the one repo), stored in localStorage on the device.

## features
- library with covers and progress; epub (paged or scroll) and pdf; five themes (`1`-`5`): light, warm (calm light), calm (calm dark, apple books style), night (dimmed black), black (full-brightness black); typography settings
- status bar (`b`): epub shows `p.123 / 410 · 31%`, pdf shows `page / pages`. there is no slider; jump with `:42%`, `:ch 3`, contents, search, or `B` to go back
- real page count: every chapter is rendered once in a hidden copy of the reader with the current styles and its columns counted. shows `counting 12/40` until done, cached per style+size in the book's metadata. scroll mode has no pages, so it shows percent only
- night and black are oled-friendly (`data-oled` on the root): pure black, dark hover states, bars (and library header) drift 0-2px every minute, the top bar hides itself 8s after it appears. night also dims text (`#a89f8f`, a warm low-glare gray, ~8:1 on black), images, pdf and highlights; black keeps the original `#e6e6e6`
- ui font is Geist (sans) with Geist Mono for the status bar, command prompt and help, loaded from google fonts; offline it falls back to system fonts unless `sw.js` caches them
- dictionary import keeps every entry per word (noun, verb, ...) and merges with what is stored, so re-importing is safe
- search in book (`/`): jumping to a result flashes the matched words for ~2s (epub and pdf), then they fade; offline word definitions (`d` or select a word in an epub), epub highlights
- library states: unread / reading / finished (`e`, or automatic at 98%), filter (`f`) and sort (`o`), synced
- saved words (`s` on a definition, `W` for the list): keeps the definition, the sentence and the book, exports a tsv for Anki, synced
- flashcard review (`R`): spaced schedule (again / good / easy), keyboard or touch, progress synced with the words
- appearance reset (`0` or the button): type, spacing, margins, justify, bold and scroll mode back to defaults; theme is kept
- command prompt (`:`): `:42` `:42%` `:/text` `:ch 3` `:theme night` `:size 22` `:open title` `:filter reading` `:sync` and more; tab completes, up/down recalls history, an empty prompt lists every command
- the contents list marks where you are (`▸`, bold) and scrolls to it when opened (epub and pdf)
- pdf: fit to text (default on phones, `:fit text`: crops the blank margins so the text is as big as the screen allows), fit to width or whole page, zoom (`+ -`, `:zoom 150`, ctrl+wheel, pinch, double-tap), `j`/`k`/space scroll the page and roll over to the next one, contents from the pdf outline, selectable words (define, save with the sentence), search hits highlighted (`:nohl` clears)
- bookmarks (`m` on a page adds or removes one, `M` or `:bookmarks` lists them, also in the `⋯` menu): a ribbon shows top-right while the page on screen has a bookmark. epub bookmarks keep the spot at the top of the page, so they still show on the right page after font or size changes. synced
- highlights on epubs and pdfs: select text, then press `H` or tap the highlight button that appears next to the selection (also in the define popup); `v` lists them, tap a highlight to open the list
- anonymous books (`p`): alias + plain cover on screen, synced across devices
- audiobook time (`T`, or `:audio 1:23:45` / `:audio 3h21m`, `:audio clear` removes it; `:audio total 12h30m` sets the audiobook's full length, then `:audio ~` (or `~` at the `T` prompt) guesses your position from reading progress, and the prompt pre-fills that guess): remember where you left off in the audiobook of a book. shows as `♪ 1:23:45` on the library card and bottom-left of the status bar, also in the `⋯` menu on phones. synced
- share target (android, installed pwa only): share an epub/pdf from any app to reader and it is added
- android back button: closes popups first, then returns to the library, then leaves the app
- footnotes open in place (tap the note, `show in book` to go there); tap an image to zoom; `B` jumps back to where you were before a search / contents / link jump; the screen stays on while a book is open (`K` toggles)
- the mouse cursor hides after 2.5s without movement while reading (not while bars or popups are open); any move or click brings it back
- swipe to turn pages, tap (or `i`) shows or hides the bars; every action has a key, `?` lists them
- phone layout (under 760px wide, or a short touch screen = phone in landscape): top bar with back, title and a bookmark button; a bottom toolbar (contents, search, Aa, marks, more) with the chapter and page; every list and menu is a bottom sheet over a dimmed backdrop, the more sheet shows each setting's on/off state; tap the left or right quarter of the page to turn it, the middle for the bars. library: sticky header (sync, + add, ⋯ for words / review / theme / command / help), filter chips that scroll sideways, a 3-column grid, and book actions (finished, anonymous, shown name, audiobook time, remove) behind each card's ⋯ or a long-press. help starts with the touch gestures
- safe areas: the notch, status bar, home indicator and rounded corners come from the device through css `env(safe-area-inset-*)`, held in `--sat --sab --sal --sar`. the bars, sheets, library header, review and the book's own page box keep clear of them; installed on ios the app draws edge to edge under the status bar (`black-translucent`)
- auto-sync: on load, on closing a book, when the tab hides/shows, when back online, every 5 min

## data
IndexedDB `books` v3: `m` (metadata: id, type, title, author, cover, pct, pos, `hl` highlights, `bm` bookmarks, `fp` file fingerprint, `anon`/`alias`, `ab` audiobook seconds, `abt` audiobook total length, `abu` last edit time of either, `pc` cached page count, sync fields), `d` (file bytes), `dict` (dictionary), `words` (saved words).
Books deleted on this device: localStorage `rdel` (id -> `{u, fp}`), kept so sync never downloads them again.
Repo: `books/<id>.<ext>`, `progress.json`, `highlights.json`, `bookmarks.json`, `words.json`.

## sync rules
- book identity: a book's id is its fingerprint, the first 32 hex digits of the file's sha-256, so the same file added on two devices is one book. books added before this keep their random id and get `fp` filled in at the next sync; repo entries in `progress.json` carry `fp` and `ad` (when the book was added)
- duplicates (the same file under several ids, from before fingerprints): merged into one book at sync. the smallest id the repo already has is kept, so every device picks the same one. the others become `{del:true, to:<kept id>}` in `progress.json`, their files under `books/` are deleted, progress merges newest-wins, finished / anonymous / audiobook time newest-wins, highlights and bookmarks per item (their repo entries move to the kept id). a device still holding a merged-away copy renames or merges it at its next sync. repo copies with no `fp` yet (uploaded by an older version) are downloaded once to fingerprint them
- deleting a book: removed on this device, then at sync it becomes `{del:true, u, fp}` in `progress.json` and its file under `books/` is deleted. other devices delete their copy and never download it again. a delete beats any copy added before it; adding the file again afterwards (on any device) brings it back everywhere. a book open in the reader is left alone until the next sync after it is closed
- progress: prompt only if both devices moved since the last sync, otherwise newest wins
- highlights, bookmarks, anonymous setting, finished state and audiobook time: per item, newest wins, deletes are tombstones, no prompt
- audiobook time lives in `progress.json` (`ab`, `abt`, `abu`), no extra repo file; `:audio clear` stores `null` with a new `abu`, so the clear syncs too
- the page count cache (`pc`) is local only, never synced
- downloads use GitHub's raw media type (the JSON endpoint returns empty content over 1 MB)

## gotchas
- epub.js paginates with CSS columns and turns pages by sliding exactly `width` px. the book box is one integer, even-sized `div` (`measureBox` / `applyBox`), positioned with a left margin, not flex centering. half pixels or a stale height show slivers of the neighbouring page or hide lines. never set max-width or padding on the book body.
- the bottom status bar overlays the stage (`position:absolute`) instead of resizing it. `measureBox` reserves its height up front so text never sits under it.
- safe areas in js: `SAFE()` reads the four insets in px from the hidden `#safe` probe (padding set to the `--sa*` vars). `measureBox` shrinks and offsets the page box by them (`BOX.y` is the top margin), so turning the phone re-lays out through the usual resize path. tests force the vars (`:root{--sat:47px!important}`) because chromium can't emulate a notch.
- the phone layout is one media query, `(max-width:760px),(max-height:500px) and (pointer:coarse)`, mirrored in js as `MOB()`. keep the two identical.
- bottom sheets are `.pop.sheet`; on phones `body:has(.sheet.o) #scrim` shows the backdrop, so a new sheet needs only the class.
- resize events make epub.js re-anchor to the start of the current page. `relocated` is ignored while `laying` is true, and the position anchor (`ANCH`) only updates on a real page turn, so resizing and changing styles never walk the saved position backwards. `relayout()` = remember anchor once, resize, display anchor.
- epub jumps (search results, contents, highlights, bookmarks, notes, `:` commands) go through `goTo()`, never `rend.display` directly. it sets `ANCH` to the target so a relayout in flight (the phone keyboard closing after a search) lands on the target instead of the old page, saves the spot if `relocated` was muted, and once the chapter's fonts load re-displays the target if it isn't on screen (epub.js picks the page before fonts settle). `relayout()` does the same check after it re-displays the anchor.
- bookmarks: an epub page "has" a bookmark when its cfi is at or after the page's start and before its end (`bmHere`), so a bookmark never shows on two pages. `upd()` refreshes the ribbon (`bmUI`) on every position change. the list reuses the highlights popup (`#hl`, `dataset.k` says which list it is). highlights and bookmarks sync through the same merge (`syncPer`).
- search caches each chapter's lowercased text (`epTxt`, like `pdfTxt` for pdfs) on the first search, so later searches skip chapters that cannot match.
- the page counter renders a hidden `ePub.Rendition` offscreen. it is stale-guarded with `PCTOK` and restarts whenever size or style changes. it can be off by a page or two if embedded fonts or images load late.
- pdf fit to text clips the page inside `#pgw` (`overflow:hidden`) and shifts the canvas, text layer and highlight layer left by the margin (`PD.cx`). highlight rects are fractions of the whole page (measured on `#cv`, not `#pgw`). the crop bounds are the median text extent of ~9 sampled pages, widened per page when that page's text is wider, so text is never cut off; scanned pdfs with no text fall back to fit width. phones reset the zoom to fit-to-text for each pdf, and ignore resizes where only the height changed (the address bar sliding), which used to redraw the page and flicker.
- contents marking: epub picks the last entry whose chapter file is at or before the current one; several entries inside one file (anchors) all count as that file, the first wins.
- epub images are capped to the page height (`max-height:92vh`) so tall images cannot push text out of the column.
- epub.js draws highlights before our styles apply, so they are redrawn after render (`hlSoon`).
- the define popup header is a no-wrap flex row (`word` + highlight/save/close). keep it at 300px+ or the close button wraps.
- pdf text: pdf.js only names a generic fallback font for its text layer, so words drift when justified. we build one selectable span per word from the raw items (`disableCombineTextItems`) in the page's own embedded font (`item.fontName`). measured on a test pdf: every word within 0.5px at 50% and 250% zoom. pdf highlights are stored per page as rectangles in fractions of the page size (so they sit on the same words at any zoom) and sync like epub highlights.
- oled pixel shift uses the CSS `translate` property (separate from `transform`, so it composes with the bars' slide-in).
- a GitHub 404 on a private repo usually means the token cannot see that repo.
- share target is registered at install time: after changing `manifest.json`, reinstall the app (or wait for chrome to update it)
- `sw.js` refreshes the app files (and `lib/`) in the background and never caches api.github.com. `lib/` is in the install list, so a fresh install works offline right away.

## not done
- import books already in the repo; files over ~50 MB (no LFS); backup zip
- page count is not synced, each device counts for itself
- ideas: audiobook `:audio +5m` nudges, jump the book to the audiobook position, panic key, more themes, stats, read aloud, more formats

## working on it
- Sections are marked `/* library */`, `/* dictionary */`, `/* sync */`, `/* highlights */`, `/* bookmarks */`, `/* search in book */`, `/* layout */`, `/* oled care */`.
- After edits, syntax-check the inline script (extract it, run `node --check`).
- Browser tests: `node tests/reader.test.js` (needs Playwright and its Chromium: `npm i -g playwright && npx playwright install chromium`). It opens `index.html` from disk with no server, makes its own test epub and pdf, cuts off the network and fakes the GitHub API in memory. Covers: search jumps at two window sizes, repeat-search chapter skipping, resize-and-back and text size changes keeping your place, epub and pdf bookmarks (ribbon, list, delete), bookmark sync merging, deleted books staying deleted across two devices (and coming back when re-added), duplicate books merging into one, and that no cdn is requested. the phone layout (safe areas, edge taps, toolbar, bottom sheets, book actions). Takes about 3 minutes; exits non-zero on a failure.
- Opened from `file://`, pdf.js can't start its worker and runs it on the main thread instead; that is fine for tests. A real epub to try by hand: `futurepress/epub.js` `test/fixtures/alice.epub`.
- Still untested on a real phone: the integer box, tap-to-show-bar, and the page counter.