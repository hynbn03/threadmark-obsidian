# Your first five minutes with Threadmark

[한국어](https://github.com/hynbn03/threadmark-obsidian/blob/main/suite/guide.ko.md)

Try planning a gallery visit. Write down the idea in **Record Studio**; use **Threadmark Timeline** to give it time. You can install just one plugin. Neither needs Day Planner.

## Install once
1. Download **Threadmark-1.0.0.zip** from [Releases](https://github.com/hynbn03/threadmark-obsidian/releases/latest). Use the release asset, not GitHub's source archive.
2. Unzip outside your vault. In the vault, open the hidden `.obsidian/plugins` folder. Create the plugins folder if needed. Copy in `record-studio` and/or `daily-planner-custom`. Each folder should directly contain main.js, manifest.json and styles.css.
3. Restart Obsidian. In **Settings → Community plugins**, enable the plugins you trust. Look for **Record Studio** and **Threadmark Timeline**.
4. Open the command palette (Ctrl+P, or Cmd+P on Mac) and search **Getting started**. The buttons open real tools. No sample notes are created by the tour.

**Language.** Open either plugin's settings and find **Language · 언어** (Timeline: General). Choose Follow Obsidian, English or 한국어. Restart Obsidian after saving drafts. Korean Obsidian uses Korean; other languages default to English. The override is shared by both plugins for this vault on this device. Changing language never translates your writing, existing choices or category names.

## Capture and find
1. Run **Record Studio: Quick note**. Enter “Visit the gallery”, add a link if you have one and save. A Markdown file goes into `기록실/`. This folder name stays the same across languages.
2. Run **Open Record Studio**, search for “gallery”, and open the result. Try **Choose a form to create a record** for a place, paper or book. You can leave optional details blank.
3. For a visit, add a date or location. Try **Open monthly calendar** or **Open places on map**. A map pin needs coordinates. External search, detailed maps and directions may send the query, visible region or selected locations to the chosen provider.

## Make time
1. In **Threadmark Timeline → General**, select an existing **Daily Notes folder**. With no folder specified, a missing daily note may be created at the vault root.
2. Run **Open timeline**. Check the date. Use **Quick add to timeline**, enter `09:00-09:30 Visit the gallery` and press Enter. Use 24-hour times; natural-language dates and initial consonant shortcuts are Korean features.
3. Run **Open weekly timeline** and drag the task to another day. Choose **Change scheduled date only** to leave the original note in place. The other option moves the source task and nested items into the target daily note.
4. With both plugins enabled, use **Timeline Events & Records** to see tasks and records for the same day. External calendar feeds are read-only. Rescheduling a local task edits Markdown, not Google or Samsung Calendar.

## Upgrade and troubleshoot
- Already using Daily Planner Custom? This is the same plugin ID with a new display name and standalone views, not another copy of that plugin. The separate third-party Day Planner is not replaced. Its view enhancements are not part of this edition.
- Back up the vault, finish drafts, turn the plugin off and replace only main.js, manifest.json and styles.css. Keep data.json, notes and backups. Never install copies under a second folder name.
- No commands? Check for an extra folder inside plugins, restart Obsidian and verify the switch. Missing records? Check `기록실/` in the correct vault. Do not rename that folder or paste unrelated notes into it to import them.
- [Report an issue](https://github.com/hynbn03/threadmark-obsidian/issues) with the plugin version, Obsidian version, language and steps. Remove private text, paths, coordinates and calendar URLs first.
