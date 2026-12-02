import { describe, expect, it } from "vitest";
import { LEVEL_COUNT, cloneGrid, getLevel } from "../src/engine/maps.js";
import { createInitialState, stepGame } from "../src/engine/simulation.js";
import {
  COLLISION_RADIUS,
  DEFAULT_RENDER_CONFIG,
  MOVE_STEP,
  TOTAL_LEVELS,
  TURN_STEP,
  VIEWPORT_PRESETS,
  type GameState,
  type PlayerState,
  type RngFn,
  type TileType,
} from "../src/engine/types.js";

function deepFreeze<T>(obj: T): T {
  if (obj !== null && typeof obj === "object") {
    Object.freeze(obj);
    for (const value of Object.values(obj as Record<string, unknown>)) {
      deepFreeze(value);
    }
  }
  return obj;
}

function makeSeededRng(seed: number): RngFn {
  let state = (seed >>> 0) || 1;
  return () => {
    state = (state * 1664525 + 1013904223) >>> 0;
    return state / 0x100000000;
  };
}

function makePlayer(overrides: Partial<PlayerState> = {}): PlayerState {
  return {
    x: 1.5,
    y: 4.5,
    angle: 0,
    hp: 100,
    maxHp: 100,
    ammo: 16,
    armor: 0,
    maxArmor: 50,
    shells: 0,
    ...overrides,
  };
}

function makeRoomState(overrides: Partial<GameState> = {}): GameState {
  const grid: TileType[][] = [
    [1, 1, 1, 1, 1, 1, 1, 1, 1, 1],
    [1, 0, 0, 0, 0, 0, 0, 0, 0, 1],
    [1, 0, 0, 0, 0, 0, 0, 0, 0, 1],
    [1, 0, 0, 0, 0, 0, 0, 0, 0, 1],
    [1, 0, 0, 0, 0, 0, 0, 0, 2, 1],
    [1, 0, 0, 0, 0, 0, 0, 0, 0, 1],
    [1, 0, 0, 0, 0, 0, 0, 0, 0, 1],
    [1, 1, 1, 1, 1, 1, 1, 1, 1, 1],
  ];

  return {
    levelIndex: 0,
    levelName: "Test Arena",
    grid,
    player: makePlayer(),
    enemies: [],
    pickups: [],
    barrels: [],
    status: "playing",
    turn: 0,
    lastAction: null,
    muzzleFlash: false,
    showMap: false,
    log: "Test ready.",
    totalKills: 0,
    config: { ...DEFAULT_RENDER_CONFIG },
    ...overrides,
  };
}

function findExitCoords(grid: readonly (readonly TileType[])[]): {
  col: number;
  row: number;
} {
  for (let row = 0; row < grid.length; row++) {
    for (let col = 0; col < grid[row]!.length; col++) {
      if (grid[row]![col] === 2) {
        return { col, row };
      }
    }
  }
  throw new Error("Expected exit tile (2) in generated level grid.");
}

function findAdjacentApproach(
  grid: readonly (readonly TileType[])[],
  exitCol: number,
  exitRow: number,
): { x: number; y: number; angle: number } {
  const dirs = [
    { dc: -1, dr: 0, angle: 0 },
    { dc: 1, dr: 0, angle: Math.PI },
    { dc: 0, dr: -1, angle: Math.PI / 2 },
    { dc: 0, dr: 1, angle: (3 * Math.PI) / 2 },
  ] as const;

  for (const dir of dirs) {
    const c = exitCol + dir.dc;
    const r = exitRow + dir.dr;
    if (grid[r]?.[c] === 0) {
      return { x: c + 0.5, y: r + 0.5, angle: dir.angle };
    }
  }
  throw new Error("No open floor tile adjacent to exit tile.");
}

