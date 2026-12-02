# Design improvement plan

Written 2026-11-17. Goal: raise the quality of Stryde's UI **within the existing Pre-Dawn Run identity** (same palette, same fonts, same structure), using Impeccable as a reviewer and checklist. Nothing here changes behaviour or the brand.

## What is installed

| Tool | State | Notes |
|---|---|---|
| Impeccable 4.9.2 | **Installed**, project scope, Claude only | Skills + 4 helper agents under `.claude/`; engine `v0.1.24` at `~/.impeccable/bin/` (SHA-256 checked against the shipped manifest). |
| Telemetry | **Off** | `marathon-app/.impeccable/config.json` has `"telemetry": false`. Also set `DO_NOT_TRACK=1` when running it. |
| Edit-time hook | **Not installed** (`--no-hooks`) | A hook runs a command on every agent edit and, per the project's own docs, runs even if the model's commands are denied. Revisit after a few clean weeks. |
| ui-ux-pro-max | Held | Overlaps Impeccable; its palette/style generator could pull us off-brand; needs `python3` (this machine only has `python`). Revisit only if the audit leaves React Native accessibility gaps. |
| taste-skill, HyperFrames, GSAP | Held | Web-only or video tools; no use until there is a landing site or promo video. |

The installed files are untracked. Commit `.claude/skills`, `.claude/agents` and `.impeccable/config.json` only once reviewed.

## Baseline (detector, rendered dev server, light mode)

`npx impeccable detect http://localhost:8081/<route>` on the two public routes. The source-only scan found nothing but states it undercounts; the rendered scan is the real one.

| Finding | Where it comes from | Measured |
|---|---|---|
| Faint text too light | `textFaint #9A9D9F` (section labels, timestamps, placeholders, inactive tabs) | 2.4:1 on screen, 2.7:1 on cards (need 4.5) |
| Secondary text borderline | `textDim #6B6E73` | 4.4:1 on screen (need 4.5) |
| Orange used as text fails | `accent #FF5A1F` links ("Forgot password?", "Manage", "Mark all read", required stars) | 2.7:1 / 3.1:1 |
| White label on orange button | `PrimaryButton` | 3.1:1 (need 4.5 for 16px text) |
| 11px text | `type.micro` used for non-label body text (e.g. provider "why" lines) | flagged "tiny text" |

Dark mode already passes (faint 4.6:1, orange text 5.8:1), so every problem above is light-mode only.

## Phases

Each phase ends with: `npx tsc --noEmit`, `npx jest`, a look in the web preview in light **and** dark, and a re-run of the detector. One commit per phase.

### Phase 0: give Impeccable our context (no code changes)
1. `/impeccable init` writes `PRODUCT.md`. Set `## Platform` to **adaptive** (one React Native codebase that follows each OS).
2. `/impeccable document` writes `DESIGN.md` from `lib/theme.ts` and `ThemeContext.tsx`, so reviews judge against our system and not a generic one.
3. Add brand choices to the detector's ignore list (`npx impeccable ignores add-value ...`) so deliberate decisions are not re-flagged forever.

The skills are loaded when a session starts, so run these in a fresh Claude Code session.

### Phase 1: fix the measured contrast problems (light mode)
Targets, all computed, not guessed:
- `textFaint` `#9A9D9F` → `#62656A` (5.1:1 screen, 5.9:1 card).
- `textDim` `#6B6E73` → `#4D5055` (7.0:1), so dim and faint stay clearly different steps.
- New `accentText` token for orange **text** on light backgrounds: `#BD3A0C` (4.8:1 screen, 5.6:1 card). Dark mode keeps `#FF5A1F`. Brand orange stays for fills, rings, route lines and icons.
- Raise `type.micro` use: keep 11px for uppercase labels only; anything that reads as a sentence moves to `caption` (12).
- Re-scan; expect the two `/sign-in` and `/privacy-policy` reports to be clean.

### Phase 2: `/impeccable audit`
Its native audit reads the React Native source (it has iOS and Android references) and ranks findings P0 to P3. Expect it to cover touch-target size, accessibility labels, theming, and font scaling. Triage: fix P0/P1 now, log P2/P3. Note that we have not handled large system font sizes (`allowFontScaling`) anywhere, so this is a likely finding.

### Phase 3: `/impeccable critique` on the screens that matter
Order: Active Run (the one used mid-run), Track, Activity, Coach, Share, Settings. Use the logged-in web preview for screenshots. Home and Plan need an account with an active plan to be worth reviewing.

### Phase 4: `polish`, `harden`, `adapt`
- `adapt`: where iOS and Android should differ on purpose (back gesture, sheets) versus where they must match.
- `harden`: empty, loading, error, very long names, large fonts, small phones. The recent live pass found a crash from a stray space in JSX; this phase is where that class of problem gets looked for on purpose.
- `polish`: final spacing and alignment.

### Phase 5: keep it from regressing
- Run the detector on the key routes before each release build.
- Re-evaluate the edit hook.

## Decisions needed from you
1. **Button label contrast.** White on `#FF5A1F` is 3.1:1. Options: (a) deepen the light-mode button fill to `#D14210` (4.7:1) and keep white text; (b) dark text on orange (5.8:1), which changes the look; (c) leave it, since the labels are bold, but it fails AA. I'd choose (a).
2. **Darker grays in light mode** (Phase 1). It will look slightly stronger and less airy.
3. **Edit hook.** Stay off for now?

## Not in scope
Colours, fonts, the tab structure, and any logic. A rebrand (the unmerged `design/neon-dawn-theme` branch) is a separate decision.
