import { describe, expect, it } from "vitest";
import { LEVELS, cloneGrid } from "../src/engine/maps.js";
import { castRaysAndSprites, castScene } from "../src/engine/raycaster.js";
import {
  renderFrame,
  renderMinimap,
  renderViewport,
} from "../src/engine/renderer.js";
import {
  DEFAULT_RENDER_CONFIG,
  VIEWPORT_PRESETS,
  type GameState,
  type ProjectedSprite,
  type RayColumn,
  type RaycastResult,
  type ThemePalette,
  type TileType,
  type WidthPreset,
} from "../src/engine/types.js";

const ASCII_LINE_RE = /^[\x20-\x7E]+$/;
const BRAILLE_LINE_RE = /^[\u2800-\u28FF]+$/;
// eslint-disable-next-line no-control-regex
const ANSI_ESCAPE_RE = /\x1b/;

function makeState(overrides: Partial<GameState> = {}): GameState {
  const level = LEVELS[0]!;
  return {
    levelIndex: 0,
    levelName: level.name,
    grid: cloneGrid(level.grid),
    player: {
      x: level.playerSpawn.x,
      y: level.playerSpawn.y,
      angle: level.playerSpawn.angle,
      hp: 100,
      maxHp: 100,
      ammo: 16,
      armor: 0,
      maxArmor: 50,
      shells: 0,
    },
    enemies: level.enemies.map((e) => ({
      id: e.id,
      kind: e.kind,
      x: e.x,
      y: e.y,
      hp: e.kind === "baron" ? 110 : e.kind === "demon" ? 65 : 35,
      maxHp: e.kind === "baron" ? 110 : e.kind === "demon" ? 65 : 35,
      alive: true,
    })),
    pickups: level.pickups.map((p) => ({
      id: p.id,
      kind: p.kind,
      x: p.x,
      y: p.y,
      amount: p.amount,
      collected: false,
    })),
    barrels: (level.barrels ?? []).map((b) => ({
      id: b.id,
      x: b.x,
      y: b.y,
      alive: true,
    })),
    status: "playing",
    turn: 0,
    lastAction: null,
    muzzleFlash: false,
    showMap: false,
    log: `Level 1: ${level.name}`,
    totalKills: 0,
    config: { ...DEFAULT_RENDER_CONFIG },
    ...overrides,
  };
}

function makeMockRaycast(
  width: number,
  height: number,
  wallDistance: number,
  sprites: ProjectedSprite[] = [],
  tile: TileType = 1,
  side: 0 | 1 = 0,
): RaycastResult {
  const columns: RayColumn[] = Array.from({ length: width }, (_, column) => ({
    column,
    distance: wallDistance,
    tile,
    side,
    mapX: 5,
    mapY: 4,
  }));
  const zBuffer = Array<number>(width).fill(wallDistance);
  return {
    width,
    height,
    columns,
    zBuffer,
    sprites,
  };
}

function assertFrameInvariants(
  frame: string,
  width: number,
  height: number,
  theme: ThemePalette,
): string[] {
  expect(ANSI_ESCAPE_RE.test(frame)).toBe(false);
  const lines = frame.split("\n");
  expect(lines).toHaveLength(height);
  const allowedRe = theme === "ascii" ? ASCII_LINE_RE : BRAILLE_LINE_RE;
  for (const line of lines) {
    expect(line).toHaveLength(width);
    expect(allowedRe.test(line)).toBe(true);
  }
  return lines;
}

describe("renderer invariants across presets, themes, and modes", () => {
  const widths: WidthPreset[] = [20, 24, 28, 34];
  const themes: ThemePalette[] = ["braille", "ascii"];

  for (const width of widths) {
    const preset = VIEWPORT_PRESETS[width];
    for (const theme of themes) {
      it(`maintains exact ${preset.width}x${preset.height} dimensions and charset in ${theme} theme`, () => {
        const config = { width: preset.width, height: preset.height, theme };

        const idleState = makeState({ config });
        assertFrameInvariants(
          renderFrame(idleState),
          preset.width,
          preset.height,
          theme,
        );

        const flashState = makeState({
          config,
          muzzleFlash: true,
          lastAction: "shoot",
        });
        assertFrameInvariants(
          renderFrame(flashState),
          preset.width,
          preset.height,
          theme,
        );

        const dryFireState = makeState({
          config,
          muzzleFlash: false,
          lastAction: "shoot",
        });
        assertFrameInvariants(
          renderFrame(dryFireState),
          preset.width,
          preset.height,
          theme,
        );

        const mapState = makeState({ config, showMap: true });
        assertFrameInvariants(
          renderFrame(mapState),
          preset.width,
          preset.height,
          theme,
        );

        const gameoverState = makeState({ config, status: "gameover" });
        assertFrameInvariants(
          renderFrame(gameoverState),
          preset.width,
          preset.height,
          theme,
        );

        const victoryState = makeState({ config, status: "victory" });
        assertFrameInvariants(
          renderFrame(victoryState),
          preset.width,
          preset.height,
          theme,
        );
      });
    }
  }

  it("renders all levels cleanly without ANSI or out-of-palette characters", () => {
    for (let i = 0; i < LEVELS.length; i++) {
      const level = LEVELS[i]!;
      const state = makeState({
        levelIndex: i,
        levelName: level.name,
        grid: cloneGrid(level.grid),
        player: {
          x: level.playerSpawn.x,
          y: level.playerSpawn.y,
          angle: level.playerSpawn.angle,
          hp: 100,
          maxHp: 100,
          ammo: 16,
          armor: 0,
          maxArmor: 50,
          shells: 0,
        },
        enemies: level.enemies.map((e) => ({
          id: e.id,
          kind: e.kind,
          x: e.x,
          y: e.y,
          hp: e.kind === "baron" ? 110 : e.kind === "demon" ? 65 : 35,
          maxHp: e.kind === "baron" ? 110 : e.kind === "demon" ? 65 : 35,
          alive: true,
        })),
        pickups: level.pickups.map((p) => ({
          id: p.id,
          kind: p.kind,
          x: p.x,
          y: p.y,
          amount: p.amount,
          collected: false,
        })),
        barrels: (level.barrels ?? []).map((b) => ({
          id: b.id,
          x: b.x,
          y: b.y,
          alive: true,
        })),
      });

      const brailleOut = renderFrame(state);
      assertFrameInvariants(brailleOut, 24, 13, "braille");

      const asciiOut = renderFrame({
        ...state,
        config: { width: 24, height: 13, theme: "ascii" },
      });
      assertFrameInvariants(asciiOut, 24, 13, "ascii");
    }
  });
});

