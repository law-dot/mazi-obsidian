# Mazi Novel

> **English** | [简体中文](README_CN.md)

> **About this project**: From v0.0.1 to v1.0.0 (74 version iterations), this plugin was **developed entirely by AI** — including design decisions, architecture, bug fixes, version iteration, testing, and documentation. The developer only provided requirements and goals; the actual code, interactions, data model, and release process were all completed by AI independently. If you find it useful, feel free to Star / Fork / PR, and open an issue for requests or bug reports.

An Obsidian plugin for long-form fiction writing. All data lives in your vault as Markdown body text, frontmatter, or `mazi-*` JSON code blocks — fully local, syncable via Obsidian Sync / git, and uninstalling the plugin never deletes your manuscript.

## Features

- Chapter tree: organize chapters by volume; create, delete, restore; scan body text to turn character / scene / item names into links
- Outlines and story beats (Blake Snyder beat sheet)
- Character cards, character state timelines, relationship graphs, org charts
- Foreshadowing, timelines, dictionary entries, events, scenes, items
- Chapter metadata analysis, consistency checks, word-count stats, daily tasks
- Writing homepage, input completion, inspiration notes, common phrases
- Chapter snapshots and rollback, chapter recycle bin, whole-book / per-volume export
- File Explorer word-count labels: a count next to chapter files, "N chapters · M words" next to volume folders, and a book-wide total at the chapter root
- Project setup wizard: enter project name, total word goal, planned chapter count, etc.; creates all project folders in one pass (numbered prefixes, auto-sorted, including an assets folder for avatars / illustrations)
- Trial mode / formal writing state machine + one-click reset: clear and start over after the trial, with a real inventory listed and confirmed before clearing
- Writing homepage: word-count heatmap, today's overview (stats + goal progress), daily tasks, book-plan completion, chapter word distribution (click to jump)
- System data files stored centrally, an anti-accidental-edit warning on open, and an option to hide the folder in File Explorer
- Maps (works with the Excalidraw plugin to add scene pins)

## Installation

Requires Obsidian ≥ 1.11.4, desktop only.

**Community plugins (recommended)**: Settings → Community plugins → Browse → search "Mazi Novel" → install and enable.

**Manual install**: copy the following 4 files to `<vault>/.obsidian/plugins/mazi-novel/`:

- `manifest.json`
- `main.js`
- `styles.css`
- `versions.json`

Then restart Obsidian (or run `Reload app without saving`) and enable "Mazi Novel" under Settings → Community plugins.

## Where Your Data Lives

By default everything is under `小说/` in your vault; every path can be changed in settings. **New projects** use numbered prefixes that follow the writing workflow, so folders appear in natural order in File Explorer:

| Order | Content | Default location (new projects) |
|---|---|---|
| 01 | Outlines | `小说/01-大纲/<volume>/大纲.md` (one chapter plan per volume) |
| 02 | Dictionary entries | `小说/02-设定` |
| 03 | Character notes | `小说/03-角色` |
| 04 | Assets (avatars / illustrations / images) | `小说/04-素材` |
| 05 | Chapter manuscripts | `小说/05-正文/<volume>/<chapter>.md` (body text only, no outline data) |
| 06 | Scenes | `小说/06-场景` |
| 07 | Items | `小说/07-物品` |
| 08 | Events | `小说/08-事件` |
| 09 | Maps | `小说/09-地图` |
| 10 | Snowflake manuscript | `小说/10-雪花` |
| 11 | System data (foreshadowing, timelines, tasks, stats…) | `mazi-*` code blocks inside `小说/11-系统数据/*.md` |
| 12 | Exported txt | `小说/12-导出` |
| 13 | History snapshots | `小说/13-快照` |
| 14 | Recycle bin | `小说/14-回收站` |

> Older projects (initialized at 0.0.29 or earlier) still use unprefixed paths such as `小说/正文` and are unaffected; only new or reset projects use the numbered structure above.

**Chapter outlines (since 0.0.54; location corrected in 0.0.55)**: each volume's chapter plans are kept together in `大纲.md` under a same-named subfolder of the outline directory (`小说/01-大纲/<volume>/大纲.md`), split by `## [[chapter filename]]`, with summary / plot / foreshadowing / status recorded under each heading so the whole volume can be reviewed in one place. **The manuscript directory contains body text only** — no outline content inside chapter notes, just one volume-level entry in frontmatter pointing to the volume outline (`设定总览`). This keeps writing distraction-free and prevents outline data from leaking into book exports. To edit plans, open the "Chapter Outline" board and click "Write outline", or click "📄 Volume Outline" on a volume header in the chapter tree. Chapter headings are wiki links, so Obsidian follows renames automatically; the plugin locates paragraphs by chapter filename in the volume outline and relies on no cross-file path mapping. In 0.0.54 the volume outline was mistakenly placed in the manuscript directory; 0.0.55 moves it to the outline directory automatically on startup. Projects that stored plans in body text earlier are migrated in the same pass (retried next launch on failure) and can also be migrated manually from the command palette.

`小说/11-系统数据/` (older projects: `小说/_系统数据/`) is the plugin-managed data directory (containing `说明.md`). These files remain ordinary Markdown / Canvas and can be synced and backed up, but **do not hand-edit** the internal JSON blocks; the plugin warns once when they are opened (except the guide document). The settings page lists every path and offers "Hide system data folder in File Explorer" (off by default so you can still find the data). Older projects can click "Tidy into one folder" in settings to move scattered system files together (move, not copy).

