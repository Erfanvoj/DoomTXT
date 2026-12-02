# DOOM-TG

A playable, turn-based ("Superhot-style") 3D ASCII Doom-like raycaster that runs inside a **single Telegram message** via `editMessageText` and inline keyboard buttons, deployed on **Cloudflare Workers** with **zero runtime dependencies**.

Every movement, turn, strafe, shot, or wait advances the simulation by exactly one tick and re-renders the viewport in place—time moves only when you act.

---

## Features & Architecture

- **Pure TypeScript Raycaster & Turn-Based Engine (`src/engine/`):**
  - Classic DDA raycasting with perpendicular wall distance (`perpWallDist`) to avoid fisheye distortion, plus a 1D `zBuffer` for far-to-near enemy, pickup, and explosive barrel occlusion.
  - **10 Completely Randomized Procedural Levels (`TOTAL_LEVELS = 10`):** Directed room-and-corridor layouts generated fresh on every `/start`, `/reset`, and floor transition (`src/engine/generator.ts`) across 10 biomes—*Entry Airlock*, *Rust Corridor*, *Storage Bay*, *Reactor Hall*, *Blood Foundry*, *Obsidian Crypt*, *Crossfire Deck*, *Hellgate Ward*, *Infernal Sanctum*, and *The Overlord Vault*—scaling from `13×11` (3 rooms) on Floor 1 up to `23×19` (6 rooms) on Floor 10, with forward-facing doorway sightlines, safe entry rooms, zero bilateral doorway traps, cover pillars, and loot alcoves.
  - **Sight-Aware Fair Combat & Controls:** Discrete grid movement (`0.5` unit steps with `0.2` wall-sliding collision radius), **`30°` turn increments** (`TURN_STEP = Math.PI / 6`), strict line-of-sight enemy aggro (no aggro through walls), a 1-turn **`!` enemy attack telegraph**, directional off-screen warnings (`Left` / `Right` / `Behind`), and **Armor (`🛡`)** providing **`50%` damage mitigation** (`A` pickups up to `50` max armor).
  - **Tactical Additions:**
    - **Shotgun Shells (`S` / `💥`):** Wide-cone (`±4` columns) high-damage (`1.6×`) blast fired automatically on `🔥 SHOOT` / `Space` while shells remain, falling back to hitscan pistol (`±2` columns) when empty, with a 1-tick weapon-specific muzzle flash.
    - **Explosive Barrels (`[O]` / `o`):** Shootable hazards dealing `45` AoE damage within `2.2` tiles with chain detonations across nearby barrels and enemies.
    - **Enemy Roster & Mini-Boss Barons:** Imps (`35` HP), Demons (`65` HP), and **Barons** (`110` HP mini-bosses on Floors 5, 8, and 10) that drop **`+15 HP` and `+4 Ammo`** when defeated.
    - **Locked Exits & Floor-Clear Supply Bonuses:** Exit doors (`╬` / framed door) unlock once all enemies on the floor are defeated, granting **`+15 HP` and `+4 Ammo`** when advancing to the next floor.
  - Strictly decoupled from Node, Telegram, and Cloudflare Workers APIs so the exact same engine runs in Vitest, the terminal CLI, and Cloudflare Workers.
- **Two Display Modes:**
  - **Option A — Braille (TI-83)** (`braille`, default on `/start`): High-resolution 2×4 sub-pixel wireframe using Unicode Braille characters (`U+2800`–`U+28FF`). Hollow wall edges with corner seams, framed X-crossbar exit doors, distance-scaled Imp/Demon/Baron silhouettes, barrels, pickups, `!` telegraph markers, and bitmap pistol/shotgun muzzle flash.
  - **Option B — Wireframe ASCII** (`ascii`): Pure printable ASCII (`0x20`–`0x7E`) wireframe fallback with `-`/`|` walls, `[`/`=`/`D`/`]` exit doors, text-art Imp/Demon/Baron sprites, `[O]`/`o` barrels, `+`/`=`/`A`/`S` pickups, `!` telegraph markers, and pistol/shotgun flash.
- **Telegram-Safe Viewport (`src/telegram/formatter.ts`):**
  - Fixed-grid `<pre>` buffer across four mobile/desktop presets (`20x11`, `24x13` default, `28x15`, `34x18`), paired with a HUD displaying ❤️ HP, conditional 🛡 Armor, 🔫 Ammo, conditional 💥 Shells, 💀 Kills, and 🚪 Level (`1/10`).
  - Zero ANSI escape codes and zero emojis/wide glyphs inside `<pre>`, strict HTML escaping (`&`, `<`, `>`), under `4096` characters per message, and `< 32`-byte `callback_data` payloads.
- **Bilingual English & Persian (`src/telegram/i18n.ts`):**
  - Full localization of HUD, inline buttons, settings, calibration, `/help` guide, biome names, and engine log messages in English (`en`) and Persian (`fa`).
  - First `/start` prompts the user to choose 🇬🇧 English or 🇮🇷 فارسی before starting.
