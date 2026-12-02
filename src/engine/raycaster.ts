import {
  FOV_FACTOR,
  HITSCAN_CENTER_TOLERANCE,
  type GameState,
  type ProjectedSprite,
  type RayColumn,
  type RaycastResult,
  type RenderConfig,
  type TileType,
} from "./types.js";

const MIN_WALL_DISTANCE = 0.0001;
const MIN_SPRITE_DEPTH = 0.15;
const INFINITE_DELTA = 1e30;
const EPSILON = 1e-9;

function getGridTile(
  grid: readonly (readonly TileType[])[],
  mapX: number,
  mapY: number,
): TileType {
  if (mapY < 0 || mapY >= grid.length) {
    return 1;
  }
  const row = grid[mapY];
  if (row === undefined || mapX < 0 || mapX >= row.length) {
    return 1;
  }
  return row[mapX]!;
}

function castWallRay(
  grid: readonly (readonly TileType[])[],
  posX: number,
  posY: number,
  rayDirX: number,
  rayDirY: number,
  column: number,
): RayColumn {
  let mapX = Math.floor(posX);
  let mapY = Math.floor(posY);

  const deltaDistX =
    rayDirX === 0 ? INFINITE_DELTA : Math.abs(1 / rayDirX);
  const deltaDistY =
    rayDirY === 0 ? INFINITE_DELTA : Math.abs(1 / rayDirY);

  let stepX: number;
  let sideDistX: number;
  if (rayDirX < 0) {
    stepX = -1;
    sideDistX = (posX - mapX) * deltaDistX;
  } else {
    stepX = 1;
    sideDistX = (mapX + 1 - posX) * deltaDistX;
  }

  let stepY: number;
  let sideDistY: number;
  if (rayDirY < 0) {
    stepY = -1;
    sideDistY = (posY - mapY) * deltaDistY;
  } else {
    stepY = 1;
    sideDistY = (mapY + 1 - posY) * deltaDistY;
  }

  const maxGridSpan =
    grid.length + (grid[0] !== undefined ? grid[0].length : 0);
  const maxSteps = maxGridSpan * 2 + 64;

  let side: 0 | 1 = 0;
  let tile: TileType = 1;

  for (let step = 0; step < maxSteps; step++) {
    if (sideDistX < sideDistY) {
      sideDistX += deltaDistX;
      mapX += stepX;
      side = 0;
    } else {
      sideDistY += deltaDistY;
      mapY += stepY;
      side = 1;
    }

    const sampled = getGridTile(grid, mapX, mapY);
    if (sampled === 1 || sampled === 2) {
      tile = sampled;
      break;
    }
  }

  const rawDist =
    side === 0 ? sideDistX - deltaDistX : sideDistY - deltaDistY;
  const distance = Math.max(
    Number.isFinite(rawDist) ? rawDist : MIN_WALL_DISTANCE,
    MIN_WALL_DISTANCE,
  );

  return {
    column,
    distance,
    tile,
    side,
    mapX,
    mapY,
  };
}

interface RawSpriteInput {
  id: string;
  category: "enemy" | "pickup" | "barrel";
  kind: ProjectedSprite["kind"];
  x: number;
  y: number;
  hp?: number;
  maxHp?: number;
  telegraphing?: boolean;
}

const CATEGORY_DRAW_ORDER: Record<ProjectedSprite["category"], number> = {
  pickup: 0,
  barrel: 1,
  enemy: 2,
};

