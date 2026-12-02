import { describe, expect, it } from "vitest";
import { LEVELS, cloneGrid } from "../src/engine/maps.js";
import {
  castRaysAndSprites,
  castScene,
  findHitscanTarget,
  hasLineOfSight,
} from "../src/engine/raycaster.js";
import {
  DEFAULT_RENDER_CONFIG,
  VIEWPORT_PRESETS,
  type GameState,
  type TileType,
  type WidthPreset,
} from "../src/engine/types.js";

function createOpenRoomState(
  width: number,
  height: number,
  playerX: number,
  playerY: number,
  angle: number,
): GameState {
  const grid: TileType[][] = Array.from({ length: height }, (_, r) =>
    Array.from({ length: width }, (_, c) =>
      r === 0 || r === height - 1 || c === 0 || c === width - 1 ? 1 : 0,
    ),
  );

  return {
    levelIndex: 0,
    levelName: "Test Room",
    grid,
    player: {
      x: playerX,
      y: playerY,
      angle,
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
    status: "playing",
    turn: 0,
    lastAction: null,
    muzzleFlash: false,
    showMap: false,
    log: "",
    totalKills: 0,
    config: { ...DEFAULT_RENDER_CONFIG },
  };
}

function createLevelState(levelIndex = 0): GameState {
  const def = LEVELS[levelIndex]!;
  return {
    levelIndex,
    levelName: def.name,
    grid: cloneGrid(def.grid),
    player: {
      x: def.playerSpawn.x,
      y: def.playerSpawn.y,
      angle: def.playerSpawn.angle,
      hp: 100,
      maxHp: 100,
      ammo: 16,
      armor: 0,
      maxArmor: 50,
      shells: 0,
    },
    enemies: def.enemies.map((e) => {
      const hp = e.kind === "baron" ? 110 : e.kind === "demon" ? 65 : 35;
      return {
        id: e.id,
        kind: e.kind,
        x: e.x,
        y: e.y,
        hp,
        maxHp: hp,
        alive: true,
      };
    }),
    pickups: def.pickups.map((p) => ({
      id: p.id,
      kind: p.kind,
      x: p.x,
      y: p.y,
      amount: p.amount,
      collected: false,
    })),
    barrels: (def.barrels ?? []).map((b) => ({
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
    log: "Ready",
    totalKills: 0,
    config: { ...DEFAULT_RENDER_CONFIG },
  };
}

describe("castRaysAndSprites", () => {
  it("produces exact zBuffer and columns lengths across all 4 viewport presets", () => {
    const presets: WidthPreset[] = [20, 24, 28, 34];

    for (const width of presets) {
      const preset = VIEWPORT_PRESETS[width];
      for (let levelIdx = 0; levelIdx < LEVELS.length; levelIdx++) {
        const state = createLevelState(levelIdx);
        const result = castRaysAndSprites(state, {
          width: preset.width,
          height: preset.height,
          theme: "braille",
        });

        expect(result.width).toBe(preset.width);
        expect(result.height).toBe(preset.height);
        expect(result.zBuffer).toHaveLength(preset.width);
        expect(result.columns).toHaveLength(preset.width);

        result.columns.forEach((col, index) => {
          expect(col.column).toBe(index);
          expect(Number.isFinite(col.distance)).toBe(true);
          expect(col.distance).toBeGreaterThan(0);
          expect(col.distance).toBe(result.zBuffer[index]);
          expect([1, 2]).toContain(col.tile);
          expect([0, 1]).toContain(col.side);
        });
      }
    }
  });

  it("eliminates fisheye distortion when facing straight at a flat wall", () => {
    // 12 tall x 7 wide room -> east wall is at x = 6 (col 6), inner floor cols 1..5.
    // Wait: let's set vertical wall at x = 5 directly:
    const state = createOpenRoomState(7, 14, 1.5, 7.0, 0);
    for (let r = 0; r < 14; r++) {
      state.grid[r]![5] = 1;
    }

    const result = castRaysAndSprites(state, {
      width: 24,
      height: 13,
      theme: "braille",
    });

    // Wall face at x = 5.0 from player x = 1.5 -> perpendicular distance = 3.5 across all columns.
    for (const col of result.columns) {
      expect(col.mapX).toBe(5);
      expect(col.side).toBe(0);
      expect(col.distance).toBeCloseTo(3.5, 6);
    }

    // Verify edge column does NOT report Euclidean distance (~3.5 * sqrt(1 + 0.66^2) = 4.19).
    expect(result.columns[0]!.distance).toBeLessThan(3.51);
    expect(result.columns[23]!.distance).toBeLessThan(3.51);
  });

  it("eliminates fisheye distortion along cardinal North, South, and West walls", () => {
    // Facing North (-PI/2) at horizontal wall y = 1 (south face at y = 2.0) from y = 4.5 -> dist 2.5
    const northState = createOpenRoomState(14, 10, 7.0, 4.5, -Math.PI / 2);
    for (let c = 0; c < 14; c++) {
      northState.grid[1]![c] = 1;
    }
    const northRes = castRaysAndSprites(northState);
    for (const col of northRes.columns) {
      expect(col.mapY).toBe(1);
      expect(col.side).toBe(1);
      expect(col.distance).toBeCloseTo(2.5, 6);
    }

    // Facing South (+PI/2) at wall y = 6 (north face at y = 6.0) from y = 3.5 -> dist 2.5
    const southState = createOpenRoomState(14, 10, 7.0, 3.5, Math.PI / 2);
    for (let c = 0; c < 14; c++) {
      southState.grid[6]![c] = 1;
    }
    const southRes = castRaysAndSprites(southState);
    for (const col of southRes.columns) {
      expect(col.mapY).toBe(6);
      expect(col.side).toBe(1);
      expect(col.distance).toBeCloseTo(2.5, 6);
    }

    // Facing West (PI) at wall x = 1 (east face at x = 2.0) from x = 5.5 -> dist 3.5
    const westState = createOpenRoomState(10, 14, 5.5, 7.0, Math.PI);
    for (let r = 0; r < 14; r++) {
      westState.grid[r]![1] = 1;
    }
    const westRes = castRaysAndSprites(westState);
    for (const col of westRes.columns) {
      expect(col.mapX).toBe(1);
      expect(col.side).toBe(0);
      expect(col.distance).toBeCloseTo(3.5, 6);
    }
  });

  it("stops rays on exit doors (tile 2) and handles out-of-bounds safely", () => {
    const state = createOpenRoomState(8, 8, 1.5, 4.5, 0);
    state.grid[4]![6] = 2;
    const result = castRaysAndSprites(state);

    const centerCol = result.columns[12]!;
    expect(centerCol.tile).toBe(2);
    expect(centerCol.mapX).toBe(6);
    expect(centerCol.distance).toBeCloseTo(4.5, 6);

    // Out-of-bounds player still terminates immediately with solid tile 1.
    state.player.x = -2.5;
    state.player.y = -2.5;
    const oobResult = castRaysAndSprites(state);
    expect(oobResult.columns).toHaveLength(24);
    for (const col of oobResult.columns) {
      expect(col.tile).toBe(1);
      expect(col.distance).toBeGreaterThan(0);
    }
  });

  it("projects living enemies and uncollected pickups sorted far-to-near", () => {
    const state = createOpenRoomState(12, 12, 1.5, 5.5, 0);
    state.enemies = [
      { id: "near-imp", kind: "imp", x: 3.5, y: 5.5, hp: 30, maxHp: 30, alive: true },
      { id: "far-demon", kind: "demon", x: 9.5, y: 5.5, hp: 50, maxHp: 50, alive: true },
      { id: "dead-imp", kind: "imp", x: 4.5, y: 5.5, hp: 0, maxHp: 30, alive: false },
      { id: "behind-imp", kind: "imp", x: 0.5, y: 5.5, hp: 30, maxHp: 30, alive: true },
      { id: "too-close", kind: "imp", x: 1.6, y: 5.5, hp: 30, maxHp: 30, alive: true },
    ];
    state.pickups = [
      { id: "mid-medkit", kind: "medkit", x: 6.5, y: 5.5, amount: 25, collected: false },
      { id: "taken-ammo", kind: "ammo", x: 5.0, y: 5.5, amount: 8, collected: true },
    ];

    const result = castRaysAndSprites(state);
    expect(result.sprites.map((s) => s.id)).toEqual([
      "far-demon",
      "mid-medkit",
      "near-imp",
    ]);

    expect(result.sprites[0]!.distance).toBeCloseTo(8.0, 6);
    expect(result.sprites[1]!.distance).toBeCloseTo(5.0, 6);
    expect(result.sprites[2]!.distance).toBeCloseTo(2.0, 6);

    for (const sprite of result.sprites) {
      expect(sprite.drawStartX).toBeGreaterThanOrEqual(0);
      expect(sprite.drawEndX).toBeLessThan(result.width);
      expect(sprite.drawStartX).toBeLessThanOrEqual(sprite.drawEndX);
      expect(sprite.drawStartY).toBeGreaterThanOrEqual(0);
      expect(sprite.drawEndY).toBeLessThan(result.height);
      expect(sprite.drawStartY).toBeLessThanOrEqual(sprite.drawEndY);
    }
  });

  it("projects active barrels and draws pickups beneath barrels beneath enemies on ties", () => {
    const state = createOpenRoomState(12, 12, 1.5, 5.5, 0);
    state.enemies = [
      { id: "tie-enemy", kind: "imp", x: 6.5, y: 5.5, hp: 35, maxHp: 35, alive: true },
    ];
    state.barrels = [
      { id: "tie-barrel", x: 6.5, y: 5.2, alive: true },
      { id: "dead-barrel", x: 3.5, y: 5.5, alive: false },
      { id: "near-barrel", x: 4.5, y: 5.5, alive: true },
    ];
    state.pickups = [
      { id: "tie-pickup", kind: "armor", x: 6.5, y: 5.8, amount: 25, collected: false },
    ];

    const result = castRaysAndSprites(state);
    expect(result.sprites.map((s) => s.id)).toEqual([
      "tie-pickup",
      "tie-barrel",
      "tie-enemy",
      "near-barrel",
    ]);

    const barrelSprite = result.sprites.find((s) => s.id === "near-barrel");
    expect(barrelSprite).toBeDefined();
    expect(barrelSprite!.category).toBe("barrel");
    expect(barrelSprite!.kind).toBe("barrel");
    expect(barrelSprite!.distance).toBeCloseTo(3.0, 6);
  });

  it("propagates telegraphing flag only onto telegraphing enemy sprites", () => {
    const state = createOpenRoomState(12, 12, 1.5, 5.5, 0);
    state.enemies = [
      {
        id: "aiming-imp",
        kind: "imp",
        x: 5.5,
        y: 5.5,
        hp: 35,
        maxHp: 35,
        alive: true,
        telegraphing: true,
      },
      {
        id: "calm-demon",
        kind: "demon",
        x: 7.5,
        y: 5.2,
        hp: 65,
        maxHp: 65,
        alive: true,
        telegraphing: false,
      },
      {
        id: "default-baron",
        kind: "baron",
        x: 9.5,
        y: 5.8,
        hp: 110,
        maxHp: 110,
        alive: true,
      },
    ];

    const result = castRaysAndSprites(state);
    const aiming = result.sprites.find((s) => s.id === "aiming-imp");
    const calm = result.sprites.find((s) => s.id === "calm-demon");
    const defBaron = result.sprites.find((s) => s.id === "default-baron");

    expect(aiming?.telegraphing).toBe(true);
    expect(calm?.telegraphing).toBeUndefined();
    expect("telegraphing" in calm!).toBe(false);
    expect(defBaron?.telegraphing).toBeUndefined();
    expect("telegraphing" in defBaron!).toBe(false);
  });
});

describe("findHitscanTarget", () => {
  it("returns unobstructed enemy in center cone", () => {
    const state = createOpenRoomState(10, 10, 1.5, 4.5, 0);
    state.enemies = [
      { id: "center-imp", kind: "imp", x: 5.5, y: 4.5, hp: 35, maxHp: 35, alive: true },
    ];
    const target = findHitscanTarget(state);

    expect(target).not.toBeNull();
    expect(target!.id).toBe("center-imp");
    expect(target!.category).toBe("enemy");
    expect(target!.distance).toBeCloseTo(4.0, 6);

    // Ensure generated Level 1 state can also be queried cleanly.
    const levelState = createLevelState(0);
    expect(() => findHitscanTarget(levelState)).not.toThrow();
  });

  it("returns null when a wall occludes the enemy in the zBuffer", () => {
    const state = createOpenRoomState(10, 10, 1.5, 4.5, 0);
    // Wall at x = 4 blocks view to enemy at x = 6.5
    state.grid[4]![4] = 1;
    state.grid[3]![4] = 1;
    state.grid[5]![4] = 1;
    state.enemies = [
      { id: "hidden-imp", kind: "imp", x: 6.5, y: 4.5, hp: 30, maxHp: 30, alive: true },
    ];

    const rc = castRaysAndSprites(state);
    expect(rc.sprites).toHaveLength(1);
    expect(rc.zBuffer[12]!).toBeCloseTo(2.5, 6);
    expect(rc.sprites[0]!.distance).toBeCloseTo(5.0, 6);
    expect(findHitscanTarget(state, rc)).toBeNull();
  });

  it("returns null when a wall occludes an active barrel in the zBuffer", () => {
    const state = createOpenRoomState(10, 10, 1.5, 4.5, 0);
    state.grid[3]![4] = 1;
    state.grid[4]![4] = 1;
    state.grid[5]![4] = 1;
    state.barrels = [{ id: "hidden-barrel", x: 6.5, y: 4.5, alive: true }];

    const rc = castRaysAndSprites(state);
    expect(rc.sprites).toHaveLength(1);
    expect(rc.sprites[0]!.category).toBe("barrel");
    expect(rc.zBuffer[12]!).toBeCloseTo(2.5, 6);
    expect(rc.sprites[0]!.distance).toBeCloseTo(5.0, 6);
    expect(findHitscanTarget(state, rc)).toBeNull();
  });

  it("returns the nearest enemy when multiple enemies align in the center cone", () => {
    const state = createOpenRoomState(12, 10, 1.5, 4.5, 0);
    state.enemies = [
      { id: "back-demon", kind: "demon", x: 8.5, y: 4.5, hp: 50, maxHp: 50, alive: true },
      { id: "front-imp", kind: "imp", x: 4.5, y: 4.5, hp: 30, maxHp: 30, alive: true },
    ];

    const target = findHitscanTarget(state);
    expect(target?.id).toBe("front-imp");
  });

  it("targets active barrels and returns the nearest unoccluded enemy or barrel", () => {
    const barrelFront = createOpenRoomState(12, 10, 1.5, 4.5, 0);
    barrelFront.barrels = [
      { id: "front-barrel", x: 4.5, y: 4.5, alive: true },
      { id: "dead-barrel", x: 2.5, y: 4.5, alive: false },
    ];
    barrelFront.enemies = [
      { id: "back-imp", kind: "imp", x: 7.5, y: 4.5, hp: 35, maxHp: 35, alive: true },
    ];

    const firstTarget = findHitscanTarget(barrelFront);
    expect(firstTarget?.id).toBe("front-barrel");
    expect(firstTarget?.category).toBe("barrel");

    const enemyFront = createOpenRoomState(12, 10, 1.5, 4.5, 0);
    enemyFront.barrels = [{ id: "back-barrel", x: 7.5, y: 4.5, alive: true }];
    enemyFront.enemies = [
      { id: "front-imp", kind: "imp", x: 4.5, y: 4.5, hp: 35, maxHp: 35, alive: true },
    ];

    const secondTarget = findHitscanTarget(enemyFront);
    expect(secondTarget?.id).toBe("front-imp");
    expect(secondTarget?.category).toBe("enemy");
  });

  it("ignores pickups and enemies outside the center hitscan cone", () => {
    const state = createOpenRoomState(12, 12, 1.5, 5.5, 0);
    state.pickups = [
      { id: "center-ammo", kind: "ammo", x: 4.5, y: 5.5, amount: 8, collected: false },
    ];
    state.enemies = [
      // Positioned far to the right edge of FOV (y = 8.0 at dx = 5 -> transformX/Y = 2.5/(5*0.66) = 0.757 -> screenX = 21)
      { id: "edge-imp", kind: "imp", x: 6.5, y: 8.0, hp: 30, maxHp: 30, alive: true },
    ];

    expect(findHitscanTarget(state)).toBeNull();
  });

  it("supports wider coneTolerance for off-center enemies and barrels while respecting zBuffer occlusion", () => {
    // At dx = 5.0, dy = 1.3 -> screenX = 16, drawStartX = 15, drawEndX = 16 on width=24.
    // Default coneTolerance=2 covers cols [9..14] -> miss; coneTolerance=4 covers [7..16] -> hit.
    const enemyState = createOpenRoomState(12, 12, 1.5, 4.5, 0);
    enemyState.enemies = [
      { id: "side-imp", kind: "imp", x: 6.5, y: 5.8, hp: 35, maxHp: 35, alive: true },
    ];
    expect(findHitscanTarget(enemyState)).toBeNull();
    expect(findHitscanTarget(enemyState, undefined, 4)?.id).toBe("side-imp");

    const barrelState = createOpenRoomState(12, 12, 1.5, 4.5, 0);
    barrelState.barrels = [{ id: "side-barrel", x: 6.5, y: 5.8, alive: true }];
    expect(findHitscanTarget(barrelState)).toBeNull();
    const hitBarrel = findHitscanTarget(barrelState, undefined, 4);
    expect(hitBarrel?.id).toBe("side-barrel");
    expect(hitBarrel?.category).toBe("barrel");

    // Wall blocking cols 15..16 still occludes the target even with coneTolerance=4.
    const rc = castRaysAndSprites(barrelState);
    rc.zBuffer[15] = 2.0;
    rc.zBuffer[16] = 2.0;
    expect(findHitscanTarget(barrelState, rc, 4)).toBeNull();
  });

  it("treats slight left and right offsets symmetrically around even viewport centers", () => {
    const stateLeft = createOpenRoomState(10, 10, 1.5, 4.5, 0);
    stateLeft.enemies = [
      { id: "imp-left", kind: "imp", x: 6.5, y: 4.2, hp: 30, maxHp: 30, alive: true },
    ];
    const stateRight = createOpenRoomState(10, 10, 1.5, 4.5, 0);
    stateRight.enemies = [
      { id: "imp-right", kind: "imp", x: 6.5, y: 4.8, hp: 30, maxHp: 30, alive: true },
    ];

    expect(findHitscanTarget(stateLeft)?.id).toBe("imp-left");
    expect(findHitscanTarget(stateRight)?.id).toBe("imp-right");
  });
});

describe("hasLineOfSight", () => {
  it("returns true for clear horizontal, vertical, and diagonal sightlines", () => {
    const state = createOpenRoomState(10, 10, 1.5, 1.5, 0);
    expect(hasLineOfSight(state.grid, 1.5, 1.5, 8.5, 1.5)).toBe(true);
    expect(hasLineOfSight(state.grid, 1.5, 1.5, 1.5, 8.5)).toBe(true);
    expect(hasLineOfSight(state.grid, 1.5, 1.5, 8.5, 8.5)).toBe(true);
    expect(hasLineOfSight(state.grid, 2.2, 2.2, 2.8, 2.8)).toBe(true);
  });

  it("returns false when blocked by a wall (1) or exit door (2)", () => {
    const state = createOpenRoomState(10, 10, 1.5, 4.5, 0);
    state.grid[4]![4] = 1;
    expect(hasLineOfSight(state.grid, 1.5, 4.5, 7.5, 4.5)).toBe(false);

    state.grid[4]![4] = 2;
    expect(hasLineOfSight(state.grid, 1.5, 4.5, 7.5, 4.5)).toBe(false);
  });

  it("blocks sightlines across two diagonally touching walls", () => {
    const state = createOpenRoomState(6, 6, 1.5, 1.5, 0);
    state.grid[1]![2] = 1;
    state.grid[2]![1] = 1;

    expect(hasLineOfSight(state.grid, 1.5, 1.5, 2.5, 2.5)).toBe(false);
  });

  it("returns false when start or end point is inside a wall or out of bounds", () => {
    const state = createOpenRoomState(6, 6, 1.5, 1.5, 0);
    expect(hasLineOfSight(state.grid, 0.5, 0.5, 2.5, 2.5)).toBe(false);
    expect(hasLineOfSight(state.grid, 2.5, 2.5, 0.5, 0.5)).toBe(false);
    expect(hasLineOfSight(state.grid, -1, 2.5, 2.5, 2.5)).toBe(false);
  });
});

describe("castScene", () => {
  it("casts arbitrary Braille-scale resolution (48x52) with exact columns, zBuffer, screenX, and zBuffer occlusion", () => {
    const roomState = createOpenRoomState(12, 10, 1.5, 4.5, 0);
    roomState.enemies = [
      { id: "center-imp", kind: "imp", x: 5.5, y: 4.5, hp: 35, maxHp: 35, alive: true },
      { id: "upper-imp", kind: "imp", x: 8.5, y: 2.5, hp: 35, maxHp: 35, alive: true },
    ];
    roomState.barrels = [
      { id: "room-barrel", x: 6.5, y: 5.5, alive: true },
    ];
    const result = castScene(roomState, 48, 52);

    expect(result.width).toBe(48);
    expect(result.height).toBe(52);
    expect(result.columns).toHaveLength(48);
    expect(result.zBuffer).toHaveLength(48);

    result.columns.forEach((col, index) => {
      expect(col.column).toBe(index);
      expect(col.distance).toBe(result.zBuffer[index]);
      expect(col.distance).toBeGreaterThan(0);
    });

    const centerImp = result.sprites.find((s) => s.id === "center-imp");
    expect(centerImp).toBeDefined();
    expect(centerImp!.screenX).toBe(24);
    expect(centerImp!.distance).toBeCloseTo(4.0, 6);
    expect(centerImp!.distance).toBeLessThan(result.zBuffer[centerImp!.screenX]!);
    expect(centerImp!.drawStartX).toBeGreaterThanOrEqual(0);
    expect(centerImp!.drawEndX).toBeLessThan(48);
    expect(centerImp!.drawStartY).toBeGreaterThanOrEqual(0);
    expect(centerImp!.drawEndY).toBeLessThan(52);

    const upperImp = result.sprites.find((s) => s.id === "upper-imp");
    expect(upperImp).toBeDefined();
    expect(upperImp!.screenX).toBe(Math.floor(24 * (1 + (-2 / 0.66) / 7)));

    const barrelSprite = result.sprites.find((s) => s.id === "room-barrel");
    expect(barrelSprite).toBeDefined();
    expect(barrelSprite!.category).toBe("barrel");
    expect(barrelSprite!.distance).toBeCloseTo(5.0, 6);

    // Also verify castScene runs cleanly on generated Level 1.
    const levelResult = castScene(createLevelState(0), 48, 52);
    expect(levelResult.columns).toHaveLength(48);
    expect(levelResult.zBuffer).toHaveLength(48);

    // Verify zBuffer occlusion at 48x52 when a wall blocks a centered enemy and barrel.
    const occludedState = createOpenRoomState(10, 10, 1.5, 4.5, 0);
    occludedState.grid[3]![4] = 1;
    occludedState.grid[4]![4] = 1;
    occludedState.grid[5]![4] = 1;
    occludedState.enemies = [
      { id: "wall-blocked", kind: "imp", x: 6.5, y: 4.5, hp: 30, maxHp: 30, alive: true },
    ];
    occludedState.barrels = [
      { id: "barrel-blocked", x: 7.5, y: 4.5, alive: true },
    ];

    const occluded = castScene(occludedState, 48, 52);
    const blockedSprite = occluded.sprites.find((s) => s.id === "wall-blocked");
    const blockedBarrel = occluded.sprites.find((s) => s.id === "barrel-blocked");
    expect(blockedSprite).toBeDefined();
    expect(blockedBarrel).toBeDefined();
    expect(blockedSprite!.screenX).toBe(24);
    expect(blockedSprite!.distance).toBeCloseTo(5.0, 6);
    expect(blockedBarrel!.distance).toBeCloseTo(6.0, 6);
    expect(occluded.zBuffer[24]!).toBeCloseTo(2.5, 6);
    for (let col = blockedSprite!.drawStartX; col <= blockedSprite!.drawEndX; col++) {
      expect(blockedSprite!.distance).toBeGreaterThan(occluded.zBuffer[col]!);
    }
    for (let col = blockedBarrel!.drawStartX; col <= blockedBarrel!.drawEndX; col++) {
      expect(blockedBarrel!.distance).toBeGreaterThan(occluded.zBuffer[col]!);
    }
  });
});

