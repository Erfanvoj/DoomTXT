import { LEVEL_COUNT, cloneGrid, getLevel } from "./maps.js";
import { findHitscanTarget, hasLineOfSight } from "./raycaster.js";
import {
  COLLISION_RADIUS,
  DEFAULT_RENDER_CONFIG,
  HITSCAN_CENTER_TOLERANCE,
  MOVE_STEP,
  TURN_STEP,
  VIEWPORT_PRESETS,
  normalizeTheme,
  type BarrelState,
  type EnemyKind,
  type EnemyState,
  type GameAction,
  type GameState,
  type PickupState,
  type RenderConfig,
  type RngFn,
  type TileType,
  type WidthPreset,
} from "./types.js";

const INITIAL_PLAYER_HP = 100;
const INITIAL_PLAYER_AMMO = 16;
const INITIAL_PLAYER_ARMOR = 0;
const INITIAL_PLAYER_MAX_ARMOR = 50;
const INITIAL_PLAYER_SHELLS = 0;

const FLOOR_CLEAR_HEAL = 15;
const FLOOR_CLEAR_AMMO = 4;
const BARON_KILL_HEAL = 15;
const BARON_KILL_AMMO = 4;

const SHOTGUN_CONE_TOLERANCE = 4;
const SHOTGUN_DAMAGE_MULTIPLIER = 1.6;
const BARREL_BLAST_RADIUS = 2.2;
const BARREL_BLAST_DAMAGE = 45;

const ENEMY_MAX_HP: Record<EnemyKind, number> = {
  imp: 35,
  demon: 65,
  baron: 110,
};

const ENEMY_COMBAT_STATS: Record<
  EnemyKind,
  { range: number; minDmg: number; maxDmg: number }
> = {
  imp: { range: 3.0, minDmg: 7, maxDmg: 10 },
  demon: { range: 1.5, minDmg: 12, maxDmg: 16 },
  baron: { range: 2.8, minDmg: 15, maxDmg: 20 },
};

const PICKUP_RADIUS = 0.65;
const ENEMY_SEPARATION_RADIUS = 0.35;
const BARREL_SEPARATION_RADIUS = 0.35;
const ENEMY_PAIR_SEPARATION = 0.4;
const ENEMY_WAKE_FOV = Math.PI / 2.8;
const ENEMY_PROXIMITY_WAKE_DIST = 3.0;
const FORWARD_COMBAT_FOV = Math.PI / 3;
const BEHIND_ANGLE_THRESHOLD = (3 * Math.PI) / 4;
const ALERTED_CHASE_RANGE = 6.0;
const ENEMY_STEP = 0.4;
const ENEMY_STOP_DIST = 0.75;

const EPSILON = 1e-9;
const TWO_PI = Math.PI * 2;

function normalizeAngle(angle: number): number {
  const wrapped = ((angle % TWO_PI) + TWO_PI) % TWO_PI;
  return wrapped >= TWO_PI ? 0 : wrapped;
}

function normalizeSignedAngle(angle: number): number {
  let wrapped = ((((angle + Math.PI) % TWO_PI) + TWO_PI) % TWO_PI) - Math.PI;
  if (wrapped <= -Math.PI) {
    wrapped += TWO_PI;
  }
  return wrapped;
}

function safeRng(rng: RngFn): number {
  const value = rng();
  if (!Number.isFinite(value)) {
    return 0;
  }
  return Math.max(0, Math.min(0.999999999, value));
}

function resolveConfig(config?: Partial<RenderConfig>): RenderConfig {
  const candidateWidth = config?.width;
  const width: WidthPreset =
    candidateWidth !== undefined &&
    Object.prototype.hasOwnProperty.call(VIEWPORT_PRESETS, candidateWidth)
      ? candidateWidth
      : DEFAULT_RENDER_CONFIG.width;
  const preset = VIEWPORT_PRESETS[width];
  const theme =
    config?.theme !== undefined
      ? normalizeTheme(config.theme)
      : DEFAULT_RENDER_CONFIG.theme;

  return {
    width: preset.width,
    height: preset.height,
    theme,
  };
}

function formatEnemyLabel(kind: EnemyKind): string {
  switch (kind) {
    case "baron":
      return "Baron";
    case "demon":
      return "Demon";
    case "imp":
      return "Imp";
  }
}

