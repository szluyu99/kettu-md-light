# Light Read changes

## 0.7.0

- Keep changes typed after an external write. Preserve separate recovery copies for concurrent windows.
- Prevent late draft acknowledgements from reviving undone edits.
- Reparse small text edits to retain original link definitions and surrounding whitespace.
- Prefer session-specific notes when inserting comments into a draft.
- Add strict TypeScript checks, host and browser regression tests, an explicit packaging list and bilingual documentation.
