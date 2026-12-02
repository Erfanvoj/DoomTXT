import { describe, expect, it } from "vitest";
import {
  LEVEL_BIOMES,
  createSeededRng,
  generateLevel,
} from "../src/engine/generator.js";
import {
  LEVELS,
  LEVEL_COUNT,
  cloneGrid,
  getLevel,
} from "../src/engine/maps.js";
import {
  TOTAL_LEVELS,
  type LevelDef,
  type TileType,
} from "../src/engine/types.js";

function tileKey(col: number, row: number): string {
  return `${col},${row}`;
}

function bfsDistances(
  grid: readonly (readonly TileType[])[],
  startCol: number,
  startRow: number,
  blocked?: ReadonlySet<string>,
): Map<string, number> {
  const visited = new Map<string, number>();
  if (
    grid[startRow]?.[startCol] !== 0 ||
    blocked?.has(tileKey(startCol, startRow))
  ) {
    return visited;
  }

  visited.set(tileKey(startCol, startRow), 0);
  const queue: Array<[number, number]> = [[startCol, startRow]];
  let idx = 0;

  while (idx < queue.length) {
    const [c, r] = queue[idx++]!;
    const d = visited.get(tileKey(c, r))!;
    for (const [dc, dr] of [
      [1, 0],
      [-1, 0],
      [0, 1],
      [0, -1],
    ] as const) {
      const nc = c + dc;
      const nr = r + dr;
      if (grid[nr]?.[nc] !== 0) {
        continue;
      }
      const key = tileKey(nc, nr);
      if (blocked?.has(key) || visited.has(key)) {
        continue;
      }
      visited.set(key, d + 1);
      queue.push([nc, nr]);
    }
  }

  return visited;
}

function measureForwardSightline(level: LevelDef): number {
  const { grid, playerSpawn } = level;
  const dx = Math.cos(playerSpawn.angle);
  const dy = Math.sin(playerSpawn.angle);
  const stepDist = 0.05;
  let dist = 0;

  while (dist < 64) {
    dist += stepDist;
    const x = playerSpawn.x + dx * dist;
    const y = playerSpawn.y + dy * dist;
    const col = Math.floor(x);
    const row = Math.floor(y);
    const tile = grid[row]?.[col];
    if (tile === undefined || tile !== 0) {
      return dist - stepDist;
    }
  }

  return dist;
}