function signedAngleToTarget(
  player: { x: number; y: number; angle: number },
  targetX: number,
  targetY: number,
): number {
  const dx = targetX - player.x;
  const dy = targetY - player.y;
  if (Math.hypot(dx, dy) <= EPSILON) {
    return 0;
  }
  return normalizeSignedAngle(Math.atan2(dy, dx) - player.angle);
}

function isInForwardFov(
  player: { x: number; y: number; angle: number },
  targetX: number,
  targetY: number,
  halfFovRad: number,
): boolean {
  return (
    Math.abs(signedAngleToTarget(player, targetX, targetY)) <=
    halfFovRad + EPSILON
  );
}

function getRelativeDirection(
  player: { x: number; y: number; angle: number },
  targetX: number,
  targetY: number,
): "Left" | "Right" | "Behind" {
  const diff = signedAngleToTarget(player, targetX, targetY);
  if (Math.abs(diff) >= BEHIND_ANGLE_THRESHOLD - EPSILON) {
    return "Behind";
  }
  return diff > 0 ? "Right" : "Left";
}

interface CarryProgress {
  hp: number;
  maxHp: number;
  ammo: number;
  armor: number;
  maxArmor: number;
  shells: number;
  totalKills: number;
  turn: number;
  lastAction: GameAction | null;
}

function buildLevelState(
  levelIndex: number,
  config: RenderConfig,
  rng: RngFn,
  carry?: CarryProgress,
): GameState {
  const safeIndex = Number.isFinite(levelIndex)
    ? Math.max(0, Math.min(LEVEL_COUNT - 1, Math.trunc(levelIndex)))
    : 0;
  const level = getLevel(safeIndex, rng);

  const enemies: EnemyState[] = level.enemies.map((spawn) => {
    const maxHp = ENEMY_MAX_HP[spawn.kind];
    return {
      id: spawn.id,
      kind: spawn.kind,
      x: spawn.x,
      y: spawn.y,
      hp: maxHp,
      maxHp,
      alive: true,
      alerted: false,
      telegraphing: false,
      cooldown: 0,
    };
  });

  const pickups: PickupState[] = level.pickups.map((spawn) => ({
    id: spawn.id,
    kind: spawn.kind,
    x: spawn.x,
    y: spawn.y,
    amount: spawn.amount,
    collected: false,
  }));

  const barrels: BarrelState[] = (level.barrels ?? []).map((spawn) => ({
    id: spawn.id,
    x: spawn.x,
    y: spawn.y,
    alive: true,
  }));

  const enteredMsg = `Entered Level ${safeIndex + 1}: ${level.name}.`;

  return {
    levelIndex: safeIndex,
    levelName: level.name,
    grid: cloneGrid(level.grid),
    player: {
      x: level.playerSpawn.x,
      y: level.playerSpawn.y,
      angle: normalizeAngle(level.playerSpawn.angle),
      hp: carry ? carry.hp : INITIAL_PLAYER_HP,
      maxHp: carry ? carry.maxHp : INITIAL_PLAYER_HP,
      ammo: carry ? carry.ammo : INITIAL_PLAYER_AMMO,
      armor: carry ? carry.armor : INITIAL_PLAYER_ARMOR,
      maxArmor: carry ? carry.maxArmor : INITIAL_PLAYER_MAX_ARMOR,
      shells: carry ? carry.shells : INITIAL_PLAYER_SHELLS,
    },
    enemies,
    pickups,
    barrels,
    status: "playing",
    turn: carry ? carry.turn : 0,
    lastAction: carry ? carry.lastAction : null,
    muzzleFlash: false,
    showMap: false,
    log: carry
      ? `Cleared! +${FLOOR_CLEAR_HEAL} HP +${FLOOR_CLEAR_AMMO} Ammo. ${enteredMsg}`
      : enteredMsg,
    totalKills: carry ? carry.totalKills : 0,
    config: { ...config },
  };
}

/**
 * Creates a fresh GameState for the requested level, render configuration, and RNG.
 */
export function createInitialState(
  config?: Partial<RenderConfig>,
  levelIndex = 0,
  rng: RngFn = Math.random,
): GameState {
  return buildLevelState(levelIndex, resolveConfig(config), rng);
}

