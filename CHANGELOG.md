# Changelog

## 10.3.0 — 2026-12-15

- **Continuous Show Run-Through & Calling Console (`联排`)**: Whole-show segmented timeline scrubber across all songs with automatic song-to-song transitions, expandable Pre-Show Readiness Check (`开演前逐曲体检`), `-5s` transition rehearsal, whole-show Lighting Calling prompter (`下一灯光` / `准备切灯` / `GO`), live stage lighting/pose/prop preview, and Live Lock (`演出锁定`).
- **Visual Lighting Desk & Preset Library**: Boundary-clipped SVG lighting visualization adapting to any stage shape and audience side, Try-Light preset bar with `恢复跟随` and `-5s` cue preview, smooth crossfades, actor follow-spot tracking, full Lighting Preset Library CRUD, and structured lighting parameters inside the Lighting Cue Prompter.
- **Offline Multi-Track Stem Mixer & Loudness Scanner**: 100% offline Web Audio mixer for Lead / Harmony / Instrumental tracks (`.mp3`, `.wav`, `.m4a`, `.ogg`, `.flac`) with Mute/Solo + headroom, live peak meters, gated RMS loudness scanner, soft-knee anti-clip limiter, and quick rehearsal presets.
- **Actor Poses, Pace Safety & Stage Polish**: Timed actor poses (`Standing` / `Seated` / `Kneeling` / `Lying`) with stage badges and Walkthrough HUD, physical stage width (`m`) and move pace safety badges (`静止` → `急跑 ⚠`), display-only offstage wing queueing, crowded label de-cluttering, and horizontal center alignment.
- **Universal 2.5D Perspective Stage, Simultaneous Dual-Origin Video PiP & Singing Extras**: Smoothly animated `2D ↔ 2.5D` perspective stage camera transition with direct actor dragging, marquee box-select, 4-direction audience projection, 3D walls/set props, and volumetric spotlight cones; always-accessible floating simultaneous rehearsal video (`同步视频` / `导入同步视频`) with independent **Video Origin** and **Stagebook Origin** sliders (`±3600s` offset, automatic wait/ended sync badge, smart mute default, and viewport-clamped dragging); offline Singing Practice self-recorder (auto-stopped on exit), `仅看我的唱段` filter, and printable personal script sheet with `tag:` role resolution.
- **Smooth Workspace View Transitions & Single-Click Pause Reliability**: Sliding gold tab-pill highlight and directional view entrance animations across `排戏`, `练戏` (`走位排练` / `大字练歌` / `排练视频`), `控台`, and `联排` (respecting `prefers-reduced-motion`); eliminated all double-click pause races across Edit, Walkthrough, Singing, Lighting Desk, Show Mode, Stem Mixer (`ctx.resume()` generation guard), and PiP video, plus Undo isolation for `lightingScenes` and 30Hz DOM stability fixes.
- **Native macOS Support**: Added `.flac` audio handling, microphone permission for local singing self-check recording, and native Save Sheet export for printable personal scripts.

## 10.2.0 — 2026-12-09

- **Standalone App Form & Storage Architecture v2**: Native macOS app (`Stagebook.app` / `.dmg`), Electron desktop shell, and Mobile PWA/Capacitor shell with built-in managed local library, same-origin zero-RAM media streaming (`stagebook://` Range), SHA-256 asset deduplication, incremental saves, Browser IDB v2 + OPFS storage, and QR-code LAN rehearsal-room sync.
- **Set Props & Handheld Props v2**: First-class separation between Large Set Props (tables, chairs with backrest direction, risers—rendered beneath actors with on-stage corner resize, 15°-snap rotation, and 1-click lock) and Handheld Props (orbiting shoulder badges, drag-to-actor curved arc handoffs, drag-to-table attachment that moves & rotates with furniture, dual-entry Actor & Prop inspectors, actor-bound timeline chips, and Walkthrough reminders).
- **Built-In Illustrated FAQ Handbook**: Offline 10-topic illustrated FAQ (`? → Illustrated FAQ` or `⋯ → Illustrated FAQ`) with custom vector stage diagrams, category filters, Chinese/English search, and 1-click jump buttons.
- **Expressive Choreography, Rhythm-Game Walkthrough & Trackpad Zoom**: Unified dance ripples + golden beat hits, live `🎹 Tap-to-Edit`, partner holds/hugs/spins, optional facing/turns, sharp-corner polylines, actor-bound timeline rows, osu!-style Walkthrough Approach Circles & 3-second Beat Runway, and native 120Hz trackpad two-finger pinch zoom.
- **Visible Startup Update Checker**: Shows an unobtrusive bottom-right status pill on launch (`Checking…` → `Up to date` / `Update available · Download` / `Offline · Retry`), with extended 12s timeout, automatic weak-network retry, and native macOS direct DMG downloads.

## 10.1.2 — 2026-11-30

- Show exactly matching voice lines once as a unison group, retaining all original voice identities and editable source parts. Octave, rhythm, lyric, and note-value differences remain separate.
- Edit a unison group together or select one source voice. Keep connected-passage previews in sync after Undo.
- Revise the separate Hamilton production with source-checked voice grouping and selected note-value corrections. Withdraw one mismatched Wait for It example from playback and keep its original data in the review archive. The remaining extracted voice data is a draft, not a fully verified performing score.