describe("createInitialState", () => {
  it("initializes Level 1 defaults cleanly with armor, shells, barrels, and unalerted enemies", () => {
    const seed = 42;
    const state = createInitialState(undefined, 0, makeSeededRng(seed));
    const expectedLevel = getLevel(0, makeSeededRng(seed));

    expect(LEVEL_COUNT).toBe(TOTAL_LEVELS);
    expect(TOTAL_LEVELS).toBe(10);
    expect(state.levelIndex).toBe(0);
    expect(state.levelName).toBe(expectedLevel.name);
    expect(state.config).toEqual(DEFAULT_RENDER_CONFIG);
    expect(state.player).toEqual({
      x: expectedLevel.playerSpawn.x,
      y: expectedLevel.playerSpawn.y,
      angle: expectedLevel.playerSpawn.angle,
      hp: 100,
      maxHp: 100,
      ammo: 16,
      armor: 0,
      maxArmor: 50,
      shells: 0,
    });
    expect(state.status).toBe("playing");
    expect(state.turn).toBe(0);
    expect(state.lastAction).toBeNull();
    expect(state.muzzleFlash).toBe(false);
    expect(state.showMap).toBe(false);
    expect(state.totalKills).toBe(0);
    expect(state.log).toBe(`Entered Level 1: ${expectedLevel.name}.`);
    const expectedMaxHp = { imp: 35, demon: 65, baron: 110 } as const;
    expect(
      state.enemies.every(
        (e) =>
          e.alive &&
          e.hp === expectedMaxHp[e.kind] &&
          e.maxHp === expectedMaxHp[e.kind] &&
          e.alerted === false &&
          e.telegraphing === false &&
          e.cooldown === 0,
      ),
    ).toBe(true);
    expect(state.pickups.every((p) => !p.collected)).toBe(true);
    expect(state.barrels.every((b) => b.alive)).toBe(true);

    // Cloned grid is isolated from level definition
    state.grid[2]![2] = state.grid[2]![2] === 1 ? 0 : 1;
    expect(expectedLevel.grid[2]![2]).not.toBe(state.grid[2]![2]);
  });

  it("applies viewport presets when width changes and initializes demon/baron HP", () => {
    const s20 = createInitialState({ width: 20 }, 0, makeSeededRng(10));
    expect(s20.config).toEqual({
      width: 20,
      height: VIEWPORT_PRESETS[20].height,
      theme: "braille",
    });

    const s28Ascii = createInitialState(
      { width: 28, theme: "ascii" },
      4,
      makeSeededRng(99),
    );
    expect(s28Ascii.config).toEqual({
      width: 28,
      height: VIEWPORT_PRESETS[28].height,
      theme: "ascii",
    });
    expect(s28Ascii.levelIndex).toBe(4);
    expect(s28Ascii.log).toBe(`Entered Level 5: ${s28Ascii.levelName}.`);

    const demon = s28Ascii.enemies.find((e) => e.kind === "demon");
    expect(demon).toBeDefined();
    expect(demon?.hp).toBe(65);
    expect(demon?.maxHp).toBe(65);

    const baron = s28Ascii.enemies.find((e) => e.kind === "baron");
    expect(baron).toBeDefined();
    expect(baron?.hp).toBe(110);
    expect(baron?.maxHp).toBe(110);

    // Changing width back while spreading an older config resolves the matching height
    const s24 = createInitialState(
      { ...s28Ascii.config, width: 24 },
      0,
      makeSeededRng(10),
    );
    expect(s24.config).toEqual({ width: 24, height: 13, theme: "ascii" });
  });
});

describe("stepGame purity & immutability", () => {
  it("never mutates frozen input state across actions", () => {
    const rng = makeSeededRng(7);
    const initial = deepFreeze(createInitialState(undefined, 0, rng));
    const snapshot = JSON.stringify(initial);

    const afterTurn = deepFreeze(stepGame(initial, "turn_left", () => 0.5));
    const afterMap = deepFreeze(stepGame(afterTurn, "toggle_map", () => 0.5));
    const afterMove = deepFreeze(stepGame(afterMap, "forward", () => 0.5));
    const afterShoot = deepFreeze(stepGame(afterMove, "shoot", () => 0.5));
    const afterWait = deepFreeze(stepGame(afterShoot, "wait", () => 0.5));
    const afterRestart = stepGame(afterWait, "restart", makeSeededRng(11));

    expect(JSON.stringify(initial)).toBe(snapshot);
    expect(afterRestart.turn).toBe(0);
    expect(afterRestart.levelIndex).toBe(0);
  });
});

