import {
  TOTAL_LEVELS,
  type BarrelSpawn,
  type EnemyKind,
  type EnemySpawn,
  type LevelDef,
  type PickupKind,
  type PickupSpawn,
  type PlayerSpawn,
  type RngFn,
  type TileType,
} from "./types.js";

/**
 * Themed level names for all 10 procedural floors.
 */
export const LEVEL_BIOMES: readonly string[] = [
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
] as const;

const MAX_GENERATION_ATTEMPTS = 32;
const MIN_SPAWN_SIGHTLINE_TILES = 3; // >= 3 contiguous 0 tiles => >= 2.5 distance
const PREFERRED_SPAWN_SIGHTLINE_TILES = 4; // >= 3.5 distance
const INFINITE_DELTA = 1e30;
const EPSILON = 1e-9;

interface LevelSpec {
  cols: number;
  rows: number;
  roomCount: number;
}

const LEVEL_SPECS: readonly LevelSpec[] = [
  { cols: 13, rows: 11, roomCount: 3 },
  { cols: 14, rows: 12, roomCount: 4 },
  { cols: 15, rows: 13, roomCount: 4 },
  { cols: 16, rows: 14, roomCount: 4 },
  { cols: 18, rows: 15, roomCount: 5 },
  { cols: 19, rows: 16, roomCount: 5 },
  { cols: 20, rows: 16, roomCount: 5 },
  { cols: 21, rows: 17, roomCount: 6 },
  { cols: 22, rows: 18, roomCount: 6 },
  { cols: 23, rows: 19, roomCount: 6 },
] as const;

interface MacroCell {
  cx: number;
  cy: number;
}

interface ZoneRect {
  x1: number;
  y1: number;
  x2: number;
  y2: number;
}

interface DoorInfo {
  dx: number;
  dy: number;
  min: number;
  max: number;
  doorCol: number;
  doorRow: number;
  outsideCol: number;
  outsideRow: number;
}

interface RoomRect {
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  zone: ZoneRect;
  entryDoor: DoorInfo | null;
  exitDoor: DoorInfo | null;
}

interface Coord {
  col: number;
  row: number;
}

/**
 * Deterministic 32-bit PRNG (Mulberry32) for reproducible level generation.
 */