function cloneState(state: GameState): GameState {
  return {
    ...state,
    grid: cloneGrid(state.grid),
    player: { ...state.player },
    enemies: state.enemies.map((enemy) => ({ ...enemy })),
    pickups: state.pickups.map((pickup) => ({ ...pickup })),
    barrels: state.barrels.map((barrel) => ({ ...barrel })),
    config: { ...state.config },
  };
}

interface PositionCheck {
  blocked: boolean;
  hitLockedExit: boolean;
  enteredExit: boolean;
}

function checkPosition(
  grid: readonly (readonly TileType[])[],
  x: number,
  y: number,
  exitUnlocked: boolean,
): PositionCheck {
  const rows = grid.length;
  const cols = rows > 0 ? grid[0]!.length : 0;
  if (rows === 0 || cols === 0) {
    return { blocked: true, hitLockedExit: false, enteredExit: false };
  }

  const minCol = Math.floor(x - COLLISION_RADIUS + EPSILON);
  const maxCol = Math.floor(x + COLLISION_RADIUS - EPSILON);
  const minRow = Math.floor(y - COLLISION_RADIUS + EPSILON);
  const maxRow = Math.floor(y + COLLISION_RADIUS - EPSILON);

  let hitWall = false;
  let hitLockedExit = false;
  let touchedExit = false;

  for (let row = minRow; row <= maxRow; row++) {
    for (let col = minCol; col <= maxCol; col++) {
      if (row < 0 || row >= rows || col < 0 || col >= cols) {
        hitWall = true;
        continue;
      }
      const tile = grid[row]![col]!;
      if (tile === 1) {
        hitWall = true;
      } else if (tile === 2) {
        if (exitUnlocked) {
          touchedExit = true;
        } else {
          hitLockedExit = true;
        }
      }
    }
  }

  if (hitWall || hitLockedExit) {
    return {
      blocked: true,
      hitLockedExit: !hitWall && hitLockedExit,
      enteredExit: false,
    };
  }

  const centerCol = Math.floor(x);
  const centerRow = Math.floor(y);
  const centerTile = grid[centerRow]?.[centerCol];

  return {
    blocked: false,
    hitLockedExit: false,
    enteredExit: exitUnlocked && (centerTile === 2 || touchedExit),
  };
}

function findBlockingEntity<T extends { x: number; y: number; alive: boolean }>(
  entities: readonly T[],
  curX: number,
  curY: number,
  nextX: number,
  nextY: number,
  radius: number,
): T | null {
  for (const entity of entities) {
    if (!entity.alive) {
      continue;
    }
    const oldDist = Math.hypot(curX - entity.x, curY - entity.y);
    const newDist = Math.hypot(nextX - entity.x, nextY - entity.y);
    if (newDist < radius && newDist < oldDist) {
      return entity;
    }
  }
  return null;
}

function overlapsOtherLivingEnemy(
  enemies: readonly EnemyState[],
  self: EnemyState,
  nextX: number,
  nextY: number,
): boolean {
  for (const other of enemies) {
    if (other.id === self.id || !other.alive) {
      continue;
    }
    const oldDist = Math.hypot(self.x - other.x, self.y - other.y);
    const newDist = Math.hypot(nextX - other.x, nextY - other.y);
    if (newDist < ENEMY_PAIR_SEPARATION && newDist < oldDist) {
      return true;
    }
  }
  return false;
}

function collectPickups(state: GameState): string | null {
  const messages: string[] = [];

  for (const pickup of state.pickups) {
    if (pickup.collected) {
      continue;
    }
    const dist = Math.hypot(
      state.player.x - pickup.x,
      state.player.y - pickup.y,
    );
    const sameTile =
      Math.floor(state.player.x) === Math.floor(pickup.x) &&
      Math.floor(state.player.y) === Math.floor(pickup.y);

    if (dist > PICKUP_RADIUS && !sameTile) {
      continue;
    }

    if (pickup.kind === "medkit") {
      if (state.player.hp >= state.player.maxHp) {
        messages.push("HP full (medkit left).");
        continue;
      }
      const healed = Math.min(
        pickup.amount,
        state.player.maxHp - state.player.hp,
      );
      state.player.hp += healed;
      pickup.collected = true;
      messages.push(`+${healed} HP (Medkit)`);
    } else if (pickup.kind === "armor") {
      if (state.player.armor >= state.player.maxArmor) {
        messages.push("Armor full (armor left).");
        continue;
      }
      const gained = Math.min(
        pickup.amount,
        state.player.maxArmor - state.player.armor,
      );
      state.player.armor += gained;
      pickup.collected = true;
      messages.push(`+${gained} Armor`);
    } else if (pickup.kind === "shotgun") {
      state.player.shells += pickup.amount;
      pickup.collected = true;
      messages.push(`+${pickup.amount} Shotgun Shells`);
    } else {
      state.player.ammo += pickup.amount;
      pickup.collected = true;
      messages.push(`+${pickup.amount} Ammo`);
    }
  }

  return messages.length > 0 ? messages.join(" ") : null;
}