describe("movement, turning, wall collision, barrel collision, and X/Y sliding", () => {
  it("turns by TURN_STEP (30 deg) and normalizes angle to [0, 2*PI)", () => {
    const base = makeRoomState({ player: makePlayer({ x: 4.5, y: 4.5 }) });

    const left = stepGame(base, "turn_left");
    expect(left.player.angle).toBeCloseTo(Math.PI * 2 - TURN_STEP, 9);
    expect(left.turn).toBe(1);

    const backToZero = stepGame(left, "turn_right");
    expect(backToZero.player.angle).toBeGreaterThanOrEqual(0);
    expect(backToZero.player.angle).toBeLessThan(Math.PI * 2);
    expect(backToZero.player.angle).toBeCloseTo(0, 9);
  });

  it("moves forward, backward, and strafes by MOVE_STEP", () => {
    const base = makeRoomState({ player: makePlayer({ x: 4.5, y: 4.5 }) });

    const f = stepGame(base, "forward");
    expect(f.player.x).toBeCloseTo(4.5 + MOVE_STEP, 9);
    expect(f.player.y).toBeCloseTo(4.5, 9);

    const b = stepGame(base, "back");
    expect(b.player.x).toBeCloseTo(4.5 - MOVE_STEP, 9);
    expect(b.player.y).toBeCloseTo(4.5, 9);

    const sr = stepGame(base, "strafe_right");
    expect(sr.player.x).toBeCloseTo(4.5, 9);
    expect(sr.player.y).toBeCloseTo(4.5 + MOVE_STEP, 9);

    const sl = stepGame(base, "strafe_left");
    expect(sl.player.x).toBeCloseTo(4.5, 9);
    expect(sl.player.y).toBeCloseTo(4.5 - MOVE_STEP, 9);
  });

  it("prevents clipping into walls and living barrels", () => {
    const grid = cloneGrid(makeRoomState().grid);
    grid[4]![2] = 1;
    const state = makeRoomState({
      grid,
      player: makePlayer({ x: 1.5, y: 4.5 }),
    });

    const blocked = stepGame(state, "forward");
    expect(blocked.player.x).toBe(1.5);
    expect(blocked.player.x).toBeLessThanOrEqual(2.0 - COLLISION_RADIUS);
    expect(blocked.log).toBe("Blocked by wall.");

    const westEdge = makeRoomState({
      player: makePlayer({ x: 1.25, y: 4.5 }),
    });
    const blockedWest = stepGame(westEdge, "back");
    expect(blockedWest.player.x).toBe(1.25);
    expect(blockedWest.player.x).toBeGreaterThanOrEqual(1.0 + COLLISION_RADIUS);

    const barrelBlock = makeRoomState({
      player: makePlayer({ x: 2.5, y: 4.5 }),
      barrels: [{ id: "b-1", x: 3.1, y: 4.5, alive: true }],
    });
    const blockedByBarrel = stepGame(barrelBlock, "forward");
    expect(blockedByBarrel.player.x).toBe(2.5);
    expect(blockedByBarrel.log).toBe("Blocked by barrel.");
  });

  it("slides smoothly along X or Y when moving diagonally into a wall", () => {
    const grid = cloneGrid(makeRoomState().grid);
    for (let c = 1; c < 9; c++) {
      grid[3]![c] = 1;
    }
    const state = makeRoomState({
      grid,
      player: makePlayer({ x: 3.5, y: 4.25, angle: -Math.PI / 4 }),
    });

    const slidX = stepGame(state, "forward");
    expect(slidX.player.x).toBeGreaterThan(3.5);
    expect(slidX.player.y).toBe(4.25);
    expect(slidX.player.y).toBeGreaterThanOrEqual(4.0 + COLLISION_RADIUS);

    const gridY = cloneGrid(makeRoomState().grid);
    for (let r = 1; r < 7; r++) {
      gridY[r]![4] = 1;
    }
    const stateY = makeRoomState({
      grid: gridY,
      player: makePlayer({ x: 3.75, y: 4.5, angle: Math.PI / 4 }),
    });

    const slidY = stepGame(stateY, "forward");
    expect(slidY.player.x).toBe(3.75);
    expect(slidY.player.y).toBeGreaterThan(4.5);
  });
});

