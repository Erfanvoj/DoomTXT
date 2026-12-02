# PROMPT.md — Build DOOM-TG Step by Step

Read `AGENTS.md` first and follow every architectural, rendering, and Telegram guardrail strictly. Build this project in four sequential phases. Complete and verify each phase (tests + typecheck) before moving to the next.

---

## Phase 1: Project Scaffold, Pure Raycaster & CLI Previewer

1. Initialize a TypeScript Cloudflare Workers project (`package.json`, `tsconfig.json`, `wrangler.toml`) with `vitest` and `tsx` as dev dependencies. Keep runtime dependencies at zero (use native Web `fetch` and Cloudflare Workers types).
2. Implement `src/engine/types.ts` and `src/engine/maps.ts`:
   - Define 3 handcrafted 2D grid levels (e.g., Level 1: Entry Corridor, Level 2: Pillars & Crossfire, Level 3: The Vault) with walls (`1`), locked/exit doors (`2`), player spawn position/angle, ammo/medkit pickups, and enemy spawns.
3. Implement `src/engine/raycaster.ts`:
   - Classic DDA raycaster with perpendicular wall distance (`perpWallDist`) and a 1D `zBuffer`.
   - Distance-sorted billboard enemy projection clipped against `zBuffer`.
4. Implement `src/engine/renderer.ts`:
   - Render into a fixed `height × width` 2D character buffer (default `24×13`).
   - Support two palettes: `shade` (`█▓▒░` walls, `╬` exit, `.` floor) and `ascii` (`#=+-.` pure ASCII).
   - Draw distance-scaled pure ASCII enemies (`i` far, `Y` mid, `[X]` close) and pickup markers (`+` medkit, `=` ammo).
   - Overlay a compact bottom-center ASCII pistol (normal state vs. firing muzzle-flash state).
   - Include a 2D ASCII minimap renderer (`renderMinimap`) showing player facing direction (`^`, `v`, `<`, `>`), walls, enemies, and exit within the exact same `width × height` bounds.
5. Build `scripts/cli.ts`:
   - Interactive Node terminal player (`WASD` move/strafe, `Q/E` turn, `Space` shoot, `M` map, `T` toggle theme) so I can test gameplay immediately.
6. Write unit tests in `tests/raycaster.test.ts` and `tests/renderer.test.ts` validating exact row/column lengths, zero ANSI/emoji leaks, HTML escaping, and Z-buffer occlusion.

**Checkpoint 1:** Run `npm run typecheck` and `npm test`. Show me a sample rendered `24×13` frame from Level 1.

---

## Phase 2: Turn-Based Simulation, Combat & Progression

1. Implement `src/engine/simulation.ts`:
   - Pure state reducer: `stepGame(state: GameState, action: GameAction): GameState`.
   - Movement with wall sliding/collision padding (`0.2` radius).
   - Walking onto pickups restores HP or ammo and logs a short 1-line status message.
   - Walking onto an exit tile (`2`) when eligible advances to the next level (or triggers the Victory screen after Level 3).
   - Hitscan shooting consumes 1 ammo, checks enemies in the center ±2 columns with unobstructed line of sight, deals distance-scaled damage, and logs the hit/kill.
   - Turn-based enemy AI: after any world-advancing action (`forward`, `back`, `turn`, `strafe`, `shoot`), living enemies within sight/range step closer or attack the player if adjacent/in range.
   - Handle Game Over (`hp <= 0`) and Victory states cleanly with a restart action.
2. Add comprehensive tests in `tests/simulation.test.ts` covering wall collision, enemy occlusion, shooting/ammo depletion, enemy retaliation, pickups, death, and level transitions.

**Checkpoint 2:** Run `npm run typecheck` and `npm test`. Confirm all simulation tests pass.

---

## Phase 3: Telegram Bot Layer, Calibration & Cloudflare Worker

1. Implement `src/storage/store.ts`, `src/storage/kvStore.ts`, and `src/storage/memoryStore.ts`:
   - Store per-user game state + user display preferences (`width`, `height`, `theme`) as compact JSON with a 7-day KV TTL.
2. Implement `src/telegram/api.ts`:
   - Typed `fetch` wrapper for `sendMessage`, `editMessageText`, and `answerCallbackQuery`.
   - Gracefully ignore `400 Bad Request: message is not modified`.
   - Detect `429 Too Many Requests` without throwing unhandled exceptions.
3. Implement `src/telegram/formatter.ts`:
   - Assemble the full HTML message:
     - Top HUD line (outside `<pre>`): `❤️ HP  🔫 AMMO  💀 KILLS  🚪 LVL`
     - `<pre>` escaped viewport buffer `</pre>`
     - Bottom 1-line status log (e.g., `> Imp down! +10 Ammo`)
   - Build the 3×3 inline keyboard controller:
     - Row 1: `↺` | `▲` | `↻`
     - Row 2: `◀` | `🔥 SHOOT` | `▶`
     - Row 3: `🗺 Map` | `▼` | `⚙ Menu`
   - Build the Settings menu keyboard (Width: `20` / `24` / `28` / `34`, Theme: `Blocks` / `ASCII`, `Calibrate`, `Restart`, `Back to Game`).
   - Build the `/calibrate` message displaying four numbered monospace ruler bars (`20`, `24`, `28`, `34` chars) with inline buttons so the user taps the widest bar that fits on one line without wrapping.
4. Implement `src/telegram/handler.ts` and `src/index.ts`:
   - Verify `X-Telegram-Bot-Api-Secret-Token` on `POST /webhook`.
   - Support commands: `/start` (launches game), `/calibrate` (screen width test), `/reset` (new run).
   - Route all callback queries, always calling `answerCallbackQuery`, updating state, and editing the active game message in place.
   - Add a `GET /health` endpoint returning `200 OK`.

**Checkpoint 3:** Run `npm run typecheck`, `npm test`, and add integration tests mocking the Telegram `fetch` calls to verify `/start`, `/calibrate`, button presses, and `message is not modified` handling.

---

## Phase 4: Polish & Deployment Readiness

1. Create a clear `README.md` covering:
   - Local terminal testing (`npm run play:cli`).
   - Creating the bot via `@BotFather`.
   - Creating the Cloudflare KV namespace and updating `wrangler.toml`.
   - Setting `BOT_TOKEN` and `WEBHOOK_SECRET` via `wrangler secret put`.
   - Registering the Telegram webhook with a single `curl` command.
2. Perform a final audit against `AGENTS.md`:
   - Confirm zero ANSI codes and zero emojis inside `<pre>`.
   - Confirm every `callback_data` string is `< 32` bytes.
   - Confirm `npm run typecheck` and `npm test` pass cleanly.