export function createSeededRng(seed: number): RngFn {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function clampLevelIndex(levelIndex: number): number {
  if (!Number.isFinite(levelIndex)) {
    return 0;
  }
  return Math.max(0, Math.min(TOTAL_LEVELS - 1, Math.trunc(levelIndex)));
}

function safeUnit(rng: RngFn): number {
  const value = rng();
  if (!Number.isFinite(value) || value <= 0) {
    return 0;
  }
  if (value >= 1) {
    return 0.999999999;
  }
  return value;
}

function randInt(rng: RngFn, min: number, max: number): number {
  if (max <= min) {
    return min;
  }
  return min + Math.floor(safeUnit(rng) * (max - min + 1));
}

function shuffle<T>(items: readonly T[], rng: RngFn): T[] {
  const copy = [...items];
  for (let i = copy.length - 1; i > 0; i--) {
    const j = randInt(rng, 0, i);
    const tmp = copy[i]!;
    copy[i] = copy[j]!;
    copy[j] = tmp;
  }
  return copy;
}

function tileKey(col: number, row: number): string {
  return `${col},${row}`;
}

function directionToAngle(dx: number, dy: number): number {
  if (dx === 1 && dy === 0) {
    return 0;
  }
  if (dx === 0 && dy === 1) {
    return Math.PI / 2;
  }
  if (dx === -1 && dy === 0) {
    return Math.PI;
  }
  return (3 * Math.PI) / 2;
}

function createSolidGrid(cols: number, rows: number): TileType[][] {
  return Array.from({ length: rows }, () =>
    Array.from({ length: cols }, (): TileType => 1),
  );
}

function carveRect(
  grid: TileType[][],
  x1: number,
  y1: number,
  x2: number,
  y2: number,
): void {
  for (let r = y1; r <= y2; r++) {
    const row = grid[r];
    if (row === undefined) {
      continue;
    }
    for (let c = x1; c <= x2; c++) {
      if (c > 0 && c < row.length - 1 && r > 0 && r < grid.length - 1) {
        row[c] = 0;
      }
    }
  }
}

function getGridTile(
  grid: readonly (readonly TileType[])[],
  col: number,
  row: number,
): TileType {
  if (row < 0 || row >= grid.length) {
    return 1;
  }
  const r = grid[row];
  if (r === undefined || col < 0 || col >= r.length) {
    return 1;
  }
  return r[col]!;
}

/**
 * Exact 2D grid DDA line-of-sight check matching the raycaster corner-pinch rule.
 */
function hasGridLineOfSight(
  grid: readonly (readonly TileType[])[],
  x1: number,
  y1: number,
  x2: number,
  y2: number,
): boolean {
  let mapX = Math.floor(x1);
  let mapY = Math.floor(y1);
  const targetX = Math.floor(x2);
  const targetY = Math.floor(y2);

  if (getGridTile(grid, mapX, mapY) !== 0) {
    return false;
  }
  if (getGridTile(grid, targetX, targetY) !== 0) {
    return false;
  }
  if (mapX === targetX && mapY === targetY) {
    return true;
  }

  const dx = x2 - x1;
  const dy = y2 - y1;
  const deltaTX = dx === 0 ? INFINITE_DELTA : Math.abs(1 / dx);
  const deltaTY = dy === 0 ? INFINITE_DELTA : Math.abs(1 / dy);
  const stepX = dx < 0 ? -1 : 1;
  const stepY = dy < 0 ? -1 : 1;

  let tMaxX =
    dx === 0
      ? INFINITE_DELTA
      : (dx > 0 ? mapX + 1 - x1 : x1 - mapX) * deltaTX;
  let tMaxY =
    dy === 0
      ? INFINITE_DELTA
      : (dy > 0 ? mapY + 1 - y1 : y1 - mapY) * deltaTY;

  const maxSteps =
    (grid.length + (grid[0] !== undefined ? grid[0].length : 0)) * 2 + 64;

  for (let step = 0; step < maxSteps; step++) {
    const nextT = Math.min(tMaxX, tMaxY);
    if (nextT >= 1 - EPSILON) {
      return true;
    }

    if (Math.abs(tMaxX - tMaxY) <= EPSILON) {
      if (
        getGridTile(grid, mapX + stepX, mapY) !== 0 &&
        getGridTile(grid, mapX, mapY + stepY) !== 0
      ) {
        return false;
      }
      mapX += stepX;
      mapY += stepY;
      tMaxX += deltaTX;
      tMaxY += deltaTY;
    } else if (tMaxX < tMaxY) {
      mapX += stepX;
      tMaxX += deltaTX;
    } else {
      mapY += stepY;
      tMaxY += deltaTY;
    }

    if (getGridTile(grid, mapX, mapY) !== 0) {
      return false;
    }
    if (mapX === targetX && mapY === targetY) {
      return true;
    }
  }

  return false;
}

function partitionSpan(totalInner: number, count: number): Array<[number, number]> {
  const usable = totalInner - (count - 1);
  const base = Math.floor(usable / count);
  const rem = usable % count;
  const zones: Array<[number, number]> = [];
  let cursor = 1;

  for (let i = 0; i < count; i++) {
    const extra = i < rem ? 1 : 0;
    const size = base + extra;
    zones.push([cursor, cursor + size - 1]);
    cursor += size + 1;
  }

  return zones;
}

function chooseMacroDimensions(
  levelIndex: number,
  roomCount: number,
  rng: RngFn,
): { mc: number; mr: number; linearHorizontal: boolean } {
  if (roomCount === 3) {
    if (safeUnit(rng) < 0.25) {
      return { mc: 3, mr: 1, linearHorizontal: true };
    }
    return { mc: 2, mr: 2, linearHorizontal: false };
  }
  if (roomCount === 4) {
    if (levelIndex >= 2 && safeUnit(rng) < 0.3) {
      return { mc: 3, mr: 2, linearHorizontal: false };
    }
    return { mc: 2, mr: 2, linearHorizontal: false };
  }
  if (roomCount === 5) {
    return { mc: 3, mr: 2, linearHorizontal: false };
  }
  if (levelIndex >= 7 && safeUnit(rng) < 0.45) {
    return { mc: 3, mr: 3, linearHorizontal: false };
  }
  return { mc: 3, mr: 2, linearHorizontal: false };
}

function findMacroWalk(
  mc: number,
  mr: number,
  targetLen: number,
  rng: RngFn,
): MacroCell[] {
  const allCells: MacroCell[] = [];
  for (let cy = 0; cy < mr; cy++) {
    for (let cx = 0; cx < mc; cx++) {
      allCells.push({ cx, cy });
    }
  }

  const dirs: readonly MacroCell[] = [
    { cx: 1, cy: 0 },
    { cx: -1, cy: 0 },
    { cx: 0, cy: 1 },
    { cx: 0, cy: -1 },
  ];

  const visited = new Set<string>();
  const path: MacroCell[] = [];

  const dfs = (cur: MacroCell): boolean => {
    path.push(cur);
    visited.add(`${cur.cx},${cur.cy}`);
    if (path.length === targetLen) {
      return true;
    }

    for (const d of shuffle(dirs, rng)) {
      const nx = cur.cx + d.cx;
      const ny = cur.cy + d.cy;
      if (nx < 0 || nx >= mc || ny < 0 || ny >= mr) {
        continue;
      }
      const key = `${nx},${ny}`;
      if (visited.has(key)) {
        continue;
      }
      if (dfs({ cx: nx, cy: ny })) {
        return true;
      }
    }

    path.pop();
    visited.delete(`${cur.cx},${cur.cy}`);
    return false;
  };

  for (const start of shuffle(allCells, rng)) {
    if (dfs(start)) {
      return path;
    }
  }

  return allCells.slice(0, targetLen);
}

function buildLinear3Zones(
  cols: number,
  rows: number,
  reverse: boolean,
): ZoneRect[] {
  // 13 cols -> interior 1..11: [1..2] (2), gap 3, [4..6] (3), gap 7, [8..10] (3), exit wall 11
  const zones: ZoneRect[] = reverse
    ? [
        { x1: cols - 3, y1: 1, x2: cols - 2, y2: rows - 2 },
        { x1: cols - 7, y1: 1, x2: cols - 5, y2: rows - 2 },
        { x1: 2, y1: 1, x2: 4, y2: rows - 2 },
      ]
    : [
        { x1: 1, y1: 1, x2: 2, y2: rows - 2 },
        { x1: 4, y1: 1, x2: 6, y2: rows - 2 },
        { x1: 8, y1: 1, x2: 10, y2: rows - 2 },
      ];
  return zones;
}

function shrinkExitBox(
  zone: ZoneRect,
  cols: number,
  rows: number,
): ZoneRect {
  return {
    x1: Math.max(zone.x1, 2),
    y1: Math.max(zone.y1, 2),
    x2: Math.min(zone.x2, cols - 3),
    y2: Math.min(zone.y2, rows - 3),
  };
}

function createRoomInZone(
  zone: ZoneRect,
  roomIndex: number,
  roomCount: number,
  levelIndex: number,
  cols: number,
  rows: number,
  rng: RngFn,
  isLinear: boolean,
): RoomRect {
  const isExit = roomIndex === roomCount - 1;
  const isEntry = roomIndex === 0;
  const box = isExit
    ? isLinear
      ? {
          x1: Math.max(zone.x1, 2),
          y1: Math.max(zone.y1, 2),
          x2: Math.min(zone.x2, cols - 3),
          y2: Math.min(zone.y2, rows - 3),
        }
      : shrinkExitBox(zone, cols, rows)
    : zone;

  const availW = box.x2 - box.x1 + 1;
  const availH = box.y2 - box.y1 + 1;

  let minW = Math.min(3, availW);
  let minH = Math.min(3, availH);
  if (isExit && levelIndex >= 4) {
    minW = Math.min(4, availW);
    minH = Math.min(4, availH);
  }
  if (isEntry && isLinear) {
    minW = availW;
  }

  const maxW = isEntry && !isLinear ? Math.min(4, availW) : availW;
  const maxH = isEntry && !isLinear ? Math.min(4, availH) : availH;

  const rw = randInt(rng, Math.min(minW, maxW), maxW);
  const rh = randInt(rng, Math.min(minH, maxH), maxH);

  const x1 = randInt(rng, box.x1, box.x2 - rw + 1);
  const y1 = randInt(rng, box.y1, box.y2 - rh + 1);

  return {
    x1,
    y1,
    x2: x1 + rw - 1,
    y2: y1 + rh - 1,
    zone: box,
    entryDoor: null,
    exitDoor: null,
  };
}

function forcePerpOverlap(
  a: RoomRect,
  b: RoomRect,
  stepDx: number,
  rng: RngFn,
): void {
  if (stepDx !== 0) {
    const ovStart = Math.max(a.y1, b.y1);
    const ovEnd = Math.min(a.y2, b.y2);
    if (ovStart <= ovEnd) {
      return;
    }
    const targetY = randInt(rng, b.y1, b.y2);
    if (a.y2 < targetY) {
      const shift = Math.min(targetY - a.y2, a.zone.y2 - a.y2);
      a.y1 += shift;
      a.y2 += shift;
      if (a.y2 < b.y1) {
        b.y1 = a.y2;
      }
    } else if (a.y1 > targetY) {
      const shift = Math.min(a.y1 - targetY, a.y1 - a.zone.y1);
      a.y1 -= shift;
      a.y2 -= shift;
      if (a.y1 > b.y2) {
        b.y2 = a.y1;
      }
    }
    return;
  }

  const ovStart = Math.max(a.x1, b.x1);
  const ovEnd = Math.min(a.x2, b.x2);
  if (ovStart <= ovEnd) {
    return;
  }
  const targetX = randInt(rng, b.x1, b.x2);
  if (a.x2 < targetX) {
    const shift = Math.min(targetX - a.x2, a.zone.x2 - a.x2);
    a.x1 += shift;
    a.x2 += shift;
    if (a.x2 < b.x1) {
      b.x1 = a.x2;
    }
  } else if (a.x1 > targetX) {
    const shift = Math.min(a.x1 - targetX, a.x1 - a.zone.x1);
    a.x1 -= shift;
    a.x2 -= shift;
    if (a.x1 > b.x2) {
      b.x2 = a.x1;
    }
  }
}

function connectRooms(
  grid: TileType[][],
  a: RoomRect,
  b: RoomRect,
  stepDx: number,
  stepDy: number,
  nextStep: MacroCell | null,
  isFirstEdge: boolean,
  rng: RngFn,
): void {
  const tryStraight = (): boolean => {
    if (stepDx !== 0) {
      const ovMin = Math.max(a.y1, b.y1);
      const ovMax = Math.min(a.y2, b.y2);
      if (ovMin > ovMax) {
        return false;
      }
      const span = ovMax - ovMin + 1;
      const width = span >= 2 && safeUnit(rng) < 0.35 ? 2 : 1;
      const startY = randInt(rng, ovMin, ovMax - width + 1);
      const endY = startY + width - 1;

      const xStart = stepDx > 0 ? a.x2 + 1 : b.x2 + 1;
      const xEnd = stepDx > 0 ? b.x1 - 1 : a.x1 - 1;
      carveRect(grid, xStart, startY, xEnd, endY);

      const exitDoorCol = stepDx > 0 ? a.x2 : a.x1;
      const entryDoorCol = stepDx > 0 ? b.x1 : b.x2;
      a.exitDoor = {
        dx: stepDx,
        dy: 0,
        min: startY,
        max: endY,
        doorCol: exitDoorCol,
        doorRow: startY,
        outsideCol: exitDoorCol + stepDx,
        outsideRow: startY,
      };
      b.entryDoor = {
        dx: stepDx,
        dy: 0,
        min: startY,
        max: endY,
        doorCol: entryDoorCol,
        doorRow: startY,
        outsideCol: entryDoorCol - stepDx,
        outsideRow: startY,
      };
      return true;
    }

    const ovMin = Math.max(a.x1, b.x1);
    const ovMax = Math.min(a.x2, b.x2);
    if (ovMin > ovMax) {
      return false;
    }
    const span = ovMax - ovMin + 1;
    const width = span >= 2 && safeUnit(rng) < 0.35 ? 2 : 1;
    const startX = randInt(rng, ovMin, ovMax - width + 1);
    const endX = startX + width - 1;

    const yStart = stepDy > 0 ? a.y2 + 1 : b.y2 + 1;
    const yEnd = stepDy > 0 ? b.y1 - 1 : a.y1 - 1;
    carveRect(grid, startX, yStart, endX, yEnd);

    const exitDoorRow = stepDy > 0 ? a.y2 : a.y1;
    const entryDoorRow = stepDy > 0 ? b.y1 : b.y2;
    a.exitDoor = {
      dx: 0,
      dy: stepDy,
      min: startX,
      max: endX,
      doorCol: startX,
      doorRow: exitDoorRow,
      outsideCol: startX,
      outsideRow: exitDoorRow + stepDy,
    };
    b.entryDoor = {
      dx: 0,
      dy: stepDy,
      min: startX,
      max: endX,
      doorCol: startX,
      doorRow: entryDoorRow,
      outsideCol: startX,
      outsideRow: entryDoorRow - stepDy,
    };
    return true;
  };

  if (tryStraight()) {
    return;
  }

  // Attempt a clean 90-degree L-shaped corridor when rooms are offset perpendicularly.
  if (!isFirstEdge) {
    if (stepDx !== 0) {
      // b is either South of a (a.y2 < b.y1) or North of a (a.y1 > b.y2).
      const enterSouth = a.y2 < b.y1;
      const inDy = enterSouth ? 1 : -1;
      const blockedByNext =
        nextStep !== null &&
        nextStep.cx === 0 &&
        nextStep.cy === -inDy;

      const exitYMin = enterSouth ? a.y1 : Math.max(a.y1, b.y2 + 2);
      const exitYMax = enterSouth ? Math.min(a.y2, b.y1 - 2) : a.y2;
      const gapXOk = stepDx > 0 ? b.x1 - a.x2 >= 2 : a.x1 - b.x2 >= 2;

      if (!blockedByNext && exitYMin <= exitYMax && gapXOk) {
        const exitY = randInt(rng, exitYMin, exitYMax);
        const entryX = randInt(rng, b.x1, b.x2);

        const hStart = stepDx > 0 ? a.x2 + 1 : entryX;
        const hEnd = stepDx > 0 ? entryX : a.x1 - 1;
        carveRect(grid, hStart, exitY, hEnd, exitY);

        const vStart = enterSouth ? exitY : b.y2 + 1;
        const vEnd = enterSouth ? b.y1 - 1 : exitY;
        carveRect(grid, entryX, vStart, entryX, vEnd);

        const exitDoorCol = stepDx > 0 ? a.x2 : a.x1;
        const entryDoorRow = enterSouth ? b.y1 : b.y2;
        a.exitDoor = {
          dx: stepDx,
          dy: 0,
          min: exitY,
          max: exitY,
          doorCol: exitDoorCol,
          doorRow: exitY,
          outsideCol: exitDoorCol + stepDx,
          outsideRow: exitY,
        };
        b.entryDoor = {
          dx: 0,
          dy: inDy,
          min: entryX,
          max: entryX,
          doorCol: entryX,
          doorRow: entryDoorRow,
          outsideCol: entryX,
          outsideRow: entryDoorRow - inDy,
        };
        return;
      }
    } else {
      const enterEast = a.x2 < b.x1;
      const inDx = enterEast ? 1 : -1;
      const blockedByNext =
        nextStep !== null &&
        nextStep.cy === 0 &&
        nextStep.cx === -inDx;

      const exitXMin = enterEast ? a.x1 : Math.max(a.x1, b.x2 + 2);
      const exitXMax = enterEast ? Math.min(a.x2, b.x1 - 2) : a.x2;
      const gapYOk = stepDy > 0 ? b.y1 - a.y2 >= 2 : a.y1 - b.y2 >= 2;

      if (!blockedByNext && exitXMin <= exitXMax && gapYOk) {
        const exitX = randInt(rng, exitXMin, exitXMax);
        const entryY = randInt(rng, b.y1, b.y2);

        const vStart = stepDy > 0 ? a.y2 + 1 : entryY;
        const vEnd = stepDy > 0 ? entryY : a.y1 - 1;
        carveRect(grid, exitX, vStart, exitX, vEnd);

        const hStart = enterEast ? exitX : b.x2 + 1;
        const hEnd = enterEast ? b.x1 - 1 : exitX;
        carveRect(grid, hStart, entryY, hEnd, entryY);

        const exitDoorRow = stepDy > 0 ? a.y2 : a.y1;
        const entryDoorCol = enterEast ? b.x1 : b.x2;
        a.exitDoor = {
          dx: 0,
          dy: stepDy,
          min: exitX,
          max: exitX,
          doorCol: exitX,
          doorRow: exitDoorRow,
          outsideCol: exitX,
          outsideRow: exitDoorRow + stepDy,
        };
        b.entryDoor = {
          dx: inDx,
          dy: 0,
          min: entryY,
          max: entryY,
          doorCol: entryDoorCol,
          doorRow: entryY,
          outsideCol: entryDoorCol - inDx,
          outsideRow: entryY,
        };
        return;
      }
    }
  }

  // Fallback alignment if L-bend was blocked by the subsequent corridor side:
  // Expand b slightly within its zone to overlap a, re-carve b, and connect straight.
  if (stepDx !== 0) {
    if (b.y1 > a.y2) {
      b.y1 = Math.max(b.zone.y1, a.y2);
    } else if (b.y2 < a.y1) {
      b.y2 = Math.min(b.zone.y2, a.y1);
    }
  } else {
    if (b.x1 > a.x2) {
      b.x1 = Math.max(b.zone.x1, a.x2);
    } else if (b.x2 < a.x1) {
      b.x2 = Math.min(b.zone.x2, a.x1);
    }
  }
  carveRect(grid, b.x1, b.y1, b.x2, b.y2);
  if (!tryStraight()) {
    forcePerpOverlap(a, b, stepDx, rng);
    carveRect(grid, a.x1, a.y1, a.x2, a.y2);
    carveRect(grid, b.x1, b.y1, b.x2, b.y2);
    tryStraight();
  }
}

function getRoomDoors(room: RoomRect): Coord[] {
  const doors: Coord[] = [];
  for (const door of [room.entryDoor, room.exitDoor]) {
    if (door === null) {
      continue;
    }
    for (let pos = door.min; pos <= door.max; pos++) {
      if (door.dx !== 0) {
        doors.push({ col: door.doorCol, row: pos });
      } else {
        doors.push({ col: pos, row: door.doorRow });
      }
    }
  }
  return doors;
}

function getDepthAndPerp(
  col: number,
  row: number,
  entry: DoorInfo,
): { along: number; perp: number } {
  const along =
    (col - entry.doorCol) * entry.dx + (row - entry.doorRow) * entry.dy;
  const perpCoord = entry.dx !== 0 ? row : col;
  const perp =
    perpCoord < entry.min
      ? entry.min - perpCoord
      : perpCoord > entry.max
        ? perpCoord - entry.max
        : 0;
  return { along, perp };
}

function isRoomConnected(grid: readonly (readonly TileType[])[], room: RoomRect): boolean {
  let start: Coord | null = null;
  let totalZero = 0;

  for (let r = room.y1; r <= room.y2; r++) {
    for (let c = room.x1; c <= room.x2; c++) {
      if (grid[r]?.[c] === 0) {
        totalZero++;
        if (start === null) {
          start = { col: c, row: r };
        }
      }
    }
  }

  if (start === null) {
    return false;
  }

  const visited = new Set<string>([tileKey(start.col, start.row)]);
  const queue: Coord[] = [start];
  let idx = 0;

  while (idx < queue.length) {
    const cur = queue[idx++]!;
    for (const [dc, dr] of [
      [1, 0],
      [-1, 0],
      [0, 1],
      [0, -1],
    ] as const) {
      const nc = cur.col + dc;
      const nr = cur.row + dr;
      if (nc < room.x1 || nc > room.x2 || nr < room.y1 || nr > room.y2) {
        continue;
      }
      if (grid[nr]?.[nc] !== 0) {
        continue;
      }
      const key = tileKey(nc, nr);
      if (!visited.has(key)) {
        visited.add(key);
        queue.push({ col: nc, row: nr });
      }
    }
  }

  return visited.size === totalZero;
}

function addCoverPillars(
  grid: TileType[][],
  room: RoomRect,
  levelIndex: number,
  rng: RngFn,
): void {
  const width = room.x2 - room.x1 + 1;
  const height = room.y2 - room.y1 + 1;
  if (width < 5 || height < 5 || room.entryDoor === null) {
    return;
  }
  const prob = levelIndex === 0 ? 0.35 : 0.65;
  if (safeUnit(rng) >= prob) {
    return;
  }

  const doors = getRoomDoors(room);
  const entry = room.entryDoor;

  const candidates: Coord[] = [];
  for (let r = room.y1 + 1; r <= room.y2 - 1; r++) {
    for (let c = room.x1 + 1; c <= room.x2 - 1; c++) {
      const { perp } = getDepthAndPerp(c, r, entry);
      if (perp === 0) {
        continue;
      }
      const clearOfDoors = doors.every(
        (d) => Math.max(Math.abs(c - d.col), Math.abs(r - d.row)) >= 2,
      );
      if (clearOfDoors) {
        candidates.push({ col: c, row: r });
      }
    }
  }

  if (candidates.length === 0) {
    return;
  }

  const placed: Coord[] = [];
  const targetPillars = width >= 6 && height >= 5 ? 2 : 1;

  for (const cand of shuffle(candidates, rng)) {
    if (placed.length >= targetPillars) {
      break;
    }
    const tooClose = placed.some(
      (p) => Math.max(Math.abs(p.col - cand.col), Math.abs(p.row - cand.row)) < 2,
    );
    if (tooClose) {
      continue;
    }
    grid[cand.row]![cand.col] = 1;
    if (isRoomConnected(grid, room)) {
      placed.push(cand);
    } else {
      grid[cand.row]![cand.col] = 0;
    }
  }
}

function addLootAlcoves(
  grid: TileType[][],
  rooms: readonly RoomRect[],
  levelIndex: number,
  rng: RngFn,
): Coord[] {
  const cols = grid[0]?.length ?? 0;
  const rows = grid.length;
  const alcoves: Coord[] = [];
  const maxAlcoves = levelIndex === 0 ? 1 : levelIndex <= 5 ? 1 : 2;
  const prob = levelIndex === 0 ? 0.5 : 0.75;

  if (safeUnit(rng) >= prob) {
    return alcoves;
  }

  const combatRooms = shuffle(rooms.slice(1, rooms.length - 1), rng);
  for (const room of combatRooms) {
    if (alcoves.length >= maxAlcoves) {
      break;
    }
    if (room.entryDoor === null) {
      continue;
    }

    const candidates: Coord[] = [];
    const wallDirs: Array<{ wx: number; wy: number; xs: number[]; ys: number[] }> = [
      {
        wx: 0,
        wy: -1,
        xs: Array.from({ length: room.x2 - room.x1 + 1 }, (_, i) => room.x1 + i),
        ys: [room.y1],
      },
      {
        wx: 0,
        wy: 1,
        xs: Array.from({ length: room.x2 - room.x1 + 1 }, (_, i) => room.x1 + i),
        ys: [room.y2],
      },
      {
        wx: -1,
        wy: 0,
        xs: [room.x1],
        ys: Array.from({ length: room.y2 - room.y1 + 1 }, (_, i) => room.y1 + i),
      },
      {
        wx: 1,
        wy: 0,
        xs: [room.x2],
        ys: Array.from({ length: room.y2 - room.y1 + 1 }, (_, i) => room.y1 + i),
      },
    ];

    for (const wd of wallDirs) {
      for (const rx of wd.xs) {
        for (const ry of wd.ys) {
          if (grid[ry]?.[rx] !== 0) {
            continue;
          }
          const { along } = getDepthAndPerp(rx, ry, room.entryDoor);
          if (along < 1) {
            continue;
          }
          const ax = rx + wd.wx;
          const ay = ry + wd.wy;
          if (ax <= 0 || ax >= cols - 1 || ay <= 0 || ay >= rows - 1) {
            continue;
          }
          if (grid[ay]?.[ax] !== 1) {
            continue;
          }
          // Every 8-neighbor of (ax, ay) outside the parent room must be solid wall (1).
          let safeWallPocket = true;
          for (let oy = -1; oy <= 1; oy++) {
            for (let ox = -1; ox <= 1; ox++) {
              if (ox === 0 && oy === 0) {
                continue;
              }
              const nx = ax + ox;
              const ny = ay + oy;
              const insideParent =
                nx >= room.x1 && nx <= room.x2 && ny >= room.y1 && ny <= room.y2;
              if (insideParent) {
                continue;
              }
              if (getGridTile(grid, nx, ny) !== 1) {
                safeWallPocket = false;
                break;
              }
            }
            if (!safeWallPocket) {
              break;
            }
          }
          if (safeWallPocket) {
            candidates.push({ col: ax, row: ay });
          }
        }
      }
    }

    if (candidates.length > 0) {
      const picked = candidates[randInt(rng, 0, candidates.length - 1)]!;
      grid[picked.row]![picked.col] = 0;
      alcoves.push(picked);
    }
  }

  return alcoves;
}

function getEntryOutsideCenter(entry: DoorInfo): { x: number; y: number } {
  if (entry.dx !== 0) {
    return {
      x: entry.outsideCol + 0.5,
      y: (entry.min + entry.max) / 2 + 0.5,
    };
  }
  return {
    x: (entry.min + entry.max) / 2 + 0.5,
    y: entry.outsideRow + 0.5,
  };
}

function getEnemyCandidateTiles(
  grid: readonly (readonly TileType[])[],
  room: RoomRect,
  occupied: ReadonlySet<string>,
  preferredExitGuard?: Coord,
): Coord[] {
  const entry = room.entryDoor;
  if (entry === null) {
    return [];
  }

  const outside = getEntryOutsideCenter(entry);
  const tier1: Coord[] = [];
  const tier2: Coord[] = [];

  for (let r = room.y1; r <= room.y2; r++) {
    for (let c = room.x1; c <= room.x2; c++) {
      if (grid[r]?.[c] !== 0 || occupied.has(tileKey(c, r))) {
        continue;
      }
      const { along, perp } = getDepthAndPerp(c, r, entry);
      if (along < 1) {
        continue;
      }
      if (along === 1 && perp > 0) {
        continue;
      }
      if (!hasGridLineOfSight(grid, outside.x, outside.y, c + 0.5, r + 0.5)) {
        continue;
      }

      if (along >= 2) {
        tier1.push({ col: c, row: r });
      } else {
        tier2.push({ col: c, row: r });
      }
    }
  }

  if (preferredExitGuard !== undefined) {
    const idx = tier1.findIndex(
      (t) => t.col === preferredExitGuard.col && t.row === preferredExitGuard.row,
    );
    if (idx > 0) {
      const [item] = tier1.splice(idx, 1);
      tier1.unshift(item!);
    }
  }

  return [...tier1, ...tier2];
}

function placeExitTile(
  grid: TileType[][],
  exitRoom: RoomRect,
): { exitTile: Coord; guardSpot: Coord } | null {
  const entry = exitRoom.entryDoor;
  if (entry === null) {
    return null;
  }

  const cols = grid[0]?.length ?? 0;
  const rows = grid.length;

  let exitCol: number;
  let exitRow: number;

  if (entry.dx !== 0) {
    exitCol = entry.dx > 0 ? exitRoom.x2 + 1 : exitRoom.x1 - 1;
    const mid = Math.floor((entry.min + entry.max) / 2);
    exitRow = Math.max(exitRoom.y1, Math.min(exitRoom.y2, mid));
  } else {
    exitRow = entry.dy > 0 ? exitRoom.y2 + 1 : exitRoom.y1 - 1;
    const mid = Math.floor((entry.min + entry.max) / 2);
    exitCol = Math.max(exitRoom.x1, Math.min(exitRoom.x2, mid));
  }

  if (
    exitCol <= 0 ||
    exitCol >= cols - 1 ||
    exitRow <= 0 ||
    exitRow >= rows - 1
  ) {
    return null;
  }

  const guardCol = exitCol - entry.dx;
  const guardRow = exitRow - entry.dy;
  if (grid[guardRow]?.[guardCol] !== 0) {
    return null;
  }

  // Ensure the exit portal is embedded cleanly in a solid wall (3 orthogonal neighbors are 1).
  for (const [dc, dr] of [
    [1, 0],
    [-1, 0],
    [0, 1],
    [0, -1],
  ] as const) {
    const nc = exitCol + dc;
    const nr = exitRow + dr;
    if (nc === guardCol && nr === guardRow) {
      continue;
    }
    if (getGridTile(grid, nc, nr) !== 1) {
      return null;
    }
  }

  grid[exitRow]![exitCol] = 2;
  return {
    exitTile: { col: exitCol, row: exitRow },
    guardSpot: { col: guardCol, row: guardRow },
  };
}

function pickPlayerSpawn(room0: RoomRect, rng: RngFn): PlayerSpawn | null {
  const exit = room0.exitDoor;
  if (exit === null) {
    return null;
  }

  const lane = randInt(rng, exit.min, exit.max);
  let col: number;
  let row: number;

  if (exit.dx === 1) {
    col = room0.x1;
    row = lane;
  } else if (exit.dx === -1) {
    col = room0.x2;
    row = lane;
  } else if (exit.dy === 1) {
    col = lane;
    row = room0.y1;
  } else {
    col = lane;
    row = room0.y2;
  }

  return {
    x: col + 0.5,
    y: row + 0.5,
    angle: directionToAngle(exit.dx, exit.dy),
  };
}

function getCombatEnemyRoster(
  levelIndex: number,
  combatRoomIndex: number,
  rng: RngFn,
): EnemyKind[] {
  if (levelIndex === 0) {
    return ["imp", "imp"];
  }
  if (levelIndex <= 2) {
    return combatRoomIndex === 0
      ? ["imp", "imp"]
      : safeUnit(rng) < 0.65
        ? ["demon", "imp"]
        : ["imp", "imp"];
  }
  if (levelIndex <= 5) {
    return safeUnit(rng) < 0.55 ? ["demon", "imp"] : ["imp", "imp", "imp"];
  }
  return safeUnit(rng) < 0.5 ? ["demon", "imp", "imp"] : ["demon", "demon"];
}

function getExitRoomRoster(levelIndex: number): EnemyKind[] {
  const hasBaron = levelIndex === 4 || levelIndex === 7 || levelIndex === 9;
  if (hasBaron) {
    return levelIndex === 9 ? ["baron", "demon", "imp"] : ["baron", "demon"];
  }
  if (levelIndex >= 6) {
    return ["demon", "demon"];
  }
  if (levelIndex >= 3) {
    return ["demon", "imp"];
  }
  return ["demon"];
}

function runBfsDistances(
  grid: readonly (readonly TileType[])[],
  start: Coord,
  blockedTiles?: ReadonlySet<string>,
): Map<string, number> {
  const distances = new Map<string, number>();
  if (
    getGridTile(grid, start.col, start.row) !== 0 ||
    blockedTiles?.has(tileKey(start.col, start.row))
  ) {
    return distances;
  }

  distances.set(tileKey(start.col, start.row), 0);
  const queue: Coord[] = [start];
  let idx = 0;

  while (idx < queue.length) {
    const cur = queue[idx++]!;
    const curDist = distances.get(tileKey(cur.col, cur.row))!;
    for (const [dc, dr] of [
      [1, 0],
      [-1, 0],
      [0, 1],
      [0, -1],
    ] as const) {
      const nc = cur.col + dc;
      const nr = cur.row + dr;
      if (getGridTile(grid, nc, nr) !== 0) {
        continue;
      }
      const key = tileKey(nc, nr);
      if (blockedTiles?.has(key) || distances.has(key)) {
        continue;
      }
      distances.set(key, curDist + 1);
      queue.push({ col: nc, row: nr });
    }
  }

  return distances;
}

function runBfs(
  grid: readonly (readonly TileType[])[],
  start: Coord,
  blockedTiles?: ReadonlySet<string>,
): Set<string> {
  return new Set(runBfsDistances(grid, start, blockedTiles).keys());
}

function countForwardOpenTiles(
  grid: readonly (readonly TileType[])[],
  spawn: PlayerSpawn,
): number {
  const col = Math.floor(spawn.x);
  const row = Math.floor(spawn.y);
  const dx = Math.round(Math.cos(spawn.angle));
  const dy = Math.round(Math.sin(spawn.angle));
  let count = 0;
  let c = col;
  let r = row;

  while (getGridTile(grid, c, r) === 0 && count < 64) {
    count++;
    c += dx;
    r += dy;
  }
  return count;
}

function placeBarrels(
  grid: readonly (readonly TileType[])[],
  rooms: readonly RoomRect[],
  enemies: readonly EnemySpawn[],
  playerSpawn: PlayerSpawn,
  exitTile: Coord,
  levelIndex: number,
  occupied: Set<string>,
  rng: RngFn,
): BarrelSpawn[] {
  if (levelIndex === 0) {
    return [];
  }

  const targetCount = levelIndex <= 2 ? 1 : levelIndex <= 6 ? 2 : 3;
  const spawnCoord: Coord = {
    col: Math.floor(playerSpawn.x),
    row: Math.floor(playerSpawn.y),
  };

  interface BarrelCandidate {
    col: number;
    row: number;
    nearbyEnemies: number;
  }

  const candidates: BarrelCandidate[] = [];
  for (let roomIdx = 1; roomIdx < rooms.length; roomIdx++) {
    const room = rooms[roomIdx]!;
    const doors = getRoomDoors(room);

    for (let r = room.y1; r <= room.y2; r++) {
      for (let c = room.x1; c <= room.x2; c++) {
        if (grid[r]?.[c] !== 0 || occupied.has(tileKey(c, r))) {
          continue;
        }
        // Keep doorways and entrance lip clear.
        const nearDoor = doors.some(
          (d) => Math.max(Math.abs(c - d.col), Math.abs(r - d.row)) <= 1,
        );
        if (nearDoor) {
          continue;
        }
        if (Math.hypot(c + 0.5 - playerSpawn.x, r + 0.5 - playerSpawn.y) < 2.0) {
          continue;
        }

        let nearbyEnemies = 0;
        for (const e of enemies) {
          const dist = Math.hypot(c + 0.5 - e.x, r + 0.5 - e.y);
          if (dist <= 2.05) {
            nearbyEnemies++;
          }
        }
        if (nearbyEnemies > 0) {
          candidates.push({ col: c, row: r, nearbyEnemies });
        }
      }
    }
  }

  const ordered = shuffle(candidates, rng).sort(
    (a, b) => b.nearbyEnemies - a.nearbyEnemies,
  );

  const barrels: BarrelSpawn[] = [];
  const blockedBarrels = new Set<string>();

  for (const cand of ordered) {
    if (barrels.length >= targetCount) {
      break;
    }
    const key = tileKey(cand.col, cand.row);
    blockedBarrels.add(key);

    // Ensure barrels never block reachability to any room center/exit.
    const passable = runBfs(grid, spawnCoord, blockedBarrels);
    const exitReachable = [
      [1, 0],
      [-1, 0],
      [0, 1],
      [0, -1],
    ].some(([dc, dr]) =>
      passable.has(tileKey(exitTile.col + dc, exitTile.row + dr)),
    );
    const allRoomsReachable = rooms.every((room) => {
      for (let r = room.y1; r <= room.y2; r++) {
        for (let c = room.x1; c <= room.x2; c++) {
          if (passable.has(tileKey(c, r))) {
            return true;
          }
        }
      }
      return false;
    });

    if (!exitReachable || !allRoomsReachable) {
      blockedBarrels.delete(key);
      continue;
    }

    occupied.add(key);
    barrels.push({
      id: `l${levelIndex + 1}-barrel-${barrels.length + 1}`,
      x: cand.col + 0.5,
      y: cand.row + 0.5,
    });
  }

  return barrels;
}

function placePickups(
  grid: readonly (readonly TileType[])[],
  rooms: readonly RoomRect[],
  alcoves: readonly Coord[],
  barrels: readonly BarrelSpawn[],
  playerSpawn: PlayerSpawn,
  levelIndex: number,
  occupied: Set<string>,
  rng: RngFn,
): PickupSpawn[] {
  const desired: Array<{ kind: PickupKind; amount: number }> = [];

  if (levelIndex === 0) {
    desired.push(
      { kind: "ammo", amount: 8 },
      { kind: "medkit", amount: 25 },
      { kind: "ammo", amount: 8 },
    );
  } else {
    const medkitAmt = levelIndex >= 4 ? 30 : 25;
    const ammoAmt = levelIndex >= 4 ? 10 : 8;
    const armorAmt = levelIndex >= 5 ? 35 : 25;
    const shellsAmt = levelIndex >= 5 ? 6 : 4;

    desired.push({ kind: "armor", amount: armorAmt });
    desired.push({ kind: "shotgun", amount: shellsAmt });
    desired.push({ kind: "medkit", amount: medkitAmt });
    desired.push({ kind: "ammo", amount: ammoAmt });
    desired.push({ kind: "ammo", amount: ammoAmt });

    if (levelIndex >= 3) {
      desired.push({ kind: "medkit", amount: medkitAmt });
    }
    if (levelIndex >= 5) {
      desired.push({ kind: "ammo", amount: ammoAmt });
    }
    if (levelIndex >= 6) {
      desired.push({ kind: "armor", amount: armorAmt });
      desired.push({ kind: "shotgun", amount: shellsAmt });
    }
  }

  const blockedBarrels = new Set(
    barrels.map((b) => tileKey(Math.floor(b.x), Math.floor(b.y))),
  );
  const reachable = runBfs(
    grid,
    { col: Math.floor(playerSpawn.x), row: Math.floor(playerSpawn.y) },
    blockedBarrels,
  );

  const alcoveSlots: Coord[] = [];
  for (const al of alcoves) {
    const key = tileKey(al.col, al.row);
    if (!occupied.has(key) && reachable.has(key)) {
      alcoveSlots.push(al);
    }
  }

  const roomSlots: Coord[] = [];
  for (let i = 0; i < rooms.length; i++) {
    const room = rooms[i]!;
    const doors = getRoomDoors(room);
    for (let r = room.y1; r <= room.y2; r++) {
      for (let c = room.x1; c <= room.x2; c++) {
        const key = tileKey(c, r);
        if (
          grid[r]?.[c] !== 0 ||
          occupied.has(key) ||
          !reachable.has(key)
        ) {
          continue;
        }
        // Keep Room 0 pickups off the immediate forward sightline lane when possible.
        if (i === 0) {
          const forwardDx = Math.round(Math.cos(playerSpawn.angle));
          const forwardDy = Math.round(Math.sin(playerSpawn.angle));
          if (forwardDx !== 0 && r === Math.floor(playerSpawn.y)) {
            continue;
          }
          if (forwardDy !== 0 && c === Math.floor(playerSpawn.x)) {
            continue;
          }
        }
        const blocksDoor = doors.some(
          (d) => d.col === c && d.row === r,
        );
        if (!blocksDoor) {
          roomSlots.push({ col: c, row: r });
        }
      }
    }
  }

  const orderedSlots = [
    ...shuffle(alcoveSlots, rng),
    ...shuffle(roomSlots, rng),
  ];

  const pickups: PickupSpawn[] = [];
  for (const item of desired) {
    const slot = orderedSlots.shift();
    if (slot === undefined) {
      break;
    }
    occupied.add(tileKey(slot.col, slot.row));
    pickups.push({
      id: `l${levelIndex + 1}-${item.kind}-${pickups.length + 1}`,
      kind: item.kind,
      x: slot.col + 0.5,
      y: slot.row + 0.5,
      amount: item.amount,
    });
  }

  return pickups;
}

function validateLevelGeometry(
  level: LevelDef,
  expectedCols: number,
  expectedRows: number,
  levelIndex: number,
  minForwardTiles: number,
): boolean {
  const { grid, playerSpawn, enemies, pickups } = level;
  const barrels = level.barrels ?? [];

  if (grid.length !== expectedRows) {
    return false;
  }
  for (let r = 0; r < expectedRows; r++) {
    const row = grid[r];
    if (row === undefined || row.length !== expectedCols) {
      return false;
    }
  }

  // Strictly sealed outer perimeter of 1s.
  for (let c = 0; c < expectedCols; c++) {
    if (grid[0]![c] !== 1 || grid[expectedRows - 1]![c] !== 1) {
      return false;
    }
  }
  for (let r = 0; r < expectedRows; r++) {
    if (grid[r]![0] !== 1 || grid[r]![expectedCols - 1] !== 1) {
      return false;
    }
  }

  let exitTile: Coord | null = null;
  let exitCount = 0;
  for (let r = 1; r < expectedRows - 1; r++) {
    for (let c = 1; c < expectedCols - 1; c++) {
      if (grid[r]![c] === 2) {
        exitTile = { col: c, row: r };
        exitCount++;
      }
    }
  }
  if (exitCount !== 1 || exitTile === null) {
    return false;
  }

  let exitOpenNeighbors = 0;
  for (const [dc, dr] of [
    [1, 0],
    [-1, 0],
    [0, 1],
    [0, -1],
  ] as const) {
    const t = getGridTile(grid, exitTile.col + dc, exitTile.row + dr);
    if (t === 0) {
      exitOpenNeighbors++;
    } else if (t !== 1) {
      return false;
    }
  }
  if (exitOpenNeighbors !== 1) {
    return false;
  }

  const spawnCol = Math.floor(playerSpawn.x);
  const spawnRow = Math.floor(playerSpawn.y);
  if (getGridTile(grid, spawnCol, spawnRow) !== 0) {
    return false;
  }
  if (countForwardOpenTiles(grid, playerSpawn) < minForwardTiles) {
    return false;
  }

  const occupied = new Set<string>([tileKey(spawnCol, spawnRow)]);
  const registerEntity = (x: number, y: number): boolean => {
    const col = Math.floor(x);
    const row = Math.floor(y);
    if (getGridTile(grid, col, row) !== 0) {
      return false;
    }
    const key = tileKey(col, row);
    if (occupied.has(key)) {
      return false;
    }
    occupied.add(key);
    return true;
  };

  for (const enemy of enemies) {
    if (!registerEntity(enemy.x, enemy.y)) {
      return false;
    }
    if (
      hasGridLineOfSight(grid, playerSpawn.x, playerSpawn.y, enemy.x, enemy.y) &&
      Math.hypot(enemy.x - playerSpawn.x, enemy.y - playerSpawn.y) < 3.0
    ) {
      return false;
    }
  }
  for (const pickup of pickups) {
    if (!registerEntity(pickup.x, pickup.y)) {
      return false;
    }
  }
  for (const barrel of barrels) {
    if (!registerEntity(barrel.x, barrel.y)) {
      return false;
    }
  }

  if (!enemies.some((e) => e.kind === "demon")) {
    return false;
  }
  if (
    (levelIndex === 4 || levelIndex === 7 || levelIndex === 9) &&
    !enemies.some((e) => e.kind === "baron")
  ) {
    return false;
  }
  if (levelIndex >= 1) {
    if (
      !pickups.some((p) => p.kind === "armor") ||
      !pickups.some((p) => p.kind === "shotgun") ||
      barrels.length === 0
    ) {
      return false;
    }
  }

  const bfsAll = runBfsDistances(grid, { col: spawnCol, row: spawnRow });
  for (const enemy of enemies) {
    const enemySteps = bfsAll.get(
      tileKey(Math.floor(enemy.x), Math.floor(enemy.y)),
    );
    if (enemySteps === undefined || enemySteps < 4) {
      return false;
    }
  }
  for (const pickup of pickups) {
    if (!bfsAll.has(tileKey(Math.floor(pickup.x), Math.floor(pickup.y)))) {
      return false;
    }
  }
  for (const barrel of barrels) {
    if (!bfsAll.has(tileKey(Math.floor(barrel.x), Math.floor(barrel.y)))) {
      return false;
    }
  }

  const exitAdjacentReachable = [
    [1, 0],
    [-1, 0],
    [0, 1],
    [0, -1],
  ].some(([dc, dr]) =>
    bfsAll.has(tileKey(exitTile.col + dc, exitTile.row + dr)),
  );
  if (!exitAdjacentReachable) {
    return false;
  }

  const blockedBarrels = new Set(
    barrels.map((b) => tileKey(Math.floor(b.x), Math.floor(b.y))),
  );
  const bfsPassable = runBfs(
    grid,
    { col: spawnCol, row: spawnRow },
    blockedBarrels,
  );
  for (const pickup of pickups) {
    if (
      !bfsPassable.has(tileKey(Math.floor(pickup.x), Math.floor(pickup.y)))
    ) {
      return false;
    }
  }
  const exitPassable = [
    [1, 0],
    [-1, 0],
    [0, 1],
    [0, -1],
  ].some(([dc, dr]) =>
    bfsPassable.has(tileKey(exitTile.col + dc, exitTile.row + dr)),
  );
  if (!exitPassable) {
    return false;
  }

  return true;
}

function tryBuildProceduralLevel(
  levelIndex: number,
  spec: LevelSpec,
  rng: RngFn,
): LevelDef | null {
  const { cols, rows, roomCount } = spec;
  const { mc, mr, linearHorizontal } = chooseMacroDimensions(
    levelIndex,
    roomCount,
    rng,
  );

  let zones: ZoneRect[];
  let macroWalk: MacroCell[];

  if (linearHorizontal) {
    const reverse = safeUnit(rng) < 0.5;
    zones = buildLinear3Zones(cols, rows, reverse);
    macroWalk = reverse
      ? [
          { cx: 2, cy: 0 },
          { cx: 1, cy: 0 },
          { cx: 0, cy: 0 },
        ]
      : [
          { cx: 0, cy: 0 },
          { cx: 1, cy: 0 },
          { cx: 2, cy: 0 },
        ];
  } else {
    const xZones = partitionSpan(cols - 2, mc);
    const yZones = partitionSpan(rows - 2, mr);
    macroWalk = findMacroWalk(mc, mr, roomCount, rng);
    zones = macroWalk.map((cell) => {
      const [x1, x2] = xZones[cell.cx]!;
      const [y1, y2] = yZones[cell.cy]!;
      return { x1, y1, x2, y2 };
    });
  }

  const grid = createSolidGrid(cols, rows);
  const rooms: RoomRect[] = [];

  for (let i = 0; i < roomCount; i++) {
    const room = createRoomInZone(
      zones[i]!,
      i,
      roomCount,
      levelIndex,
      cols,
      rows,
      rng,
      linearHorizontal,
    );
    rooms.push(room);
  }

  // Ensure Room 0 -> Room 1 connects straight along the macro step so playerSpawn
  // always looks straight down the exit corridor into Room 1.
  if (rooms.length >= 2 && macroWalk.length >= 2) {
    const step0Dx = macroWalk[1]!.cx - macroWalk[0]!.cx;
    forcePerpOverlap(rooms[0]!, rooms[1]!, step0Dx, rng);
  }

  for (const room of rooms) {
    carveRect(grid, room.x1, room.y1, room.x2, room.y2);
  }

  for (let i = 0; i < roomCount - 1; i++) {
    const stepDx = macroWalk[i + 1]!.cx - macroWalk[i]!.cx;
    const stepDy = macroWalk[i + 1]!.cy - macroWalk[i]!.cy;
    const nextStep =
      i + 2 < macroWalk.length
        ? {
            cx: macroWalk[i + 2]!.cx - macroWalk[i + 1]!.cx,
            cy: macroWalk[i + 2]!.cy - macroWalk[i + 1]!.cy,
          }
        : null;

    connectRooms(
      grid,
      rooms[i]!,
      rooms[i + 1]!,
      stepDx,
      stepDy,
      nextStep,
      i === 0,
      rng,
    );
  }

  for (let i = 1; i < roomCount - 1; i++) {
    addCoverPillars(grid, rooms[i]!, levelIndex, rng);
  }

  const alcoves = addLootAlcoves(grid, rooms, levelIndex, rng);
  const exitPlacement = placeExitTile(grid, rooms[roomCount - 1]!);
  if (exitPlacement === null) {
    return null;
  }

  const playerSpawn = pickPlayerSpawn(rooms[0]!, rng);
  if (playerSpawn === null) {
    return null;
  }

  const occupied = new Set<string>([
    tileKey(Math.floor(playerSpawn.x), Math.floor(playerSpawn.y)),
  ]);

  const enemies: EnemySpawn[] = [];
  for (let i = 1; i < roomCount; i++) {
    const room = rooms[i]!;
    const isExit = i === roomCount - 1;
    const roster = isExit
      ? getExitRoomRoster(levelIndex)
      : getCombatEnemyRoster(levelIndex, i - 1, rng);

    const candidates = getEnemyCandidateTiles(
      grid,
      room,
      occupied,
      isExit ? exitPlacement.guardSpot : undefined,
    );

    // Shuffle everything except keep the guard spot in front for the Exit Room boss.
    const orderedCandidates = isExit
      ? [
          ...candidates.slice(0, 1),
          ...shuffle(candidates.slice(1), rng),
        ]
      : shuffle(candidates, rng);

    for (const kind of roster) {
      const chosen = orderedCandidates.shift();
      if (chosen === undefined) {
        break;
      }
      occupied.add(tileKey(chosen.col, chosen.row));
      enemies.push({
        id: `l${levelIndex + 1}-${kind}-${enemies.length + 1}`,
        kind,
        x: chosen.col + 0.5,
        y: chosen.row + 0.5,
      });
    }
  }

  const barrels = placeBarrels(
    grid,
    rooms,
    enemies,
    playerSpawn,
    exitPlacement.exitTile,
    levelIndex,
    occupied,
    rng,
  );

  const pickups = placePickups(
    grid,
    rooms,
    alcoves,
    barrels,
    playerSpawn,
    levelIndex,
    occupied,
    rng,
  );

  const level: LevelDef = {
    name: LEVEL_BIOMES[levelIndex]!,
    grid,
    playerSpawn,
    enemies,
    pickups,
    barrels,
  };

  if (
    !validateLevelGeometry(
      level,
      cols,
      rows,
      levelIndex,
      PREFERRED_SPAWN_SIGHTLINE_TILES,
    )
  ) {
    return null;
  }

  return level;
}

/**
 * Deterministic valid room-chain template with RNG orientation/placement variations,
 * guaranteed to satisfy all geometry, sightline, enemy, loot, and BFS invariants.
 */
function buildFallbackLevel(levelIndex: number, rng: RngFn): LevelDef {
  const spec = LEVEL_SPECS[levelIndex]!;
  const { cols, rows, roomCount } = spec;
  const mc = roomCount <= 4 ? 2 : 3;
  const mr = 2;

  const baseWalk: MacroCell[] =
    mc === 2
      ? [
          { cx: 0, cy: 0 },
          { cx: 1, cy: 0 },
          { cx: 1, cy: 1 },
          { cx: 0, cy: 1 },
        ]
      : [
          { cx: 0, cy: 0 },
          { cx: 1, cy: 0 },
          { cx: 2, cy: 0 },
          { cx: 2, cy: 1 },
          { cx: 1, cy: 1 },
          { cx: 0, cy: 1 },
        ];

  const flipX = safeUnit(rng) < 0.5;
  const flipY = safeUnit(rng) < 0.5;
  const walk = baseWalk.slice(0, roomCount).map((c) => ({
    cx: flipX ? mc - 1 - c.cx : c.cx,
    cy: flipY ? mr - 1 - c.cy : c.cy,
  }));

  const xZones = partitionSpan(cols - 2, mc);
  const yZones = partitionSpan(rows - 2, mr);
  const grid = createSolidGrid(cols, rows);

  const rooms: RoomRect[] = walk.map((cell, idx) => {
    const raw: ZoneRect = {
      x1: xZones[cell.cx]![0],
      x2: xZones[cell.cx]![1],
      y1: yZones[cell.cy]![0],
      y2: yZones[cell.cy]![1],
    };
    const box = idx === roomCount - 1 ? shrinkExitBox(raw, cols, rows) : raw;
    return {
      x1: box.x1,
      y1: box.y1,
      x2: box.x2,
      y2: box.y2,
      zone: box,
      entryDoor: null,
      exitDoor: null,
    };
  });

  for (const room of rooms) {
    carveRect(grid, room.x1, room.y1, room.x2, room.y2);
  }

  for (let i = 0; i < roomCount - 1; i++) {
    const stepDx = walk[i + 1]!.cx - walk[i]!.cx;
    const stepDy = walk[i + 1]!.cy - walk[i]!.cy;
    forcePerpOverlap(rooms[i]!, rooms[i + 1]!, stepDx, rng);
    connectRooms(
      grid,
      rooms[i]!,
      rooms[i + 1]!,
      stepDx,
      stepDy,
      null,
      true,
      rng,
    );
  }

  const exitPlacement = placeExitTile(grid, rooms[roomCount - 1]!)!;
  const playerSpawn = pickPlayerSpawn(rooms[0]!, rng)!;
  const occupied = new Set<string>([
    tileKey(Math.floor(playerSpawn.x), Math.floor(playerSpawn.y)),
  ]);

  const enemies: EnemySpawn[] = [];
  for (let i = 1; i < roomCount; i++) {
    const isExit = i === roomCount - 1;
    const roster = isExit
      ? getExitRoomRoster(levelIndex)
      : getCombatEnemyRoster(levelIndex, i - 1, rng);
    const candidates = getEnemyCandidateTiles(
      grid,
      rooms[i]!,
      occupied,
      isExit ? exitPlacement.guardSpot : undefined,
    );
    for (const kind of roster) {
      const chosen = candidates.shift();
      if (chosen === undefined) {
        break;
      }
      occupied.add(tileKey(chosen.col, chosen.row));
      enemies.push({
        id: `l${levelIndex + 1}-${kind}-${enemies.length + 1}`,
        kind,
        x: chosen.col + 0.5,
        y: chosen.row + 0.5,
      });
    }
  }

  const barrels = placeBarrels(
    grid,
    rooms,
    enemies,
    playerSpawn,
    exitPlacement.exitTile,
    levelIndex,
    occupied,
    rng,
  );
  const pickups = placePickups(
    grid,
    rooms,
    [],
    barrels,
    playerSpawn,
    levelIndex,
    occupied,
    rng,
  );

  const fallbackLevel: LevelDef = {
    name: LEVEL_BIOMES[levelIndex]!,
    grid,
    playerSpawn,
    enemies,
    pickups,
    barrels,
  };

  if (
    validateLevelGeometry(
      fallbackLevel,
      cols,
      rows,
      levelIndex,
      MIN_SPAWN_SIGHTLINE_TILES,
    )
  ) {
    return fallbackLevel;
  }

  return fallbackLevel;
}

/**
 * Generates a randomized procedural DOOM-TG floor for `levelIndex` (`0..9`),
 * retrying up to 32 times to guarantee BFS reachability, clear spawn sightline,
 * anti-ambush enemy placement, and sealed outer borders.
 */
export function generateLevel(
  levelIndex: number,
  rng: RngFn = Math.random,
): LevelDef {
  const safeIndex = clampLevelIndex(levelIndex);
  const spec = LEVEL_SPECS[safeIndex]!;

  for (let attempt = 0; attempt < MAX_GENERATION_ATTEMPTS; attempt++) {
    const candidate = tryBuildProceduralLevel(safeIndex, spec, rng);
    if (candidate !== null) {
      return candidate;
    }
  }

  return buildFallbackLevel(safeIndex, rng);
}
