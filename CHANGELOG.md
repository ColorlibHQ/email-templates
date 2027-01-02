<!-- markdownlint-disable MD024 -->
# Changelog

All notable changes to this project are documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and this project follows [Semantic Versioning](https://semver.org/spec/v2.0.0.html) loosely (the deliverables are static HTML files, not a versioned API).

## Unreleased

- Added a floating text toolbar with bold, italic, links and keyboard shortcuts. The selected section has controls for adding, moving, duplicating and saving blocks below the preview.
- Added link management for visible sections with saved destinations, bulk replacement, UTM parameters, a review step and one-step undo.
- Added version 5 drafts and version 3 saved blocks for inline formatting. Earlier drafts and blocks still open. Extended browser, export and isolated provider tests.

- Added Smart Checks with destination-specific validation, links to fields, image description review and HTML size by section.
- Added live contrast readings, undoable color fixes and preview options for blocked images, system fonts, inbox snippets and long or missing brand names.
- Fixed autosave for drafts where changing an original design color is the only edit.
- Added responsive two-column layouts with independent content choices, adjustable widths, spacing and a swap control. Hero, Quote, Callout, Link bar and Spacer bring the shared library to 12 blocks.
- Added per-block typography, colors, alignment and spacing, plus a palette for editing colors in existing templates. Version 4 drafts preserve layout and styling. Earlier drafts still open.
- Added Workbench home with recent autosaves, named projects and portable draft import. Browser-local recovery keeps separate drafts for conflicting edits and offers a backup when storage fails.
- Added a blank email builder and six shared blocks for all 48 templates. Save edited blocks with their images and reuse them across drafts.
- Extended the regression, Chrome, Pages and isolated Plunk, listmonk and Mautic tests to cover the new workflows.
- Added Mautic image uploads and unpublished template emails to the local Workbench, with saved-status checks and isolated API and browser tests. Renamed the provider tab to **Platforms**.
- Added inline editing, a block picker, independent section copies, drag and keyboard reordering and links from Checks to the relevant fields across all 48 numbered templates.
- Added named local projects and reusable brand profiles with optional contact details. Portable drafts use the earliest format that supports the selected edits.
- Extended regression, browser, Pages and isolated Plunk and listmonk tests to cover repeated sections and edited exports.
- Added templates 45–48 for interview invitations, HOA newsletters, real estate market updates and payment confirmations. Both newsletters include local artwork and support Plunk and listmonk campaign drafts.
- Added two interview stages and a payment details section that can be hidden for reusable receipts. Interviews and receipts support per-recipient links in Plunk, listmonk and Cloudflare Worker exports.
- Added templates 41–44 for online meeting reminders, classroom newsletters, fundraising appeals and event ticket confirmations. The two campaign designs include local images. The two transactional designs support private links and Worker exports.
- Added meeting timing and class group presets in Email Workbench. The Plunk and listmonk integration suites now test every preset, including unsent campaign drafts.
- Added templates 37–40 for event RSVPs, course launches, partial refunds and service incidents. The two campaign designs include local images. The two transactional designs support Worker exports.
- Added editable incident stages with undo and draft recovery. Included setup notes in the editor and ZIPs for the four new designs.
- Fixed listmonk campaign saves for larger template libraries by loading metadata and checking individual wrapper candidates. The response size limit remains in place.
- Added templates 33–36 for survey reminders, OTP verification, itemized invoices and employee newsletters. The survey and newsletter support campaign drafts. The OTP and invoice support transactional templates and Worker exports.
- Added a protected verification code variable for Cloudflare Workers, Plunk and listmonk. The OTP ZIP includes Supabase and Postmark formats. Previews and test emails use a sample code.
- Added four editable email designs for shipping confirmation, appointment reminders, invoice payment reminders and back-in-stock alerts. The three transactional designs also include Cloudflare Worker exports.
- Added regression, build and Chrome checks to GitHub Actions and automatic verification of the live gallery and Email Workbench after each successful Pages deployment.
- Added isolated Plunk and listmonk API tests to GitHub Actions for image uploads, templates and unscheduled campaign drafts without email delivery.
- Updated MJML to 5.4.1 and patched its development dependencies. The build no longer installs `cross-spawn`. Added a regression test for inline styles and HTML attributes.
- Added Plunk and listmonk to the local Workbench for image uploads, reusable templates and unscheduled campaign drafts. Hosted images can be applied to the editor and undone.
- Added Cloudflare Worker ZIPs for the account kit and five transactional designs, including authenticated delivery, inline images and setup instructions.
- Added portable Workbench drafts and an optional local sender for Mailpit, SMTP and Cloudflare. Credentials stay on the local server.
- Published the gallery and Email Workbench on GitHub Pages. README thumbnails now open live previews.
- Added a searchable gallery with category filters, full browser previews and single-template ZIP downloads.
- Added Email Workbench for local brand, content, image, link and section edits, undo and redo, tab drafts and export checks. Added a shared account access kit for Supabase Auth and Postmark.
- Added reproducible browser packs, source archive generation, strict compilation and regression tests. Unedited downloads preserve each existing HTML file and MJML source.
- Updated the dev watcher for shared styles, scripts, catalog entries, kit source and template images.

## [1.4.0] — 2026-09-08

### Changed

- **Replaced browser-sync with a dependency-free dev server.** `scripts/dev.mjs` is now a small
  static file server plus a Server-Sent Events reload stream, using only `chokidar` (already
  needed to watch sources). This drops **96 packages** — 280 → 184 — and takes `npm audit` from
  3 high advisories to **0**. The remaining `immutable@3` advisory noted in 1.3.0 came in through
  browser-sync and is gone with it.
- `npm run dev` gains `--no-open` (skip launching a browser) and honours `PORT`. Watch events are
  debounced, so a single save triggers one rebuild instead of the two a `touch` used to cause.

### Notable design choices

- **Vite was evaluated and rejected**, despite being the smaller-looking dependency (14 packages
  vs browser-sync's 122, 0 advisories). Its dev server rewrites relative asset URLs inside inline
  styles — `url('images/bg_1.jpg')` becomes `url('/1/images/bg_1.jpg')` — while leaving the
  adjacent Outlook `background="images/bg_1.jpg"` attribute untouched. The preview would show a
  mismatched pair that does not exist in the shipped file, and would mask genuinely broken
  relative paths. For a repo whose deliverable is a standalone HTML file, the preview has to be
  the file.
- The hand-rolled server serves every byte as it sits on disk; the only addition is a commented
  live-reload `<script>` appended to HTML responses, which never touches the file. Requests are
  resolved against the repo root and rejected if they escape it (verified against encoded and
  unencoded traversal attempts).

## [1.3.0] — 2026-09-08

Maintenance release: dependency refresh, an accessibility and asset audit across all 28
templates, and a screenshot gallery in the README. No template was redesigned — every change
below is either a correctness fix or a size reduction.

### Added

- **README template gallery.** A thumbnail grid of all 28 templates, grouped the same way as
  the local gallery index, each preview linking to its template.
- **`npm run screenshots`** (`scripts/screenshots.mjs`) renders every compiled template to
  `screenshots/NN.jpg` via `playwright-core` driving the locally installed Google Chrome.
  Re-run it after changing a template so the README stays in sync.
- **Dark-mode declaration** in every template: `<meta name="color-scheme">` /
  `<meta name="supported-color-schemes">` plus a matching `:root` rule. This stops Apple Mail
  and Outlook from force-inverting designs that already control their own backgrounds.

### Fixed

- **`<html lang="und">` on every template.** All 28 sources now set `lang="en" dir="ltr"` on
  `<mjml>`, so screen readers get a real language instead of "undetermined".
- **Missing alt text** on 8 images (the play button in template 1, the gallery grid in 16, the
  schedule portraits in 20). Genuinely decorative icons keep `alt=""` deliberately.
- **Hand-written layout tables** in templates 24, 26 and 28 now carry `role="presentation"`,
  so assistive tech doesn't announce them as data tables.
- **Low-contrast hero copy**, fixed in two layers. The 13 templates with a photo-backed hero
  now apply a subtle text-shadow to the overlaid copy. Because Outlook (Word) ignores
  text-shadow, the 6 heroes where white copy sat on a genuinely bright photo (templates 1, 4,
  8, 9, 17, 20) also carry a graduated scrim baked into the image — darkest behind the copy,
  easing out over the lower third so the photo keeps its original tone. Template 4's hero
  band went from a mean luminance of 212 to 125.
- **Template 20 (Eventos)** advertised "Developer Conference 2019" running "December 15 to 20
  2018". Both now read 2027.
- **Template 16 (Fitness)** greeted readers with "Welcome To RestoBar", left over from
  template 1.

### Removed

- **Dead Internet Explorer support** in the compiled output. MJML's document shell still emits
  the `IE=edge` compatibility meta, `-ms-text-size-adjust` (IE Mobile / Windows Phone) and
  `-ms-interpolation-mode` (IE 7-8 image scaling). IE was retired in June 2022 and no mail
  client renders with its engine, so `scripts/build.mjs` now strips all three. Each pattern is
  asserted, so a future MJML release that changes the shell fails the build rather than
  silently reintroducing the cruft.
- The `<!--[if mso | IE]>` ghost tables were deliberately **kept**. Outlook enters those blocks
  on the `mso` term, so the `IE` half is redundant, but rewriting 1,200+ generated conditionals
  to save roughly 6 KB is not worth the risk on markup that can't be regression-tested in
  Outlook here. Everything Outlook actually needs — the VML namespaces, `OfficeDocumentSettings`,
  the `lte mso 11` group fix, `mso-table-lspace` — is untouched.

### Changed

- **Images are 60% smaller** — 18.6 MB → 7.5 MB across the catalog. Every image was resized to
  twice its actual rendered width (so it stays retina-sharp) capped at 1200px, and re-encoded
  as baseline JPEG. The worst offender, `5/images/bg_1.jpg`, went from 743 KB to 231 KB.
- **33 unreferenced images removed** from template folders, along with 11 committed `.DS_Store`
  files that `.gitignore` already covered.
- **Dependencies updated**: `mjml` 5.2.2 → 5.4.0 (MSO column widths now round to whole pixels,
  which Word handles better than fractional ones), plus transitive security fixes for `ws`,
  `socket.io-parser` and `brace-expansion`.

### Known issues

- `npm audit` still reports one advisory for `immutable@3`, pulled in by `browser-sync`.
  It affects the local dev server only, is never shipped in a template, and the only "fix"
  npm offers is downgrading browser-sync to 1.9.2. *(Resolved in 1.4.0 by dropping
  browser-sync entirely.)*

## [1.2.0] — 2026-05-20

### Added

Four more templates in a **"designed minimal"** style — the same restrained typography foundation as 21–24, with one strong visual hook each (color block, hero image, oversized date treatment, dark theme).

- **Template 25 — Loop (product launch / feature announcement).** Bold typography hero + full-bleed product screenshot, then 3 colored feature cards (violet / amber / green tints) for the highlight blocks, monospace version pill, "Also in 4.2" compact changelog list, and a contrasting dark "Coming next month" teaser section. Violet brand (`#7c3aed`).
- **Template 26 — Signal (webinar invite).** Oversized 96px date glyph ("MAR 22") in the hero next to the title, three circular speaker portraits in a 3-column grid, monospace timecodes in the agenda table, calendar-add link row (Google / Apple / Outlook). Electric blue (`#3b82f6`). Uses 3 person portraits from `26/images/`.
- **Template 27 — Verge (re-engagement / winback).** Full-bleed terracotta (`#c2410c`) hero section with bold "It's been a minute, Sam." headline, then a giant 88px "25%" offer treatment with a dashed-border code coupon box, light-touch "since you've been gone" updates, and a genuinely-toned sign-off offering a "slow down emails" alternative to unsubscribe.
- **Template 28 — Pulse (dark-mode newsletter).** Pure-black background (`#0a0a0a`), Inter + JetBrains Mono mix, gradient text effect on the headline (cyan → purple → white), short cyan accent stripe instead of full dividers, monospace category tags, sponsor block with cyan left-border. Cyan accent (`#06b6d4`).

### Notable design choices

- All four reuse the `partials/base.mjml` reset and the Inter family, so they feel like one design system across 21–28.
- Color usage is decisive but restrained: each template has exactly one accent color used as a single emphasis (the colored hero in 27, the cards in 25, the date kicker in 26, the cyan glow in 28).
- Templates 25 and 26 use placeholder images (`25/images/hero.jpg`, `26/images/speaker-*.jpg`) copied from existing template folders — swap them for your own assets. Templates 27 and 28 use zero images.
- The dark template (28) uses inline `style=""` for the CSS gradient text effect because MJML attribute values don't accept `background-image`. The gradient renders in Webkit/Blink (Apple Mail, iOS Mail, Gmail web) and degrades to solid `#fafafa` in Outlook.

## [1.1.0] — 2026-05-20

### Added

Four new templates in a **modern minimal** style (Stripe / Linear / Vercel aesthetic — Inter font, restrained color, hairline dividers, no decorative imagery) to fill major catalog gaps:

- **Template 21 — Lume (SaaS welcome / onboarding).** Headline + 3-step numbered checklist + help block. Blue accent (`#0066ff`). Fills the SaaS-onboarding gap that the original catalog had none of.
- **Template 22 — Northbound (order receipt).** Itemized table with subtotal/tax/total, shipping + payment blocks, track-order CTA, return policy. Pure black/white with hairline dividers. Universally needed transactional template.
- **Template 23 — Strata (password reset / security alert).** Reset CTA + 1-hour expiry note + raw URL fallback + request metadata (IP, location, device) + secure-account fallback. Black/white; security-email tone.
- **Template 24 — Brief (editorial newsletter).** Substack/Stratechery-style: serif (Newsreader) headings, sans-serif (Inter) body, dropcap on the lede paragraph, 640px wide instead of 600px, off-white background (`#fafaf7`), numbered "three reads", quote block, sign-off. Fills the long-form newsletter gap.

All four use 0 images — pure typography, which is on-trend and means no asset folders to manage.

### Changed

- Gallery `index.html` now groups templates into two sections: **Modern minimal (21–24)** and **Colorlib classic (1–20)**.

## [1.0.0] — 2026-05-20

The repository moved from hand-coded HTML email templates to **MJML sources with a proper build pipeline**. Every `N/index.html` is now generated from `src/N.mjml`; the previous 800–900-line table-soup files are replaced by 80–270-line semantic MJML sources.

### Added

- **MJML build pipeline.** `npm run build` compiles every `src/*.mjml` to `N/index.html` via `mjml@5.2.2`. `npm run dev` runs the same compiler in watch mode with browser-sync live-reload (saving `src/N.mjml` rebuilds just that template; saving `src/partials/*` rebuilds everything).
- **`src/` directory** with one `.mjml` file per template (1–20) plus `src/partials/base.mjml` for shared `mj-attributes` resets.
- **Gallery index** at `index.html` linking to all 20 templates with brand/category labels. Used as the default dev-server landing page.
- **CLAUDE.md** documenting MJML gotchas (rgba in attributes, `class` vs `css-class`, hero limitations), the per-template inline-footer convention, and which existing templates to crib from for each layout type.
- **`package.json`** declaring devDependencies (`mjml`, `browser-sync`, `chokidar`) and engine requirement (`node >=20.19`).
- **`.gitignore`** for `node_modules/`, `.DS_Store`, log files.

### Changed

- **Every `N/index.html` is now a build artifact**, regenerated from `src/N.mjml`. Edit the source, not the output. Build outputs are still committed (they're the public deliverable consumed by colorlib.com).
- **Outlook compatibility improved.** MJML auto-generates ~87 MSO conditional blocks and VML fallbacks per template — substantially more thorough than the previous hand-coded HTML. Hero backgrounds, column collapsing on mobile, and table-cell padding are all more bulletproof.
- **All templates now source brand fonts via `<mj-font>`** with consistent system-font fallbacks declared in `mj-attributes`, instead of inline `<link>` tags scattered through each file.
- **Footer pattern unified** — most templates now use a 3-column-on-`#000000` footer + copyright row layout (templates 1–5, 7, 14–17, 19, 20). Templates 6, 8, 10–13 keep light-bg footers matching their original brand.
- **Copyright years updated** from 2018 → 2026 across all templates.

### Fixed

Bugs in the original hand-coded templates that surfaced during the MJML rewrite:

- **Template 2 (Corporate)** — services section referenced `images/001-diet.png` and `images/003-recipe-book.png`, neither of which exist in `2/images/`. Replaced with the existing `checked.png`.
- **Template 5 (Travel)** — "Swetzerland" typo (8 occurrences across destination cards) corrected to "Switzerland".
- **Template 16 (Fitness)** — Body Form Program row had a leftover `<p class="meta">Posted on Feb 18, 2019 · Food</p>` copy-pasted from a blog template; removed.
- **Template 14 (Business)** — counter columns used `rgba(241,198,56,.9/1/.8)` per-cell opacity in inline styles; MJML attributes reject `rgba()` so this consolidated to a single solid `#f1c638` background (visually indistinguishable, Outlook-safer).
- **All templates** — unsubscribe link styling now consistent with proper underline + low-contrast color, vs. the previous mix of `rgba(0,0,0,.8)` / `rgba(255,255,255,.4)`.

### Notable layout compromises

Documented honestly so future template work knows the limits:

- **Hero overlays.** Templates 1, 9, 15, 16 originally used absolute-positioned elements on top of hero background images (play buttons, gradient overlays, badge text). MJML can't reliably render positioned overlays in Outlook; these elements are now stacked below the hero image or simplified to solid-color fallbacks. The result is more Outlook-safe than the original.
- **Gradient backgrounds.** Template 15's hero used `linear-gradient(45deg, #033fff, #52c8ff)` over `bg_1.jpg`. MJML's `mj-hero` only supports a solid `background-color` fallback under the image; the gradient is lost but the background image still carries the visual.

### Removed

- **Hand-coded duplicate CSS resets** at the top of every old `N/index.html`. MJML emits a tighter, more thorough reset automatically.
- **`<table align="center" role="presentation" cellspacing="0" cellpadding="0" border="0" width="100%">`** nested ~5 levels deep throughout each template. MJML emits the same structure but you no longer write it by hand.

### Dependencies

- `mjml` `^5.2.2` (compiler — async API; the build script awaits the returned promise)
- `browser-sync` `^3.0.4` (dev server with live-reload)
- `chokidar` `^5.0.0` (file watcher; ESM-only, requires Node ≥20.19)
