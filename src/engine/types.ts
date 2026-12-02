/**
 * Pure TypeScript domain types and engine constants for DOOM-TG.
 * Zero imports from Cloudflare Workers, Node, or Telegram APIs.
 *
 * Coordinate conventions:
 * - Grid indexing is `grid[row][col]` where `row = Math.floor(y)` and `col = Math.floor(x)`.
 * - `x` increases rightward (East); `y` increases downward (South).
 * - `angle = 0` faces +x (East); `angle = Math.PI / 2` faces +y (South).
 * - Forward unit vector: `(Math.cos(angle), Math.sin(angle))`.
 * - Camera right vector: `(-Math.sin(angle), Math.cos(angle))`.
 */

export type WidthPreset = 20 | 24 | 28 | 34;

export type ThemePalette = "braille" | "ascii";

/** Normalizes persisted or legacy theme names (e.g. `"shade"`) to a valid palette. */
export function normalizeTheme(value: unknown): ThemePalette {
  return value === "ascii" ? "ascii" : "braille";
}

export interface RenderConfig {
  width: WidthPreset;
  height: number;
  theme: ThemePalette;
}

export const VIEWPORT_PRESETS: Record<
  WidthPreset,
  { width: WidthPreset; height: number }
> = {
  20: { width: 20, height: 11 },
  24: { width: 24, height: 13 },
  28: { width: 28, height: 15 },
  34: { width: 34, height: 18 },
};

export const DEFAULT_RENDER_CONFIG: RenderConfig = {
  width: 24,
  height: 13,
  theme: "braille",
};

/** 0 = empty floor, 1 = solid wall, 2 = exit door */
export type TileType = 0 | 1 | 2;

export type PickupKind = "medkit" | "ammo" | "armor" | "shotgun";

export interface PickupState {
  id: string;
  kind: PickupKind;
  x: number;
  y: number;
  amount: number;
  collected: boolean;
}

export type EnemyKind = "imp" | "demon" | "baron";

export interface EnemyState {
  id: string;
  kind: EnemyKind;
  x: number;
  y: number;
  hp: number;
  maxHp: number;
  alive: boolean;
  alerted?: boolean;
  telegraphing?: boolean;
  cooldown?: number;
}

export interface BarrelSpawn {
  id: string;
  x: number;
  y: number;
}

export interface BarrelState {
  id: string;
  x: number;
  y: number;
  alive: boolean;
}

export interface PlayerState {
  x: number;
  y: number;
  angle: number;
  hp: number;
  maxHp: number;
  ammo: number;
  armor: number;
  maxArmor: number;
  shells: number;
}

export type GameStatus = "playing" | "victory" | "gameover";

export type GameAction =
  | "forward"
  | "back"
  | "turn_left"
  | "turn_right"
  | "strafe_left"
  | "strafe_right"
  | "shoot"
  | "wait"
  | "toggle_map"
  | "restart";

export interface PlayerSpawn {
  x: number;
  y: number;
  angle: number;
}

export interface EnemySpawn {
  id: string;
  kind: EnemyKind;
  x: number;
  y: number;
}

export interface PickupSpawn {
  id: string;
  kind: PickupKind;
  x: number;
  y: number;
  amount: number;
}

export interface LevelDef {
  name: string;
  grid: readonly (readonly TileType[])[];
  playerSpawn: PlayerSpawn;
  enemies: readonly EnemySpawn[];
  pickups: readonly PickupSpawn[];
  barrels?: readonly BarrelSpawn[];
}

export interface GameState {
  levelIndex: number;
  levelName: string;
  grid: TileType[][];
  player: PlayerState;
  enemies: EnemyState[];
  pickups: PickupState[];
  barrels: BarrelState[];
  status: GameStatus;
  turn: number;
  lastAction: GameAction | null;
  muzzleFlash: boolean;
  showMap: boolean;
  log: string;
  totalKills: number;
  config: RenderConfig;
}

export interface RayColumn {
  column: number;
  distance: number;
  tile: TileType;
  side: 0 | 1;
  mapX: number;
  mapY: number;
}

export type SpriteKind = EnemyKind | PickupKind | "barrel";

export interface ProjectedSprite {
  id: string;
  category: "enemy" | "pickup" | "barrel";
  kind: SpriteKind;
  distance: number;
  screenX: number;
  spriteWidth: number;
  spriteHeight: number;
  drawStartX: number;
  drawEndX: number;
  drawStartY: number;
  drawEndY: number;
  hp?: number;
  maxHp?: number;
  telegraphing?: boolean;
}

export interface RaycastResult {
  width: number;
  height: number;
  columns: RayColumn[];
  zBuffer: number[];
  sprites: ProjectedSprite[];
}

export type RngFn = () => number;

export const TOTAL_LEVELS = 10;
export const MOVE_STEP = 0.5;
export const COLLISION_RADIUS = 0.2;
export const TURN_STEP = Math.PI / 6;
export const FOV_FACTOR = 0.66;
export const HITSCAN_CENTER_TOLERANCE = 2;