interface ActionStepOutcome {
  state: GameState;
  log: string;
  significant: boolean;
  skipEnemyAi: boolean;
}

function buildSlideCandidates(
  x: number,
  y: number,
  dx: number,
  dy: number,
): Array<readonly [number, number]> {
  const candidates: Array<readonly [number, number]> = [[x + dx, y + dy]];
  if (Math.abs(dx) > EPSILON) {
    candidates.push([x + dx, y]);
  }
  if (Math.abs(dy) > EPSILON) {
    candidates.push([x, y + dy]);
  }
  return candidates;
}

function formatLockedExitLog(enemies: readonly EnemyState[]): string {
  const remaining = enemies.filter((enemy) => enemy.alive).length;
  const noun = remaining === 1 ? "enemy" : "enemies";
  return `Exit locked! Defeat ${remaining} ${noun}.`;
}

function applyMovement(
  state: GameState,
  dx: number,
  dy: number,
  rng: RngFn,
): ActionStepOutcome {
  const exitUnlocked = state.enemies.every((enemy) => !enemy.alive);
  const curX = state.player.x;
  const curY = state.player.y;

  const candidates = buildSlideCandidates(curX, curY, dx, dy);

  let moved = false;
  let enteredExit = false;
  let bumpedLockedExit = false;
  let bumpedEnemy: EnemyState | null = null;
  let bumpedBarrel: BarrelState | null = null;

  for (const [cx, cy] of candidates) {
    const check = checkPosition(state.grid, cx, cy, exitUnlocked);
    if (check.hitLockedExit) {
      bumpedLockedExit = true;
    }
    if (check.blocked) {
      continue;
    }
    const enemy = findBlockingEntity(
      state.enemies,
      curX,
      curY,
      cx,
      cy,
      ENEMY_SEPARATION_RADIUS,
    );
    if (enemy !== null) {
      bumpedEnemy = enemy;
      continue;
    }
    const barrel = findBlockingEntity(
      state.barrels,
      curX,
      curY,
      cx,
      cy,
      BARREL_SEPARATION_RADIUS,
    );
    if (barrel !== null) {
      bumpedBarrel = barrel;
      continue;
    }
    state.player.x = cx;
    state.player.y = cy;
    moved = true;
    enteredExit = check.enteredExit;
    break;
  }

  if (!moved) {
    if (bumpedLockedExit) {
      return {
        state,
        log: formatLockedExitLog(state.enemies),
        significant: true,
        skipEnemyAi: false,
      };
    }
    if (bumpedEnemy !== null) {
      return {
        state,
        log: `Blocked by ${formatEnemyLabel(bumpedEnemy.kind)}.`,
        significant: true,
        skipEnemyAi: false,
      };
    }
    if (bumpedBarrel !== null) {
      return {
        state,
        log: "Blocked by barrel.",
        significant: true,
        skipEnemyAi: false,
      };
    }
    return {
      state,
      log: "Blocked by wall.",
      significant: true,
      skipEnemyAi: false,
    };
  }

  if (enteredExit) {
    const nextLevelIndex = state.levelIndex + 1;
    if (nextLevelIndex < LEVEL_COUNT) {
      const nextHp = Math.min(
        state.player.maxHp,
        state.player.hp + FLOOR_CLEAR_HEAL,
      );
      const nextAmmo = state.player.ammo + FLOOR_CLEAR_AMMO;
      const advanced = buildLevelState(nextLevelIndex, state.config, rng, {
        hp: nextHp,
        maxHp: state.player.maxHp,
        ammo: nextAmmo,
        armor: state.player.armor,
        maxArmor: state.player.maxArmor,
        shells: state.player.shells,
        totalKills: state.totalKills,
        turn: state.turn,
        lastAction: state.lastAction,
      });
      return {
        state: advanced,
        log: advanced.log,
        significant: true,
        skipEnemyAi: true,
      };
    }

    state.status = "victory";
    state.muzzleFlash = false;
    state.log = `VICTORY! All ${LEVEL_COUNT} levels cleared!`;
    return {
      state,
      log: state.log,
      significant: true,
      skipEnemyAi: true,
    };
  }

  const pickupMsg = collectPickups(state);
  if (pickupMsg !== null) {
    return {
      state,
      log: pickupMsg,
      significant: true,
      skipEnemyAi: false,
    };
  }

  if (bumpedLockedExit) {
    return {
      state,
      log: formatLockedExitLog(state.enemies),
      significant: true,
      skipEnemyAi: false,
    };
  }

  return {
    state,
    log: `Moved to (${state.player.x.toFixed(1)}, ${state.player.y.toFixed(1)}).`,
    significant: false,
    skipEnemyAi: false,
  };
}