function projectSprite(
  item: RawSpriteInput,
  posX: number,
  posY: number,
  dirX: number,
  dirY: number,
  planeX: number,
  planeY: number,
  invDet: number,
  width: number,
  height: number,
): ProjectedSprite | null {
  const dx = item.x - posX;
  const dy = item.y - posY;

  const transformX = invDet * (dirY * dx - dirX * dy);
  const transformY = invDet * (-planeY * dx + planeX * dy);

  if (transformY <= MIN_SPRITE_DEPTH) {
    return null;
  }

  const screenX = Math.floor((width / 2) * (1 + transformX / transformY));

  const isPickup = item.category === "pickup";
  const isBarrel = item.category === "barrel";
  const spriteHeight = isPickup
    ? Math.max(1, Math.floor((height / transformY) * 0.5))
    : isBarrel
      ? Math.max(1, Math.floor((height / transformY) * 0.65))
      : Math.max(1, Math.floor(height / transformY));
  const spriteWidth = isPickup
    ? Math.max(1, Math.floor((height / transformY) * 0.5))
    : Math.max(
        1,
        Math.floor((height / transformY) * (width / height) * 0.5),
      );

  const rawStartX = screenX - Math.floor(spriteWidth / 2);
  const rawEndX = rawStartX + spriteWidth - 1;
  if (rawEndX < 0 || rawStartX >= width) {
    return null;
  }

  const centerY = isPickup
    ? Math.min(
        height - 1,
        Math.floor(height / 2) +
          Math.max(1, Math.round(height / (4 * transformY))),
      )
    : isBarrel
      ? Math.min(
          height - 1,
          Math.floor(height / 2) +
            Math.max(1, Math.round(height / (5 * transformY))),
        )
      : Math.floor(height / 2);

  const rawStartY = centerY - Math.floor(spriteHeight / 2);
  const rawEndY = rawStartY + spriteHeight - 1;
  if (rawEndY < 0 || rawStartY >= height) {
    return null;
  }

  const projected: ProjectedSprite = {
    id: item.id,
    category: item.category,
    kind: item.kind,
    distance: transformY,
    screenX,
    spriteWidth,
    spriteHeight,
    drawStartX: Math.max(0, rawStartX),
    drawEndX: Math.min(width - 1, rawEndX),
    drawStartY: Math.max(0, rawStartY),
    drawEndY: Math.min(height - 1, rawEndY),
    ...(item.hp !== undefined ? { hp: item.hp } : {}),
    ...(item.maxHp !== undefined ? { maxHp: item.maxHp } : {}),
    ...(item.telegraphing === true ? { telegraphing: true } : {}),
  };

  return projected;
}

/**
 * Casts one DDA wall ray per column and projects visible enemies, pickups,
 * and active barrels into camera space for an arbitrary `(width, height)`
 * pixel/character grid, sorted far-to-near against a perpendicular zBuffer.
 */
export function castScene(
  state: GameState,
  width: number,
  height: number,
): RaycastResult {
  const safeWidth = Math.max(0, Math.floor(width));
  const safeHeight = Math.max(0, Math.floor(height));
  const { x: posX, y: posY, angle } = state.player;

  const dirX = Math.cos(angle);
  const dirY = Math.sin(angle);
  const planeX = -dirY * FOV_FACTOR;
  const planeY = dirX * FOV_FACTOR;

  const columns: RayColumn[] = [];
  const zBuffer: number[] = [];

  for (let col = 0; col < safeWidth; col++) {
    const cameraX = (2 * (col + 0.5)) / safeWidth - 1;
    const rayDirX = dirX + planeX * cameraX;
    const rayDirY = dirY + planeY * cameraX;
    const rayCol = castWallRay(state.grid, posX, posY, rayDirX, rayDirY, col);
    columns.push(rayCol);
    zBuffer.push(rayCol.distance);
  }

  const det = planeX * dirY - dirX * planeY;
  const sprites: ProjectedSprite[] = [];

  if (Math.abs(det) > EPSILON && safeWidth > 0 && safeHeight > 0) {
    const invDet = 1.0 / det;
    const rawSprites: RawSpriteInput[] = [];

    for (const enemy of state.enemies) {
      if (enemy.alive) {
        rawSprites.push({
          id: enemy.id,
          category: "enemy",
          kind: enemy.kind,
          x: enemy.x,
          y: enemy.y,
          hp: enemy.hp,
          maxHp: enemy.maxHp,
          ...(enemy.telegraphing === true ? { telegraphing: true } : {}),
        });
      }
    }

    for (const pickup of state.pickups) {
      if (!pickup.collected) {
        rawSprites.push({
          id: pickup.id,
          category: "pickup",
          kind: pickup.kind,
          x: pickup.x,
          y: pickup.y,
        });
      }
    }

    for (const barrel of state.barrels) {
      if (barrel.alive) {
        rawSprites.push({
          id: barrel.id,
          category: "barrel",
          kind: "barrel",
          x: barrel.x,
          y: barrel.y,
        });
      }
    }

    for (const item of rawSprites) {
      const projected = projectSprite(
        item,
        posX,
        posY,
        dirX,
        dirY,
        planeX,
        planeY,
        invDet,
        safeWidth,
        safeHeight,
      );
      if (projected !== null) {
        sprites.push(projected);
      }
    }

    sprites.sort((a, b) => {
      const diff = b.distance - a.distance;
      if (Math.abs(diff) > EPSILON) {
        return diff;
      }
      // Draw pickups beneath barrels beneath enemies when sharing the same depth.
      return CATEGORY_DRAW_ORDER[a.category] - CATEGORY_DRAW_ORDER[b.category];
    });
  }

  return {
    width: safeWidth,
    height: safeHeight,
    columns,
    zBuffer,
    sprites,
  };
}