- **`@Erfan_Builds` Channel Membership Gate:**
  - After choosing a language, users must join the `@Erfan_Builds` Telegram channel and tap "✅ I Joined — Verify" before gameplay begins.
  - Membership is verified via `getChatMember` and persisted in the session so returning players skip the check.
- **Resilient Telegram Bot & Worker Layer (`src/telegram/`, `src/storage/`, `src/index.ts`):**
  - Native `fetch` Telegram Bot API client (`src/telegram/api.ts`) that always calls `answerCallbackQuery`, gracefully swallows `400 Bad Request: message is not modified`, and handles `429 Too Many Requests` without throwing.
  - `GameStore` persistence (`src/storage/`) backed by Cloudflare KV (`KVStore` with a 7-day session TTL and `sessionVersion: 3` backward-compatible migration) in production and `MemoryStore` in tests.
  - Cloudflare Worker router (`src/index.ts`) exposing `GET /health` and `POST /webhook` with `X-Telegram-Bot-Api-Secret-Token` verification.

### Project Layout

```text
├── src/
│   ├── engine/          # 100% pure TypeScript raycaster, renderer, procedural generator, simulation
│   ├── storage/         # GameStore abstraction, Cloudflare KVStore, MemoryStore
│   ├── telegram/        # Bot API client, i18n, HTML formatter, keyboards, webhook handler
│   │   ├── i18n.ts      # Bilingual EN/FA localization, /help guide, log translation
│   │   ├── formatter.ts # HTML message assembly, inline keyboards, calibration
│   │   ├── handler.ts   # Webhook routing, onboarding, channel gate, game logic
│   │   ├── api.ts       # Telegram Bot API fetch client
│   │   └── types.ts     # Telegram update/message type definitions
│   └── index.ts         # Cloudflare Worker entry point (/health, /webhook)
├── scripts/
│   └── cli.ts           # Interactive terminal player + --smoke test runner
├── tests/               # Vitest suite (7 test files incl. tests/generator.test.ts)
├── wrangler.toml        # Cloudflare Workers & KV binding configuration
└── package.json         # Zero runtime dependencies
```

---

## Local Terminal Testing

### 1. Install Dependencies

Requires **Node.js** (18+ recommended) and **npm**:

```bash
npm install
```

### 2. Play in the Terminal

Launch the interactive CLI previewer:

```bash
npm run play:cli
```

| Key | Action |
| --- | --- |
| `W` / `Up Arrow` | Move forward |
| `S` / `Down Arrow` | Move backward |
| `A` / `D` | Strafe left / right |
| `Q` / `Left Arrow` | Turn left (`30°`) |
| `E` / `Right Arrow` | Turn right (`30°`) |
| `Space` | Shoot (fires Shotgun Shells if available, otherwise Pistol) |
| `.` / `Z` | Wait (skip movement; enemies still take a turn) |
| `M` | Toggle 2D top-down minimap (does not advance enemy turns) |
| `T` | Toggle display mode (`braille` / `ascii`) |
| `1` – `4` | Switch viewport preset (`20x11`, `24x13`, `28x15`, `34x18`) |
| `R` | Restart run (fresh randomized Level 1) |
| `X` / `Ctrl+C` | Quit |

### 3. Smoke Test, Typecheck & Unit Tests

Run the automated CLI smoke test (initial frame + 7 moves + 1 shot + final frame):

```bash
npx tsx scripts/cli.ts --smoke
```

Run TypeScript type-checking and the full 7-file Vitest suite (`generator`, `raycaster`, `renderer`, `simulation`, `formatter`, `storage`, `telegram`):

```bash
npm run typecheck
npm test
```

---

## Deploying to Cloudflare Workers & Telegram

### 1. Create a Telegram Bot via `@BotFather`