describe("shooting, shotgun shells, explosive barrels, baron drops, and occlusion", () => {
  it("blocks hitscan shots when a wall occludes the enemy", () => {
    const grid = cloneGrid(makeRoomState().grid);
    grid[3]![4] = 1;
    grid[4]![4] = 1;
    grid[5]![4] = 1;

    const state = makeRoomState({
      grid,
      player: makePlayer({ ammo: 5 }),
      enemies: [
        {
          id: "occluded",
          kind: "imp",
          x: 6.5,
          y: 4.5,
          hp: 35,
          maxHp: 35,
          alive: true,
        },
      ],
    });

    const next = stepGame(state, "shoot", () => 0);
    expect(next.player.ammo).toBe(4);
    expect(next.muzzleFlash).toBe(true);
    expect(next.enemies[0]!.hp).toBe(35);
    expect(next.enemies[0]!.alive).toBe(true);
    expect(next.log).toBe("BANG! Missed.");
  });

  it("consumes ammo, sets 1-tick muzzleFlash, clears on next move, and handles 0 ammo", () => {
    const state = makeRoomState({
      player: makePlayer({ ammo: 1 }),
      enemies: [],
    });

    const shot1 = stepGame(state, "shoot", () => 0);
    expect(shot1.player.ammo).toBe(0);
    expect(shot1.muzzleFlash).toBe(true);
    expect(shot1.lastAction).toBe("shoot");

    const moved = stepGame(shot1, "forward", () => 0);
    expect(moved.muzzleFlash).toBe(false);
    expect(moved.lastAction).toBe("forward");

    const dryFire = stepGame(moved, "shoot", () => 0);
    expect(dryFire.player.ammo).toBe(0);
    expect(dryFire.muzzleFlash).toBe(false);
    expect(dryFire.log).toBe("Click! Out of ammo.");
    expect(dryFire.turn).toBe(moved.turn + 1);
  });

  it("scales hitscan damage by distance and awards Baron kill bonus", () => {
    const closeState = makeRoomState({
      player: makePlayer({ ammo: 10 }),
      enemies: [
        {
          id: "d1",
          kind: "demon",
          x: 3.0,
          y: 4.5,
          hp: 65,
          maxHp: 65,
          alive: true,
          alerted: true,
        },
      ],
    });
    const farState = makeRoomState({
      player: makePlayer({ ammo: 10 }),
      enemies: [
        {
          id: "d2",
          kind: "demon",
          x: 7.0,
          y: 4.5,
          hp: 65,
          maxHp: 65,
          alive: true,
          alerted: true,
        },
      ],
    });

    const closeHit = stepGame(closeState, "shoot", () => 0);
    const farHit = stepGame(farState, "shoot", () => 0);

    const closeDmg = 65 - closeHit.enemies[0]!.hp;
    const farDmg = 65 - farHit.enemies[0]!.hp;
    expect(closeDmg).toBeGreaterThan(farDmg);
    expect(closeHit.log).toContain("Hit Demon");

    const killShot = stepGame(closeHit, "shoot", () => 0);
    expect(killShot.enemies[0]!.alive).toBe(false);
    expect(killShot.enemies[0]!.hp).toBe(0);
    expect(killShot.totalKills).toBe(1);
    expect(killShot.log).toContain("BANG! Demon down!");

    // Killing a Baron grants +15 HP (capped at maxHp) and +4 Ammo
    const baronFinish = makeRoomState({
      player: makePlayer({ hp: 70, ammo: 5 }),
      enemies: [
        {
          id: "baron-1",
          kind: "baron",
          x: 3.5,
          y: 4.5,
          hp: 20,
          maxHp: 110,
          alive: true,
          alerted: true,
        },
      ],
    });
    const baronKilled = stepGame(baronFinish, "shoot", () => 0);
    expect(baronKilled.enemies[0]!.alive).toBe(false);
    expect(baronKilled.totalKills).toBe(1);
    expect(baronKilled.player.hp).toBe(85);
    expect(baronKilled.player.ammo).toBe(8); // 5 - 1 + 4
    expect(baronKilled.log).toContain("BANG! Baron down! +15 HP +4 Ammo");
  });

  it("uses shotgun shells first with wider cone and 1.6x damage, then falls back to pistol ammo", () => {
    // Target offset laterally (screenX = 7, drawEndX = 8) so it sits outside pistol cone (9..14) yet inside shotgun cone (7..16)
    const offsetEnemy = {
      id: "flank-imp",
      kind: "imp" as const,
      x: 5.5,
      y: 3.5,
      hp: 35,
      maxHp: 35,
      alive: true,
      alerted: true,
    };

    const pistolMiss = makeRoomState({
      player: makePlayer({ ammo: 10, shells: 0 }),
      enemies: [offsetEnemy],
    });
    const missed = stepGame(pistolMiss, "shoot", () => 0);
    expect(missed.player.ammo).toBe(9);
    expect(missed.enemies[0]!.hp).toBe(35);
    expect(missed.log).toContain("BANG! Missed.");

    const shotgunHitState = makeRoomState({
      player: makePlayer({ ammo: 10, shells: 1 }),
      enemies: [{ ...offsetEnemy }],
    });
    const blasted = stepGame(shotgunHitState, "shoot", () => 0);
    expect(blasted.player.shells).toBe(0);
    expect(blasted.player.ammo).toBe(10); // Pistol ammo preserved!
    expect(blasted.enemies[0]!.alive).toBe(false); // ~59 dmg >= 35 HP
    expect(blasted.totalKills).toBe(1);

    // Check exact 1.6x multiplier on a tanky Baron
    const baronPistol = makeRoomState({
      player: makePlayer({ ammo: 5, shells: 0 }),
      enemies: [
        {
          id: "b-pistol",
          kind: "baron",
          x: 4.5,
          y: 4.5,
          hp: 110,
          maxHp: 110,
          alive: true,
          alerted: true,
        },
      ],
    });
    const baronShotgun = makeRoomState({
      player: makePlayer({ ammo: 5, shells: 1 }),
      enemies: [
        {
          id: "b-shotgun",
          kind: "baron",
          x: 4.5,
          y: 4.5,
          hp: 150,
          maxHp: 150,
          alive: true,
          alerted: true,
        },
      ],
    });

    const pRes = stepGame(baronPistol, "shoot", () => 0);
    const sRes = stepGame(baronShotgun, "shoot", () => 0);
    const pDmg = 110 - pRes.enemies[0]!.hp;
    const sDmg = 150 - sRes.enemies[0]!.hp;
    expect(sDmg).toBe(Math.round(pDmg * 1.6));

    // Next shot after shells === 0 falls back to pistol ammo
    const nextShot = stepGame(sRes, "shoot", () => 0);
    expect(nextShot.player.shells).toBe(0);
    expect(nextShot.player.ammo).toBe(4);
  });

  it("detonates explosive barrels with 45 AoE damage and chain explosions", () => {
    const state = makeRoomState({
      player: makePlayer({ ammo: 6 }),
      barrels: [
        { id: "barrel-1", x: 3.5, y: 4.5, alive: true },
        { id: "barrel-2", x: 5.5, y: 4.5, alive: true }, // 2.0 tiles from barrel-1 (chain!)
      ],
      enemies: [
        {
          id: "imp-near-b1",
          kind: "imp",
          x: 3.5,
          y: 3.0, // 1.5 tiles from barrel-1 -> killed (35 <= 45)
          hp: 35,
          maxHp: 35,
          alive: true,
        },
        {
          id: "demon-near-b2",
          kind: "demon",
          x: 7.0,
          y: 4.5, // 1.5 tiles from barrel-2 (3.5 from barrel-1) -> damaged by chain!
          hp: 65,
          maxHp: 65,
          alive: true,
        },
        {
          id: "imp-far",
          kind: "imp",
          x: 8.5,
          y: 1.5, // Out of range of both barrels
          hp: 35,
          maxHp: 35,
          alive: true,
        },
      ],
    });

    const afterBoom = stepGame(state, "shoot", () => 0);
    expect(afterBoom.barrels.every((b) => !b.alive)).toBe(true);
    expect(afterBoom.enemies[0]!.alive).toBe(false);
    expect(afterBoom.enemies[1]!.hp).toBe(20); // 65 - 45
    expect(afterBoom.enemies[1]!.alerted).toBe(true);
    expect(afterBoom.enemies[2]!.hp).toBe(35);
    expect(afterBoom.totalKills).toBe(1);
    expect(afterBoom.log).toContain("BOOM! Barrel hit 2 enemies!");

    // Single lonely barrel explosion with no enemies nearby
    const soloBarrel = makeRoomState({
      player: makePlayer({ ammo: 4 }),
      barrels: [{ id: "solo", x: 3.5, y: 4.5, alive: true }],
    });
    const soloBoom = stepGame(soloBarrel, "shoot", () => 0);
    expect(soloBoom.barrels[0]!.alive).toBe(false);
    expect(soloBoom.log).toBe("BOOM! Barrel exploded.");
  });
});

