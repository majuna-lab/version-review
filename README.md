# Version Review

Read a note one section at a time and see what changed from its previous version.

Version Review is made for notes you keep in versions, such as plans, specs and proposals saved as `Topic_v1.md`, `Topic_v2.md` and so on. Open a version and review it with your team like a slide deck. Changes since the previous version are marked, and you can fix things on the spot and save the next version.

## Features

- **Section by section.** Each `##` section fills the tab. Long sections pause at every `###` heading.
- **See what changed.** New words are shown in orange. Removed words and lines are shown struck through in gray.
- **Edit in place** (Pro). Click a line to edit it, or press `E` to edit the whole section.
- **Save the next version** (Pro). Press `⌘S` to save a new file next to the original, with the version number and date updated.
- **Highlights** (Pro). Drag over text to highlight it. Highlights are saved as `==text==`.
- Images, tables and links render the same way as in your note. Scripts inside notes never run.
- The interface is in Korean when Obsidian's language is set to Korean, and in English otherwise.

## How to use

1. Open a Markdown note.
2. Run **Version Review: Open current note** from the command palette, right-click the note in the file explorer and select **Open in Version Review**, or select the ribbon icon.
3. Press `Enter` to move forward and `↑` to go back. Press `?` to see all shortcuts.

To compare with the previous version, add a `previous` link to the note's properties:

```yaml
---
version: v2
previous: "[[Topic_v1]]"
---
```

### Shortcuts

| Key | Action |
| --- | --- |
| `Enter` · `↓` · `Space` | Next |
| `↑` · `Backspace` | Previous |
| `⌘↑` | Back to top |
| `Esc` | Finish |
| `D` | Show or hide removed text |
| `+` · `−` · `0` | Text size |
| Click | Edit this line (Pro) |
| `E` | Edit the whole section (Pro) |
| `⌘Z` | Undo |
| `⌘S` | Save as the next version (Pro) |

Shortcuts only work while the Version Review tab is focused. They don't affect your other tabs. On Windows and Linux, use `Ctrl` instead of `⌘`. The app shows the right key for your system.

## Pricing

Reading notes section by section, seeing what changed and viewing comments already in a note are free.

Editing in place, saving the next version, saving highlights and adding, editing or deleting comments require a one-time Pro license, sold on [Gumroad](https://majuna.gumroad.com/l/version-review) for $12. Updates are included.

- **Free trial:** Pro is free for 14 days, counted from the first time you edit or save. Nothing to sign up for.
- **After the trial:** reading and seeing what changed keep working. Your notes stay plain Markdown files either way.
- **Activate:** paste the license key from your purchase email into Settings → Version Review.
- **Your devices and vaults:** one license is for one person, on up to 3 of your own devices.
  - Other vaults on the same device turn on Pro by themselves. You don't need to enter the key again.
  - A vault you move to a new device with Obsidian Sync, iCloud or another sync tool keeps Pro. You don't need to enter the key again.
  - On a new device with a new vault, enter the key once. This counts as one device.
  - Changing devices? If you've already used 3, reply to your purchase email and we'll free up a slot.
- **Refunds:** within 14 days of purchase, reply to your purchase email for a full refund. No questions asked. A refunded key turns Pro off at its next check.

## Network use

Version Review works offline. It connects to the internet only to check a Pro license key with Gumroad (`api.gumroad.com`): once when you enter the key, then about once a week when you open Obsidian, so refunded keys can be turned off. Only the license key and product ID are sent. Your notes are never sent anywhere. If the check can't reach Gumroad, Pro stays on.

Version Review doesn't collect usage data.

## Source code

Version Review is source-available, not open source. The source code is in this repository so you can check exactly what the plugin does, and `main.js` in each release is not minified or obfuscated. You may read the code, but the [LICENSE](LICENSE) doesn't allow copying it, redistributing it or bypassing the license key check.

## Requirements

- Obsidian 1.8.7 or later
- Desktop only

## License

Copyright (c) 2026 majuna. All rights reserved. See [LICENSE](LICENSE).

### Third-party licenses

`main.js` includes the following open-source libraries:

- [marked](https://github.com/markedjs/marked) 12.0.2 — MIT License. Copyright (c) 2018+, MarkedJS. Copyright (c) 2011-2018, Christopher Jeffrey.
- [jsdiff](https://github.com/kpdecker/jsdiff) 5.2.0 — BSD 3-Clause License. Copyright (c) 2009-2015, Kevin Decker.
- [DOMPurify](https://github.com/cure53/DOMPurify) 3.4.17 — Apache License 2.0 or Mozilla Public License 2.0. Copyright (c) Cure53 and other contributors.