## 10.1.1 — 2026-11-18

- Select an existing light cue by time and label, then edit or delete it directly beside the timeline. Cue deletion can be undone.
- Right-click a cue marker, Control-click it on Mac, or select a cue and press F2 to open its editor. Live lock keeps these actions disabled.

## 10.1.0 — 2026-11-16

- Make editing, actor rehearsal, singing, rehearsal video, and the lighting cue prompter easier to switch between. Fullscreen keeps playback controls in reach and returns to the same workspace.
- Add an animated in-app walkthrough, searchable feature finder, and optional animated demonstrations for common controls.
- Add Japanese and Spanish alongside English, Simplified Chinese, and Traditional Chinese. Add settings for keyboard focus, tool reminders, and reopening rehearsal positions.
- Preview alignment and equal-spacing suggestions after blocking a formation. Choose an anchor performer before changing the spacing.
- Make A/B practice controls clearable by pressing the same marker again. Keep song positions and personal preferences in the local browser.
- Publish the complete 17-song Hamilton production as a separate download, with timed lyrics, audio, vocal practice data, current blocking, a rehearsal video, a lighting cue, and saved production history.


## 9.8.0 — 2026-11-16

- Mark any lyric as yours and add a short private rehearsal note.
- Open per-song harmony practice inside Stagebook with continuous staff notation, score search, synthesized preview, and editable pitches and note values.
- Join available passages into one practice range. Voice data travels with the production ZIP.
- Add a downloadable one-song rehearsal example.

## 9.7.1 — 2026-11-13

- Attach stage sketches to individual lighting cues. Select a cue marker and draw directly on the stage.
- Show the current cue's sketch in solid strokes and preview the next cue with a faint dashed overlay. The sketch changes with the cue text.
- Move shared sketches from older songs onto a cue of your choice.

## 9.7.0 — 2026-11-12

- Add a fullscreen Cue prompter for lighting operators, with a large countdown, cue text and a highlight when a cue fires.
- Place lighting cues on a zoomable timeline by dragging the playhead, then drag cue markers to adjust their time.
- Snap cues to the start of timed lyrics and keep them attached when the lyrics are retimed.
- Show the live stage, optional next positions and centered lyrics together. Draw stage annotations with undo and clear controls.
- Save cue text, timing and drawings per song in the existing version-1 production format.

## 9.6.0 — 2026-11-12

- Add a full-song rehearsal video workspace with a seek bar, fullscreen controls, and one recording per song.
- Keep recordings within 1080p bounds, retain the original file when it already fits, and allow any recording duration.
- Practice a marked segment with playback that pauses at its end and returns to its start.
- Carry rehearsal videos through production saves, cast handoffs, song duplication, and version history.
- Read and write ZIP media in sections to reduce memory use with large recordings.
- Show interpolated blocking as the timeline playhead is dragged.
- Add an undoable **Delete** action to each row in the production cast.

## 9.5.0 — 2026-11-01

- Keep large musical libraries in a small entry page and load each song's local media data only when needed.
- Avoid copying embedded audio/video into a second full HTML document during startup.
- Keep subsequent exports lightweight when connected media exceeds 8 MiB; retain original files for importing and editing.
- Keep all companion files beside the entry page when moving or sharing a lightweight package.


- Add per-step image/video reference attachments beside existing notes, with local 720p processing and a 120-second note-video limit.
- Preserve attachment files through save/import/share, standalone HTML, Undo, draft recovery and version history.
- Add single/multiple-song stage-video export, optional connected music, combined or separate outputs, and current/next lyrics at the bottom.
- Keep rehearsal-video duration independent of the note-video limit; restore the workspace after export or cancellation.
- Use native MP4/WebM recording and pause an export while the page is hidden.
- Add media validation, safe embedded JSON and localized controls.
- Copy image/video references and their bytes when duplicating a song; keep them available in the duplicate's saves and shares.

The production format remains version 1. Public downloads contain generic examples; user productions and recordings are not included.

## 9.4.1 — 2026-11-01

- Add a one-click Fullscreen stage button beside the central stage controls, available in Edit and Rehearse.
- Keep play/pause, current time and an Exit fullscreen button in a compact overlay. Escape also exits.
- Restore the existing layout and keyboard focus without changing blocking, the playhead or playback state.
- Use native fullscreen where available, with a window-filling fallback and bounded keyboard navigation.
- Translate controls into English, Simplified Chinese and Traditional Chinese.

Twenty-one automated suites passed, including native/WebKit transitions, denied requests, fallback, Escape and state preservation. A short independent-browser smoke check exercises the available fullscreen path; full cross-browser testing remains pending.

## 9.4.0 — 2026-10-30