describe("braille 2x4 sub-pixel wireframe rendering", () => {
  it("upgrades char-width raycast passed to renderViewport into full 2x4 sub-pixel resolution", () => {
    const state = makeState({
      config: { width: 24, height: 13, theme: "braille" },
    });
    const charRaycast = castRaysAndSprites(state);
    const fullRaycast = castScene(state, 48, 52);

    const viaChar = renderViewport(state, charRaycast);
    const viaFull = renderViewport(state, fullRaycast);

    assertFrameInvariants(viaChar, 24, 13, "braille");
    expect(viaChar).toBe(viaFull);
  });

  it("respects Z-buffer occlusion in braille mode so an enemy behind a wall does not render", () => {
    const state = makeState({
      config: { width: 24, height: 13, theme: "braille" },
    });
    const pw = 48;
    const ph = 52;
    const wallOnly = makeMockRaycast(pw, ph, 2.0, []);
    const occluded = makeMockRaycast(pw, ph, 2.0, [
      {
        id: "hidden-imp",
        category: "enemy",
        kind: "imp",
        distance: 4.5,
        screenX: 24,
        spriteWidth: 5,
        spriteHeight: 11,
        drawStartX: 22,
        drawEndX: 26,
        drawStartY: 20,
        drawEndY: 31,
      },
    ]);

    expect(renderViewport(state, occluded)).toBe(
      renderViewport(state, wallOnly),
    );
  });

  it("renders visible sprites, exit door details, and distinct muzzle flash in braille mode", () => {
    const state = makeState({
      config: { width: 24, height: 13, theme: "braille" },
    });
    const withoutEnemy = makeState({
      config: { width: 24, height: 13, theme: "braille" },
      enemies: [],
    });

    const withImpFrame = renderFrame(state);
    const noImpFrame = renderFrame(withoutEnemy);
    expect(withImpFrame).not.toBe(noImpFrame);

    const flashState = makeState({
      config: { width: 24, height: 13, theme: "braille" },
      muzzleFlash: true,
      lastAction: "shoot",
    });
    const dryFireState = makeState({
      config: { width: 24, height: 13, theme: "braille" },
      muzzleFlash: false,
      lastAction: "shoot",
    });

    const flashFrame = renderFrame(flashState);
    const dryFireFrame = renderFrame(dryFireState);
    expect(flashFrame).not.toBe(withImpFrame);
    expect(dryFireFrame).toBe(withImpFrame);

    // Exit door renders differently from normal wall.
    const wallOnly = makeMockRaycast(48, 52, 2.5, [], 1, 0);
    const exitDoor = makeMockRaycast(48, 52, 2.5, [], 2, 0);
    expect(renderViewport(state, exitDoor)).not.toBe(
      renderViewport(state, wallOnly),
    );
  });

  it("renders distinct gameover and victory banners in braille mode", () => {
    const base = makeState({
      config: { width: 20, height: 11, theme: "braille" },
    });
    const over = makeState({
      config: { width: 20, height: 11, theme: "braille" },
      status: "gameover",
    });
    const win = makeState({
      config: { width: 20, height: 11, theme: "braille" },
      status: "victory",
    });

    const baseFrame = assertFrameInvariants(renderFrame(base), 20, 11, "braille");
    const overFrame = assertFrameInvariants(renderFrame(over), 20, 11, "braille");
    const winFrame = assertFrameInvariants(renderFrame(win), 20, 11, "braille");

    expect(overFrame.join("\n")).not.toBe(baseFrame.join("\n"));
    expect(winFrame.join("\n")).not.toBe(baseFrame.join("\n"));
    expect(overFrame.join("\n")).not.toBe(winFrame.join("\n"));
  });
});

