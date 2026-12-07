# Fonts bundled for document branding

Closed set of five typefaces offered by the branding preset system (`branding/font-catalog.ts`) —
weights 400 (regular) and 700 (bold), Latin subset only (this product's rendered documents are
Latin-script), as static `.woff2` files. A sixth, Noto Sans JP, carries the Japanese glyphs of
Japanese documents (see "Noto Sans JP: source and subset" below). Each is licensed under the **SIL Open Font License,
version 1.1** — free to embed, distribute and subset, no attribution string required in the
rendered output itself (OFL doesn't require that; it does require the license text travel with the
font files, which is what this document — copied from each family's own `LICENSE` file — is for).

Downloaded from the `@fontsource/*` npm packages (version `5.3.0` of each, 2026-09-15) rather than
directly from fonts.google.com: fontsource repackages the exact same Google Fonts binaries as
plain static files with no build step, and its own package `LICENSE` file is the upstream font
license verbatim — reused here as this table's own "Copyright" column, not re-typed by hand.

| Family | Directory | Files | Copyright (from the font's own `LICENSE`) | Upstream |
| --- | --- | --- | --- | --- |
| Inter | `inter/` | `inter-400.woff2`, `inter-700.woff2` | The Inter Project Authors — https://github.com/rsms/inter | https://fonts.google.com/specimen/Inter · https://www.npmjs.com/package/@fontsource/inter |
| Source Serif 4 | `source-serif-4/` | `source-serif-4-400.woff2`, `source-serif-4-700.woff2` | Google Inc. | https://fonts.google.com/specimen/Source+Serif+4 · https://www.npmjs.com/package/@fontsource/source-serif-4 |
| IBM Plex Sans | `ibm-plex-sans/` | `ibm-plex-sans-400.woff2`, `ibm-plex-sans-700.woff2` | 2019 IBM Corp. | https://fonts.google.com/specimen/IBM+Plex+Sans · https://www.npmjs.com/package/@fontsource/ibm-plex-sans |
| DM Sans | `dm-sans/` | `dm-sans-400.woff2`, `dm-sans-700.woff2` | 2014 The DM Sans Project Authors — https://github.com/googlefonts/dm-fonts | https://fonts.google.com/specimen/DM+Sans · https://www.npmjs.com/package/@fontsource/dm-sans |
| Lora | `lora/` | `lora-400.woff2`, `lora-700.woff2` | 2011 The Lora Project Authors — https://github.com/cyrealtype/Lora-Cyrillic | https://fonts.google.com/specimen/Lora · https://www.npmjs.com/package/@fontsource/lora |

The "Atelier" document template (`branding/templates.ts`) adds two more families of its own, Latin
and Latin Extended subsets, from the same `@fontsource/*` packages (version `5.3.0`):

| Family | Directory | Files | Copyright (from the font's own `LICENSE`) | Upstream |
| --- | --- | --- | --- | --- |
| Figtree | `figtree/` | `figtree-{latin,latin-ext}-{400,600}.woff2` | 2022 The Figtree Project Authors (https://github.com/erikdkennedy/figtree) | https://fonts.google.com/specimen/Figtree · https://www.npmjs.com/package/@fontsource/figtree |
| Newsreader | `newsreader/` | `newsreader-{latin,latin-ext}-{400,500}.woff2` | 2020 The Newsreader Project Authors (http://github.com/productiontype/Newsreader) | https://fonts.google.com/specimen/Newsreader · https://www.npmjs.com/package/@fontsource/newsreader |

Japanese documents (imagepit/invoicerr#4) add one more family, Noto Sans JP, used as the fallback
font of every Japanese render, and of any other render whose text holds Japanese
(`branding/font-catalog.ts#fallbackFontKeyFor`), and selectable like the five branding families:

| Family | Directory | Files | Copyright (from the font's own `OFL.txt`) | Upstream |
| --- | --- | --- | --- | --- |
| Noto Sans JP | `noto-sans-jp/` | `noto-sans-jp-400.woff2` (400 only; bold is synthesized) | Copyright 2014-2021 Adobe (http://www.adobe.com/), with Reserved Font Name 'Source' | https://fonts.google.com/specimen/Noto+Sans+JP · https://github.com/google/fonts/tree/main/ofl/notosansjp |

Full OFL 1.1 license text (identical for all eight, only the copyright line above differs):
https://openfontlicense.org/open-font-license-official-text/

### Noto Sans JP: source and subset

Unlike the families above, Noto Sans JP does not come from `@fontsource/*`: it was downloaded on
2026-12-07 from the official Google Fonts repository, `google/fonts` branch `main` at commit
`4662aa00aa3cbe69de11428b65ead922c2ab9683`:

- `ofl/notosansjp/NotoSansJP[wght].ttf` (variable font, version 2.004, SHA-256
  `c2f3b4d463500a2ddcd3849cded1fceeb9fd6d1c32e6cbecd568453ba50fc68f`)
- `ofl/notosansjp/OFL.txt` (SHA-256 `1c05c68c34f9708415aada51f17e1b0092d2cea709bf4a94cd38114f9e73d7d9`),
  whose copyright line is the one in the table above and whose license is OFL 1.1.

The full font carries about 17,000 glyphs (9.6 MB). The bundled file keeps the characters a
Japanese business document uses (972,820 bytes), since every Japanese render inlines it as base64.
Only weight 400 is bundled (imagepit/invoicerr#4 plan v10): with a 700 file as well (991,708 bytes
more), rendering a 50-line Japanese invoice took the app container past the worker's 768Mi memory
limit. Chromium synthesizes the bold of headings and labels from the 400 face:

- **JIS X 0208 (rows 1-84)**: the 6,879 characters of the JIS X 0208 standard, i.e. its symbols, kana,
  Latin, Greek and Cyrillic rows, plus level 1 and level 2 kanji. The list is generated by decoding
  every two-byte code `0x2121`-`0x7E7E` with Python's `iso2022_jp` codec (which implements JIS X 0208)
  and writing each resulting code point as `U+XXXX` to `jis0208.txt`:

  ```python
  for row in range(0x21, 0x7F):
      for cell in range(0x21, 0x7F):
          raw = b'\x1b$B' + bytes([row, cell]) + b'\x1b(B'
          try: ch = raw.decode('iso2022_jp')
          except UnicodeDecodeError: continue
          if len(ch) == 1: out.add(ord(ch))
  ```

- **Additional ranges**: ASCII and Latin-1 (`U+0020-007E`, `U+00A0-00FF`), general punctuation
  (`U+2010-2027`, `U+2030-203B`, which includes `※` U+203B), `№` (`U+2116`), Roman numerals
  (`U+2160-216B`), circled numbers (`U+2460-2473`), CJK symbols and punctuation (`U+3000-303F`),
  `㈱㈲` (`U+3231-3232`), the era squares `㍻`-`㍿` (`U+337B-337F`), full-width and half-width forms
  (`U+FF01-FF9F`) and `￥` (`U+FFE5`).

Commands (fonttools 4.60.1 with brotli 1.1.0), with weight `W=400`:

```bash
fonttools varLib.instancer 'NotoSansJP[wght].ttf' wght=$W --static --update-name-table -o NotoSansJP-$W.ttf
pyftsubset NotoSansJP-$W.ttf --unicodes-file=jis0208.txt \
  --unicodes="U+0020-007E,U+00A0-00FF,U+2010-2027,U+2030-203B,U+2116,U+2160-216B,U+2460-2473,U+3000-303F,U+3231-3232,U+337B-337F,U+FF01-FF9F,U+FFE5" \
  --layout-features="kern" --flavor=woff2 --no-hinting --output-file=noto-sans-jp-$W.woff2
```

`--layout-features="kern"` drops the vertical-writing and other OpenType features a horizontal PDF
never uses, and `--no-hinting` the TrueType hints Chromium's PDF output does not need; with
pyftsubset's default feature set the 400 and 700 pair weighed 2,010,760 bytes (1,964,528 with these options). A character outside these sets
(a JIS X 0213 kanji such as 𠮷) falls through to the next font of the stack and may print as a box:
widen the unicode list and rerun the commands above if a customer needs one.

The subset files keep the font's own name, "Noto Sans JP". The Reserved Font Name the license
declares is "Source", which they do not use.

## Why these five

Coverage, not novelty — three sans (one geometric/neutral: Inter; one humanist: IBM Plex Sans; one
rounded/friendly: DM Sans), one slab-adjacent serif (Source Serif 4) and one classic text serif
(Lora), so the four shipped presets (`branding/presets.ts`) can each read as a genuinely different
document "voice" rather than four names pointing at near-identical grotesques.

## Loading — why a data URI, not a file path

`rendering/render-pdf.ts#renderPdf` feeds the whole document to Chromium via
`page.setContent(html, { waitUntil: 'domcontentloaded' })` — that file's own header states the
invariant this relies on: "every document this renderer receives is fully self-contained HTML …
There is no external network fetch this page could ever wait on". A `file://` path or a bare
`/fonts/...` URL would be exactly such a fetch (and `setContent` has no base URL to resolve a
relative path against at all), so a `@font-face` pointing at one would either hang past
`domcontentloaded` or silently fail to load depending on Chromium's own timing — indistinguishable
from a missing font. `render-html.ts#fontFaceFor` instead reads the `.woff2` bytes off disk once
(`readFileSync`, synchronous — this runs during HTML string assembly, before any browser is
involved) and inlines them as a `data:font/woff2;base64,...` URI directly in the `@font-face` rule,
the same technique `sepa-qr.ts#renderSepaQrDataUri` already uses for the embedded QR image. A
missing/unreadable file at read time never throws — `fontFaceFor` returns `null` and the render
falls back to the system font stack (see that function's own header) — a bundled font is a
presentation nicety, never a reason a document fails to render.

## `nest-cli.json`

`.woff2` is not covered by any of that file's pre-existing asset globs (`**/*.json`, `*.pem`,
`*.xsd`, `*.sch`) — a font file added under `fonts/` would sit in `src/` forever and never reach
`dist/`, the exact "watcher copies assets once at startup, a file added later never reaches the
running server" trap this repo's own `CLAUDE.md` already documents for `data/*.json` catalogs, and
just as fatal for a `nest build` (no watcher at all: an asset glob that doesn't match a file means
that file is simply never copied, in dev or in the shipped image). `nest-cli.json`'s `assets` array
therefore gained one more entry, `{ "include": "**/*.woff2", "outDir": "dist/src" }`, mirroring the
existing ones exactly.
