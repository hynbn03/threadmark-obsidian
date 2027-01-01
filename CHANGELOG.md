# Threadmark 1.8.2

- The inbox count and quick menu now fit together in narrow week views. Record Studio uses compact toolbar icons where space is tight, shorter sort labels and a singular count for one result.

- A pending scheduling preview no longer edits a replacement note, even when the path, line number and task text match.

- Commented examples no longer appear on the timeline or in the inbox. Renaming a task preserves inline comments. Moves and deletions stop if they would split a comment or code block.

- Moving, rescheduling or editing a task now leaves times inside links and inline code untouched. Quick entry, linked records, timers and time reports ignore example tags. The task editor also recognizes a start time without an explicit end.

- A task with a unique block ID in the same file keeps its record link across rescheduling, undo and redo. Duplicate IDs and replacement notes at the old path no longer take over that connection.

- Recurring calendars with named time zones now honor UTC exclusions and the last occurrence. A rescheduled event can find notes linked to its original time even if the override uses UTC.

- Hidden or disconnected calendars leave the agenda immediately. A slower response from another calendar can no longer restore old events.
- Enter multiple reminder times as `9:00 AM, 8:30 PM` or `오전 9:00, 오후 8:30`. Existing times and snoozes are preserved. Reminders retry after a temporary device storage failure.
- The timer keeps your correction separate from measured intervals. If the log is saved but the timer is still open, choose **Stop and save** again without duplicating the log.
- If library preferences are damaged, readable items remain available and writes are blocked. Tools and statistics no longer expand an empty selection to all records.
- The media editor ignores repeated keys and IME composition during apply, then restores focus. Insertion stops if the selected image, active note or selection changes.
- A slow spreadsheet import can no longer replace newer edits. The media list ignores examples inside comments and links, preserves escaped dollar signs in formulas and keeps images below tables separate.

- Changing the address prevents the previous pin from being applied to a new search. Held keys and IME composition no longer retrigger address searches. Focus the map and use the arrow keys and Enter to choose a location.

- Timeline can open with partially malformed preferences. It pauses automatic marker conversion and avoids creating tasks in a different location if the daily folder setting is unreadable. Dates that do not exist are no longer used for marker conversion.

- If a custom week has invalid days or hours, Timeline opens the full week without overwriting the settings file. Record Studio can reopen multiline fields with Windows line endings and preserves them when other fields change.

- Timeline checks settings before and after saving to avoid overwriting changed recurring events or column positions. Conflicts remain visible in settings. A failed calendar removal keeps the existing connection details.
- Record Studio verifies draft writes and rechecks original files after indexing on startup. Refining a map search without changing the results keeps pins and zoom in place. Korean initial search and note lookup are faster.

- Paste a full range such as `11:00 PM - 1:00 AM` into either time field of the task editor to set both times. Overnight ranges, Korean display times and existing note formats are supported.
- Compact Record Studio panes now keep more of the first result visible, even with drafts waiting to be resumed.

## Threadmark 1.8.1

- Open **Compare details** from Record Studio search results, then send just the contributing notes to Statistics. Source choices follow the current date, tag and text filters. Bulk actions affect matches only.
- Jump to the original cell from a chart validation error. Choose the source column for a calculation, move between pages by keyboard and see the pinned file limit before saving a report.

## Threadmark 1.8.0

- Navigate 20-row pages by keyboard, inspect a numeric column and add calculated columns. Click a point or bar in the chart editor to select the source cell.
- Plot numeric X coordinates, fit linear trends, inspect slope and R², or add a moving average to line charts. Data and display controls are separate. Motion follows reduced-motion preferences.
- Reuse unchanged reports and charts and speed up dense calendar layouts. Existing notes are not automatically converted.

## Threadmark 1.7.0