describe("ascii wireframe viewport, sprites, Z-buffer occlusion, weapon, and banners", () => {
  it("uses hollow wireframe walls without block shade characters", () => {
    const state = makeState({
      config: { width: 24, height: 13, theme: "ascii" },
    });
    const frame = renderFrame(state);
    assertFrameInvariants(frame, 24, 13, "ascii");
    expect(frame).not.toMatch(/[█▓▒░║╬]/);
    expect(frame).toContain("|");
    expect(frame).toContain("-");
  });

  it("respects Z-buffer occlusion so an enemy behind a wall does not render", () => {
    const state = makeState({
      config: { width: 24, height: 13, theme: "ascii" },
    });
    const { width, height } = state.config;
    const centerCol = Math.floor(width / 2);

    const wallOnlyRaycast = makeMockRaycast(width, height, 2.0, []);
    const occludedSprite: ProjectedSprite = {
      id: "hidden-imp",
      category: "enemy",
      kind: "imp",
      distance: 4.5,
      screenX: centerCol,
      spriteWidth: 3,
      spriteHeight: 3,
      drawStartX: centerCol - 1,
      drawEndX: centerCol + 1,
      drawStartY: 5,
      drawEndY: 7,
    };
    const occludedRaycast = makeMockRaycast(width, height, 2.0, [occludedSprite]);

    expect(renderViewport(state, occludedRaycast)).toBe(
      renderViewport(state, wallOnlyRaycast),
    );
  });

  it("clips only occluded sprite columns when partially behind a wall edge", () => {
    const state = makeState({
      config: { width: 24, height: 13, theme: "ascii" },
    });
    const { width, height } = state.config;
    const centerCol = Math.floor(width / 2);
    const horizon = Math.floor(height / 2);

    const raycast = makeMockRaycast(width, height, 6.0, [
      {
        id: "close-imp",
        category: "enemy",
        kind: "imp",
        distance: 2.0,
        screenX: centerCol,
        spriteWidth: 3,
        spriteHeight: 5,
        drawStartX: centerCol - 1,
        drawEndX: centerCol + 1,
        drawStartY: horizon - 2,
        drawEndY: horizon + 2,
      },
    ]);
    raycast.zBuffer[centerCol - 1] = 1.2;
    raycast.columns[centerCol - 1] = {
      column: centerCol - 1,
      distance: 1.2,
      tile: 1,
      side: 0,
      mapX: 2,
      mapY: 4,
    };

    const lines = assertFrameInvariants(
      renderViewport(state, raycast),
      width,
      height,
      "ascii",
    );
    expect(lines[horizon]![centerCol - 1]).not.toBe("[");
    expect(lines[horizon]![centerCol]).toBe("X");
    expect(lines[horizon]![centerCol + 1]).toBe("]");
  });

  it("renders real raycaster occlusion when a wall separates player and enemy", () => {
    const grid: TileType[][] = [
      [1, 1, 1, 1, 1, 1, 1],
      [1, 0, 0, 1, 0, 0, 1],
      [1, 0, 0, 1, 0, 0, 1],
      [1, 0, 0, 1, 0, 0, 1],
      [1, 1, 1, 1, 1, 1, 1],
    ];

    for (const theme of ["braille", "ascii"] as const) {
      const hiddenEnemyState = makeState({
        grid,
        config: { width: 24, height: 13, theme },
        player: {
          x: 1.5,
          y: 2.5,
          angle: 0,
          hp: 100,
          maxHp: 100,
          ammo: 10,
          armor: 0,
          maxArmor: 50,
          shells: 0,
        },
        enemies: [
          {
            id: "e1",
            kind: "imp",
            x: 5.5,
            y: 2.5,
            hp: 30,
            maxHp: 30,
            alive: true,
          },
        ],
        pickups: [],
      });
      const noEnemyState = makeState({
        grid,
        config: { width: 24, height: 13, theme },
        player: {
          x: 1.5,
          y: 2.5,
          angle: 0,
          hp: 100,
          maxHp: 100,
          ammo: 10,
          armor: 0,
          maxArmor: 50,
          shells: 0,
        },
        enemies: [],
        pickups: [],
      });

      expect(renderFrame(hiddenEnemyState)).toBe(renderFrame(noEnemyState));
    }
  });

  it("renders distance-scaled enemy glyphs and pickup markers in ascii mode", () => {
    const state = makeState({
      config: { width: 24, height: 13, theme: "ascii" },
    });
    const farImp = makeMockRaycast(24, 13, 8.0, [
      {
        id: "far",
        category: "enemy",
        kind: "imp",
        distance: 6.0,
        screenX: 12,
        spriteWidth: 1,
        spriteHeight: 2,
        drawStartX: 12,
        drawEndX: 12,
        drawStartY: 5,
        drawEndY: 7,
      },
    ]);
    expect(renderViewport(state, farImp)).toContain("i");

    const midImp = makeMockRaycast(24, 13, 8.0, [
      {
        id: "mid",
        category: "enemy",
        kind: "imp",
        distance: 4.0,
        screenX: 12,
        spriteWidth: 1,
        spriteHeight: 3,
        drawStartX: 12,
        drawEndX: 12,
        drawStartY: 5,
        drawEndY: 7,
      },
    ]);
    expect(renderViewport(state, midImp)).toContain("Y");

    const closeDemon = makeMockRaycast(24, 13, 8.0, [
      {
        id: "close",
        category: "enemy",
        kind: "demon",
        distance: 1.8,
        screenX: 12,
        spriteWidth: 3,
        spriteHeight: 6,
        drawStartX: 11,
        drawEndX: 13,
        drawStartY: 3,
        drawEndY: 9,
      },
    ]);
    expect(renderViewport(state, closeDemon)).toContain("{X}");

    const pickupsRaycast = makeMockRaycast(24, 13, 8.0, [
      {
        id: "med",
        category: "pickup",
        kind: "medkit",
        distance: 3.0,
        screenX: 6,
        spriteWidth: 1,
        spriteHeight: 2,
        drawStartX: 6,
        drawEndX: 6,
        drawStartY: 6,
        drawEndY: 8,
      },
      {
        id: "amm",
        category: "pickup",
        kind: "ammo",
        distance: 3.0,
        screenX: 18,
        spriteWidth: 1,
        spriteHeight: 2,
        drawStartX: 18,
        drawEndX: 18,
        drawStartY: 6,
        drawEndY: 8,
      },
    ]);
    const pickupLines = renderViewport(state, pickupsRaycast).split("\n");
    expect(pickupLines.slice(7).some((l) => l[6] === "+")).toBe(true);
    expect(pickupLines.slice(7).some((l) => l[18] === "=")).toBe(true);
  });

  it("highlights exit doors cleanly in ascii mode", () => {
    const asciiState = makeState({
      config: { width: 24, height: 13, theme: "ascii" },
    });
    const exitRaycast = makeMockRaycast(24, 13, 2.5, [], 2, 0);
    const asciiOut = renderViewport(asciiState, exitRaycast);
    expect(asciiOut).toContain("D");
    expect(asciiOut).toContain("[");
    expect(asciiOut).toContain("]");
  });

  it("renders muzzle flash when shooting and idle pistol on dry-fire in ascii mode", () => {
    const idleState = makeState({
      config: { width: 24, height: 13, theme: "ascii" },
      muzzleFlash: false,
      lastAction: "wait",
    });
    const flashState = makeState({
      config: { width: 24, height: 13, theme: "ascii" },
      muzzleFlash: true,
      lastAction: "shoot",
    });
    const dryFireState = makeState({
      config: { width: 24, height: 13, theme: "ascii" },
      muzzleFlash: false,
      lastAction: "shoot",
    });

    const raycast = castRaysAndSprites(idleState);
    const idleFrame = renderViewport(idleState, raycast);
    const flashFrame = renderViewport(flashState, raycast);
    const dryFireFrame = renderViewport(dryFireState, raycast);

    expect(flashFrame).not.toBe(idleFrame);
    expect(flashFrame).toContain("*#*");
    expect(idleFrame).toContain("[|]");
    expect(dryFireFrame).toBe(idleFrame);
  });

  it("renders centered GAME OVER and VICTORY banners within ascii viewport bounds", () => {
    const overState = makeState({
      status: "gameover",
      config: { width: 20, height: 11, theme: "ascii" },
    });
    const overFrame = renderFrame(overState);
    assertFrameInvariants(overFrame, 20, 11, "ascii");
    expect(overFrame).toContain("GAME  OVER");

    const winState = makeState({
      status: "victory",
      config: { width: 20, height: 11, theme: "ascii" },
    });
    const winFrame = renderFrame(winState);
    assertFrameInvariants(winFrame, 20, 11, "ascii");
    expect(winFrame).toContain("VICTORY!");
  });
});