function awardEnemyKill(state: GameState, enemy: EnemyState): void {
  enemy.alive = false;
  enemy.telegraphing = false;
  state.totalKills += 1;
  if (enemy.kind === "baron") {
    state.player.hp = Math.min(
      state.player.maxHp,
      state.player.hp + BARON_KILL_HEAL,
    );
    state.player.ammo += BARON_KILL_AMMO;
  }
}

function detonateBarrelChain(
  state: GameState,
  initialBarrel: BarrelState,
): number {
  initialBarrel.alive = false;
  const queue: BarrelState[] = [initialBarrel];
  const affectedEnemyIds = new Set<string>();

  while (queue.length > 0) {
    const current = queue.shift()!;

    for (const enemy of state.enemies) {
      if (!enemy.alive) {
        continue;
      }
      const dist = Math.hypot(enemy.x - current.x, enemy.y - current.y);
      if (dist <= BARREL_BLAST_RADIUS + EPSILON) {
        affectedEnemyIds.add(enemy.id);
        enemy.hp = Math.max(0, enemy.hp - BARREL_BLAST_DAMAGE);
        enemy.alerted = true;
        if (enemy.hp === 0) {
          awardEnemyKill(state, enemy);
        }
      }
    }

    for (const other of state.barrels) {
      if (!other.alive) {
        continue;
      }
      const bDist = Math.hypot(other.x - current.x, other.y - current.y);
      if (bDist <= BARREL_BLAST_RADIUS + EPSILON) {
        other.alive = false;
        queue.push(other);
      }
    }
  }

  return affectedEnemyIds.size;
}

function applyShoot(state: GameState, rng: RngFn): ActionStepOutcome {
  const usingShotgun = state.player.shells > 0;
  if (!usingShotgun && state.player.ammo <= 0) {
    state.muzzleFlash = false;
    return {
      state,
      log: "Click! Out of ammo.",
      significant: true,
      skipEnemyAi: false,
    };
  }

  if (usingShotgun) {
    state.player.shells -= 1;
  } else {
    state.player.ammo -= 1;
  }
  state.muzzleFlash = true;

  const coneTolerance = usingShotgun
    ? SHOTGUN_CONE_TOLERANCE
    : HITSCAN_CENTER_TOLERANCE;
  const target = findHitscanTarget(state, undefined, coneTolerance);
  if (target === null) {
    return {
      state,
      log: "BANG! Missed.",
      significant: true,
      skipEnemyAi: false,
    };
  }

  if (target.category === "barrel") {
    const barrel = state.barrels.find((b) => b.id === target.id && b.alive);
    if (barrel === undefined) {
      return {
        state,
        log: "BANG! Missed.",
        significant: true,
        skipEnemyAi: false,
      };
    }

    const hitCount = detonateBarrelChain(state, barrel);
    const barrelLog =
      hitCount > 0
        ? `BOOM! Barrel hit ${hitCount} ${hitCount === 1 ? "enemy" : "enemies"}!`
        : "BOOM! Barrel exploded.";
    return {
      state,
      log: barrelLog,
      significant: true,
      skipEnemyAi: false,
    };
  }

  const enemy = state.enemies.find((e) => e.id === target.id && e.alive);
  if (enemy === undefined) {
    return {
      state,
      log: "BANG! Missed.",
      significant: true,
      skipEnemyAi: false,
    };
  }

  const baseDamage = Math.round(65 - target.distance * 7);
  const variance = Math.floor(safeRng(rng) * 5);
  const pistolDamage = Math.max(15, baseDamage + variance);
  const damage = usingShotgun
    ? Math.round(pistolDamage * SHOTGUN_DAMAGE_MULTIPLIER)
    : pistolDamage;

  enemy.hp = Math.max(0, enemy.hp - damage);
  enemy.alerted = true;
  const label = formatEnemyLabel(enemy.kind);

  if (enemy.hp === 0) {
    awardEnemyKill(state, enemy);
    const killLog =
      enemy.kind === "baron"
        ? `BANG! Baron down! +${BARON_KILL_HEAL} HP +${BARON_KILL_AMMO} Ammo`
        : `BANG! ${label} down!`;
    return {
      state,
      log: killLog,
      significant: true,
      skipEnemyAi: false,
    };
  }

  return {
    state,
    log: `Hit ${label} (-${damage} HP).`,
    significant: true,
    skipEnemyAi: false,
  };
}

