# Contributing

[简体中文](./CONTRIBUTING.md) · **English**

Scenotion is a plugin-based video editor built on Motion Canvas. Keep host contracts small and typed. See the [plugin tutorial](./docs/plugin-tutorial.md) and [host maintenance guide](./docs/plugin-maintenance.md).

## Check

~~~bash
npm ci
npm run check:licenses
npm run check
npm test -- types
npm test
npm run build
npm run serve
~~~

Run the checks and describe manual verification in the pull request.

Run `npm test -- --list` to find integration modules. Use `npm test -- localization plugins` to run two modules with one UI build. To filter unit tests with Vitest, use `npm test -- unit tests/docs.test.ts`. Run `npm test -- watch` for interactive development.

CI runs the commands through `npm run build` on Windows and Linux. Run browser integrations separately. Wait for them to finish before running type checks or builds. These commands rebuild the UI and can reload the test page. For preview or export changes, [select the relevant tests](./docs/narration.md#按改动选择测试) and record the browser, encoder, and any fallback in the pull request.

## Document a change

Follow the [Google developer documentation style guide](https://developers.google.com/style/highlights). Write for the reader who needs to complete the task.

- Use sentence case for English headings and descriptive link text. Name the task or outcome in each heading.
- Put prerequisites before the instructions. Use numbered steps for a sequence and bullets for independent choices.
- Match the UI labels. Use bold for controls and shortcuts, and code formatting for paths, commands, and identifiers.
- Keep the English and Simplified Chinese README files in sync. Link to the full procedure instead of repeating it.
- Put proposed editing work and acceptance criteria in the [editing backlog](./TODO.md). Describe existing behavior in the [editing guide](./docs/narration.md).
- Run `npm test` to check local documentation links, heading references, and npm commands. Verify the UI steps in the affected workflow.

## Module boundaries

Shared models and edit operations belong in `src/`. Both `editor/` and `server/` consume these models. Keep DOM events and UI state in the editor, and file access and media processes on the server. Use type-only imports for shared contracts. Keep plugin implementations lazy so the host can start with plugins disabled.

[Architecture tests](./tests/architecture.test.ts) check static dependencies between these directories. [Plugin tests](./scripts/tests/test-plugins.mjs) cover loading, interception, and recovery.

Exports and previews share the [render page](./server/renderPage.ts). The [export scheduler](./server/renderFrames.ts) selects encoders and handles fallbacks. The [frame sequence and progress meter](./server/renderProgress.ts) advance only after a successful write. Use [`frameRange`](./src/narration/frames.ts) to convert a selection to frames. The range includes `first` and excludes `limit`.

## Rules

- Do not patch `node_modules`. Use `editor/` for the wrapper and `packages/scenotion-ui/` for the sanctioned UI fork.
- When changing the fork, retain its upstream MIT notice, update `packages/scenotion-ui/NOTICE.md`, and describe modifications in the commit.
- Prefer editor components and custom nodes when a source fork is not required.
- Keep one logical change per pull request.
- Update the Chinese `README.md` and its English translation `README.en.md` when public behavior, scripts or the project list changes.
- Update `docs/transitions.md` when a preset or annotation timing changes.
- New visual capabilities need a project demo in `src/projects/`.
- Scene text goes through `src/i18n`; editor labels use `editor/i18n/messages.ts`. Keep plugin catalogs under `plugins/<slug>/locales/<tag>/<slug>.cliff`. Use `npm run catalogs:sync` after adding keys. See [localization](docs/localization.md).
- Keep binary and private assets out of Git. Use the ignored local asset directories.
- Use redistributable assets. Record new third-party material in `THIRD_PARTY_NOTICES.md`.
- Do not commit secrets, voice credentials, private footage or licensed fonts.

## License

Contributions to Scenotion, including changes to its UI fork, use
[MIT](./LICENSE). Preserve third-party copyright and license notices.