describe("sight-aware fair enemy AI, telegraphing, off-screen turn safety, and armor", () => {
  it("does not advance turn or run enemy AI on toggle_map", () => {
    const state = makeRoomState({
      player: makePlayer({ ammo: 10 }),
      enemies: [
        {
          id: "imp-close",
          kind: "imp",
          x: 3.0,
          y: 4.5,
          hp: 35,
          maxHp: 35,
          alive: true,
          alerted: true,
          telegraphing: true,
        },
      ],
      muzzleFlash: true,
    });

    const mapOn = stepGame(state, "toggle_map", () => 0.5);
    expect(mapOn.showMap).toBe(true);
    expect(mapOn.turn).toBe(0);
    expect(mapOn.lastAction).toBe("toggle_map");
    expect(mapOn.muzzleFlash).toBe(false);
    expect(mapOn.player.hp).toBe(100);
    expect(mapOn.enemies[0]!.x).toBe(3.0);

    const mapOff = stepGame(mapOn, "toggle_map", () => 0.5);
    expect(mapOff.showMap).toBe(false);
    expect(mapOff.turn).toBe(0);
    expect(mapOff.player.hp).toBe(100);
  });

  it("prevents blind through-wall aggro and requires LOS + wake turn before telegraphing", () => {
    const blockedGrid = cloneGrid(makeRoomState().grid);
    blockedGrid[3]![2] = 1;
    blockedGrid[4]![2] = 1;
    blockedGrid[5]![2] = 1;

    const behindWall = makeRoomState({
      grid: blockedGrid,
      player: makePlayer(),
      enemies: [
        {
          id: "imp-wall",
          kind: "imp",
          x: 3.5,
          y: 4.5,
          hp: 35,
          maxHp: 35,
          alive: true,
          alerted: false,
        },
      ],
    });

    const noBlindAggro = stepGame(behindWall, "wait", () => 0.5);
    expect(noBlindAggro.player.hp).toBe(100);
    expect(noBlindAggro.enemies[0]!.alerted).toBe(false);
    expect(noBlindAggro.enemies[0]!.x).toBe(3.5);

    // Distant enemy behind player (> 3.0 tiles and outside wake FOV) also stays unalerted
    const behindFar = makeRoomState({
      player: makePlayer({ x: 6.5, y: 4.5, angle: 0 }),
      enemies: [
        {
          id: "imp-behind-far",
          kind: "imp",
          x: 2.0,
          y: 4.5,
          hp: 35,
          maxHp: 35,
          alive: true,
          alerted: false,
        },
      ],
    });
    const stillSleeping = stepGame(behindFar, "wait", () => 0.5);
    expect(stillSleeping.enemies[0]!.alerted).toBe(false);

    // Unalerted enemy in forward FOV wakes cleanly without attacking on turn 1
    const spottedState = makeRoomState({
      player: makePlayer({ x: 1.5, y: 4.5, angle: 0 }),
      enemies: [
        {
          id: "imp-front",
          kind: "imp",
          x: 5.5,
          y: 4.5,
          hp: 35,
          maxHp: 35,
          alive: true,
          alerted: false,
        },
      ],
    });
    const turn1 = stepGame(spottedState, "wait", () => 0);
    expect(turn1.enemies[0]!.alerted).toBe(true);
    expect(turn1.enemies[0]!.telegraphing).toBe(false);
    expect(turn1.enemies[0]!.x).toBeLessThan(5.5);
    expect(turn1.player.hp).toBe(100);
    expect(turn1.log).toBe("Imp spotted you!");
  });

  it("enforces 1-turn telegraph, cooldown, 50% armor mitigation, and off-screen turn safety", () => {
    // 1. Alerted Imp in range telegraphs on turn 1, fires on turn 2, rests on turn 3
    const impState = makeRoomState({
      player: makePlayer({ x: 1.5, y: 4.5, armor: 25 }),
      enemies: [
        {
          id: "imp-near",
          kind: "imp",
          x: 3.5,
          y: 4.5,
          hp: 35,
          maxHp: 35,
          alive: true,
          alerted: true,
          telegraphing: false,
          cooldown: 0,
        },
      ],
    });

    const telegraphTurn = stepGame(impState, "wait", () => 0);
    expect(telegraphTurn.enemies[0]!.telegraphing).toBe(true);
    expect(telegraphTurn.player.hp).toBe(100);
    expect(telegraphTurn.player.armor).toBe(25);
    expect(telegraphTurn.log).toBe("⚠ Imp aims!");

    // Fire turn with rng = 0.99 => max Imp damage = 10 -> 5 absorbed by armor, 5 to HP
    const fireTurn = stepGame(telegraphTurn, "wait", () => 0.99);
    expect(fireTurn.enemies[0]!.telegraphing).toBe(false);
    expect(fireTurn.enemies[0]!.cooldown).toBe(1);
    expect(fireTurn.player.armor).toBe(20);
    expect(fireTurn.player.hp).toBe(95);
    expect(fireTurn.log).toBe("Imp hits (-5 HP)!");

    // Cooldown turn: no telegraph, no damage
    const cooldownTurn = stepGame(fireTurn, "wait", () => 0);
    expect(cooldownTurn.enemies[0]!.cooldown).toBe(0);
    expect(cooldownTurn.enemies[0]!.telegraphing).toBe(false);
    expect(cooldownTurn.player.hp).toBe(95);

    // Partial armor absorption test: armor 2 against 10 dmg => 2 absorbed, 8 to HP
    const partialArmor = makeRoomState({
      player: makePlayer({ armor: 2, hp: 100 }),
      enemies: [
        {
          id: "imp-pa",
          kind: "imp",
          x: 3.5,
          y: 4.5,
          hp: 35,
          maxHp: 35,
          alive: true,
          alerted: true,
          telegraphing: true,
          cooldown: 0,
        },
      ],
    });
    const partialHit = stepGame(partialArmor, "wait", () => 0.99);
    expect(partialHit.player.armor).toBe(0);
    expect(partialHit.player.hp).toBe(92);

    // 2. Off-screen turn safety: telegraphing flanker holds shot while player turns
    const flankState = makeRoomState({
      player: makePlayer({ x: 4.5, y: 4.5, angle: 0 }),
      enemies: [
        {
          id: "imp-right",
          kind: "imp",
          x: 4.5,
          y: 6.0, // South (+90 deg = Right of East)
          hp: 35,
          maxHp: 35,
          alive: true,
          alerted: true,
          telegraphing: true,
          cooldown: 0,
        },
      ],
    });
    const heldWhileTurning = stepGame(flankState, "turn_left", () => 0.99);
    expect(heldWhileTurning.player.hp).toBe(100);
    expect(heldWhileTurning.enemies[0]!.telegraphing).toBe(true);
    expect(heldWhileTurning.log).toBe("⚠ Imp tracks you on your Right!");

    // Enemy behind player emits Behind warning when starting telegraph
    const rearState = makeRoomState({
      player: makePlayer({ x: 4.5, y: 4.5, angle: 0 }),
      enemies: [
        {
          id: "baron-rear",
          kind: "baron",
          x: 2.5,
          y: 4.5, // West (Behind East-facing player)
          hp: 110,
          maxHp: 110,
          alive: true,
          alerted: true,
          telegraphing: false,
          cooldown: 0,
        },
      ],
    });
    const rearAim = stepGame(rearState, "wait", () => 0);
    expect(rearAim.player.hp).toBe(100);
    expect(rearAim.log).toBe("⚠ Baron aims from your Behind!");

    // Demon range (<= 1.5) and deterministic damage (12..16)
    const demonState = makeRoomState({
      player: makePlayer({ x: 1.5, y: 4.5 }),
      enemies: [
        {
          id: "demon-1",
          kind: "demon",
          x: 2.9,
          y: 4.5,
          hp: 65,
          maxHp: 65,
          alive: true,
          alerted: true,
          telegraphing: true,
          cooldown: 0,
        },
      ],
    });
    expect(stepGame(demonState, "wait", () => 0).player.hp).toBe(88);
    expect(stepGame(demonState, "wait", () => 0.99).player.hp).toBe(84);
  });

  it("slides enemy around walls and avoids walking through barrels", () => {
    const slideGrid = cloneGrid(makeRoomState().grid);
    slideGrid[3]![3] = 1;
    slideGrid[3]![4] = 1;
    const slideChase = makeRoomState({
      grid: slideGrid,
      player: makePlayer({ x: 2.5, y: 2.5 }),
      enemies: [
        {
          id: "imp-slide",
          kind: "imp",
          x: 4.5,
          y: 4.25,
          hp: 35,
          maxHp: 35,
          alive: true,
          alerted: true,
        },
      ],
    });
    const afterSlide = stepGame(slideChase, "wait", () => 0.5);
    expect(afterSlide.enemies[0]!.x).toBeLessThan(4.5);
    expect(afterSlide.enemies[0]!.y).toBe(4.25);

    const barrelObstacle = makeRoomState({
      player: makePlayer({ x: 1.5, y: 4.5 }),
      barrels: [{ id: "b-block", x: 4.3, y: 4.5, alive: true }],
      enemies: [
        {
          id: "demon-blocked",
          kind: "demon",
          x: 4.7,
          y: 4.5,
          hp: 65,
          maxHp: 65,
          alive: true,
          alerted: true,
        },
      ],
    });
    const stoppedAtBarrel = stepGame(barrelObstacle, "wait", () => 0.5);
    expect(stoppedAtBarrel.enemies[0]!.x).toBe(4.7);
  });
});