function moveEnemyTowardPlayer(
  state: GameState,
  enemy: EnemyState,
  dx: number,
  dy: number,
  dist: number,
): void {
  const maxMove = Math.min(ENEMY_STEP, Math.max(0, dist - ENEMY_STOP_DIST));
  if (maxMove <= EPSILON || dist <= EPSILON) {
    return;
  }

  const stepX = (dx / dist) * maxMove;
  const stepY = (dy / dist) * maxMove;
  const candidates = buildSlideCandidates(enemy.x, enemy.y, stepX, stepY);

  for (const [cx, cy] of candidates) {
    const check = checkPosition(state.grid, cx, cy, false);
    if (check.blocked) {
      continue;
    }
    const newPlayerDist = Math.hypot(
      state.player.x - cx,
      state.player.y - cy,
    );
    if (newPlayerDist < ENEMY_STOP_DIST - EPSILON && newPlayerDist < dist) {
      continue;
    }
    if (overlapsOtherLivingEnemy(state.enemies, enemy, cx, cy)) {
      continue;
    }
    const blockingBarrel = findBlockingEntity(
      state.barrels,
      enemy.x,
      enemy.y,
      cx,
      cy,
      BARREL_SEPARATION_RADIUS,
    );
    if (blockingBarrel !== null) {
      continue;
    }
    enemy.x = cx;
    enemy.y = cy;
    break;
  }
}

function runEnemyAi(
  state: GameState,
  action: GameAction,
  rng: RngFn,
): string | null {
  if (state.status !== "playing") {
    return null;
  }

  const aiLogs: string[] = [];
  const playerTurned = action === "turn_left" || action === "turn_right";

  for (const enemy of state.enemies) {
    if (!enemy.alive) {
      continue;
    }

    const dx = state.player.x - enemy.x;
    const dy = state.player.y - enemy.y;
    const dist = Math.hypot(dx, dy);
    const los = hasLineOfSight(
      state.grid,
      enemy.x,
      enemy.y,
      state.player.x,
      state.player.y,
    );
    const stats = ENEMY_COMBAT_STATS[enemy.kind];
    const label = formatEnemyLabel(enemy.kind);

    if (!enemy.alerted) {
      const inWakeFov = isInForwardFov(
        state.player,
        enemy.x,
        enemy.y,
        ENEMY_WAKE_FOV,
      );
      if (!los || (!inWakeFov && dist > ENEMY_PROXIMITY_WAKE_DIST + EPSILON)) {
        continue;
      }

      enemy.alerted = true;
      enemy.telegraphing = false;
      aiLogs.push(`${label} spotted you!`);
      if (dist > stats.range && dist > ENEMY_STOP_DIST) {
        moveEnemyTowardPlayer(state, enemy, dx, dy, dist);
      }
      continue;
    }

    if (los && dist <= stats.range + EPSILON) {
      const cooldown = enemy.cooldown ?? 0;
      if (cooldown > 0) {
        enemy.cooldown = cooldown - 1;
        enemy.telegraphing = false;
        continue;
      }

      const insideFov = isInForwardFov(
        state.player,
        enemy.x,
        enemy.y,
        FORWARD_COMBAT_FOV,
      );

      if (!enemy.telegraphing) {
        enemy.telegraphing = true;
        if (insideFov) {
          aiLogs.push(`⚠ ${label} aims!`);
        } else {
          const dir = getRelativeDirection(state.player, enemy.x, enemy.y);
          aiLogs.push(`⚠ ${label} aims from your ${dir}!`);
        }
        continue;
      }

      if (playerTurned && !insideFov) {
        const dir = getRelativeDirection(state.player, enemy.x, enemy.y);
        aiLogs.push(`⚠ ${label} tracks you on your ${dir}!`);
        continue;
      }

      const rawDamage =
        stats.minDmg +
        Math.floor(safeRng(rng) * (stats.maxDmg - stats.minDmg + 1));
      const absorbed = Math.min(state.player.armor, Math.floor(rawDamage / 2));
      const hpDamage = rawDamage - absorbed;

      state.player.armor = Math.max(0, state.player.armor - absorbed);
      state.player.hp = Math.max(0, state.player.hp - hpDamage);
      enemy.telegraphing = false;
      enemy.cooldown = 1;
      aiLogs.push(`${label} hits (-${hpDamage} HP)!`);

      if (state.player.hp <= 0) {
        state.player.hp = 0;
        state.status = "gameover";
        state.muzzleFlash = false;
        state.log = "YOU DIED! Game Over.";
        return null;
      }
      continue;
    }

    enemy.telegraphing = false;
    if ((enemy.cooldown ?? 0) > 0) {
      enemy.cooldown = (enemy.cooldown ?? 0) - 1;
    }

    if ((los || dist <= ALERTED_CHASE_RANGE) && dist > ENEMY_STOP_DIST) {
      moveEnemyTowardPlayer(state, enemy, dx, dy, dist);
    }
  }

  return aiLogs.length > 0 ? aiLogs.join(" ") : null;
}

