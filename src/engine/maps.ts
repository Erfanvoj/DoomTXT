import { createSeededRng, generateLevel } from "./generator.js";
import {
  TOTAL_LEVELS,
  type LevelDef,
  type RngFn,
  type TileType,
} from "./types.js";

/**
 * Total number of floors in a full DOOM-TG campaign.
 */
export const LEVEL_COUNT = TOTAL_LEVELS;

/**
 * Creates a deep mutable copy of a 2D level grid (`grid[row][col]`).
 */
export function cloneGrid(
  grid: readonly (readonly TileType[])[],
): TileType[][] {
  return grid.map((row) => [...row]);
}

/**
 * Generates a procedural level for `levelIndex` (`0..LEVEL_COUNT - 1`) using `rng`.
 */
export function getLevel(
  levelIndex: number,
  rng: RngFn = Math.random,
): LevelDef {
  return generateLevel(levelIndex, rng);
}

/**
 * Deterministic 10-level baseline array built with fixed per-floor seeds for
 * static reference, HUD floor totals, and reproducible tests.
 */
export const LEVELS: readonly LevelDef[] = Array.from(
  { length: LEVEL_COUNT },
  (_, levelIndex) =>
    generateLevel(
      levelIndex,
      createSeededRng(0xd00d0001 + levelIndex * 0x9e3779b1),
    ),
);