/**
 * Casts one DDA wall ray per viewport column and projects visible enemies,
 * pickups, and active barrels into camera space, sorted far-to-near against
 * a perpendicular zBuffer.
 */
export function castRaysAndSprites(
  state: GameState,
  config?: RenderConfig,
): RaycastResult {
  const cfg = config ?? state.config;
  return castScene(state, cfg.width, cfg.height);
}

/**
 * Checks whether the straight-line segment between (x1, y1) and (x2, y2) is
 * free of solid wall (1) or exit door (2) tiles using exact 2D grid DDA.
 */
export function hasLineOfSight(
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
      // Prevent seeing through two diagonally touching walls at a corner pinch.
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

/**
 * Finds the nearest living enemy or active barrel sprite overlapping the
 * symmetric center hitscan cone (`[leftCenter - coneTolerance, rightCenter + coneTolerance]`)
 * with at least one column closer than the wall zBuffer.
 */
export function findHitscanTarget(
  state: GameState,
  raycast?: RaycastResult,
  coneTolerance: number = HITSCAN_CENTER_TOLERANCE,
): ProjectedSprite | null {
  const rc = raycast ?? castRaysAndSprites(state);
  if (rc.width <= 0) {
    return null;
  }

  const leftCenter = Math.floor((rc.width - 1) / 2);
  const rightCenter = Math.floor(rc.width / 2);
  const safeTolerance = Math.max(0, Math.floor(coneTolerance));
  const coneMin = Math.max(0, leftCenter - safeTolerance);
  const coneMax = Math.min(rc.width - 1, rightCenter + safeTolerance);
  const centerExact = (rc.width - 1) / 2;

  let best: ProjectedSprite | null = null;

  for (const sprite of rc.sprites) {
    if (sprite.category === "enemy") {
      const enemyRecord = state.enemies.find((e) => e.id === sprite.id);
      if (enemyRecord !== undefined && !enemyRecord.alive) {
        continue;
      }
    } else if (sprite.category === "barrel") {
      const barrelRecord = state.barrels.find((b) => b.id === sprite.id);
      if (barrelRecord !== undefined && !barrelRecord.alive) {
        continue;
      }
    } else {
      continue;
    }

    const overlapStart = Math.max(coneMin, sprite.drawStartX);
    const overlapEnd = Math.min(coneMax, sprite.drawEndX);
    if (overlapStart > overlapEnd) {
      continue;
    }

    let hasUnoccludedColumn = false;
    for (let col = overlapStart; col <= overlapEnd; col++) {
      const wallDist = rc.zBuffer[col];
      if (wallDist !== undefined && sprite.distance < wallDist) {
        hasUnoccludedColumn = true;
        break;
      }
    }

    if (!hasUnoccludedColumn) {
      continue;
    }

    if (
      best === null ||
      sprite.distance < best.distance - EPSILON ||
      (Math.abs(sprite.distance - best.distance) <= EPSILON &&
        Math.abs(sprite.screenX - centerExact) <
          Math.abs(best.screenX - centerExact))
    ) {
      best = sprite;
    }
  }

  return best;
}