describe("pickups", () => {
  it("handles medkit, ammo, armor (capped at maxArmor), and shotgun shells cleanly", () => {
    const state = makeRoomState({
      player: makePlayer({ x: 2.5, y: 4.5, hp: 90, ammo: 5, armor: 35, shells: 0 }),
      pickups: [
        { id: "med-1", kind: "medkit", x: 3.0, y: 4.5, amount: 25, collected: false },
        { id: "arm-1", kind: "armor", x: 4.2, y: 4.5, amount: 25, collected: false },
        { id: "shg-1", kind: "shotgun", x: 5.2, y: 4.5, amount: 4, collected: false },
        { id: "amm-1", kind: "ammo", x: 6.2, y: 4.5, amount: 8, collected: false },
      ],
    });

    const step1 = stepGame(state, "forward");
    expect(step1.player.hp).toBe(100);
    expect(step1.pickups[0]!.collected).toBe(true);
    expect(step1.log).toContain("Medkit");

    let step2 = stepGame(step1, "forward");
    step2 = stepGame(step2, "forward");
    expect(step2.player.armor).toBe(50);
    expect(step2.pickups[1]!.collected).toBe(true);
    expect(step2.log).toBe("+15 Armor");

    let step3 = stepGame(step2, "forward");
    step3 = stepGame(step3, "forward");
    expect(step3.player.shells).toBe(4);
    expect(step3.pickups[2]!.collected).toBe(true);
    expect(step3.log).toBe("+4 Shotgun Shells");

    let step4 = stepGame(step3, "forward");
    step4 = stepGame(step4, "forward");
    expect(step4.player.ammo).toBe(13);
    expect(step4.pickups[3]!.collected).toBe(true);
    expect(step4.log).toBe("+8 Ammo");

    // Stepping back does not double-collect
    const step5 = stepGame(step4, "back");
    expect(step5.player.shells).toBe(4);
    expect(step5.player.ammo).toBe(13);

    // Full HP & full Armor leave items uncollected
    const fullState = makeRoomState({
      player: makePlayer({ x: 2.5, y: 4.5, hp: 100, armor: 50 }),
      pickups: [
        { id: "med-full", kind: "medkit", x: 3.0, y: 4.5, amount: 25, collected: false },
        { id: "arm-full", kind: "armor", x: 4.2, y: 4.5, amount: 25, collected: false },
      ],
    });
    const afterFullMed = stepGame(fullState, "forward");
    expect(afterFullMed.pickups[0]!.collected).toBe(false);
    expect(afterFullMed.log).toBe("HP full (medkit left).");

    let afterFullArmor = stepGame(afterFullMed, "forward");
    afterFullArmor = stepGame(afterFullArmor, "forward");
    expect(afterFullArmor.pickups[1]!.collected).toBe(false);
    expect(afterFullArmor.log).toBe("Armor full (armor left).");
  });
});

