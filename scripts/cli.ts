import * as readline from "node:readline";
import { castRaysAndSprites } from "../src/engine/raycaster.js";
import { renderFrame } from "../src/engine/renderer.js";
import { createInitialState, stepGame } from "../src/engine/simulation.js";
import {
  DEFAULT_RENDER_CONFIG,
  TOTAL_LEVELS,
  TURN_STEP,
  VIEWPORT_PRESETS,
  type GameAction,
  type GameState,
  type WidthPreset,
} from "../src/engine/types.js";

const TURN_DEGREES = Math.round((TURN_STEP * 180) / Math.PI);

const WIDTH_PRESET_KEYS: Record<string, WidthPreset> = {
  "1": 20,
  "2": 24,
  "3": 28,
  "4": 34,
};

function updateRenderConfig(
  state: GameState,
  updater: (current: GameState["config"]) => GameState["config"],
  log: string,
): GameState {
  return {
    ...state,
    grid: state.grid.map((row) => [...row]),
    player: { ...state.player },
    enemies: state.enemies.map((enemy) => ({ ...enemy })),
    pickups: state.pickups.map((pickup) => ({ ...pickup })),
    barrels: state.barrels.map((barrel) => ({ ...barrel })),
    muzzleFlash: false,
    log,
    config: updater({ ...state.config }),
  };
}

function toggleTheme(state: GameState): GameState {
  const nextTheme = state.config.theme === "braille" ? "ascii" : "braille";
  return updateRenderConfig(
    state,
    (config) => ({ ...config, theme: nextTheme }),
    `Theme switched to ${nextTheme}.`,
  );
}

function setWidthPreset(state: GameState, preset: WidthPreset): GameState {
  const dims = VIEWPORT_PRESETS[preset];
  return updateRenderConfig(
    state,
    (config) => ({ ...config, width: dims.width, height: dims.height }),
    `Viewport preset: ${dims.width}x${dims.height}.`,
  );
}

function formatScreen(state: GameState, includeControls: boolean): string {
  const raycast = castRaysAndSprites(state, state.config);
  const frame: string = renderFrame(state, raycast);
  const lines: string[] = frame.split("\n");

  if (lines.length !== state.config.height) {
    throw new Error(
      `Frame height invariant violated: expected ${state.config.height}, got ${lines.length}`,
    );
  }
  for (let i = 0; i < lines.length; i += 1) {
    if (lines[i]!.length !== state.config.width) {
      throw new Error(
        `Frame width invariant violated on line ${i}: expected ${state.config.width}, got ${lines[i]!.length}`,
      );
    }
  }

  const border = `+${"-".repeat(state.config.width)}+`;
  const hudParts = [`HP: ${state.player.hp}/${state.player.maxHp}`];
  if (state.player.armor > 0) {
    hudParts.push(`ARMOR: ${state.player.armor}`);
  }
  hudParts.push(`AMMO: ${state.player.ammo}`);
  if (state.player.shells > 0) {
    hudParts.push(`SHELLS: ${state.player.shells}`);
  }
  hudParts.push(
    `KILLS: ${state.totalKills}`,
    `LVL ${state.levelIndex + 1}/${TOTAL_LEVELS}: ${state.levelName}`,
    `T:${state.turn} [${state.config.theme} ${state.config.width}x${state.config.height}]`,
  );
  const hud = hudParts.join(" | ");
  const boxedViewport = [border, ...lines.map((line: string) => `|${line}|`), border].join("\n");
  const statusLine = `> ${state.log}`;

  const output = [hud, boxedViewport, statusLine];
  if (includeControls) {
    output.push(
      `Controls: [W/S/Up/Down] Move  [A/D] Strafe  [Q/E/Left/Right] Turn (${TURN_DEGREES}°)  [Space] Shoot  [./Z] Wait`,
      "          [M] Map  [T] Theme  [1-4] Size (20/24/28/34)  [R] Reset  [X/Ctrl+C] Quit",
    );
  }

  return output.join("\n");
}