function assertLevelInvariants(level: LevelDef, levelIndex: number): void {
  const { grid, playerSpawn, enemies, pickups } = level;
  const barrels = level.barrels ?? [];
  const rows = grid.length;
  const cols = grid[0]?.length ?? 0;

  expect(level.name).toBe(LEVEL_BIOMES[levelIndex]);
  expect(rows).toBeGreaterThanOrEqual(11);
  expect(cols).toBeGreaterThanOrEqual(13);

  // Rectangular grid & strictly sealed outer perimeter of 1s.
  for (let r = 0; r < rows; r++) {
    expect(grid[r]?.length).toBe(cols);
    expect(grid[r]?.[0]).toBe(1);
    expect(grid[r]?.[cols - 1]).toBe(1);
  }
  for (let c = 0; c < cols; c++) {
    expect(grid[0]?.[c]).toBe(1);
    expect(grid[rows - 1]?.[c]).toBe(1);
  }

  // Exactly one exit tile (2) embedded in an interior wall.
  let exitCol = -1;
  let exitRow = -1;
  let exitCount = 0;
  for (let r = 1; r < rows - 1; r++) {
    for (let c = 1; c < cols - 1; c++) {
      if (grid[r]![c] === 2) {
        exitCol = c;
        exitRow = r;
        exitCount++;
      }
    }
  }
  expect(exitCount).toBe(1);

  // Player spawn on empty 0 tile with axis-aligned angle and >= 2.5 sightline.
  const spawnCol = Math.floor(playerSpawn.x);
  const spawnRow = Math.floor(playerSpawn.y);
  expect(grid[spawnRow]?.[spawnCol]).toBe(0);
  expect(playerSpawn.x).toBe(spawnCol + 0.5);
  expect(playerSpawn.y).toBe(spawnRow + 0.5);

  const validAngles = [0, Math.PI / 2, Math.PI, (3 * Math.PI) / 2];
  expect(
    validAngles.some((a) => Math.abs(playerSpawn.angle - a) < 1e-6),
  ).toBe(true);
  expect(measureForwardSightline(level)).toBeGreaterThanOrEqual(2.5);

  // All entities on empty 0 tiles, centered at +0.5, strictly non-overlapping.
  const occupied = new Set<string>([tileKey(spawnCol, spawnRow)]);

  for (const enemy of enemies) {
    const col = Math.floor(enemy.x);
    const row = Math.floor(enemy.y);
    expect(enemy.x).toBe(col + 0.5);
    expect(enemy.y).toBe(row + 0.5);
    expect(grid[row]?.[col]).toBe(0);
    const key = tileKey(col, row);
    expect(occupied.has(key)).toBe(false);
    occupied.add(key);
  }

  for (const pickup of pickups) {
    const col = Math.floor(pickup.x);
    const row = Math.floor(pickup.y);
    expect(pickup.x).toBe(col + 0.5);
    expect(pickup.y).toBe(row + 0.5);
    expect(grid[row]?.[col]).toBe(0);
    const key = tileKey(col, row);
    expect(occupied.has(key)).toBe(false);
    occupied.add(key);
  }

  for (const barrel of barrels) {
    const col = Math.floor(barrel.x);
    const row = Math.floor(barrel.y);
    expect(barrel.x).toBe(col + 0.5);
    expect(barrel.y).toBe(row + 0.5);
    expect(grid[row]?.[col]).toBe(0);
    const key = tileKey(col, row);
    expect(occupied.has(key)).toBe(false);
    occupied.add(key);
  }

  // BFS reachability of every enemy, pickup, barrel, and exit-adjacent floor tile.
  const reachable = bfsDistances(grid, spawnCol, spawnRow);
  for (const enemy of enemies) {
    const steps = reachable.get(
      tileKey(Math.floor(enemy.x), Math.floor(enemy.y)),
    );
    expect(steps).toBeDefined();
    // Safe Entry Vestibule: enemies are >= 4 walking steps away from spawn.
    expect(steps).toBeGreaterThanOrEqual(4);
  }
  for (const pickup of pickups) {
    expect(
      reachable.has(tileKey(Math.floor(pickup.x), Math.floor(pickup.y))),
    ).toBe(true);
  }
  for (const barrel of barrels) {
    expect(
      reachable.has(tileKey(Math.floor(barrel.x), Math.floor(barrel.y))),
    ).toBe(true);
  }

  const exitAdjacentReachable = [
    [1, 0],
    [-1, 0],
    [0, 1],
    [0, -1],
  ].some(([dc, dr]) => reachable.has(tileKey(exitCol + dc, exitRow + dr)));
  expect(exitAdjacentReachable).toBe(true);

  // Even treating barrels as obstacles, pickups and exit stay reachable.
  const barrelBlocked = new Set(
    barrels.map((b) => tileKey(Math.floor(b.x), Math.floor(b.y))),
  );
  const passable = bfsDistances(grid, spawnCol, spawnRow, barrelBlocked);
  for (const pickup of pickups) {
    expect(
      passable.has(tileKey(Math.floor(pickup.x), Math.floor(pickup.y))),
    ).toBe(true);
  }
  const exitPassable = [
    [1, 0],
    [-1, 0],
    [0, 1],
    [0, -1],
  ].some(([dc, dr]) => passable.has(tileKey(exitCol + dc, exitRow + dr)));
  expect(exitPassable).toBe(true);

  // Floor-scaled enemies & pickups & barrels.
  expect(enemies.some((e) => e.kind === "demon")).toBe(true);
  if (levelIndex === 4 || levelIndex === 7 || levelIndex === 9) {
    expect(enemies.some((e) => e.kind === "baron")).toBe(true);
  } else {
    expect(enemies.some((e) => e.kind === "baron")).toBe(false);
  }

  expect(pickups.some((p) => p.kind === "medkit")).toBe(true);
  expect(pickups.some((p) => p.kind === "ammo")).toBe(true);

  if (levelIndex >= 1) {
    expect(pickups.some((p) => p.kind === "armor")).toBe(true);
    expect(pickups.some((p) => p.kind === "shotgun")).toBe(true);
    expect(barrels.length).toBeGreaterThanOrEqual(1);
    for (const barrel of barrels) {
      const nearEnemy = enemies.some(
        (e) => Math.hypot(barrel.x - e.x, barrel.y - e.y) <= 2.2,
      );
      expect(nearEnemy).toBe(true);
    }
  } else {
    expect(barrels.length).toBe(0);
  }

  // Anti-ambush check: no enemy is placed inside a dead-end 1-tile pocket
  // or tucked immediately behind a 1-tile corridor doorway lip.
  for (const enemy of enemies) {
    const ec = Math.floor(enemy.x);
    const er = Math.floor(enemy.y);
    const openAround = [
      grid[er - 1]?.[ec],
      grid[er + 1]?.[ec],
      grid[er]?.[ec - 1],
      grid[er]?.[ec + 1],
    ].filter((t) => t === 0).length;
    expect(openAround).toBeGreaterThanOrEqual(2);

    // Check all 4 entry axes: enemy must not sit at (along=0, |perp|=1) directly behind a forward entry doorway lip.
    for (const [dx, dy] of [
      [1, 0],
      [-1, 0],
      [0, 1],
      [0, -1],
    ] as const) {
      const px = -dy;
      const py = dx;
      for (const sign of [-1, 1] as const) {
        const behindWall = grid[er - dy]?.[ec - dx] === 1;
        const doorInteriorCol = ec + px * sign;
        const doorInteriorRow = er + py * sign;
        const doorOutsideCol = ec - dx + px * sign;
        const doorOutsideRow = er - dy + py * sign;
        const corridorCol = ec - dx * 2 + px * sign;
        const corridorRow = er - dy * 2 + py * sign;

        const doorInterior = grid[doorInteriorRow]?.[doorInteriorCol] === 0;
        const doorOutside = grid[doorOutsideRow]?.[doorOutsideCol] === 0;
        const doorOtherLip =
          grid[er - dy + py * sign * 2]?.[ec - dx + px * sign * 2] === 1;
        const corridorDepth = grid[corridorRow]?.[corridorCol] === 0;

        const dCorridor = reachable.get(tileKey(corridorCol, corridorRow));
        const dOutside = reachable.get(tileKey(doorOutsideCol, doorOutsideRow));
        const dInterior = reachable.get(
          tileKey(doorInteriorCol, doorInteriorRow),
        );
        const isForwardEntry =
          dCorridor !== undefined &&
          dOutside !== undefined &&
          dInterior !== undefined &&
          dCorridor < dOutside &&
          dOutside < dInterior;

        const isDoorLipTrap =
          behindWall &&
          doorInterior &&
          doorOutside &&
          doorOtherLip &&
          corridorDepth &&
          isForwardEntry;
        expect(isDoorLipTrap).toBe(false);
      }
    }
  }
}