- Both pickers use a 12-hour clock with AM and PM. Frequent times are opt-in.
- Insights combines health and fitness, body trends, food and exercise, growth and detail comparisons across notes. Embed live charts or export a table as CSV.
- Added body measurements, weekly average weight, image annotations, figure numbering and cross-references.

## Threadmark 1.6.1

- Record Studio and Timeline now share a 24-hour picker with AM and PM sections, a separate minute grid, one-minute controls and Now.
- Picking an hour is provisional. Choose a minute or the check mark to apply. Escape or click outside to discard a pending choice.

# Threadmark 1.6.0

- Insert and edit tables, six chart types, vault images, LaTeX, Mermaid and syntax-highlighted code in Record Studio and ordinary Markdown notes.
- Reuse detail lists and spreadsheet data, choose chart series, preview blocks, turn lists into diagrams, inspect summaries and export PNG or CSV.

# Threadmark 1.5.0

- Build daily itineraries with stops, transfers, fixed bookings and day breaks. Simulate skipping a stop and check waits, delays and costs without changing the original map.
- All 50 forms now have tailored lists, from recall cards to running splits. Paste lines, reorder items and copy Markdown. Calendar links and copying totals to empty fields are available for supported lists.

# Threadmark 1.4.1

- Record Studio now uses a 24-hour picker for time and place, route planning, manual activity times, medication and injections. Timeline is not required.
- Choose an hour and minute, or type 928 for 09:28. Now uses the local time. Clear removes only the optional time, leaving the date and place intact.

# Threadmark 1.4.0

- Record Studio → Routines and reminders. Nine new forms for fitness, health, meals, medication, injections, habits and skills. 50 forms and 70 tools in total.
- Live metrics, four comparison modes and calendar follow-ups. Save a timed activity directly to a dedicated form and set an optional focus target.
- Local one-time, daily and weekday reminders, multiple times and a ten-minute snooze. Requires Obsidian to be running. Acknowledging does not log medication use.

# Threadmark 1.3.1

- Identical start and end times and 24:00 starts no longer occupy the timeline. Completed-time details only list completed blocks.
- Protect timers, activity totals and tool-backed reports against conflicting changes. An unreadable timer can be backed up locally before resetting.
- Preserve manual timing drafts and keyboard focus, warn about missing pinned files and reveal statistics after nested tool runs.
- Interpret recipe quantities, inventory units, loans, handovers, incident status and visits consistently across Korean and English.

# Threadmark 1.3.0

- Track an activity from a task or record, pause and resume, trim time before saving, or log a completed interval by hand. Each saved session is a separate Markdown entry.
- Compare actual and planned time. Set daily, weekly or monthly goals, embed progress and draft a review.
- Chain tools by selecting saved inputs. Send a result set to another tool, the workbench or statistics.

# Threadmark 1.2.0

- Statistics for records, Markdown metadata and timed tasks. Filter by form, folder, tag, date or pinned files.
- Inspect source notes from a chart or pivot cell. Save a report, insert a live embed or copy a static Markdown table.
- Update both plugins for time statistics. Completed blocks stay off the timeline. Their scheduled lengths are not tracked activity.

# Threadmark 1.1.0

- Toolbox: run 54 tools across 41 built-in forms on search results or selected records.
- Create a tool: copy a preset or configure rules, metrics, grouping, sorting and recall practice for your own form.
- Run saved tools from the command palette or assign hotkeys.
- Drafts link only the current group's sources. No separate record is created until you save.

# Threadmark 1.0.0

## Record Studio 0.19.0 and Threadmark Timeline 0.34.1

- One installer with two independent plugins. Follow Obsidian or choose English or Korean in either settings tab.
- New Getting started commands open guided actions without adding sample notes.
- Threadmark uses its own day and week views. No Day Planner installation or changes to its settings.
- Existing vault paths, plugin IDs, travel schedules and historical sort markers remain compatible.
- Quick entry accepts explicit 24-hour times. Natural-language dates and initial consonant shortcuts are Korean features.