- Add a lyric-focused Sing workspace with multi-role highlighting and readable other voices.
- Support bracketed singer tags, separately attributed parts within one line, and optional saved `speakerIds` assignments. Untagged lines stay neutral.
- Add previous/next own-line navigation, single-line and selected-passage loops with pickup, text sizes, and pitch-preserving speed controls.
- Ignore blocking pause markers during singing practice without changing production settings; restore the previous workspace and retain the current playhead on exit.
- Center followed lyrics inside their scroll container, including edge lines; browsing pauses follow until explicitly resumed.
- Contain long sidebar song titles, scroll overflowing selected/hovered titles, and honor reduced motion.
- Keep personal singing preferences local and provide English, Simplified Chinese and Traditional Chinese UI.

Validated with twenty automated suites and a short independent-browser smoke check, as requested. Full device/browser coverage and real-team singing sessions remain future work. Existing version-1 files remain supported. No private music, lyrics or production data is included.

## 9.3.0 — 2026-10-30

- Give the timeline the full workspace width and combine its tabs and zoom controls.
- Move actor delay, movement duration and absolute timing above the movement note.
- Move the stage hint outside the canvas; place entrance labels outward and clarify backstage labels.
- Redraw stage labels and timeline geometry when their containers resize, while preserving drag coordinates.
- Add four musical-inspired appearance palettes under More → Appearance: Phantom, RENT, Hamilton and Dear Evan Hansen. Hamilton is the initial default; the browser remembers later choices.
- Keep appearance separate from production content, actor colors, editing state and portable data.
- Unify typography, controls, focus and selection; simplify repeated borders and decorative gradients.
- Keep lyrics beside the stage in medium windows and provide drawers for side panels in narrow windows.
- Add 120 ms control feedback and 180 ms opacity reveals. Reduced motion disables those effects and makes lyric following immediate.

The design review used Impeccable guidance through manual critique and implementation, without its launcher or automated detector. Nineteen automated suites cover the existing editing workflows plus appearance persistence, Hamilton defaults and reduced-motion lyric following. See DESIGN-REVIEW.md for actual browser checks, layout tradeoffs and limits. Existing version-1 production files remain supported.

## 9.2.0 — 2026-10-30

- Keep optional production versions under More, with dates, times, names and descriptions.
- View or export past versions; restore with an automatic backup and Undo.
- Retain available historical MP3 bytes under content-derived asset names and identify music that was unavailable at capture.
- Add optional edition labels and change summaries to cast shares, and mark later data changes.
- Save the full history while sharing only current production data by default.
- Collect existing notes in one rehearsal list without duplicating shared text; add notes at the current step.
- Distinguish discussion, decisions and manual rehearsal checks; flag checks after related edits and identify broken links.
- Preview selected role/time-filtered notes and export a printable HTML notes sheet.
- Fix missing MP3 media types after ZIP extraction and normalize untyped/octet-stream files before playback.
- Retain imported audio in the assets available to draft recovery.
- Carry corresponding source with portable exports when embedded in the release app.
- Document the upgrade flow: save work, open the new HTML, then import data.

Validated with 18 automated suites and own-browser simulated editing, save/reimport, version restore/Undo and audio playback. Strict media-type regression covers the import fix; this is not a claim that every Safari version or browser/OS combination was tested. Real-team rehearsal validation remains pending.

## 9.1.0 — 2026-10-29

- Open song settings directly from Opening, including an empty song.
- Create productions, songs, actors and props with in-app forms.
- Place newly included cast members at separate opening positions.
- Seek beyond existing steps and extend the editing range without adding playback time.
- Pinch over the timeline to zoom around the pointer; retain horizontal browsing.
- Keep path editing open through Undo and Redo.
- Use consistent English step/movement terms and neutral timeline timing labels.
- Use Stagebook.html as the English portable entry point and support it in folder saves.
- Reopen saved packages at the production and song selected during export, with explicit library-saving scope.
- Fix deleting the active song or production so switching and Undo remain usable.
- Drag wall/backstage points and marks visually; move JSON into advanced settings.
- Remove ineffective reordering controls in timed mode; label prop details correctly.
- Expand musical-theatre and external-AI workflows, verify the AI guide import examples, and retain desktop exploration notes.

## 9.0.0 — 2026-10-29

This multilingual preview succeeds the local v8 editing release. The production data format remains version 1.

### Added

- English, Simplified Chinese and Traditional Chinese interface switching.
- Remembered browser preference and a language default in exported HTML.
- Localized menus, dialogs, shortcuts, validation messages and user guides.
- A shared offline translation system with protected production-text interpolation.
- An ongoing-development section and roadmap for future updates.

### Improved

- Longer labels wrap in menus and inspectors; compact toolbars remain scrollable.
- Compact lyric-panel controls make room for translated labels.
- The language selector stays accessible in narrow windows; sharing moves into More when needed.
- Switching language preserves the playhead, view, actor selection, zoom and existing production text.
- Lyric-panel caches refresh when the language changes.

### Retained from v8

- All new-action commands insert at the current playhead without changing the view.
- Actors have independent delays and movement durations.
- Endpoint editing preserves music time; deletion repairs automatically linked future starts.
- Offline audio and production data survive complete package round trips.

Public release assets contain generic samples only. Source is licensed GPL-3.0-only.
