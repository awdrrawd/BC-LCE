# Liko - LCE (Liko Club Extensions)

[繁體中文](./README.md) | **English**

A **mega-addon** for Bondage Club that bundles and refines interface theming, instant messaging, expressions and animations, performance tuning, anti-cheat, wardrobe tools and more. It also ships a horizontal login screen and a vertical (mobile) layout. LCE is positioned as a **replacement for WCE**: it ports and integrates features from WCE, Themed, Responsive, NotifyPlus and others.

## Installation

1. Install a userscript manager in your browser (for example Tampermonkey).
2. Install the loader: [`loader.user.js`](https://awdrrawd.github.io/BC-LCE/loader.user.js).
3. Open or reload Bondage Club. Once you are in the game, use `/lcesetting` to open the settings page, or find LCE under Preferences → Extensions.

The loader only fetches the latest `assets/main.js` from GitHub Pages, so updating LCE never requires reinstalling the loader.

### Bookmarklet

Create a bookmark and paste the whole line below into its URL field. Click it once BC is open (click again after a reload).

```javascript
javascript:(function(){import('https://awdrrawd.github.io/BC-LCE/assets/main.js?v='+Date.now());})();
```

### Browser console

In BC, press F12 → Console and paste the line below.

```javascript
import(`https://awdrrawd.github.io/BC-LCE/assets/main.js?v=${Date.now()}`);
```

> **Data compatible with WCE.** LCE deliberately reuses WCE's `ExtensionSettings` keys and field names (wardrobe `FBCWardrobe`, layer hiding `WCEOverrides` + `item.Property.wceOverrideHide`), so saves from accounts that used WCE can be read directly.
>
> **Coexistence with WCE.** When WCE is loaded and the matching feature is enabled, LCE steps aside instead of running a duplicate. LCE takes over only when WCE has that feature turned off. See [Compatibility](docs/compatibility.md) for details and known limits (the document is written in Traditional Chinese).
>
> **Badges and `/versions` share one channel.** The greeting message used for overhead badges and version queries goes over the same hidden `BCEMsg` channel as WCE, with an extra `lce` marker so each side can tell LCE and WCE apart. WCE users can therefore see LCE users (shown with a WCE badge), while LCE users see each other with the proper LCE badge. See the header comment of [`src/features/social/hello.js`](src/features/social/hello.js).

## Features at a glance

The settings page has eleven categories, plus a separate trusted-origin manager panel:

| Category | Contents (examples) |
|---|---|
| **Chat & Social** | Instant messenger, chat link / image embeds, rich profiles with edit protection, friend online/offline notifications, change others' poses, registered commands as buttons, italic whispers and automatic whisper-target reset, show sent messages while waiting for the server, message freeze, save and browse seen profiles… |
| **BC Theme** | A port of Themed's coloring engine. Simple mode (main / accent / text colours) and advanced mode (every colour, status colours), interface and CJK fonts, colour palette slots. **Shared across accounts** |
| **UI** | Horizontal login UI; vertical login, room search and chatroom UIs; chat room player name size (hidden / small / default / large / maximum); colours for LCE system messages and notification bubbles. **Shared across accounts** |
| **Immersion** | Expression engine, automatic arousal expressions, activity expressions, text-emoticon expressions, open mouth when talking, anti-garble, anti-deafen, arousal growth boost, stutter when aroused, ECHO mouth pulling, richer sound effects, pet-suit actions… |
| **Wardrobe** | Extended wardrobe (96 slots), configurable layer hiding (BETA), grant wardrobe |
| **Performance** | Visible chat-log size with auto-pruning, texture quality (lower character resolution), staggered room character rebuilds (experimental), low frame-rate mode, FPS counter, drawing-cache clearing… |
| **Cheats & Anti-cheat** | Anti-cheat (thresholds by relationship) with automatic blacklisting, UWALL, lockpicking order reveal, layering while bound, auto progress while struggling, let IMs bypass BCX beep limits |
| **Misc** | Automatic relogin on disconnect (including login-elsewhere detection), confirm before leaving the game, warn before loading third-party domains, auto-ghost unnatural new accounts, safeword keeps interaction permission, a Mixed / Female region switch button (drives BC’s native lobby region option), and lookup of other players’ plugins (`/versions ID`, plus an optional dialog-menu button and an optional “Plugins” tab on the profile page that is shown only when the player is in the same room) |
| **Hotfixes** | Hide the arousal meter in the wardrobe (including HUDs other mods attach to it). BCX curse checks work with both switches off. Local LCE dialogs offer backup then repair or direct repair; temporary accommodation and the SUB curse-page repair button are independent, off by default. Repairs stored data even when items are unworn, using native BCX backup/import. Choose repair or temporary hotfix first, then confirm backup; verify the complete category after import. See [details](docs/bcx-curse-hotfix.md). An off-by-default hotfix also repairs BCX "Seeing whitelist" paging in rooms with more than 10 people. |
| **Animal** | Ear wiggling, tail wagging, wing flapping (see below) |
| **Storage** | View, back up and delete `ExtensionSettings` data |

The design and timing of automatic reconnect and ChatLog protection are described in [`docs/automatic-reconnect.md`](docs/automatic-reconnect.md).

### Animal animations (ears / tail / wings)

On the settings page, pick a part (ears, tail, wings) on the left. The top-left cell enables or disables the selected part (its settings are greyed out while disabled), and the tabs along the top pick the trigger: timer, reactions or button. Chat room buttons can be placed top left, bottom left, top right or bottom right (shared by all three parts, top right by default). Every trigger has two poses:

1. In the game, set the item to the look you want (colour, properties, rotation, resize, layers, …), return to the LCE settings page and press "Save Resting Pose" to store it as **A**.
2. Change the item to a second look and press "Save Wiggling / Wagging / Flapping Pose" to store it as **B**.

Playback goes B → A → B → A … for the configured number of cycles and **always ends on A** (the resting pose), so everyone ends in the same state. The right-hand side of the settings page has a preview: it runs on a separate copy of your character, never changes your own appearance and never sends any packets. A button also takes you straight to BC's native wardrobe to adjust the item.

- **Manual (text) trigger:** type one of the following in a chatroom and send it to play the matching animation. **Seven languages are supported** (English, Traditional Chinese, Simplified Chinese, Russian, French, Ukrainian, German), and the words work regardless of your UI language, so anyone can trigger in their own language.

  | Part | English | 繁體中文 | 简体中文 |
  |---|---|---|---|
  | Ears | `*wiggle*`, `*twitch*` | `*搖耳朵*`, `*抖耳朵*` | `*摇耳朵*`, `*抖耳朵*` |
  | Tail | `*wag*` | `*搖尾巴*`, `*擺尾巴*` | `*摇尾巴*`, `*摆尾巴*` |
  | Wings | `*flap*` | `*拍翅膀*`, `*搧翅膀*` | `*拍翅膀*`, `*扇翅膀*` |

  The Russian, French, Ukrainian and German words, plus every word for each language, are listed in [Animal animation trigger words](docs/animal-trigger-words.md), for example `*шевелит ушами*`, `*remue la queue*`, `*махає крилами*` and `*wackelt mit den ohren*`.

  - The whole message must be exactly `*keyword*` or `*keyword` (BC treats any message starting with `*` as an emote, so the closing asterisk is optional and both forms behave the same): `*wag*` and `*wag` work, but `*wag slowly*` or `I *wag*` do not. Case, accents (`é`, `ö`, `ё`…), repeated spaces and trailing mood marks (`~`, `!`, `.`…) do not matter, and both the normal `*` and the full-width `＊` that CJK input methods produce are accepted. English also accepts the third-person forms (`*wiggles*`, `*wags*`, `*flaps*`) and a part name (`*wag tail*`).
  - The message is sent as usual, so people in the room see the text; the animation starts right after it is sent.
  - This is chat text, not a `/` command, and it is not listed in the `/lce` command overview.
  - The part's switch must be on (Animal tab in settings) and both the resting pose A and the animated pose B must be saved; if either is missing, nothing happens.
  - A manual trigger does not require you to be wearing the item (if you are not, the A/B pose item is put on); only the automatic trigger needs it to be worn.
  - Triggering again during playback restarts from the beginning with the latest request.
- **Automatic trigger:** fires at random based on the trigger interval, and only if the part is currently worn; an item you took off is never put back.
- **Sync model:** the setting only decides whether *you* animate; it never affects whether you see other people's animations. Every frame of your own animation is sent as an item update packet (like BCAR), so everyone in the room sees it, **with no LCE and no setting required on their side**. The animation ends on A, and the server-side state is A as well. Because frames are sent one by one, a shorter delay or more cycles means more packets.
- **Early stop:** if the part is removed or replaced with another item during playback, the animation stops immediately and does not overwrite that change.
- Default cycles are 9 for ears and tail and 3 for wings, with a maximum of 20; the per-frame delay is limited to 100–2000 ms.
- Pose data received from other players is validated against an allow-list, types, depth and size limits, and dangerous keys are filtered out.

### Commands

(The ear / tail / wing triggers (`*wiggle*`, `*wag*`, `*flap*` and their translations in seven languages) are chat-text triggers, not `/` commands; see "Animal animations" above.)

`/lce` (command overview), `/lcesetting` (open settings), `/profiles <keyword>`, `/versions [name]`, `/w`, `/beep`, `/cum`, `/lcegotoroom`, `/exportlooks`, `/importlooks`, `/lcedebug`, `/lceThemetest`. Some general-purpose commands are filtered at registration time depending on whether WCE is active.

### Vertical (mobile) layout

The vertical login, room search and chatroom layouts are ported from MPL and can be switched on individually under UI settings. Unlike MPL, which applies them purely by screen orientation, LCE applies a layout only when the screen is in portrait **and** the matching setting is on. The storage layer for accounts, avatars and keys is shared with MPL, so login data works in both. Other plugins can read the current layout state through `window.Liko.LCE.Vertical.getState()`; see [vertical-api](docs/vertical-api.md).

### Immersion settings and ECHO compatibility

Immersion settings are split into three pages: "Immersion & Expressions", "Chat" and "Other". The right side of the Chat page holds anti-garble and its sub-settings; the right side of the Other page holds the pet-suit action settings. The anti-cheat relationship list and the action-button position can be chosen directly from dropdowns.

- **Activity expressions:** one switch covers the original activities and the supported ECHO activities. Existing expression rules take priority; the new lookup tables and matching logic live in `src/features/expressions/qol-data.js` and `qol-rules.js` and share the existing expression engine.
- **Emoticon expressions:** off by default. Sending space-separated emoticons triggers a five-second expression; requires the expression engine.
- **Mouth pulling:** on by default. When both hands are restricted, the mouth is available and the puller's Misc slot is empty, ECHO's "pull to side" can be used. Both sides need ECHO; the other person does not need LCE. Item pairing and permission checks are still handled by ECHO. The supplementary action messages are translated into seven languages through the shared L10N engine.
- **Richer sound effects:** off by default. Adds sound effects for supported ECHO activities while preserving the existing sound priority and the game's volume and mute settings.
- **Pet-suit actions:** off by default; requires the expression engine, a pet suit and permission to change arm poses. You can set the animation count, the action interval and four button positions. Each run raises the left and right arms once and then restores the original pose. The left/right alternation is composited locally; other players still see BC's native two-arm pose. Changing pose manually stops the action.
- **Delays and cancellation in chat QoL:** emoticon expressions always last 5 seconds. Mouth shapes triggered by messages can be delayed by message length, but a new message cancels the pending mouth timer so a stale expression never overwrites a newer one. Pet suit and emoticons share a temporary expression cache, and the original face is restored only after the last hold ends.
- **Echo activity safety boundary:** only recognised custom Echo activities or Luzi activities enter LCE's expression and sound mapping. Ordinary BC activities are never triggered just because their names contain keywords such as `Kiss` or `Hit`.

Anti-garble keeps the existing WCE-compatible logic. "See the room with eyes closed" is not provided for now; after updating from a version that had loaded it, reload the game to clear the old hooks.

### Wardrobe

BC R132's and later native wardrobe already includes character preview and overwrite confirmation, so LCE no longer takes those over (the former "character-preview wardrobe" and "overwrite confirmation" features were removed). What remains is the 96-slot extended wardrobe, configurable layer hiding (BETA) and grant wardrobe. The extra wardrobe slots are stored under the same `FBCWardrobe` key as WCE, so accounts that used WCE can read them directly.

## Languages

The language follows BC's language setting (`TranslationLanguage`) and supports seven languages: **TW / CN / EN / DE / FR / RU / UA**. The string tables are in [`Translation/`](Translation/), and language detection is shared with other Liko plugins through `window.Liko.I18N`.

## Documentation

Most documents are written in Traditional Chinese.

- [Architecture and maintenance guide](docs/architecture.md): folder layout, module boundaries, database formats, error-handling rules and test strategy; plus the [interactive feature map](https://awdrrawd.github.io/BC-LCE/lce-architecture.html) (live on GitHub Pages; source: [`docs/lce-architecture.html`](docs/lce-architecture.html))
- [Automated checks and build](docs/automation.md): CI, assets and Source ZIP, shared i18n engine sync
- [Security notes](docs/security-notes.md)
- [Compatibility](docs/compatibility.md): WCE coexistence, Responsive / HSC expression ownership, BC versions and the `npm run check:bc` hook check
- [Automatic reconnect and ChatLog protection](docs/automatic-reconnect.md)
- [BCX curse repair and backups](docs/bcx-curse-hotfix.md)
- [Animal animation trigger words (7 languages)](docs/animal-trigger-words.md)
- [Profile database and sharing (WPS)](docs/profile-data.md)
- [ExtensionSettings and AccountUpdate handling](docs/extension-settings-account-update.md)
- [Vertical layout API](docs/vertical-api.md) (English)
- [Unfinished work and acceptance](docs/unfinished-work.md)

## Project structure

```
src/
  main.js            Entry point: duplicate-load guard, dynamically loads app.js
  app.js             Pre-login essentials (global settings / colours / FUSAM / login page)
                     → wait for the BC core → wait for login and settings
                     → install each feature in order (each step isolated by safe())
                     → attach the public API
  modsdk.js          Registers LCE with BC's own bcModSdk

  core/              Shared foundations: constants, settings schema and storage, i18n, hook
                     management, lifecycle, WCE coexistence checks, public API, theme API
  commands/          Command system (commander.js)
  features/          Feature modules, each providing installXxx():
                     chat / social / messenger / theme / expressions / wardrobe /
                     safety / performance / vertical / animal (animation playback, pose logic,
                     7-language triggers, settings preview) /
                     hotfix (BCX curse hotfix) / echo-mouth-pull / petsuit-render / region-switch /
                     trusted-domains / chat-qol / behaviors / misc …
  game/              Thin wrappers around BC functions (chat actions, room search and
                     navigation, language)
  loginpage/         Horizontal login page (background, account carousel, settings overlay,
                     hiding BC's native login + FUSAM pass-through)
  settings/          In-game settings pages (storage manager, colour pickers,
                     trusted-origin manager)
  storage/           Accounts, credentials, reconnect credentials, wallpaper and the
                     IndexedDB databases
  ui/                Chat message rendering, notifications and transitions
  assets/            Icons

Translation/         Seven-language JSON string tables (TW / CN / EN / DE / FR / RU / UA)
tests/               Node VM modules tests
scripts/             Asset verification, bundle-size report, shared i18n sync and BC hook compatibility check (check-bc-compat.mjs)
docs/                Design and maintenance documents; the interactive map lce-architecture.html is emitted into dist/ at build time and published by Pages
.github/             CI workflows (test and build, Pages deploy, weekly BC compatibility check, security checks) and Dependabot
loader.user.js       Production loader (emitted into dist/ by vite.config.js at build time and served by GitHub Pages; loads the generated assets/main.js)
loader.local.user.js Local development loader (loads http://localhost:5174/assets/main.js)
```

## Public API (`window.Liko.LCE`)

```js
LCE.version                         // version string
LCE.getFeature(key) / setFeature(key, value)   // read / write feature settings (runs sideEffects and saves)
LCE.settings                        // current settings object (read-only getter)

// Trusted image origins (origins are normalised to https://example.com)
LCE.TrustedImageOrigins.list()                  // copy of the permanently trusted origins
LCE.TrustedImageOrigins.isPermanentlyTrusted(urlOrOrigin)
LCE.TrustedImageOrigins.isSessionTrusted(urlOrOrigin)
LCE.TrustedImageOrigins.isTrusted(urlOrOrigin)  // permanently or for this session
LCE.TrustedImageOrigins.addPermanent(urlOrOrigin)
LCE.TrustedImageOrigins.removePermanent(urlOrOrigin)
await LCE.TrustedImageOrigins.request(urlOrOrigin, 'image', { persistent: true })

// Theme colours (prefer Theme.*; colours are always null while theming is disabled)
LCE.Theme.enabled                   // boolean: whether theming is enabled
LCE.Theme.Main / .Accent / .Text …  // hex, or null when disabled (plus the full Element/ElementHover… set)
LCE.Theme.isDark / .palette / .special
LCE.isThemeEnabled()                // same as Theme.enabled
// Backward compatible (same as Theme.*, also null when disabled):
// getMainColor / getAccentColor / getTextColor / getPalette / isDarkTheme

// Canvas buttons (every full path starts with window.Liko.LCE)
LCE.Button.Messenger
LCE.Button.EditProfile
LCE.Button.pastProfiles
// Shared methods: getPosition/setPosition/resetPosition, hide/show/isHidden,
// hideVisual/showVisual/isVisualHidden, and isEnabled.

// The instant messenger window also has z-index control
LCE.Button.Messenger.getZIndex()
LCE.Button.Messenger.setZIndex(100)
LCE.Button.Messenger.resetZIndex()

// Past Profiles personal notes
await LCE.pastProfiles.get(memberNumber)
await LCE.pastProfiles.set(memberNumber, note)

// Profile sharing (receive priority: FCM > LCE > standalone WPS)
LCE.ProfileShare.apiVersion
await LCE.ProfileShare.share(memberNumber)  // send using the profile stored by LCE
LCE.ProfileShare.handlesReceive()           // whether LCE is currently the PROFILESHARE receiver

// Vertical layout state (see docs/vertical-api.md)
LCE.Vertical.getState()

// Expressions and diagnostics
LCE.FaceCache                       // temporary expression cache (read-only): { original, applied }
LCE.expressionData                  // expression data tables (read-only)
LCE.debugExpressions(true) / getExpressionQueue() / getExpressionHookOrder()
LCE.getHookFailures()               // BC hooks that are currently not attached (diagnoses BC updates)
LCE.debugRelogSnapshot()            // reconnect snapshot diagnostics
LCE.WCECompatibility                // WCE coexistence checks (isLoaded / isFeatureEnabled / shouldLceHandle)
LCE.isExpressionEngineStarted() / getFaceComponents()  // whether the expression engine runs / which face parts it manages

// Theme colouring allow-list: register an icon that must not be recoloured
// (data / blob / path, matched as a whole string)
LCE.registerNoColorizeImage(...)

// BCX curse repair: check() read-only scan, fix() opens the repair dialog,
// accommodated() parts currently handled by the temporary hotfix
LCE.bcxCurseHotfix

// Maintenance and other helpers (for other plugins or the console; not guaranteed stable)
LCE.refreshI18n()                   // re-apply the language
LCE.reloadSettings() / refreshAccounts() / captureProfile() / teardownLoginUI()  // login-page related
LCE.profileDatabase                 // name and version of the shared profile database (see docs/profile-data.md)
LCE.TrustedImageOrigins.normalize(urlOrOrigin)  // normalises to https://example.com
```

## Help with translations and descriptions

All interface text and setting descriptions live in `Translation/<CODE>.json`. No tools needed:

1. Open the [LCE translation editor](https://awdrrawd.github.io/BC-LCE/translation/).
2. Pick the target language and edit (description keys mostly start with `sd_`; use the search box).
3. Press “Copy JSON and edit on GitHub”, then select all and paste on GitHub.
4. Press **Propose changes**, then **Create pull request**. Without write access, GitHub forks the repository for you.

Keep placeholders such as `{ok}`. A new language also has to be imported and registered in `src/core/i18n.js`.

## Local testing and building

Requires Node.js 22.12 or newer (CI uses Node 24) and Git.

### 1. Install dependencies

```
git clone https://github.com/awdrrawd/BC-LCE.git
cd BC-LCE
npm ci
```

`npm ci` installs exactly what `package-lock.json` lists, as CI does (CI also passes `--ignore-scripts`). Use `npm install` only when you add or upgrade a package.

### 2. Checks before committing

The same three steps as the `LCE checks` workflow:

```
npm run check:i18n   # the shared i18n engine copy matches its record
npm test             # Node VM tests
npm run build        # writes dist/
```

To run a single test file:

```
node --experimental-vm-modules --test tests/animal.test.mjs
```

The login images and videos are verified and filled in by `scripts/verify-assets.mjs`, which runs before `npm run build` and `npm run dev` (`npm ci` does not fetch them). GitHub's Source ZIP has no `.git`, so the build skips verification and does not fetch them; use a Git clone or provide `assets/` yourself.

To compare the hooks against the Bondage Club source (see [Compatibility](docs/compatibility.md)):

```
npm run check:bc -- --bc-dir <BC source folder>
```

### 3. Test in the game

1. Run `npm run dev` (or double-click `run_dev.bat`). It builds once, then starts watch and preview (`http://localhost:5174`).
2. Install **[`loader.local.user.js`](https://awdrrawd.github.io/BC-LCE/loader.local.user.js)** in Tampermonkey and disable the production loader (only one may be active).
3. Open or reload BC. Vite rebuilds when you change `src/`, and reloading BC loads the new build.

LCE uses the `bcModSdk` shipped with BC, so R128 or newer is required.

> The `Access-Control-Allow-Private-Network` header in the Vite config (the PNA plugin) is required;
> without it Chrome blocks the HTTPS BC page from fetching the bundle from localhost.

## Production build and deployment

```
npm run build
```

Build output (`dist/`) is **not committed to Git**, to avoid conflicts when branches are merged. It is always generated by CI:

- **Pull requests:** `LCE checks` runs `npm test` and `npm run build` and compares the bundle size with the PR's base branch. It does not deploy.
- **Merging into `main`:** `Deploy GitHub Pages` runs the tests and the build, then deploys `dist/` to GitHub Pages (the Pages source must be set to GitHub Actions). Besides `loader.user.js` and `assets/`, `dist/` contains the interactive architecture map: https://awdrrawd.github.io/BC-LCE/lce-architecture.html
- **Weekly schedule:** `BC compatibility` compares the BC code mirror with the hook baseline and opens an issue on differences; `Security checks` runs `npm audit` and CodeQL (plus dependency review on PRs); Dependabot updates dependencies. None of these block PRs or deployment. See [Automated checks and build](docs/automation.md).

`loader.user.js` loads `assets/main.js` straight from Pages. The loader is versioned independently and updated by hand only when the loading mechanism changes; build / dev never rewrite the loader's `@version` from `package.json`.

## License

LCE itself is licensed under **AGPL-3.0**; see [LICENSE](./LICENSE). The project incorporates code from open-source projects including WCE, Themed, Responsive and NotifyPlus. Their licenses and copyright notices are in [THIRD-PARTY-NOTICES.md](./THIRD-PARTY-NOTICES.md), and the full license texts are in [`licenses/`](./licenses/).