describe("LEVEL_BIOMES & maps exports", () => {
  it("exports 10 unique biome names and matching LEVEL_COUNT / LEVELS", () => {
    expect(TOTAL_LEVELS).toBe(10);
    expect(LEVEL_COUNT).toBe(10);
    expect(LEVEL_BIOMES).toHaveLength(10);
    expect(new Set(LEVEL_BIOMES).size).toBe(10);
    expect(LEVEL_BIOMES).toEqual([
      "Entry Airlock",
      "Rust Corridor",
      "Storage Bay",
      "Reactor Hall",
      "Blood Foundry",
      "Obsidian Crypt",
      "Crossfire Deck",
      "Hellgate Ward",
      "Infernal Sanctum",
      "The Overlord Vault",
    ]);

    expect(LEVELS).toHaveLength(10);
    for (let i = 0; i < TOTAL_LEVELS; i++) {
      assertLevelInvariants(LEVELS[i]!, i);
    }
  });

  it("clamps out-of-range levelIndex values and clones grids deeply", () => {
    const neg = generateLevel(-4, createSeededRng(101));
    const nan = generateLevel(Number.NaN, createSeededRng(101));
    const over = generateLevel(99, createSeededRng(202));

    expect(neg.name).toBe("Entry Airlock");
    expect(nan.name).toBe("Entry Airlock");
    expect(over.name).toBe("The Overlord Vault");

    const copied = cloneGrid(LEVELS[0]!.grid);
    copied[1]![1] = copied[1]![1] === 1 ? 0 : 1;
    expect(copied[1]![1]).not.toBe(LEVELS[0]!.grid[1]![1]);
  });
});

describe("procedural level generation across all 10 floors & multiple seeds", () => {
  it("generates valid, connected, scalable levels across 10 seeds for every floor 0..9", () => {
    const seeds = [1, 7, 42, 1337, 2026, 9999, 54321, 77777, 88888, 123456];
    let prevCols = 0;
    let prevRows = 0;

    for (let levelIndex = 0; levelIndex < TOTAL_LEVELS; levelIndex++) {
      let curCols = 0;
      let curRows = 0;

      for (const seed of seeds) {
        const level = getLevel(levelIndex, createSeededRng(seed + levelIndex * 31));
        assertLevelInvariants(level, levelIndex);
        curCols = level.grid[0]!.length;
        curRows = level.grid.length;
      }

      expect(curCols).toBeGreaterThanOrEqual(prevCols);
      expect(curRows).toBeGreaterThanOrEqual(prevRows);
      prevCols = curCols;
      prevRows = curRows;
    }

    expect(prevCols).toBe(23);
    expect(prevRows).toBe(19);
  });

  it("produces distinct Level 1 layouts across different RNG seeds", () => {
    const signatures = new Set<string>();
    const spawnKeys = new Set<string>();

    for (let seed = 1; seed <= 16; seed++) {
      const level = generateLevel(0, createSeededRng(seed * 7919));
      assertLevelInvariants(level, 0);

      const gridSig = level.grid.map((row) => row.join("")).join("|");
      signatures.add(gridSig);
      spawnKeys.add(
        `${level.playerSpawn.x},${level.playerSpawn.y},${level.playerSpawn.angle.toFixed(2)}`,
      );
    }

    expect(signatures.size).toBeGreaterThanOrEqual(8);
    expect(spawnKeys.size).toBeGreaterThanOrEqual(3);
  });

  it("handles degenerate RNGs cleanly via deterministic fallback without failing", () => {
    const degenerateRngs = [
      () => 0,
      () => 0.9999999,
      () => Number.NaN,
      () => -5,
    ];

    for (const rng of degenerateRngs) {
      for (let levelIndex = 0; levelIndex < TOTAL_LEVELS; levelIndex++) {
        const level = generateLevel(levelIndex, rng);
        assertLevelInvariants(level, levelIndex);
      }
    }
  });
});