describe("renderMinimap", () => {
  it("renders pure braille minimap in braille mode and directional ASCII minimap in ascii mode", () => {
    const directions: Array<{ angle: number; glyph: string }> = [
      { angle: 0, glyph: ">" },
      { angle: Math.PI / 2, glyph: "v" },
      { angle: Math.PI, glyph: "<" },
      { angle: -Math.PI / 2, glyph: "^" },
    ];

    const brailleOutputs = new Set<string>();
    for (const { angle, glyph } of directions) {
      const brailleState = makeState({
        showMap: true,
        config: { width: 24, height: 13, theme: "braille" },
        player: {
          x: 1.5,
          y: 4.5,
          angle,
          hp: 100,
          maxHp: 100,
          ammo: 16,
          armor: 0,
          maxArmor: 50,
          shells: 0,
        },
      });
      const brailleMap = renderMinimap(brailleState);
      assertFrameInvariants(brailleMap, 24, 13, "braille");
      brailleOutputs.add(brailleMap);

      const asciiMap = renderMinimap({
        ...brailleState,
        config: { width: 24, height: 13, theme: "ascii" },
      });
      assertFrameInvariants(asciiMap, 24, 13, "ascii");
      expect(asciiMap).toContain(glyph);
      expect(asciiMap).toContain("#");
      expect(asciiMap).toContain("E");
      expect(asciiMap).toContain("e");
      expect(asciiMap).toContain("+");
      expect(asciiMap).toContain("=");
    }
    expect(brailleOutputs.size).toBe(4);
  });

  it("centers on the player when map exceeds viewport dimensions in both themes", () => {
    const bigGrid: TileType[][] = Array.from({ length: 30 }, (_, r) =>
      Array.from({ length: 40 }, (_, c) =>
        r === 0 || r === 29 || c === 0 || c === 39 ? 1 : 0,
      ),
    );
    bigGrid[20]![28] = 2;

    const asciiState = makeState({
      grid: bigGrid,
      showMap: true,
      config: { width: 20, height: 11, theme: "ascii" },
      player: {
        x: 25.5,
        y: 20.5,
        angle: 0,
        hp: 100,
        maxHp: 100,
        ammo: 10,
        armor: 0,
        maxArmor: 50,
        shells: 0,
      },
      enemies: [
        {
          id: "near-e",
          kind: "imp",
          x: 26.5,
          y: 20.5,
          hp: 30,
          maxHp: 30,
          alive: true,
        },
      ],
      pickups: [],
    });

    const lines = assertFrameInvariants(renderMinimap(asciiState), 20, 11, "ascii");
    const joined = lines.join("\n");
    expect(joined).toContain(">");
    expect(joined).toContain("e");
    expect(joined).toContain("E");

    const brailleMap = renderMinimap({
      ...asciiState,
      config: { width: 20, height: 11, theme: "braille" },
    });
    assertFrameInvariants(brailleMap, 20, 11, "braille");
  });

  it("draws active barrels and new pickup types on braille and ascii minimaps", () => {
    const openGrid: TileType[][] = Array.from({ length: 7 }, (_, r) =>
      Array.from({ length: 9 }, (_, c) =>
        r === 0 || r === 6 || c === 0 || c === 8 ? 1 : 0,
      ),
    );
    openGrid[3]![7] = 2;

    const baseState = makeState({
      grid: openGrid,
      showMap: true,
      player: {
        x: 1.5,
        y: 3.5,
        angle: 0,
        hp: 100,
        maxHp: 100,
        ammo: 16,
        armor: 0,
        maxArmor: 50,
        shells: 0,
      },
      enemies: [],
      pickups: [],
      barrels: [],
    });
    const withBarrelAndPickups = makeState({
      ...baseState,
      pickups: [
        { id: "arm", kind: "armor", x: 5.5, y: 2.5, amount: 25, collected: false },
        { id: "shg", kind: "shotgun", x: 6.5, y: 2.5, amount: 4, collected: false },
      ],
      barrels: [{ id: "b1", x: 6.5, y: 4.5, alive: true }],
    });
    const deadBarrelOnly = makeState({
      ...baseState,
      barrels: [{ id: "b1", x: 6.5, y: 4.5, alive: false }],
    });
    const enemyAtBarrelPos = makeState({
      ...baseState,
      enemies: [
        {
          id: "e1",
          kind: "imp",
          x: 6.5,
          y: 4.5,
          hp: 35,
          maxHp: 35,
          alive: true,
        },
      ],
    });

    for (const theme of ["braille", "ascii"] as const) {
      const cfg = { width: 24 as const, height: 13, theme };
      const baseMap = renderMinimap({ ...baseState, config: cfg });
      const activeMap = renderMinimap({ ...withBarrelAndPickups, config: cfg });
      const deadMap = renderMinimap({ ...deadBarrelOnly, config: cfg });
      const enemyMap = renderMinimap({ ...enemyAtBarrelPos, config: cfg });
      const barrelOnlyMap = renderMinimap({
        ...baseState,
        config: cfg,
        barrels: [{ id: "b1", x: 6.5, y: 4.5, alive: true }],
      });

      assertFrameInvariants(activeMap, 24, 13, theme);
      expect(deadMap).toBe(baseMap);
      expect(barrelOnlyMap).not.toBe(baseMap);
      expect(barrelOnlyMap).not.toBe(enemyMap);

      if (theme === "ascii") {
        expect(activeMap).toContain("o");
        expect(activeMap).toContain("A");
        expect(activeMap).toContain("S");
      }
    }
  });
});