function runSmokeTest(): void {
  let state = createInitialState(DEFAULT_RENDER_CONFIG, 0);
  const smokeRng = (): number => 0.5;
  const smokeActions: readonly GameAction[] = [
    "forward",
    "forward",
    "turn_left",
    "turn_right",
    "forward",
    "forward",
    "forward",
    "shoot",
  ];

  console.log("=== DOOM-TG CLI SMOKE TEST ===");
  console.log(
    `--- Initial Frame (Level 1/${TOTAL_LEVELS}, ${state.config.width}x${state.config.height}, ${state.config.theme}) ---`,
  );
  console.log(formatScreen(state, false));
  console.log("");
  console.log("--- Actions (7 moves + 1 shot) ---");

  smokeActions.forEach((action, idx) => {
    state = stepGame(state, action, smokeRng);
    console.log(
      `[${idx + 1}] ${action.padEnd(10)} -> pos=(${state.player.x.toFixed(1)}, ${state.player.y.toFixed(1)}) hp=${state.player.hp} armor=${state.player.armor} ammo=${state.player.ammo} shells=${state.player.shells} kills=${state.totalKills} | ${state.log}`,
    );
  });

  console.log("");
  console.log("--- Final Frame (After 5+ moves & 1 shot) ---");
  console.log(formatScreen(state, true));
}

type KeyCommand =
  | { type: "action"; action: GameAction }
  | { type: "theme" }
  | { type: "preset"; width: WidthPreset }
  | { type: "quit" };

function mapKeyToCommand(str: string | undefined, key: readline.Key | undefined): KeyCommand | null {
  if (key?.ctrl && key.name === "c") {
    return { type: "quit" };
  }
  if (str === "\u0003") {
    return { type: "quit" };
  }

  const name = (key?.name ?? "").toLowerCase();
  const char = (str ?? "").toLowerCase();

  if (name === "up" || char === "w" || name === "w") {
    return { type: "action", action: "forward" };
  }
  if (name === "down" || char === "s" || name === "s") {
    return { type: "action", action: "back" };
  }
  if (char === "a" || name === "a") {
    return { type: "action", action: "strafe_left" };
  }
  if (char === "d" || name === "d") {
    return { type: "action", action: "strafe_right" };
  }
  if (name === "left" || char === "q" || name === "q") {
    return { type: "action", action: "turn_left" };
  }
  if (name === "right" || char === "e" || name === "e") {
    return { type: "action", action: "turn_right" };
  }
  if (name === "space" || str === " ") {
    return { type: "action", action: "shoot" };
  }
  if (str === "." || char === "z" || name === "z") {
    return { type: "action", action: "wait" };
  }
  if (char === "m" || name === "m") {
    return { type: "action", action: "toggle_map" };
  }
  if (char === "t" || name === "t") {
    return { type: "theme" };
  }
  if (char === "r" || name === "r") {
    return { type: "action", action: "restart" };
  }
  if (char === "x" || name === "x") {
    return { type: "quit" };
  }
  const presetKey = str ?? key?.name ?? "";
  const preset = WIDTH_PRESET_KEYS[presetKey];
  if (preset !== undefined) {
    return { type: "preset", width: preset };
  }

  return null;
}

function runInteractive(): void {
  let state = createInitialState(DEFAULT_RENDER_CONFIG, 0);
  const isRawCapable = Boolean(
    process.stdin.isTTY && typeof process.stdin.setRawMode === "function",
  );
  const canClearScreen = Boolean(process.stdout.isTTY);
  let cleanedUp = false;

  const renderScreen = (firstRender = false): void => {
    if (canClearScreen) {
      process.stdout.write("\x1b[2J\x1b[H");
    } else if (!firstRender) {
      process.stdout.write("\n");
    }
    process.stdout.write(`${formatScreen(state, true)}\n`);
  };

  const cleanup = (): void => {
    if (cleanedUp) return;
    cleanedUp = true;
    if (isRawCapable) {
      try {
        process.stdin.setRawMode(false);
      } catch {
        // Ignore if stream already closed.
      }
    }
    process.stdin.pause();
  };

  const quit = (code = 0): void => {
    cleanup();
    process.stdout.write("\nExited DOOM-TG CLI.\n");
    process.exit(code);
  };

  process.on("SIGINT", () => quit(0));
  process.on("SIGTERM", () => quit(0));
  process.on("exit", cleanup);

  readline.emitKeypressEvents(process.stdin);
  if (isRawCapable) {
    process.stdin.setRawMode(true);
  }
  process.stdin.resume();

  renderScreen(true);

  process.stdin.on("keypress", (str: string, key: readline.Key) => {
    const cmd = mapKeyToCommand(str, key);
    if (!cmd) return;

    if (cmd.type === "quit") {
      quit(0);
      return;
    }
    if (cmd.type === "theme") {
      state = toggleTheme(state);
    } else if (cmd.type === "preset") {
      state = setWidthPreset(state, cmd.width);
    } else {
      state = stepGame(state, cmd.action);
    }

    renderScreen(false);
  });

  process.stdin.on("end", () => {
    cleanup();
  });
}

if (process.argv.includes("--smoke")) {
  runSmokeTest();
} else {
  runInteractive();
}