describe("exit locking, 10-level progression, victory, gameover, and randomized restart", () => {
  it("locks exit while enemies live, advances 0 -> 9 with bonuses, and reaches victory on Floor 10", () => {
    let current = createInitialState(
      { width: 28, theme: "ascii" },
      0,
      makeSeededRng(100),
    );
    const rng = makeSeededRng(2026);

    // Verify locked exit on Level 1
    const exit1 = findExitCoords(current.grid);
    const approach1 = findAdjacentApproach(current.grid, exit1.col, exit1.row);
    const lockedAttempt = stepGame(
      {
        ...current,
        player: { ...current.player, ...approach1 },
      },
      "forward",
      rng,
    );
    expect(lockedAttempt.levelIndex).toBe(0);
    const expectedNoun = current.enemies.length === 1 ? "enemy" : "enemies";
    expect(lockedAttempt.log).toContain(
      `Exit locked! Defeat ${current.enemies.length} ${expectedNoun}.`,
    );

    // Singular phrasing when 1 enemy remains (placed out of sight in isolated room)
    const singularArena = makeRoomState({
      player: makePlayer({ x: 7.5, y: 4.5, angle: 0 }),
      enemies: [
        {
          id: "far-sleeping",
          kind: "imp",
          x: 1.5,
          y: 4.5,
          hp: 35,
          maxHp: 35,
          alive: true,
          alerted: false,
        },
      ],
    });
    const blockedOneLeft = stepGame(singularArena, "forward", rng);
    expect(blockedOneLeft.log).toBe("Exit locked! Defeat 1 enemy.");

    // Carry state cleanly through all 10 floors (indices 0..9 -> victory)
    current = {
      ...current,
      player: { ...current.player, hp: 60, ammo: 10, armor: 20, shells: 3 },
      totalKills: 2,
    };

    for (let lvl = 0; lvl < TOTAL_LEVELS - 1; lvl++) {
      expect(current.levelIndex).toBe(lvl);
      const exit = findExitCoords(current.grid);
      const approach = findAdjacentApproach(current.grid, exit.col, exit.row);
      const prevHp = current.player.hp;
      const prevAmmo = current.player.ammo;
      const prevArmor = current.player.armor;
      const prevShells = current.player.shells;
      const prevKills = current.totalKills;

      const cleared: GameState = {
        ...current,
        player: { ...current.player, ...approach },
        enemies: current.enemies.map((e) => ({ ...e, hp: 0, alive: false })),
      };

      current = stepGame(cleared, "forward", rng);
      expect(current.status).toBe("playing");
      expect(current.levelIndex).toBe(lvl + 1);
      expect(current.player.hp).toBe(Math.min(100, prevHp + 15));
      expect(current.player.ammo).toBe(prevAmmo + 4);
      expect(current.player.armor).toBe(prevArmor);
      expect(current.player.shells).toBe(prevShells);
      expect(current.totalKills).toBe(prevKills);
      expect(current.config).toEqual({ width: 28, height: 15, theme: "ascii" });
      expect(current.log).toBe(
        `Cleared! +15 HP +4 Ammo. Entered Level ${lvl + 2}: ${current.levelName}.`,
      );
    }

    // Clear Floor 10 (levelIndex === 9) -> Victory
    expect(current.levelIndex).toBe(9);
    const exit10 = findExitCoords(current.grid);
    const approach10 = findAdjacentApproach(current.grid, exit10.col, exit10.row);
    const cleared10: GameState = {
      ...current,
      player: { ...current.player, ...approach10 },
      enemies: current.enemies.map((e) => ({ ...e, hp: 0, alive: false })),
    };

    const victory = stepGame(cleared10, "forward", rng);
    expect(victory.status).toBe("victory");
    expect(victory.log).toBe("VICTORY! All 10 levels cleared!");

    const afterVictoryMove = stepGame(victory, "forward", rng);
    expect(afterVictoryMove).toEqual(victory);

    // Randomized restart via different RNG seeds produces distinct Level 1 runs
    const runA = stepGame(victory, "restart", makeSeededRng(1111));
    const runB = stepGame(victory, "restart", makeSeededRng(99999));
    expect(runA.status).toBe("playing");
    expect(runA.levelIndex).toBe(0);
    expect(runA.turn).toBe(0);
    expect(runA.totalKills).toBe(0);
    expect(runA.player.hp).toBe(100);
    expect(runA.player.ammo).toBe(16);
    expect(runA.player.armor).toBe(0);
    expect(runA.player.shells).toBe(0);
    expect(runA.config).toEqual({ width: 28, height: 15, theme: "ascii" });

    const sigA = JSON.stringify({
      grid: runA.grid,
      enemies: runA.enemies.map((e) => [e.x, e.y]),
    });
    const sigB = JSON.stringify({
      grid: runB.grid,
      enemies: runB.enemies.map((e) => [e.x, e.y]),
    });
    expect(sigA).not.toBe(sigB);
  });

  it("transitions to gameover when HP drops to 0, locks non-restart inputs, and restarts cleanly", () => {
    const lowHp = makeRoomState({
      config: { width: 20, height: 11, theme: "ascii" },
      player: makePlayer({ hp: 10, ammo: 5 }),
      enemies: [
        {
          id: "demon-1",
          kind: "demon",
          x: 2.5,
          y: 4.5,
          hp: 65,
          maxHp: 65,
          alive: true,
          alerted: true,
          telegraphing: true,
          cooldown: 0,
        },
      ],
    });

    const dead = stepGame(lowHp, "wait", () => 0.5);
    expect(dead.player.hp).toBe(0);
    expect(dead.status).toBe("gameover");
    expect(dead.log).toBe("YOU DIED! Game Over.");

    const ignoredMove = stepGame(dead, "forward");
    const ignoredMap = stepGame(dead, "toggle_map");
    expect(ignoredMove.turn).toBe(dead.turn);
    expect(ignoredMove.status).toBe("gameover");
    expect(ignoredMove.muzzleFlash).toBe(false);
    expect(ignoredMap.showMap).toBe(false);

    const deadWithFlash = deepFreeze({ ...dead, muzzleFlash: true });
    const clearedFlash = stepGame(deadWithFlash, "wait");
    expect(clearedFlash.muzzleFlash).toBe(false);
    expect(clearedFlash.status).toBe("gameover");

    const restarted = stepGame(dead, "restart", makeSeededRng(321));
    expect(restarted.status).toBe("playing");
    expect(restarted.levelIndex).toBe(0);
    expect(restarted.player.hp).toBe(100);
    expect(restarted.config).toEqual({ width: 20, height: 11, theme: "ascii" });
  });

  it("keeps log strings single-line ASCII/telegraph without ANSI or wide emojis", () => {
    let state = createInitialState(undefined, 0, makeSeededRng(55));
    const actions = [
      "forward",
      "forward",
      "shoot",
      "toggle_map",
      "toggle_map",
      "wait",
    ] as const;
    for (const action of actions) {
      state = stepGame(state, action, () => 0.25);
      expect(state.log).not.toContain("\n");
      expect(state.log).toMatch(/^[\x20-\x7E\u26A0]+$/);
    }
  });
});