describe("baron, armor, shotgun, barrel, telegraphing, and shotgun muzzle burst", () => {
  const widths: WidthPreset[] = [20, 24, 28, 34];
  const themes: ThemePalette[] = ["braille", "ascii"];

  for (const width of widths) {
    const preset = VIEWPORT_PRESETS[width];
    for (const theme of themes) {
      it(`renders baron, armor, shotgun, barrel, and telegraphing cleanly at ${preset.width}x${preset.height} (${theme})`, () => {
        const state = makeState({
          config: { width: preset.width, height: preset.height, theme },
          muzzleFlash: true,
          lastAction: "shoot",
          player: {
            x: 1.5,
            y: 4.5,
            angle: 0,
            hp: 100,
            maxHp: 100,
            ammo: 16,
            armor: 25,
            maxArmor: 50,
            shells: 4,
          },
          barrels: [{ id: "b1", x: 5.5, y: 4.5, alive: true }],
        });
        const rcW = theme === "braille" ? preset.width * 2 : preset.width;
        const rcH = theme === "braille" ? preset.height * 4 : preset.height;
        const midX = Math.floor(rcW / 2);

        const sprites: ProjectedSprite[] = [
          {
            id: "baron-1",
            category: "enemy",
            kind: "baron",
            distance: 2.0,
            screenX: midX,
            spriteWidth: 5,
            spriteHeight: 10,
            drawStartX: Math.max(0, midX - 2),
            drawEndX: Math.min(rcW - 1, midX + 2),
            drawStartY: 1,
            drawEndY: rcH - 2,
            telegraphing: true,
          },
          {
            id: "barrel-1",
            category: "barrel",
            kind: "barrel",
            distance: 2.5,
            screenX: Math.max(2, Math.floor(rcW * 0.25)),
            spriteWidth: 3,
            spriteHeight: 4,
            drawStartX: 1,
            drawEndX: 4,
            drawStartY: Math.floor(rcH / 2),
            drawEndY: rcH - 2,
          },
          {
            id: "armor-1",
            category: "pickup",
            kind: "armor",
            distance: 3.0,
            screenX: Math.min(rcW - 3, Math.floor(rcW * 0.72)),
            spriteWidth: 2,
            spriteHeight: 2,
            drawStartX: 0,
            drawEndX: rcW - 1,
            drawStartY: Math.floor(rcH / 2),
            drawEndY: rcH - 1,
          },
          {
            id: "shotgun-1",
            category: "pickup",
            kind: "shotgun",
            distance: 3.2,
            screenX: Math.min(rcW - 2, Math.floor(rcW * 0.85)),
            spriteWidth: 2,
            spriteHeight: 2,
            drawStartX: 0,
            drawEndX: rcW - 1,
            drawStartY: Math.floor(rcH / 2),
            drawEndY: rcH - 1,
          },
        ];

        const emptyRc = makeMockRaycast(rcW, rcH, 8.0, []);
        const fullRc = makeMockRaycast(rcW, rcH, 8.0, sprites);

        const out = renderViewport(state, fullRc);
        assertFrameInvariants(out, preset.width, preset.height, theme);
        expect(out).not.toBe(renderViewport(state, emptyRc));

        const minimap = renderMinimap({
          ...state,
          showMap: true,
          enemies: [
            {
              id: "baron-1",
              kind: "baron",
              x: 5.5,
              y: 4.5,
              hp: 110,
              maxHp: 110,
              alive: true,
              telegraphing: true,
            },
          ],
          pickups: [
            { id: "arm-1", kind: "armor", x: 6.5, y: 2.5, amount: 25, collected: false },
            { id: "shg-1", kind: "shotgun", x: 6.5, y: 6.5, amount: 4, collected: false },
          ],
        });
        assertFrameInvariants(minimap, preset.width, preset.height, theme);
      });
    }
  }

  it("renders scaled baron, armor, shotgun, and barrel glyphs in ascii mode", () => {
    const state = makeState({
      config: { width: 24, height: 13, theme: "ascii" },
    });

    const closeBaron = makeMockRaycast(24, 13, 8.0, [
      {
        id: "baron-close",
        category: "enemy",
        kind: "baron",
        distance: 1.8,
        screenX: 12,
        spriteWidth: 3,
        spriteHeight: 8,
        drawStartX: 11,
        drawEndX: 13,
        drawStartY: 3,
        drawEndY: 10,
      },
    ]);
    const closeBaronOut = renderViewport(state, closeBaron);
    expect(closeBaronOut).toContain("/W\\");
    expect(closeBaronOut).toContain("{B}");
    expect(closeBaronOut).toContain("{@}");

    const midBaron = makeMockRaycast(24, 13, 8.0, [
      {
        id: "baron-mid",
        category: "enemy",
        kind: "baron",
        distance: 4.0,
        screenX: 12,
        spriteWidth: 3,
        spriteHeight: 4,
        drawStartX: 11,
        drawEndX: 13,
        drawStartY: 5,
        drawEndY: 8,
      },
    ]);
    expect(renderViewport(state, midBaron)).toContain("{B}");

    const pickupsAndBarrels = makeMockRaycast(24, 13, 8.0, [
      {
        id: "arm",
        category: "pickup",
        kind: "armor",
        distance: 3.0,
        screenX: 5,
        spriteWidth: 1,
        spriteHeight: 2,
        drawStartX: 5,
        drawEndX: 5,
        drawStartY: 6,
        drawEndY: 8,
      },
      {
        id: "shg",
        category: "pickup",
        kind: "shotgun",
        distance: 3.0,
        screenX: 19,
        spriteWidth: 1,
        spriteHeight: 2,
        drawStartX: 19,
        drawEndX: 19,
        drawStartY: 6,
        drawEndY: 8,
      },
      {
        id: "bar-mid",
        category: "barrel",
        kind: "barrel",
        distance: 2.5,
        screenX: 12,
        spriteWidth: 3,
        spriteHeight: 3,
        drawStartX: 11,
        drawEndX: 13,
        drawStartY: 6,
        drawEndY: 9,
      },
      {
        id: "bar-far",
        category: "barrel",
        kind: "barrel",
        distance: 4.5,
        screenX: 8,
        spriteWidth: 1,
        spriteHeight: 2,
        drawStartX: 8,
        drawEndX: 8,
        drawStartY: 6,
        drawEndY: 8,
      },
    ]);
    const out = renderViewport(state, pickupsAndBarrels);
    expect(out).toContain("A");
    expect(out).toContain("S");
    expect(out).toContain("[O]");
    expect(out.split("\n").slice(7).some((l) => l[8] === "o")).toBe(true);
  });

  it("renders distinct baron, armor, shotgun, and zBuffer-clipped barrel sprites in braille mode", () => {
    const state = makeState({
      config: { width: 24, height: 13, theme: "braille" },
    });

    const baronRc = makeMockRaycast(48, 52, 8.0, [
      {
        id: "b1",
        category: "enemy",
        kind: "baron",
        distance: 2.0,
        screenX: 24,
        spriteWidth: 12,
        spriteHeight: 26,
        drawStartX: 18,
        drawEndX: 29,
        drawStartY: 13,
        drawEndY: 38,
      },
    ]);
    const demonRc = makeMockRaycast(48, 52, 8.0, [
      {
        id: "d1",
        category: "enemy",
        kind: "demon",
        distance: 2.0,
        screenX: 24,
        spriteWidth: 12,
        spriteHeight: 26,
        drawStartX: 18,
        drawEndX: 29,
        drawStartY: 13,
        drawEndY: 38,
      },
    ]);
    expect(renderViewport(state, baronRc)).not.toBe(
      renderViewport(state, demonRc),
    );

    const armorRc = makeMockRaycast(48, 52, 8.0, [
      {
        id: "a1",
        category: "pickup",
        kind: "armor",
        distance: 2.5,
        screenX: 24,
        spriteWidth: 5,
        spriteHeight: 5,
        drawStartX: 22,
        drawEndX: 26,
        drawStartY: 30,
        drawEndY: 34,
      },
    ]);
    const shotgunRc = makeMockRaycast(48, 52, 8.0, [
      {
        id: "s1",
        category: "pickup",
        kind: "shotgun",
        distance: 2.5,
        screenX: 24,
        spriteWidth: 5,
        spriteHeight: 5,
        drawStartX: 22,
        drawEndX: 26,
        drawStartY: 30,
        drawEndY: 34,
      },
    ]);
    const wallOnlyRc = makeMockRaycast(48, 52, 8.0, []);
    const armorFrame = renderViewport(state, armorRc);
    const shotgunFrame = renderViewport(state, shotgunRc);
    const wallFrame = renderViewport(state, wallOnlyRc);
    expect(armorFrame).not.toBe(wallFrame);
    expect(shotgunFrame).not.toBe(wallFrame);
    expect(armorFrame).not.toBe(shotgunFrame);

    const visibleBarrelRc = makeMockRaycast(48, 52, 8.0, [
      {
        id: "bar1",
        category: "barrel",
        kind: "barrel",
        distance: 2.0,
        screenX: 24,
        spriteWidth: 8,
        spriteHeight: 16,
        drawStartX: 20,
        drawEndX: 27,
        drawStartY: 22,
        drawEndY: 38,
      },
    ]);
    const occludedBarrelRc = makeMockRaycast(48, 52, 1.5, [
      {
        id: "bar1",
        category: "barrel",
        kind: "barrel",
        distance: 2.0,
        screenX: 24,
        spriteWidth: 8,
        spriteHeight: 16,
        drawStartX: 20,
        drawEndX: 27,
        drawStartY: 22,
        drawEndY: 38,
      },
    ]);
    expect(renderViewport(state, visibleBarrelRc)).not.toBe(wallFrame);
    expect(renderViewport(state, occludedBarrelRc)).toBe(
      renderViewport(state, makeMockRaycast(48, 52, 1.5, [])),
    );
  });

  it("renders z-buffer clipped telegraph ! markers in both themes", () => {
    for (const theme of ["braille", "ascii"] as const) {
      const state = makeState({
        config: { width: 24, height: 13, theme },
      });
      const rcW = theme === "braille" ? 48 : 24;
      const rcH = theme === "braille" ? 52 : 13;
      const midX = Math.floor(rcW / 2);

      const calmRc = makeMockRaycast(rcW, rcH, 8.0, [
        {
          id: "imp-1",
          category: "enemy",
          kind: "imp",
          distance: 2.0,
          screenX: midX,
          spriteWidth: 3,
          spriteHeight: 6,
          drawStartX: midX - 1,
          drawEndX: midX + 1,
          drawStartY: 3,
          drawEndY: 9,
          telegraphing: false,
        },
      ]);
      const telegraphRc = makeMockRaycast(rcW, rcH, 8.0, [
        {
          id: "imp-1",
          category: "enemy",
          kind: "imp",
          distance: 2.0,
          screenX: midX,
          spriteWidth: 3,
          spriteHeight: 6,
          drawStartX: midX - 1,
          drawEndX: midX + 1,
          drawStartY: 3,
          drawEndY: 9,
          telegraphing: true,
        },
      ]);

      const calmOut = renderViewport(state, calmRc);
      const telegraphOut = renderViewport(state, telegraphRc);
      expect(telegraphOut).not.toBe(calmOut);
      if (theme === "ascii") {
        expect(telegraphOut).toContain("!");
        expect(calmOut).not.toContain("!");
      }

      // Close-up telegraphing in Braille still renders visibly beside head.
      if (theme === "braille") {
        const closeCalm = makeMockRaycast(48, 52, 8.0, [
          {
            id: "imp-close",
            category: "enemy",
            kind: "imp",
            distance: 0.7,
            screenX: 24,
            spriteWidth: 20,
            spriteHeight: 50,
            drawStartX: 14,
            drawEndX: 34,
            drawStartY: 0,
            drawEndY: 51,
            telegraphing: false,
          },
        ]);
        const closeTele = makeMockRaycast(48, 52, 8.0, [
          {
            id: "imp-close",
            category: "enemy",
            kind: "imp",
            distance: 0.7,
            screenX: 24,
            spriteWidth: 20,
            spriteHeight: 50,
            drawStartX: 14,
            drawEndX: 34,
            drawStartY: 0,
            drawEndY: 51,
            telegraphing: true,
          },
        ]);
        expect(renderViewport(state, closeTele)).not.toBe(
          renderViewport(state, closeCalm),
        );
      }

      // Fully occluded telegraphing enemy must not draw ! onto the front wall.
      const wallFront = makeMockRaycast(rcW, rcH, 1.5, []);
      const occludedTele = makeMockRaycast(rcW, rcH, 1.5, [
        {
          id: "imp-hidden",
          category: "enemy",
          kind: "imp",
          distance: 3.0,
          screenX: midX,
          spriteWidth: 3,
          spriteHeight: 6,
          drawStartX: midX - 1,
          drawEndX: midX + 1,
          drawStartY: 3,
          drawEndY: 9,
          telegraphing: true,
        },
      ]);
      expect(renderViewport(state, occludedTele)).toBe(
        renderViewport(state, wallFront),
      );
    }
  });

  it("renders wider shotgun muzzle burst when player has shells in both themes", () => {
    for (const theme of ["braille", "ascii"] as const) {
      const pistolFlash = makeState({
        config: { width: 24, height: 13, theme },
        muzzleFlash: true,
        lastAction: "shoot",
        player: {
          x: 1.5,
          y: 4.5,
          angle: 0,
          hp: 100,
          maxHp: 100,
          ammo: 16,
          armor: 0,
          maxArmor: 50,
          shells: 0,
        },
      });
      const shotgunFlash = makeState({
        config: { width: 24, height: 13, theme },
        muzzleFlash: true,
        lastAction: "shoot",
        player: {
          x: 1.5,
          y: 4.5,
          angle: 0,
          hp: 100,
          maxHp: 100,
          ammo: 16,
          armor: 0,
          maxArmor: 50,
          shells: 4,
        },
      });
      const rcW = theme === "braille" ? 48 : 24;
      const rcH = theme === "braille" ? 52 : 13;
      const rc = makeMockRaycast(rcW, rcH, 4.0, []);

      const pistolOut = renderViewport(pistolFlash, rc);
      const shotgunOut = renderViewport(shotgunFlash, rc);
      assertFrameInvariants(shotgunOut, 24, 13, theme);
      expect(shotgunOut).not.toBe(pistolOut);
      if (theme === "ascii") {
        expect(shotgunOut).toContain("*=*#*=*");
      }
    }
  });

  it("integrates renderFrame with live raycaster for barrels, baron, pickups, and telegraphing", () => {
    const grid: TileType[][] = [
      [1, 1, 1, 1, 1, 1, 1, 1, 1],
      [1, 0, 0, 0, 0, 0, 0, 0, 1],
      [1, 0, 0, 0, 0, 0, 0, 0, 1],
      [1, 0, 0, 0, 0, 0, 0, 0, 1],
      [1, 1, 1, 1, 1, 1, 1, 1, 1],
    ];
    for (const theme of ["braille", "ascii"] as const) {
      const base = makeState({
        grid,
        config: { width: 24, height: 13, theme },
        player: {
          x: 1.5,
          y: 2.5,
          angle: 0,
          hp: 100,
          maxHp: 100,
          ammo: 16,
          armor: 0,
          maxArmor: 50,
          shells: 0,
        },
        enemies: [],
        pickups: [],
        barrels: [],
      });
      const withBarrel = makeState({
        ...base,
        barrels: [{ id: "b1", x: 4.5, y: 2.5, alive: true }],
      });
      const withBaronCalm = makeState({
        ...base,
        enemies: [
          {
            id: "baron-1",
            kind: "baron",
            x: 5.5,
            y: 2.5,
            hp: 110,
            maxHp: 110,
            alive: true,
            telegraphing: false,
          },
        ],
      });
      const withBaronTelegraph = makeState({
        ...base,
        enemies: [
          {
            id: "baron-1",
            kind: "baron",
            x: 5.5,
            y: 2.5,
            hp: 110,
            maxHp: 110,
            alive: true,
            telegraphing: true,
          },
        ],
      });

      const baseFrame = assertFrameInvariants(renderFrame(base), 24, 13, theme);
      const barrelFrame = assertFrameInvariants(renderFrame(withBarrel), 24, 13, theme);
      const baronCalmFrame = assertFrameInvariants(renderFrame(withBaronCalm), 24, 13, theme);
      const baronTeleFrame = assertFrameInvariants(renderFrame(withBaronTelegraph), 24, 13, theme);

      expect(barrelFrame.join("\n")).not.toBe(baseFrame.join("\n"));
      expect(baronCalmFrame.join("\n")).not.toBe(baseFrame.join("\n"));
      expect(baronTeleFrame.join("\n")).not.toBe(baronCalmFrame.join("\n"));
      if (theme === "ascii") {
        expect(barrelFrame.join("\n")).toContain("[O]");
        expect(baronTeleFrame.join("\n")).toContain("!");
      }
    }
  });
});
