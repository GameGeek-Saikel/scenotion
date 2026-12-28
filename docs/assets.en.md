# Assets and fonts

[简体中文](./assets.md) · **English**

Keep project media, recordings, local fonts, and generated output out of version control. The editor ships UI resources such as the [plugin artwork](../plugins). Record third-party resources in [Third-party notices](../THIRD_PARTY_NOTICES.md).

## Fonts

- Scenotion does not provide, bundle, cache or license fonts by default.
- A project can use a cloud font (CSS or URL), an npm font package, or a local font file.
- Local font files belong in an ignored directory. Do not commit them.
- Scenotion only waits for the fonts declared by the project before preview/render.
- If a required font cannot load, the render should fail visibly rather than silently
  fall back to a different typeface.
- Font licensing is the project author's responsibility. If a font is distributed,
  record its name, version, source and license in this file or a LICENSES directory.

There is no font manager, font cache service or font license CI in scope.

## Ignored directories

The repository [ignore rules](../.gitignore) cover local media and generated files.

    voiceover/
    assets/private/
    assets/local/
    output/
    reviews/*.mp4
    reviews/*.m4v
    public/generated/
    public/fonts/
    .cache/

## Voiceover

Voice recordings are private by default.

- The project library stores recordings under `Media/` in each project folder. Built-in development projects use `voiceover/`.
- Keep recordings out of Git. When sharing a [project backup](./projects.md#历史和备份), check which recordings and original media it contains.
- Review the data handling of any MCP client before granting it access to project text.

## Other media

- Place local footage, audio, and images in ignored directories.
- Only open licenses are acceptable for shared projects: MIT, Apache, BSD, ISC, OFL,
  CC0, or CC-BY with attribution. No proprietary, NC/ND, unclear or personal assets.
- Test fixtures should be generated at runtime (for example, a sine WAV) rather than committed.
- The [validation project](../src/projects/seed-geometry.ts) includes redistributable macro footage, storyboard images and audio for offline use. See its [asset record](../content/seed-geometry/ASSETS.md). Browser tests install editable copies in temporary directories.

## License notes

The Scenotion UI fork retains the
[Motion Canvas MIT notice](../packages/scenotion-ui/LICENSE). Scenotion's modifications
use [MIT](../LICENSE). Record changes in the [fork notice](../packages/scenotion-ui/NOTICE.md).
