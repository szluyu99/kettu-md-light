# Light Read · 轻阅

[简体中文](README.zh-CN.md) · [Source](https://github.com/szluyu99/kettu-md-light) · [MIT](LICENSE)

Edit an existing Markdown file in Kettu's Files pane. Click a sentence to change it, select a passage to leave a local comment, or check off a task. The document stays at its original path.

![A selected passage with formatting and comment controls](.kettu/screenshots/reading.png)

## Try it

1. In Kettu Desktop **Marketplace → Add**, choose the plugin folder containing `plugin.json`. A checkout includes the built editor. You can also extract the distribution ZIP and choose its folder.
2. Open a project’s Markdown file, then pick **Light Read** in the preview menu. Try it on a copy first. Kettu remembers the choice by extension.
3. Click the text to edit. Use **Save now** or Command/Ctrl+S to write to the original file. Clicking the margin or leaving the view also attempts to save. **Draft saved** means only the local draft has been saved.

Supports `.md`, `.markdown`, `.mdown` and `.mkd` on Kettu Desktop 0.1.109 and later. Clients without custom views use the read-only fallback. **Ask** is hidden unless the host exposes the optional [selection API](https://github.com/KettuAI/Kettu/issues/12917). Official 0.1.112 does not provide it.

## Review and edit

- Select text to apply formatting or add a comment. Enter submits a comment and Shift+Enter adds a line. Click a margin marker to read, reply or edit.
- In **Notes**, choose **Resolve** to keep the discussion under **Resolved**, where you can reopen it. **Delete** asks for confirmation before permanently removing the comment and its replies. To remove just one reply, use **Delete** next to that reply in the discussion. These actions leave the Markdown unchanged.
- After adding a comment or opening **Notes**, choose **Insert Light Read comments** from the composer’s **+** menu. Light Read inserts unresolved comments and their replies at the cursor. Check the file name and text before sending. The plugin cannot send messages. An explicit session target takes precedence over a project fallback.
- To use the optional comment button, go to **Marketplace → Installed → Plugins → Light Read → Where it shows up** and turn on **Insert Light Read comments in one click**. The button is off by default. The **+** menu remains available.
- Type `/` in a paragraph or heading to insert a heading, list, table, quote or code block. Use **Contents** to move between headings. Follow relative Markdown links in a read-only panel.
- Paste one PNG, JPEG, GIF or WebP. The editor creates a static PNG under the document’s sibling `assets/` directory immediately. Undo removes the reference and leaves the image on disk.
- While idle and visible, the reader checks for changes every five seconds. It restores the reading position and briefly highlights added or changed blocks. Tracking covers up to 2,048 blocks.

![A local discussion in dark mode](.kettu/screenshots/comments.png)

## Recovering work

If an agent edits the same file, a version check stops stale writes. Use **See my changes** to inspect your text, then **Reload file** and **See draft** to compare. A competing window’s edits are available in **Local copies**. Copy the text you need before deleting a draft or copy. If storage or the connection fails, copy your changes before closing the window.

Only complete UTF-8 documents with a host-provided file location are editable. The editing limit is 768 KiB including JSON string escaping. Local images are limited to 512 KiB each and 48 distinct paths per document. Small edits are checked by parsing the proposed Markdown again. Complex structural edits can normalize lists, tables, links and spacing. Use the source editor for unsupported syntax and check your diff before committing.

## Privacy and permissions

The plugin runs locally without network access. Kettu grants project-wide permissions. Light Read uses `files.read` for the selected document, local pictures, links and version checks, and `files.write` for the original document and newly pasted images. It uses `sessions.summary` to associate manual comment insertion with a session. It does not read conversation messages.

Drafts, recovery copies, comments, reading positions and block fingerprints live in Kettu's plugin storage. They are scoped to the project or session and file path, separate from the Markdown file and Kettu artifacts. Renaming a file does not move this data. **Uninstalling the plugin removes it.**

## Development

Use Node.js 24, npm, Chrome, zip and unzip. The MIT-licensed Kettu test SDK is included in [vendor](https://github.com/szluyu99/kettu-md-light/tree/main/vendor). The distribution contains the compiled UI and third-party notices.

```sh
npm ci --ignore-scripts
npm ci --prefix editor --ignore-scripts
npm run check
npm run format:check
npm run build
npm test
npm run package
LIGHT_READ_PACKAGE=dist/light-read npm run test:browser
```

Run `npm run preview` for a loopback-only sample in memory. Use `npm run screenshots` to regenerate the icon and screenshots. The packaged folder is `dist/light-read`. The [repository](https://github.com/szluyu99/kettu-md-light) contains the original TypeScript, the host script and the regression tests.