/**
 * Pure turn-based simulation reducer. Never mutates the input state.
 */
export function stepGame(
  state: GameState,
  action: GameAction,
  rng: RngFn = Math.random,
): GameState {
  if (action === "restart") {
    return createInitialState(state.config, 0, rng);
  }

  if (state.status !== "playing") {
    return state.muzzleFlash
      ? { ...cloneState(state), muzzleFlash: false }
      : state;
  }

  if (action === "toggle_map") {
    const toggled = cloneState(state);
    toggled.showMap = !state.showMap;
    toggled.lastAction = "toggle_map";
    toggled.muzzleFlash = false;
    toggled.log = toggled.showMap ? "Minimap ON." : "Minimap OFF.";
    return toggled;
  }

  const next = cloneState(state);
  next.turn += 1;
  next.lastAction = action;
  next.muzzleFlash = false;

  const cos = Math.cos(next.player.angle);
  const sin = Math.sin(next.player.angle);

  let outcome: ActionStepOutcome;

  switch (action) {
    case "forward":
      outcome = applyMovement(next, cos * MOVE_STEP, sin * MOVE_STEP, rng);
      break;
    case "back":
      outcome = applyMovement(next, -cos * MOVE_STEP, -sin * MOVE_STEP, rng);
      break;
    case "strafe_right":
      outcome = applyMovement(next, -sin * MOVE_STEP, cos * MOVE_STEP, rng);
      break;
    case "strafe_left":
      outcome = applyMovement(next, sin * MOVE_STEP, -cos * MOVE_STEP, rng);
      break;
    case "turn_left":
      next.player.angle = normalizeAngle(next.player.angle - TURN_STEP);
      outcome = {
        state: next,
        log: "Turned left.",
        significant: false,
        skipEnemyAi: false,
      };
      break;
    case "turn_right":
      next.player.angle = normalizeAngle(next.player.angle + TURN_STEP);
      outcome = {
        state: next,
        log: "Turned right.",
        significant: false,
        skipEnemyAi: false,
      };
      break;
    case "shoot":
      outcome = applyShoot(next, rng);
      break;
    case "wait":
      outcome = {
        state: next,
        log: "Waited 1 turn.",
        significant: false,
        skipEnemyAi: false,
      };
      break;
  }

  const updated = outcome.state;
  if (outcome.skipEnemyAi || updated.status !== "playing") {
    return updated;
  }

  const enemyLog = runEnemyAi(updated, action, rng);
  if (updated.status !== "playing") {
    return updated;
  }

  if (enemyLog !== null) {
    updated.log = outcome.significant
      ? `${outcome.log} ${enemyLog}`
      : enemyLog;
  } else {
    updated.log = outcome.log;
  }

  return updated;
}