1. Open [@BotFather](https://t.me/BotFather) in Telegram and send `/newbot`.
2. Choose a display name (e.g., `DOOM-TG`) and a unique username ending in `bot`.
3. Copy the Bot API token (`<BOT_TOKEN>`). Keep it private—never commit a real token to git, `wrangler.toml`, or `README.md`.
4. *(Optional)* Configure the command menu in `@BotFather` via `/setcommands`:
   ```text
   start - Launch DOOM-TG in this chat
   help - Show the full bilingual field manual
   calibrate - Pick the widest viewport that fits your screen
   reset - Start a fresh run from Level 1
   ```

### 2. Add the Bot as Admin of `@Erfan_Builds`

The bot verifies channel membership via `getChatMember`. For this to work, **the bot must be an Administrator** of the `@Erfan_Builds` channel (read-only admin permissions are sufficient—no post/edit rights needed).

### 3. Create the Cloudflare KV Namespace & Update `wrangler.toml`

Authenticate Wrangler with your Cloudflare account (if not already logged in):

```bash
npx wrangler login
```

Create the KV namespace used to persist player runs and viewport preferences (7-day TTL):

```bash
npx wrangler kv namespace create GAME_KV
```

Copy the generated namespace `id` from the Wrangler output and update `[[kv_namespaces]]` inside `wrangler.toml`:

```toml
[[kv_namespaces]]
binding = "GAME_KV"
id = "<YOUR_KV_NAMESPACE_ID>"
```

### 4. Set Secrets & Deploy

Set your bot token and a random webhook secret string as encrypted Worker secrets (replace `<WEBHOOK_SECRET>` with a strong random string when prompted, e.g. generated via `openssl rand -hex 24` or `node -e "console.log(require('crypto').randomBytes(24).toString('hex'))"`):

```bash
npx wrangler secret put BOT_TOKEN
npx wrangler secret put WEBHOOK_SECRET
```

Deploy the Worker to Cloudflare:

```bash
npm run deploy
```

Wrangler prints your deployed Worker URL (`https://<WORKER_SUBDOMAIN>.workers.dev`).

> **Local Worker Development:** To run the Cloudflare Worker locally with `npm run dev` (`wrangler dev`), create a gitignored `.dev.vars` file in the project root:
> ```dotenv
> BOT_TOKEN=<BOT_TOKEN>
> WEBHOOK_SECRET=<WEBHOOK_SECRET>
> ```

### 5. Register the Telegram Webhook & Verify Health

Register your Worker's `/webhook` endpoint and secret token with Telegram using a single `curl` command (replace `<BOT_TOKEN>`, `<WORKER_SUBDOMAIN>`, and `<WEBHOOK_SECRET>`):

```bash
curl -X POST "https://api.telegram.org/bot<BOT_TOKEN>/setWebhook" -H "Content-Type: application/json" -d '{"url":"https://<WORKER_SUBDOMAIN>.workers.dev/webhook","secret_token":"<WEBHOOK_SECRET>"}'
```

Verify that your Worker is live and healthy:

```bash
curl https://<WORKER_SUBDOMAIN>.workers.dev/health
```

Expected response (`200 OK`):

```json
{"ok":true,"service":"doom-tg"}
```

Requests to `POST /webhook` without a matching `X-Telegram-Bot-Api-Secret-Token` header are rejected with `401 Unauthorized`.

---

## Telegram Bot Commands & Controls

### Slash Commands

- **`/start`** — On first use, presents a bilingual language picker (🇬🇧 English / 🇮🇷 فارسی), then checks `@Erfan_Builds` membership before launching the game. On subsequent uses, re-checks membership, defaults display mode to `braille` (preserving saved viewport width and language), and generates a fresh randomized 10-level run.
- **`/help`** — Shows the full bilingual field manual with inline `🇬🇧 English` / `🇮🇷 فارسی` toggle buttons to switch the guide language in place. Works anytime, even before completing onboarding.
- **`/calibrate`** — Sends four exact-width monospace ruler bars (`20`, `24`, `28`, and `34` characters) so you can tap the widest bar that stays on a single line on your device without wrapping.
- **`/reset`** — Starts a fresh randomized run from Level 1 while preserving your saved display settings (`braille` or `ascii`) and language.

### 3×3 Inline Controller

| | | |
| :---: | :---: | :---: |
| **`↺`** Turn Left (`30°`) | **`▲`** Move Forward | **`↻`** Turn Right (`30°`) |
| **`◀`** Strafe Left | **`🔥 SHOOT`** Fire Shotgun / Pistol | **`▶`** Strafe Right |
| **`🗺 Map`** Minimap | **`▼`** Move Backward | **`⚙ Menu`** Settings |

Button labels are localized: English (`🔥 SHOOT`, `🗺 Map`, `⚙ Menu`) or Persian (`🔥 شلیک`, `🗺 نقشه`, `⚙ منو`).

When a run ends (`victory` or `gameover`), the controller switches to **`🔄 Play Again`** (or `🔄 بازی مجدد`), **`🗺 Map`**, and **`⚙ Menu`**.

### Settings Menu (`⚙ Menu`)

- **Viewport Width Presets:** `20` (`20×11` Tiny), `24` (`24×13` Mobile Safe — default), `28` (`28×15` Large Phone), `34` (`34×18` Desktop)
- **Display Mode:** `Braille (TI-83)` (`braille`, default on `/start`) or `Wireframe ASCII` (`ascii`, pure ASCII fallback)
- **Language:** `🇬🇧 English` / `🇮🇷 فارسی` (switch in-game without restarting)
- **Utilities:** `📏 Calibrate`, `🔄 Restart`, and `◀ Back to Game`

> Opening `⚙ Menu`, changing display settings or language, or toggling `🗺 Map` updates the message in place **without** advancing enemy turns.