`说明.md` is a **complete user manual**: sample project configuration, directory map, the list of 10 system data files, sections of the writing homepage, common workflows, command and settings quick reference, data safety, and FAQ. It is a generic document written around one consistent fictional sample project and **never reads or writes your real project configuration** (project name, word goal, dates, custom paths), so it carries no private data and never goes stale as settings change. Check your own actual configuration in settings. It carries a `mazi-doc-version` marker and older versions upgrade automatically at initialization; you can also run `Ctrl+P` → "Open user guide" / "Regenerate user guide" at any time, or use the corresponding buttons in Settings → System Data (regenerating overwrites annotations you wrote in that document). The guide can be opened from the command palette even while the system data folder is hidden.

> Before 0.0.13, history snapshots lived in `.obsidian/plugins/mazi-novel/snapshots` (lost on uninstall). After upgrading, the plugin copies them to `小说/快照` on startup; **old files are not deleted** — clean them up yourself once verified. Old snapshots remain viewable and restorable in the panel. Migration runs once and records a marker, so a later cleanup of the vault copies is not re-copied on restart.

## Network & Data

- The plugin collects no telemetry, never uploads the whole vault, and manuscripts stay local by default.
- File enumeration: only the project root (default `小说/`) and its subfolders are walked; other notes in the vault are not scanned.
- Clipboard: written only when you click a Copy button, read only when you paste into the AI input; there is no background clipboard access.
- With AI features, the current conversation, selected body text, or reference blocks are sent to the model provider you configured in settings; you supply the API key yourself and requests go directly to that provider.
- With web search, query keywords are sent to the chosen provider (Sogou, 360, DuckDuckGo, Tavily, or Bocha).
- With AI and web search disabled, the plugin makes no external requests.

## Project Setup & Reset

- On first launch after a fresh install, **only the plugin's settings page opens**; no wizard pops up automatically, no folders are created, and nothing in the vault is changed — you decide after reviewing the settings. Setup and reset are reachable only from settings or the command palette, never from the writing homepage (to avoid misclicks).
- The wizard collects project name, project root, total word goal, planned chapter count, daily goal, start date, and project mode; on submit it creates 13 folders at once and gathers 10 system data files into `_系统数据/`. **First-time setup moves system files from old locations (move, not copy or delete); manuscript notes are untouched.**
- Reopening the wizard on an initialized project only updates planning info and never overwrites path settings; to change the project root, reset first and then set up again.
- "Clear project and reinitialize" (command / settings) is for "trial → real writing": the confirmation lists a real inventory (chapter count, word count, volume count, snapshot count, system file count) and every path to clear; in formal mode or with a large word count, **you must type the project name** to continue. Only whitelisted paths under the project root are removed (bypassing the chapter-delete guard) and moved to the **operating system trash** (recoverable); nothing outside the project root is touched. Clearing automatically opens the setup wizard and switches to formal mode by default.

## Behavior Notes

- The homepage, chapter tree, and File Explorer share a single chapter-statistics pass (one traversal, frontmatter word-count field preferred), so the numbers always agree without re-reading the whole vault.
- The top dashboard uses vertical columns: the word-count heatmap gets its own column (last 53 weeks, the final column is the current week; cells are not fixed pixels but flex evenly to fill the column and auto-scale; the summary reads "X days, X words written this year" by calendar year; cells spilling into last year are still colored but excluded from this year's total; the "less / more" color legend stays visible and the daily goal is no longer repeated); "Today's Overview" gets its own column (built on the former wide "Writing Progress" card, merged with date, weekday, and project day X, with the column name fixed as "Today's Overview" and a single goal-progress bar on the whole page); daily tasks and book planning each get a column. These book-level panels show regardless of whether a chapter is open (also visible in new projects, right after a reset, or when only viewing setting notes); a failing panel is skipped rather than blanking the whole page.
- Chapter deletion no longer intercepts the system Delete key: use the File Explorer context menu "Move to recycle bin (Mazi Novel)", or the context menu / 🗑 button on chapter tree or chapter outline cards, and the chapter moves to the in-vault recycle bin. The system Delete key and Obsidian's native "Delete" are left entirely to Obsidian (which uses the operating system trash). Recycled files are **kept permanently** for manual restore or permanent deletion.
- Each chapter keeps at most 20 snapshots; the oldest are removed automatically beyond that.
- All structured-data read-modify-write goes through a serial queue, avoiding lost updates from concurrent autosave and manual save.
- File Explorer labels read chapter frontmatter's word-count field directly (zero full-text reads) and refresh about 1–3 seconds after a write; only the chapter root is processed and other folders are unaffected. Disable at Settings → Community plugins → Mazi Novel → Chapter Tree. This feature relies on Obsidian's File Explorer DOM (there is no official API) and silently skips if a client upgrade changes the structure, without affecting other features.
- Maps rely on Excalidraw's non-public interface; if Excalidraw is not installed or its interface changes, maps fall back to opening as plain Markdown with a notice.

## Development

```bash
npm install
npm run build   # tsc type check + esbuild production build, outputs main.js
```

Source code is in `src/`: `main.ts` is the entry point, `*Store.ts` the data layer, `views/` the panels, `ui/` the modals, and `utils/` the utilities.

## License

MIT, see `LICENSE`.
