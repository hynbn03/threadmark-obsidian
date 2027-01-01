# Your first five minutes with Threadmark

[한국어](guide.ko.md) · [What's new in this version](release.en.md)

Try planning a gallery visit. Write down the idea in **Record Studio**; use **Threadmark Timeline** to give it time. You can install just one plugin. Neither needs Day Planner.

**Upgrading?** Keep the existing plugin folders. Save drafts, back up the vault including `.obsidian`, then disable the plugins. Replace only `main.js`, `manifest.json` and `styles.css` in each installed folder. Leave `data.json` and your notes untouched. Restart Obsidian and enable the plugins again.

## Install once
1. Use the **Threadmark-version.zip** installer provided to you or download the installer from [Releases](https://github.com/hynbn03/threadmark-obsidian/releases/latest). Avoid GitHub's source archive.
2. Unzip outside your vault. In the vault, open the hidden `.obsidian/plugins` folder. Create the plugins folder if needed. Copy in `record-studio` and/or `daily-planner-custom`. Each folder should directly contain main.js, manifest.json and styles.css.
3. Restart Obsidian. In **Settings → Community plugins**, enable the plugins you trust. Look for **Record Studio** and **Threadmark Timeline**.
4. Open the command palette (Ctrl+P, or Cmd+P on Mac) and search **Getting started**. The buttons open real tools. No sample notes are created by the tour.

**Language.** Open either plugin's settings and find **Language · 언어** (Timeline: General). Choose Follow Obsidian, English or 한국어. Restart Obsidian after saving drafts. Korean Obsidian uses Korean; other languages default to English. The override is shared by both plugins for this vault on this device. Changing language never translates your writing, existing choices or category names.

**Check the installation.** In Community plugins, look for the `Threadmark` release number at the start of each description. Both descriptions should show the same release if you installed the pair. The separate plugin version numbers identify the underlying engines and may differ.

## Capture and find
1. Run **Record Studio: Quick note**. Enter “Visit the gallery”, add a link if you have one and save. A Markdown file goes into `기록실/`. This folder name stays the same across languages.
2. Run **Open Record Studio**, search for “gallery”, and open the result. Try **Choose a form to create a record** for a place, paper or book. You can leave optional details blank.
3. For a visit, add a date or location. Try **Open monthly calendar** or **Open places on map**. A map pin needs coordinates. External search, detailed maps and directions may send the query, visible region or selected locations to the chosen provider.

## Edit blocks

Start typing in the first data cell of a table or chart, or directly in the source of a formula, diagram or code block. Ctrl+Enter (Cmd+Enter on Mac) applies the block. Release the keys before pressing the shortcut again to save the record.

Use Shift+Tab at the first cell or Tab at the last cell to leave a data row. Page Up and Page Down move 20 rows in the same column. For a chart error, select the row and column button to edit the original value, even from preview. Choose **Source column** in column analysis to see how many rows will have a result before adding a column.

Pick a block below the body in Record Studio. Double-click the source or use the pencil in Preview to edit it. The layers button lists blocks with actions to select, duplicate or remove one from the body. Undo and redo block changes with the arrows. Save the record itself when finished. In an ordinary note, place the caret in editing mode and choose **Insert or edit block** from the context menu or command palette. Native undo applies.

For CSV or TSV, wait for the cells to update before applying. Editing a cell cancels a pending import. If you choose another file, only the latest file can load. Use `\$` for a literal dollar sign in a formula. The media list skips examples inside comments and links.

- **Tables and charts**: Paste spreadsheet cells or open CSV/TSV. The first row contains headers and the first column labels the rows. Up to 200 data rows and 16 columns. Select a cell to move, sort or remove rows and columns. Switch between tables and seven chart types. Converting to Markdown tables drops chart styling and series visibility.
- **Edit a point**: Click a point or bar in the editor preview to select its source cell. Tables show 20 rows at a time. Tab moves across and Enter moves down. Hold Shift to reverse. Enter adds a row at the end. Sorting, calculations, exports and saves include all pages.
- **Column analysis**: Select a number and add a column of differences, percentage changes, running totals or moving averages. This is a snapshot in the current order, not a live formula. Percentage changes after zero and incomplete moving windows are left blank.
- **Trends**: Scatter uses the first column as numeric X. For measurements on days 1, 2 and 7 use those numbers to preserve the spacing. Line charts use evenly spaced row numbers. Both support linear fits with slope and R² in Series summary. R² is omitted for constant data. Line charts also support 3- and 5-row averages. Trends do not imply causation or predict future values.
- **Reuse data**: Choose Details to copy a snapshot of the current worksheet. Running splits become seconds. Trip times and costs have different units; uncheck headers to plot them separately. Changes to the original list do not change the snapshot.
- **Charts**: Uncheck text columns to keep notes without plotting them. Averages ignore missing values. On narrow screens the eye expands the preview. PNG exports the picture; CSV exports the data. Without the plugin, a `threadmark-chart` block shows its JSON. Share PNG or Markdown tables for portability.
- **Images**: Search the vault or choose a file. Paste or drop into the record body. New files are copied to the attachment location only on insertion. Removing an embed or cancelling the outer record keeps the file. Width changes affect display only. PNG, JPEG, GIF, WebP, BMP and AVIF, up to 20 MB per import.
- **Source changed**: If an image changes or a short link points to a different file, reopen the editor and check the path and preview. In a regular note, keep the original tab and selection active until you apply the change. Cancelling after the file has already been copied leaves it in the attachment folder.
- **Math, diagrams and code**: Enter LaTeX without delimiters, or wrap selected terms with templates. Turn lines into a flowchart via From list. Edit complex Mermaid directly. Code supports search and replace, folding, indentation, JSON formatting and read-only mode. Record previews do not execute code fences or other plugin commands.

## Make time
1. In **Threadmark Timeline → General**, select an existing **Daily Notes folder**. With no folder specified, a missing daily note may be created at the vault root.
2. Run **Open timeline**. Check the date. Use **Quick add to timeline**, enter `09:00-09:30 Visit the gallery` and press Enter. Use 24-hour times; natural-language dates and initial consonant shortcuts are Korean features.
3. Run **Open weekly timeline** and drag the task to another day. **Change scheduled date only** edits the date on the task line in its original note. **Move source too** moves the task and nested items into the target daily note.
4. With both plugins enabled, use **Timeline Events & Records** to see tasks and records for the same day. External calendar feeds are read-only. Rescheduling a local task edits Markdown, not Google or Samsung Calendar.
5. Before choosing **Create linked record**, give the task a unique block ID at the end of its line, for example ` ^visit-01`. With **Change scheduled date only**, the link follows the task while the record keeps its original date and text. If you duplicated the ID, change it on the copy, not the original. Threadmark does not guess which task to follow in a different file.

**When a title also contains a time**, write `- [ ] #task [[Interview 08:00 - 09:00]] 13:00 - 14:00 Review`. This task starts at 1 PM. Keep schedule fields and tags outside links and inline code. Moving the card leaves the linked title intact.

**Keep examples out of the planner.** Put `%%` on separate lines above and below a sample list, or wrap it in `<!--` and `-->`. Commented tasks do not count toward your schedule or completed time. Edit inline comments in the source note. If a move or deletion would split a comment or code block, check its delimiters and indentation in the note first.

Hiding a calendar also removes its events from the library agenda. A delayed response from a different calendar cannot bring them back. Linked notes and the original ICS file remain intact.

## Schedule tasks without a time

In a narrow week view, the number beside the inbox icon counts unscheduled tasks. Scroll the grid sideways for more days. In Record Studio, the sliders icon in the header opens **Manage forms**.

1. Write `- [ ] Book gallery tickets` in a note. Open **Unscheduled Task Inbox** in the daily or weekly timeline and search for “gallery tickets”.
2. Drag the task to a time slot, or select it and use **Schedule manually**. In the time picker, select AM or PM, then the hour and minute.
3. For a batch, use **Auto-schedule**. Adjust durations and the buffer, then review the suggested slots before confirming. Priority and deadlines affect the order. Tasks that do not fit stay in the inbox.
4. **Undo** and **Redo** on the timeline apply to the whole batch. If the source note moved or another note replaced it at the same path, close the preview and select the tasks again.

## Make a tool (1.1.0 and later)
1. Open **Toolbox** from the command palette. To work on just your search results, search the library first and choose **Tools**.
2. Open **Weekly practice minutes**. Each week starts on Monday. Select a week to see its records, then **Draft results** to link those records in a new draft without changing the originals.
3. Choose **Make a copy**. Add a rule for sessions of at least 30 minutes, rename the tool, check the total in the preview and save. Search for your new name in the command palette to run it again.
4. **New tool** also works with custom forms. For **Recall practice**, choose a prompt field and an answer field. Blank or identical pairs are skipped.

## Reports (1.2.0 and later)

Run **Open statistics**. Move the tab to a sidebar or split it like any other Obsidian view.

- **Records**: select multiple forms or choose one for field-specific measures, dates and groups. For example, sum practice minutes by section and week. Filters can also use a tool you saved earlier.
- **Files**: inspect ordinary Markdown notes without importing them. Filter by folder (including subfolders) or any of the listed tags. Compare links, headings, tasks and byte counts. For a numeric property, enter its exact key such as `cost`, click outside the field, then select it as the measure. Properties must be single strings or numbers. Numeric calculations skip missing and invalid values.
- **Time** requires both plugins from this package. Run **Time breakdown**, group by area (`#area/Study`), topic (`#topic/English`) or task name, then choose **Pivot table**. Click a cell to inspect the source notes. Only dates with entries are shown. Weeks start on Monday.

Planned time includes completed blocks. Completed time uses the scheduled length of checked tasks, not stopwatch data. Without overlap counts the union of intervals, even across groups. Two one-hour blocks overlapping by 30 minutes count as 90 minutes. Blocks crossing midnight are split; a start alone uses the planner's inferred duration. All-day, cancelled, external and repeating events are excluded.

Check rows and pin files to follow a fixed set of paths. Reselect them after moving or renaming files. Unpin and save filters to include new matches automatically. **Save report** keeps the filters and layout. In a note run **Insert saved report**, then pick a name. Reading view and Live Preview display the current report. Deleting its definition disconnects the embed. **Copy table** exports static Markdown instead, with pivot cells listed by period, group and value.

## Activities and goals (1.3.0 and later)

1. Run **Activity timer** or right-click a record or timeline task. Start, then use the status bar to pause, resume or stop. The timer uses wall time even if Obsidian closes. The current session is local to this device and vault. Pause to trim whole minutes from the end before saving. Use **Manual entry** for a missed activity.
2. **Stop and save** creates a separate Markdown log tagged `#activity`. Source records and task status stay unchanged. Keep the internal `$activity` property intact. **View actual time** counts saved intervals, removes overlap and splits at local midnight. With both plugins, choose **Actual − planned** to compare by area or topic.
3. Open **Activity goals** and choose a daily, weekly or monthly target for all sessions, an area, a topic or an exact activity name. Weeks start Monday. Each goal shows the previous full period. Start from a goal to reuse its scope or copy its embed into a note. **Goal review** opens an editable draft.

**Retrying a save**: After a failed save, check the original intervals and the minutes to trim. If the timer says the log is already saved, choose **Stop and save** again to clear the timer without duplicating the log. Resuming an unsaved session cancels the trim.

Manual entry uses the timeline's clock picker and duration presets when installed. With Record Studio alone, type `9:30 AM` or `0930`. Entries must end in the past. A running clock keeps counting while the app is closed. Pause before leaving to exclude that time.

## Chain tools (1.3.0 and later)

Choose **Chain tool** on a saved tool to feed matching records into another tool for the same form. For instance, filter practice sessions to at least 30 minutes, then sum their duration. Set **Input records** back to all records to unlink. Remove links from downstream tools and reports before deleting their input.

Send a selected group to other tools or the workbench for a one-off analysis. The statistics button links a saved tool dynamically when run without a subset. Groups and filtered results pin matching paths instead. Supported measures and grouping carry over.

If dates or categories change, a selected group or pivot cell may be empty. The selection stays in place so unrelated records do not appear. Matching records return automatically. Clear the selection to see the full results.

## Build an itinerary

In the editor, open **Search map and drop pin**. An address lookup sends the query to Photon only when you search. You can enter latitude and longitude or use the default offline map instead. Focus the map, pan with the arrow keys and press Enter to select the center.

Choose a result, apply the pin and save the record. Changing the query temporarily disables the previous coordinates. Restore the original query or choose another result. Replacing or removing a pin keeps your existing place hierarchy.

Search for a place or a record, then press Down Arrow to focus the first result. Press Esc in the list to return to search. On the first page of the full map, refining a query keeps the current zoom when the same places remain in the same order. Korean initials work too: for example, `ㄱㄹ` matches `강릉`.

Open Daily itinerary in a trip plan. New map plans bring in travel, buffers and visits as independent rows. For an existing plan, use From map in an empty list. You can also start without pins. Set departure under Time & place. Use Fixed time for reservations. Without a start time, the first fixed time and known durations can determine a same-day departure.

Try an 08:00 departure, a 20-minute bus ride, 40 minutes at the market and a 15-minute walk to a 09:00 booking. The schedule shows a 15-minute delay. Skip the market and the delay becomes a 25-minute wait. Skipped stops stay saved until included again. Insert transfers, meals or luggage storage below any row. Use Next day for an overnight break and give the first stop a time. A blank duration is unknown, not zero.

Save and open a date in the calendar to jump to that day's first step. Calculations use a single local clock, user-entered durations and entered KRW amounts. They do not fetch live travel times or rewrite the map, timetable or note body.

## Insights

When search results contain detailed records, choose **Compare details** in Record Studio. The scope uses the matching file paths at that moment. Search again or clear **Search results** with × to include new files. Clearing this scope also resets individual source choices. The library icon returns to Record Studio.

**Source notes** counts selected notes against all notes matching the analysis filters. Search inside the list to select or deselect only matches. The chart icon next to the details table opens Statistics for each contributing note once, across all pages. Saved reports support up to 2,000 pinned files.

Choose **Insights** in Statistics or run **Open insights**. Filter by period and tag. Select a note name to open the source. Copy and CSV export include all matching rows, not just the first page.

- **Health & fitness**: see training minutes, running distance, volume, days with meals, latest body measurements, recorded doses and upcoming dates from visits logged in the period.
- **Body composition**: create a measurement from Routines and reminders. Choose weight, body fat percentage, skeletal muscle, waist, fat mass or body water. Compare devices separately. The chart uses the last valid reading per day and metric. The table keeps individual entries.
- **Food & exercise**: compare energy, protein, carbs or fat with minutes, distance or volume. Only dates with both measurements enter the chart and averages. If one logged meal lacks the nutrient, its daily total stays blank. These are observations, not evidence of causation or medical advice.
- **Growth**: use matching skill names on goals and practice sessions. Success rate is total successes divided by total attempts. Review current goals, feedback, retries, routine days and changes from the preceding period of equal length.
- **Compare details**: choose a form, expand Source notes and filter by title, detail, note or reference. Rows use their own date, then a record date or the creation date. Skipped stops and day separators are excluded.

Health and growth activity uses logged dates through today. Missing values are not zeros. Parent measurements take precedence over detail totals. **Live chart** stores your filters locally for this vault and copies a code block. Paste on a blank line. Other devices do not receive your filters. Unlinking disables all copies of that code on this device. Check source notes, exports and visible records before sharing.

**Figures**: enter a caption or choose **Mark region** and drag over the preview. Add up to 24 annotations. Use **Copy figure reference** in the material list and paste on a new line in the same note. Numbers follow the order of figures. Annotated images use a plugin block. Check their paths after moving attachments. Plain images still use standard embeds.

## Choose a time

In the Timeline task editor, paste a range into either time field. Use `11:00 PM - 1:00 AM` for an overnight task or `23:00 - 01:00` from a note. Specify AM or PM at both ends when using the 12-hour format. Check the resulting duration before saving.

Use the clock icon or Down Arrow in Record Studio or Timeline. Choose AM or PM and an hour from 1 to 12, then a minute to apply immediately. To keep the current minute, choose just the hour and press the check mark. Esc or clicking outside discards a pending choice.

The minus and plus controls adjust one minute at a time. You can also type `928` for `9:28 AM`. **Now** uses the local clock immediately. The eraser clears only optional times, not the date or place. 12 AM is midnight and 12 PM is noon. Only supported end fields offer **End of day**. The history icon opts into frequent times. Up to three suggestions come from the last 30 selections on this device. Turning it off clears that history.

## Routines and reminders (1.4.0 and later)

Use the library bell or run **Routines and reminders**. Open **Log** to choose a form.

In **Add reminder**, separate times with commas, e.g. `9:00 AM, 8:30 PM`. Korean periods and `09:00, 20:30` also work. Enter up to 12 distinct times: `9:00 AM` and `09:00` count as the same time. Changing the display language preserves snoozes and acknowledgments.

- **Run / Workout**: enter kilometres, whole minutes and extra seconds. A 5 km run in 25 minutes yields 5:00 /km. Uniform sets use sets × reps × load. Record variations separately.
- **Meal log**: log one meal at a time. Compare daily nutrient totals in the workbench. (2/3) means two of three entries supplied that value. Blank is not zero. No nutrients are inferred.
- **Medical history**: separate observations, documented findings, tests with units and questions. Follow-up visits and practice retry dates appear on the calendar. Reminders are separate.
- **Medication / Injection**: choose a form, name, local times (up to 12, comma separated), repeat and dates. Reminders remain independent of edits and deletions of the original note. Acknowledging dismisses the reminder only. Enter the actual product, date and time yourself, with optional amount, unit, site and observations. No dose or schedule is recommended.
- **Skill goal / Focused practice / Care routine**: track a metric from baseline to target, hand off a drill, compare successes against attempts, add recall cards and see the latest streak. Choose a timer destination and an optional focus alert. Timing continues after the alert. The log and the tracked session use one note. Changing form minutes later does not rewrite measured time.

Reminders run only on this device while Obsidian runs, with same-day catch-up and a ten-minute snooze that can cross midnight. Background restrictions, sleep and app closure can prevent delivery. Do not rely on these as medical or emergency alarms. Notes, local drafts and reminder names are plain text. Check sharing and sync settings.

## Custom forms and syntax (in-app guide)

Open **Forms & syntax guide** anytime from the book icon in the Record Studio header, **Manage forms → Guide**, the command palette, or **Settings → Record Studio**. Both **Create custom form** and **Import forms** also include collapsible syntax tips and an **Insert sample** button.

- **Field types & defaults**: `text`, `long` (multiline), `date` (default `today` or `YYYY-MM-DD`), `number` (numeric defaults only), `url` (`http://` or `https://`), and `select` (comma-separated options; default must match an option).
- **Form JSON packs**: top-level `{"version": 1, "types": [...]}`, `id` starting with `user-` (lowercase letters, digits, hyphens), up to `1 MiB` / `100` forms per pack and `100` fields per form.
- **Inline document form sheet & live Markdown reflection**: open any Record Studio note in a normal Obsidian tab to edit its structured form directly inside a clean top card above your Markdown editor—no cramped modal required. Filled fields are automatically reflected into the real `.md` body as a clean Markdown summary callout (toggleable with **Reflect in note**).
- **Zero-syntax folder default forms**: right-click any folder → **Set folder default form** so every new blank note created in that folder automatically adopts that form with zero template syntax. Or run **Create new form note** to create and open one immediately in your current folder.
- **Record files (`*.md`)**: right-click any Markdown note anywhere in your vault → **Apply Record Studio form here** to keep its original folder, Markdown body, and existing YAML properties intact while tracking it in Record Studio. Clicking a card in Record Studio opens the full note tab directly. New quick notes still default to `기록실/`.

## Upgrade and troubleshoot

Switching languages does not translate saved choices or notes. A previous choice can still appear in its original language. Existing multiline text expands even in a normally single-line field; editing another field keeps its original line endings.

**If the library opens in read-only mode:** Some settings may be damaged. Valid forms and views can still appear. Do not recreate missing items or delete the settings file. Keep a separate copy of unfinished edits, disable the plugin, then back up `.obsidian/plugins/record-studio/data.json` and the `기록실` folder. Restore settings from a known good copy and re-enable the plugin.

**Timeline save warning:** if the settings file changed elsewhere or can only be read in part, Timeline pauses settings saves, including recurring events, column positions and calendar connections. A custom week with invalid days or hours falls back to a full week. Unreadable settings pause automatic marker conversion. Adding tasks and relocating sources are blocked if the daily note folder cannot be determined. Changes may only appear temporarily. Keep a copy of unfinished edits, let sync finish, then re-enable Timeline. If the warning persists, disable Timeline, back up `daily-planner-custom/data.json` and compare it with a known good copy. Check ordinary tasks in the original notes. This check is not a cross-device lock.

**Draft protection:** drafts are local to this device, not synced notes. If recovery data changed or a storage warning appears, save your edits in a separate note before closing the editor. Save work in other windows, restart Record Studio and compare the recovered draft. A conflicting edit can be saved as a copy to keep both versions. A forced shutdown can lose the most recent edits.

- Already using Daily Planner Custom? This is the same plugin ID with a new display name and standalone views. Do not install a second copy under a different folder name. The separate third-party Day Planner is not replaced. Its view enhancements are not part of this edition.
- No commands? Check for an extra folder inside plugins, restart Obsidian and verify the switch. Missing records? Check `기록실/` in the correct vault. Do not rename that folder or paste unrelated notes into it to import them.
- [Report an issue](https://github.com/hynbn03/threadmark-obsidian/issues) with the plugin version, Obsidian version, language and steps. Remove private text, paths, coordinates and calendar URLs first.

## Detail tools by form

Expand the list below the editor toolbar. Add up to 180 items individually or paste one per line, with a tab before the second field. Filter pending items, copy Markdown or open outstanding dated tasks in the calendar. Custom forms use Next actions. Switching forms and saving converts the previous list to readable text in extra fields.

- Practice cards with both a prompt and an answer. Use Retry or Got it, then practice only pending items.
- Copy draft combines accepted revisions with the remaining original text. Repeated source labels are detected by text comparison only.
- Use totals copies complete measurements into empty fields for runs, identical exercise sets, meals, recipes, routines and drills. Mismatched values stop the transfer. This is a one-time copy. A check mark on a medication or injection observation does not record use.

| Form | Detail tool | Main inputs |
| --- | --- | --- |
| Quick note | Next actions | Task · Prerequisite · Next step |
| Bookmark | Saved excerpts | Key point · Section or link · Use in |
| Archive entry | Preservation checks | Copy or version · Storage location · Restore test |
| Lecture notes | Concept recall | Concept question · Model answer · Common confusion |
| Research paper notes | Evidence matrix | Claim · Page, table or figure · Evidence and counterexamples |
| Certification prep | Section scores | Subject or attempt · Weak area · Retake plan |
| Language practice | Phrase recall | Meaning or situation · Target phrase · Usage and nuance |
| Mistake log | Retry cards | Problem and conditions · Solution and answer · Cause of error |
| Reading log | Reading markers | Passage or thought · Page or chapter · Interpretation and links |
| Book writing | Scene revisions | Scene or intent · First draft · Revision |
| Poetry writing | Line variants | Stanza or line · Original line · Alternative line |
| Research paper writing | Citation audit | Claim in draft · Location or DOI · Source evidence and scope |
| Data prep | Transformation log | Transformation · Rule or script · Reason for exclusion |
| Source review | Source triangulation | Question · Source A · Independent source B and differences |
| Job portfolio | Impact evidence | Contribution · Deliverable · Before and after metrics |
| Résumé and CV | CV revisions | Requirement · Original wording · Outcome-focused wording |
| Company profile | Company trends | Metric and unit · Periods compared · Filing reference |
| Job role research | Role requirements | Requirement · Evidence or experience · Gap to close |
| Restaurant log | Order breakdown | Dish · Options · Reorder notes |
| Things to do | Activity budget | Admission or rental · Terms · Cancellation |
| Personal tastes | Preference ranking | Candidate · Liked · Disliked |
| Places | Access checklist | Facility or area · Access route · Constraints or contact |
| Fragrance log | Scent evolution | Scent change · Notes and intensity · Conditions and drydown |
| Recipe | Cooking sequence | Step · Ingredients and quantities · Heat and cues |
| Destination | Local itinerary | Place or activity · Transit or booking · Alternative or note |
| One-line journal | Time breakdown | Activity · Energy · Next adjustment |
| Decision log | Weighted ranking | Alternative · Rationale · Uncertainty |
| Project meeting notes | Action register | Decision or action · Owner · Acceptance criteria |
| Consulting Meeting Notes | Client follow-ups | Request or promise · Owner · Delivery result |
| Service Incident Log | Incident timeline | Event or action · Signal · Outcome |
| Work Handover | Handover checks | Task · Recipient · Independent run |
| Design Critique | Design changes | Screen or problem · Original design · Change and validation |
| Field Observation Log | Observation log | Time and site · Observed fact · Interpretation or alternative |
| Oral History Interview | Interview index | Timestamp and topic · Verbatim quote · Interpretation and permissions |
| Performance Practice Log | Tempo changes | Bars or section · Practice method · Unstable passage |
| Photo Shoot Log | Shot list | Scene · Framing or lens · Required shot or file |
| Equipment Maintenance Log | Parts and labor | Part or service · Specification or vendor · Warranty or receipt |
| Trip Planner | Daily itinerary | Place or activity · Transit or booking · Alternative or note |
| Home Inventory | Stock by location | Item or variant · Storage location · Expiry or condition |
| Borrowing and Lending Log | Partial returns | Item and quantity · Other party · Condition and receipt |
| Plant Growing Log | Plant care | Care task · Observed condition · Next check |
| Workout | Training sets | Exercise or set · Effort and rest · Form and condition |
| Run | Running splits | Segment · Slope and surface · Perceived effort |
| Body composition | Body metric comparison | Measurement site and unit · Method · Changes in conditions |
| Medical history | Visit questions | Question or test · Clinician response · Follow-up |
| Medication log | Medication observations | Observation time · Reported change · Question for clinician |
| Injection log | Injection observations | Time and site · Observation · Question for clinician |
| Meal log | Meal breakdown | Food and portion · Label basis · Ingredients or notes |
| Care routine | Routine steps | Action · Trigger · Short version |
| Skill goal | Milestones | Milestone · Pass criteria · Evidence or link |
| Focused practice | Drill results | Drill · Feedback · Retry strategy |
