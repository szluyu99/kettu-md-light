# Light Read

The editable TypeScript lives in editor/. Use npm run build to regenerate sh.kettu/ui/reader.js and the third-party notices. The host script sh.kettu/main.js runs in Kettu's sandbox and uses the API defined in vendor/plugin-api.

Keep user documents, drafts and annotations out of Git and the release ZIP. Use examples/ for public fixtures. Exercise write-back, concurrent drafts, read-only mode and recovery on synthetic files. Do not change permissions without explaining the user-facing need.

Run npm ci and npm ci --prefix editor with --ignore-scripts. Before release run npm run format:check, npm run check, npm test, npm run build, npm run package, then LIGHT_READ_PACKAGE=dist/light-read npm run test:browser. Use the official Marketplace checker on dist/light-read.
