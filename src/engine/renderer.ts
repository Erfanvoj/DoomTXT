import { castScene } from "./raycaster.js";
import {
  normalizeTheme,
  type EnemyKind,
  type GameState,
  type PickupKind,
  type ProjectedSprite,
  type RayColumn,
  type RaycastResult,
  type SpriteKind,
} from "./types.js";

/**
 * Unicode Braille dot bitmasks indexed by `[dy][dx]` where `dy` in 0..3 and `dx` in 0..1.
 */
const BRAILLE_DOTS: readonly [number, number][] = [
  [0x01, 0x08],
  [0x02, 0x10],
  [0x04, 0x20],
  [0x40, 0x80],
];

const IMP_MASK: readonly string[] = [
  "..1...1..",
  ".1111111.",
  ".1212121.",
  "..11111..",
  "111222111",
  "1.12221.1",
  "..12121..",
  "..11111..",
  "..1...1..",
  ".11...11.",
];

const DEMON_MASK: readonly string[] = [
  "11.......11",
  ".111111111.",
  ".121121121.",
  ".111222111.",
  "11122222111",
  "1.1212121.1",
  "1.1222221.1",
  "..1111111..",
  "..11...11..",
  ".111...111.",
];

const BARON_MASK: readonly string[] = [
  "11.......11",
  "1.1.....1.1",
  ".111111111.",
  ".121111121.",
  "..1122211..",
  "11112221111",
  "11.12121.11",
  "1..12221..1",
  "...11111...",
  "..112.211..",
  "..11...11..",
  ".111...111.",
];

const SMALL_ENEMY_MASK: readonly string[] = [
  "1.1",
  "111",
  ".1.",
  "1.1",
];

const MEDKIT_MASK: readonly string[] = [
  "11111",
  "12121",
  "11111",
  "12121",
  "11111",
];

const AMMO_MASK: readonly string[] = [
  "11.11",
  "11.11",
  "11.11",
  "11111",
];

const ARMOR_MASK: readonly string[] = [
  "11111",
  "12221",
  "12121",
  ".111.",
  "..1..",
];

const SHOTGUN_MASK: readonly string[] = [
  "..111",
  ".111.",
  "112..",
  "11...",
  "1....",
];

const BARREL_MASK: readonly string[] = [
  ".11111.",
  "1222221",
  "1111111",
  "1221221",
  "1211121",
  "1111111",
  "1222221",
  ".11111.",
];

const SMALL_BARREL_MASK: readonly string[] = [
  "111",
  "121",
  "121",
  "111",
];

interface BrailleEnemySpec {
  readonly mask: readonly string[];
  readonly minW: number;
  readonly widthScale: number;
  readonly heightScale: number;
}

const BRAILLE_ENEMY_SPECS: Record<EnemyKind, BrailleEnemySpec> = {
  imp: { mask: IMP_MASK, minW: 3, widthScale: 0.95, heightScale: 1.0 },
  demon: { mask: DEMON_MASK, minW: 4, widthScale: 1.2, heightScale: 1.0 },
  baron: { mask: BARON_MASK, minW: 5, widthScale: 1.35, heightScale: 1.15 },
};

const BRAILLE_PICKUP_MASKS: Record<PickupKind, readonly string[]> = {
  medkit: MEDKIT_MASK,
  ammo: AMMO_MASK,
  armor: ARMOR_MASK,
  shotgun: SHOTGUN_MASK,
};

const ASCII_PICKUP_GLYPH: Record<PickupKind, string> = {
  medkit: "+",
  ammo: "=",
  armor: "A",
  shotgun: "S",
};

const PISTOL_MASK: readonly string[] = [
  "....212....",
  "...21212...",
  "...21212...",
  "...21112...",
  "..2122212..",
  "..2111112..",
  ".212212212.",
  ".212222212.",
  "21222222212",
  "21222222212",
];

const FONT_3X5: Record<string, readonly string[]> = {
  A: [".1.", "1.1", "111", "1.1", "1.1"],
  C: ["111", "1..", "1..", "1..", "111"],
  D: ["11.", "1.1", "1.1", "1.1", "11."],
  E: ["111", "1..", "11.", "1..", "111"],
  G: ["111", "1..", "1.1", "1.1", "111"],
  I: ["111", ".1.", ".1.", ".1.", "111"],
  L: ["1..", "1..", "1..", "1..", "111"],
  M: ["1.1", "111", "111", "1.1", "1.1"],
  O: ["111", "1.1", "1.1", "1.1", "111"],
  R: ["11.", "1.1", "11.", "1.1", "1.1"],
  T: ["111", ".1.", ".1.", ".1.", ".1."],
  U: ["1.1", "1.1", "1.1", "1.1", "111"],
  V: ["1.1", "1.1", "1.1", ".1.", ".1."],
  Y: ["1.1", "1.1", ".1.", ".1.", ".1."],
  "!": [".1.", ".1.", ".1.", "...", ".1."],
  " ": ["...", "...", "...", "...", "..."],
};

const ASCII_PISTOL_IDLE = [
  " [|] ",
  "/|_|\\",
] as const;

const ASCII_PISTOL_FLASH = [
  " \\|/ ",
  " *#* ",
  "/|_|\\",
] as const;

const ASCII_SHOTGUN_FLASH = [
  "\\ \\|/ /",
  "*=*#*=*",
  " /|_|\\ ",
] as const;

const ASCII_GAMEOVER_BANNER = [
  "+--------------+",
  "|  GAME  OVER  |",
  "|   YOU DIED   |",
  "+--------------+",
] as const;

const ASCII_VICTORY_BANNER = [
  "+--------------+",
  "|   VICTORY!   |",
  "| HELL CLEARED |",
  "+--------------+",
] as const;

class BrailleCanvas {
  readonly charWidth: number;
  readonly charHeight: number;
  readonly width: number;
  readonly height: number;
  private readonly pixels: Uint8Array;

  constructor(charWidth: number, charHeight: number) {
    this.charWidth = charWidth;
    this.charHeight = charHeight;
    this.width = charWidth * 2;
    this.height = charHeight * 4;
    this.pixels = new Uint8Array(this.width * this.height);
  }

  setPixel(x: number, y: number, value: 0 | 1 = 1): void {
    const ix = Math.round(x);
    const iy = Math.round(y);
    if (ix < 0 || ix >= this.width || iy < 0 || iy >= this.height) {
      return;
    }
    this.pixels[iy * this.width + ix] = value;
  }

  fillRect(
    x0: number,
    y0: number,
    x1: number,
    y1: number,
    value: 0 | 1 = 1,
  ): void {
    const startX = Math.max(0, Math.min(x0, x1));
    const endX = Math.min(this.width - 1, Math.max(x0, x1));
    const startY = Math.max(0, Math.min(y0, y1));
    const endY = Math.min(this.height - 1, Math.max(y0, y1));
    for (let y = startY; y <= endY; y++) {
      for (let x = startX; x <= endX; x++) {
        this.pixels[y * this.width + x] = value;
      }
    }
  }

  drawVLine(x: number, y0: number, y1: number, value: 0 | 1 = 1): void {
    if (x < 0 || x >= this.width) {
      return;
    }
    const start = Math.max(0, Math.min(y0, y1));
    const end = Math.min(this.height - 1, Math.max(y0, y1));
    for (let y = start; y <= end; y++) {
      this.pixels[y * this.width + x] = value;
    }
  }

  drawHLine(x0: number, x1: number, y: number, value: 0 | 1 = 1): void {
    if (y < 0 || y >= this.height) {
      return;
    }
    const start = Math.max(0, Math.min(x0, x1));
    const end = Math.min(this.width - 1, Math.max(x0, x1));
    for (let x = start; x <= end; x++) {
      this.pixels[y * this.width + x] = value;
    }
  }

  drawRect(x0: number, y0: number, x1: number, y1: number): void {
    this.drawHLine(x0, x1, y0);
    this.drawHLine(x0, x1, y1);
    this.drawVLine(x0, y0, y1);
    this.drawVLine(x1, y0, y1);
  }

  drawLine(
    x0: number,
    y0: number,
    x1: number,
    y1: number,
    value: 0 | 1 = 1,
  ): void {
    let cx = Math.round(x0);
    let cy = Math.round(y0);
    const tx = Math.round(x1);
    const ty = Math.round(y1);
    const dx = Math.abs(tx - cx);
    const dy = -Math.abs(ty - cy);
    const sx = cx < tx ? 1 : -1;
    const sy = cy < ty ? 1 : -1;
    let err = dx + dy;

    while (true) {
      this.setPixel(cx, cy, value);
      if (cx === tx && cy === ty) {
        break;
      }
      const e2 = 2 * err;
      if (e2 >= dy) {
        err += dy;
        cx += sx;
      }
      if (e2 <= dx) {
        err += dx;
        cy += sy;
      }
    }
  }

  toString(): string {
    const lines: string[] = [];
    for (let cr = 0; cr < this.charHeight; cr++) {
      let rowStr = "";
      const baseY = cr * 4;
      for (let cc = 0; cc < this.charWidth; cc++) {
        const baseX = cc * 2;
        let mask = 0;
        for (let dy = 0; dy < 4; dy++) {
          const rowOffset = (baseY + dy) * this.width + baseX;
          const dotRow = BRAILLE_DOTS[dy]!;
          if (this.pixels[rowOffset]) {
            mask |= dotRow[0];
          }
          if (this.pixels[rowOffset + 1]) {
            mask |= dotRow[1];
          }
        }
        rowStr += String.fromCharCode(0x2800 | mask);
      }
      lines.push(rowStr);
    }
    return lines.join("\n");
  }
}

function getWallSpan(
  distance: number,
  height: number,
  horizon: number,
): { top: number; bot: number; rawTop: number; rawBot: number } {
  const safeDist = Math.max(0.0001, distance);
  const lineHeight = Math.max(2, Math.round(height / safeDist));
  const rawTop = Math.round(horizon - lineHeight / 2);
  const rawBot = rawTop + lineHeight - 1;
  return {
    top: Math.max(0, rawTop),
    bot: Math.min(height - 1, rawBot),
    rawTop,
    rawBot,
  };
}

function drawBrailleWalls(
  canvas: BrailleCanvas,
  raycast: RaycastResult,
): void {
  const pw = canvas.width;
  const ph = canvas.height;
  const horizon = Math.floor(ph / 2);

  const spans: Array<{
    top: number;
    bot: number;
    col: RayColumn;
  } | null> = [];

  for (let x = 0; x < pw; x++) {
    const colData = raycast.columns[x];
    if (!colData || !Number.isFinite(colData.distance)) {
      spans.push(null);
      continue;
    }
    const { top, bot } = getWallSpan(colData.distance, ph, horizon);
    spans.push({ top, bot, col: colData });

    canvas.setPixel(x, top);
    canvas.setPixel(x, bot);
  }

  for (let x = 1; x < pw; x++) {
    const prev = spans[x - 1];
    const curr = spans[x];
    if (!prev || !curr) {
      continue;
    }

    const sameTile =
      curr.col.mapX === prev.col.mapX &&
      curr.col.mapY === prev.col.mapY &&
      curr.col.side === prev.col.side;

    const isJump =
      Math.abs(prev.top - curr.top) > 2 ||
      Math.abs(prev.bot - curr.bot) > 2;

    if (!sameTile || isJump) {
      if (curr.col.distance <= prev.col.distance) {
        canvas.drawVLine(x, curr.top, curr.bot);
      } else {
        canvas.drawVLine(x - 1, prev.top, prev.bot);
      }
    } else {
      // Smooth out 2px diagonal steps on continuous wall edges.
      if (Math.abs(prev.top - curr.top) === 2) {
        canvas.setPixel(x, Math.round((prev.top + curr.top) / 2));
      }
      if (Math.abs(prev.bot - curr.bot) === 2) {
        canvas.setPixel(x, Math.round((prev.bot + curr.bot) / 2));
      }
    }
  }

  // Highlight exit door spans with a framed lintel and X-crossbar.
  let x = 0;
  while (x < pw) {
    const startSpan = spans[x];
    if (!startSpan || startSpan.col.tile !== 2) {
      x++;
      continue;
    }
    let endX = x;
    while (endX + 1 < pw && spans[endX + 1]?.col.tile === 2) {
      endX++;
    }

    const spanW = endX - x + 1;
    const midX = Math.floor((x + endX) / 2);
    const midSpan = spans[midX] ?? startSpan;
    const top = midSpan.top;
    const bot = midSpan.bot;
    const spanH = bot - top + 1;

    canvas.drawVLine(x, startSpan.top, startSpan.bot);
    canvas.drawVLine(
      endX,
      spans[endX]?.top ?? startSpan.top,
      spans[endX]?.bot ?? startSpan.bot,
    );

    if (spanW >= 5 && spanH >= 6) {
      canvas.drawVLine(x + 1, top, bot);
      canvas.drawVLine(endX - 1, top, bot);
      const innerTop = Math.min(bot, top + 2);
      const innerBot = Math.max(top, bot - 2);
      canvas.drawHLine(x + 1, endX - 1, innerTop);
      canvas.drawHLine(x + 1, endX - 1, innerBot);
      canvas.drawLine(x + 2, innerTop, endX - 2, innerBot);
      canvas.drawLine(x + 2, innerBot, endX - 2, innerTop);
    } else if (spanW >= 2 && spanH >= 4) {
      const midY = Math.floor((top + bot) / 2);
      canvas.drawHLine(x, endX, midY);
      canvas.drawLine(x, top, endX, bot);
      canvas.drawLine(x, bot, endX, top);
    } else {
      canvas.drawVLine(midX, top, bot);
    }

    x = endX + 1;
  }
}

function drawBrailleMask(
  canvas: BrailleCanvas,
  mask: readonly string[],
  startX: number,
  startY: number,
  targetW: number,
  targetH: number,
  spriteDistance: number,
  zBuffer: readonly number[],
): void {
  const srcH = mask.length;
  const srcW = mask[0]?.length ?? 1;
  const w = Math.max(1, targetW);
  const h = Math.max(1, targetH);

  for (let dx = 0; dx < w; dx++) {
    const px = startX + dx;
    if (px < 0 || px >= canvas.width) {
      continue;
    }
    const wallDist = zBuffer[px] ?? Infinity;
    if (!(spriteDistance < wallDist)) {
      continue;
    }

    const sx = Math.min(srcW - 1, Math.floor((dx * srcW) / w));
    for (let dy = 0; dy < h; dy++) {
      const py = startY + dy;
      if (py < 0 || py >= canvas.height) {
        continue;
      }
      const sy = Math.min(srcH - 1, Math.floor((dy * srcH) / h));
      const ch = mask[sy]?.[sx];
      if (ch === "1") {
        canvas.setPixel(px, py, 1);
      } else if (ch === "2") {
        canvas.setPixel(px, py, 0);
      }
    }
  }
}

function resolveEnemyKind(kind: SpriteKind): EnemyKind {
  if (kind === "baron") {
    return "baron";
  }
  return kind === "demon" ? "demon" : "imp";
}

function resolvePickupKind(kind: SpriteKind): PickupKind {
  if (kind === "medkit" || kind === "ammo" || kind === "armor" || kind === "shotgun") {
    return kind;
  }
  return "ammo";
}

function isColumnUnoccluded(
  px: number,
  width: number,
  spriteDistance: number,
  zBuffer: readonly number[],
): boolean {
  if (px < 0 || px >= width) {
    return false;
  }
  return spriteDistance < (zBuffer[px] ?? Infinity);
}

function findUnoccludedColumnNear(
  center: number,
  minCol: number,
  maxCol: number,
  width: number,
  spriteDistance: number,
  zBuffer: readonly number[],
): number | null {
  const clampedMin = Math.max(0, minCol);
  const clampedMax = Math.min(width - 1, maxCol);
  if (clampedMin > clampedMax) {
    return null;
  }
  const maxOffset = Math.max(
    Math.abs(center - clampedMin),
    Math.abs(clampedMax - center),
  );
  for (let offset = 0; offset <= maxOffset; offset++) {
    const right = center + offset;
    if (
      right >= clampedMin &&
      right <= clampedMax &&
      isColumnUnoccluded(right, width, spriteDistance, zBuffer)
    ) {
      return right;
    }
    if (offset > 0) {
      const left = center - offset;
      if (
        left >= clampedMin &&
        left <= clampedMax &&
        isColumnUnoccluded(left, width, spriteDistance, zBuffer)
      ) {
        return left;
      }
    }
  }
  return null;
}

function drawBrailleExclamation(
  canvas: BrailleCanvas,
  px: number,
  py: number,
  spriteDistance: number,
  zBuffer: readonly number[],
): void {
  if (
    !isColumnUnoccluded(px, canvas.width, spriteDistance, zBuffer) ||
    py < 0 ||
    py + 3 >= canvas.height
  ) {
    return;
  }
  for (const hx of [px - 1, px, px + 1]) {
    if (!isColumnUnoccluded(hx, canvas.width, spriteDistance, zBuffer)) {
      continue;
    }
    for (let hy = py; hy <= py + 3; hy++) {
      canvas.setPixel(hx, hy, 0);
    }
  }
  canvas.setPixel(px, py, 1);
  canvas.setPixel(px, py + 1, 1);
  canvas.setPixel(px, py + 3, 1);
}

function drawBrailleTelegraphMarker(
  canvas: BrailleCanvas,
  startX: number,
  startY: number,
  sw: number,
  screenX: number,
  spriteDistance: number,
  zBuffer: readonly number[],
): void {
  const visibleCol = findUnoccludedColumnNear(
    screenX,
    startX,
    startX + sw - 1,
    canvas.width,
    spriteDistance,
    zBuffer,
  );
  if (visibleCol === null) {
    return;
  }

  const aboveY = startY - 5;
  if (aboveY >= 1) {
    drawBrailleExclamation(canvas, visibleCol, aboveY, spriteDistance, zBuffer);
    return;
  }

  const sideY = Math.max(1, Math.min(canvas.height - 5, startY + 2));
  const sideCandidates = [
    startX + sw + 2,
    startX + sw + 1,
    startX - 3,
    startX - 2,
  ];
  for (const col of sideCandidates) {
    if (isColumnUnoccluded(col, canvas.width, spriteDistance, zBuffer)) {
      drawBrailleExclamation(canvas, col, sideY, spriteDistance, zBuffer);
      return;
    }
  }

  drawBrailleExclamation(canvas, visibleCol, sideY, spriteDistance, zBuffer);
}

function drawBrailleSprites(
  canvas: BrailleCanvas,
  raycast: RaycastResult,
): void {
  const pw = canvas.width;
  const ph = canvas.height;
  const horizon = Math.floor(ph / 2);

  const sortedSprites = [...raycast.sprites].sort(
    (a, b) => b.distance - a.distance,
  );

  for (const sprite of sortedSprites) {
    if (sprite.category === "enemy") {
      const kind = resolveEnemyKind(sprite.kind);
      const spec = BRAILLE_ENEMY_SPECS[kind];
      const safeDist = Math.max(0.4, sprite.distance);
      const sh = Math.max(
        kind === "baron" ? 4 : 3,
        Math.round((ph / safeDist) * spec.heightScale),
      );
      const baseW = Math.round((pw / (2 * safeDist)) * spec.widthScale);
      const sw = Math.max(sprite.distance >= 7 ? 2 : spec.minW, baseW);

      const startX = sprite.screenX - Math.floor(sw / 2);
      const startY = horizon - Math.floor(sh / 2);

      let markerX = startX;
      let markerY = startY;
      let markerW = sw;

      if (sw >= 5 && sh >= 7) {
        drawBrailleMask(
          canvas,
          spec.mask,
          startX,
          startY,
          sw,
          sh,
          sprite.distance,
          raycast.zBuffer,
        );
      } else if (sw >= 3 && sh >= 4) {
        drawBrailleMask(
          canvas,
          SMALL_ENEMY_MASK,
          startX,
          startY,
          sw,
          sh,
          sprite.distance,
          raycast.zBuffer,
        );
      } else {
        markerX = sprite.screenX;
        markerY = horizon - 1;
        markerW = Math.max(1, Math.min(2, sw));
        drawBrailleMask(
          canvas,
          ["1", "1", "1"],
          markerX,
          markerY,
          markerW,
          Math.max(2, Math.min(4, sh)),
          sprite.distance,
          raycast.zBuffer,
        );
      }

      if (sprite.telegraphing === true) {
        drawBrailleTelegraphMarker(
          canvas,
          markerX,
          markerY,
          markerW,
          sprite.screenX,
          sprite.distance,
          raycast.zBuffer,
        );
      }
    } else if (sprite.category === "barrel") {
      const dist = Math.max(0.4, sprite.distance);
      const wallBot = Math.min(
        ph - 2,
        Math.max(horizon + 3, Math.floor(horizon + ph / (2 * dist))),
      );
      const bh = Math.max(
        4,
        Math.min(Math.round(ph * 0.65), Math.round(ph / (1.8 * dist))),
      );
      const bw = Math.max(
        3,
        Math.min(Math.round(pw * 0.35), Math.round((pw / (2 * dist)) * 0.75)),
      );
      const startX = sprite.screenX - Math.floor(bw / 2);
      const startY = Math.max(0, Math.min(ph - bh - 1, wallBot - bh));
      const mask = bw >= 5 && bh >= 6 ? BARREL_MASK : SMALL_BARREL_MASK;

      drawBrailleMask(
        canvas,
        mask,
        startX,
        startY,
        bw,
        bh,
        sprite.distance,
        raycast.zBuffer,
      );
    } else {
      const dist = Math.max(0.4, sprite.distance);
      const wallBot = Math.min(
        ph - 3,
        Math.max(horizon + 3, Math.floor(horizon + ph / (2 * dist))),
      );
      const size = Math.max(3, Math.min(7, Math.round(ph / (4 * dist))));
      const mask = BRAILLE_PICKUP_MASKS[resolvePickupKind(sprite.kind)];
      const startX = sprite.screenX - Math.floor(size / 2);
      const startY = Math.min(ph - size - 1, wallBot - size);

      drawBrailleMask(
        canvas,
        mask,
        startX,
        startY,
        size,
        size,
        sprite.distance,
        raycast.zBuffer,
      );
    }
  }
}

function drawBrailleWeapon(canvas: BrailleCanvas, state: GameState): void {
  const pw = canvas.width;
  const ph = canvas.height;
  const cx = Math.floor(pw / 2);
  const maskH = PISTOL_MASK.length;
  const maskW = PISTOL_MASK[0]!.length;
  const startX = cx - Math.floor(maskW / 2);
  const startY = ph - maskH;

  for (let dy = 0; dy < maskH; dy++) {
    const line = PISTOL_MASK[dy]!;
    for (let dx = 0; dx < maskW; dx++) {
      const ch = line[dx];
      if (ch === "1") {
        canvas.setPixel(startX + dx, startY + dy, 1);
      } else if (ch === "2") {
        canvas.setPixel(startX + dx, startY + dy, 0);
      }
    }
  }

  if (state.muzzleFlash) {
    const tipY = startY - 1;
    if (state.player.shells > 0) {
      canvas.fillRect(cx - 8, tipY - 7, cx + 8, tipY + 1, 0);
      canvas.drawLine(cx, tipY, cx, tipY - 8);
      canvas.drawLine(cx - 1, tipY, cx - 5, tipY - 7);
      canvas.drawLine(cx + 1, tipY, cx + 5, tipY - 7);
      canvas.drawLine(cx - 2, tipY, cx - 9, tipY - 5);
      canvas.drawLine(cx + 2, tipY, cx + 9, tipY - 5);
      canvas.drawLine(cx - 3, tipY + 1, cx - 12, tipY - 2);
      canvas.drawLine(cx + 3, tipY + 1, cx + 12, tipY - 2);
      canvas.fillRect(cx - 2, tipY - 2, cx + 2, tipY, 1);
    } else {
      canvas.fillRect(cx - 4, tipY - 5, cx + 4, tipY, 0);
      canvas.drawLine(cx, tipY, cx, tipY - 6);
      canvas.drawLine(cx - 1, tipY, cx - 4, tipY - 5);
      canvas.drawLine(cx + 1, tipY, cx + 4, tipY - 5);
      canvas.drawLine(cx - 2, tipY + 1, cx - 7, tipY - 2);
      canvas.drawLine(cx + 2, tipY + 1, cx + 7, tipY - 2);
      canvas.setPixel(cx - 1, tipY - 1, 1);
      canvas.setPixel(cx + 1, tipY - 1, 1);
    }
  }
}

function drawBrailleText(
  canvas: BrailleCanvas,
  text: string,
  startX: number,
  startY: number,
): void {
  let cursorX = startX;
  for (const ch of text) {
    const glyph = FONT_3X5[ch] ?? FONT_3X5[" "]!;
    for (let gy = 0; gy < 5; gy++) {
      const row = glyph[gy]!;
      for (let gx = 0; gx < 3; gx++) {
        if (row[gx] === "1") {
          canvas.setPixel(cursorX + gx, startY + gy, 1);
        }
      }
    }
    cursorX += 4;
  }
}

function drawBrailleStatusBanner(
  canvas: BrailleCanvas,
  status: "gameover" | "victory",
): void {
  const line1 = status === "victory" ? "VICTORY!" : "GAME OVER";
  const line2 = status === "victory" ? "CLEARED!" : "YOU DIED";

  const w1 = line1.length * 4 - 1;
  const w2 = line2.length * 4 - 1;
  const maxTextW = Math.max(w1, w2);
  const boxW = Math.min(canvas.width, maxTextW + 4);
  const boxH = 19;

  const boxX0 = Math.max(0, Math.floor((canvas.width - boxW) / 2));
  const targetRow = Math.max(0, Math.floor((canvas.charHeight - 5) / 2));
  const boxY0 = Math.max(0, targetRow * 4 + 1);
  const boxX1 = Math.min(canvas.width - 1, boxX0 + boxW - 1);
  const boxY1 = Math.min(canvas.height - 1, boxY0 + boxH - 1);

  canvas.fillRect(boxX0, boxY0, boxX1, boxY1, 0);
  canvas.drawRect(boxX0, boxY0, boxX1, boxY1);

  drawBrailleText(
    canvas,
    line1,
    boxX0 + Math.floor((boxW - w1) / 2),
    boxY0 + 3,
  );
  drawBrailleText(
    canvas,
    line2,
    boxX0 + Math.floor((boxW - w2) / 2),
    boxY0 + 11,
  );
}

function computeAxisOrigin(
  mapSize: number,
  viewSize: number,
  playerCell: number,
): number {
  if (mapSize <= viewSize) {
    return -Math.floor((viewSize - mapSize) / 2);
  }
  const centered = playerCell - Math.floor(viewSize / 2);
  return Math.max(0, Math.min(mapSize - viewSize, centered));
}

function getPlayerDirectionGlyph(angle: number): string {
  const dirX = Math.cos(angle);
  const dirY = Math.sin(angle);
  if (Math.abs(dirX) >= Math.abs(dirY)) {
    return dirX >= 0 ? ">" : "<";
  }
  return dirY >= 0 ? "v" : "^";
}

function renderBrailleMinimap(state: GameState): string {
  const cfg = state.config;
  const canvas = new BrailleCanvas(cfg.width, cfg.height);
  const mapH = state.grid.length;
  const mapW = state.grid[0]?.length ?? 0;
  if (mapH === 0 || mapW === 0) {
    return canvas.toString();
  }

  const tilePx = 3;
  const viewTilesW = Math.floor(canvas.width / tilePx);
  const viewTilesH = Math.floor(canvas.height / tilePx);

  const playerRow = Math.max(0, Math.min(mapH - 1, Math.floor(state.player.y)));
  const playerCol = Math.max(0, Math.min(mapW - 1, Math.floor(state.player.x)));

  const originRow = computeAxisOrigin(mapH, viewTilesH, playerRow);
  const originCol = computeAxisOrigin(mapW, viewTilesW, playerCol);

  const padX = Math.floor((canvas.width - viewTilesW * tilePx) / 2);
  const padY = Math.floor((canvas.height - viewTilesH * tilePx) / 2);

  for (let vr = 0; vr < viewTilesH; vr++) {
    const mr = originRow + vr;
    if (mr < 0 || mr >= mapH) {
      continue;
    }
    const gridRow = state.grid[mr]!;
    const py = padY + vr * tilePx;
    for (let vc = 0; vc < viewTilesW; vc++) {
      const mc = originCol + vc;
      if (mc < 0 || mc >= mapW) {
        continue;
      }
      const px = padX + vc * tilePx;
      const tile = gridRow[mc];
      if (tile === 1) {
        canvas.fillRect(px, py, px + tilePx - 1, py + tilePx - 1, 1);
      } else if (tile === 2) {
        // Distinct hollow X marker for exit door.
        canvas.setPixel(px, py);
        canvas.setPixel(px + 2, py);
        canvas.setPixel(px + 1, py + 1);
        canvas.setPixel(px, py + 2);
        canvas.setPixel(px + 2, py + 2);
      }
    }
  }

  for (const pickup of state.pickups) {
    if (pickup.collected) {
      continue;
    }
    const vr = Math.floor(pickup.y) - originRow;
    const vc = Math.floor(pickup.x) - originCol;
    if (vr >= 0 && vr < viewTilesH && vc >= 0 && vc < viewTilesW) {
      const px = padX + vc * tilePx;
      const py = padY + vr * tilePx;
      if (pickup.kind === "medkit") {
        canvas.drawHLine(px, px + 2, py + 1);
        canvas.drawVLine(px + 1, py, py + 2);
      } else if (pickup.kind === "armor") {
        canvas.drawHLine(px, px + 2, py);
        canvas.setPixel(px, py + 1);
        canvas.setPixel(px + 2, py + 1);
        canvas.setPixel(px + 1, py + 2);
      } else if (pickup.kind === "shotgun") {
        canvas.drawLine(px, py + 2, px + 2, py);
        canvas.setPixel(px + 2, py + 1);
      } else {
        canvas.drawHLine(px, px + 2, py);
        canvas.drawHLine(px, px + 2, py + 2);
      }
    }
  }

  for (const barrel of state.barrels) {
    if (!barrel.alive) {
      continue;
    }
    const vr = Math.floor(barrel.y) - originRow;
    const vc = Math.floor(barrel.x) - originCol;
    if (vr >= 0 && vr < viewTilesH && vc >= 0 && vc < viewTilesW) {
      const px = padX + vc * tilePx;
      const py = padY + vr * tilePx;
      // Distinct 2x2 square shifted bottom-right (enemies occupy top-left 2x2).
      canvas.fillRect(px + 1, py + 1, px + 2, py + 2, 1);
    }
  }

  for (const enemy of state.enemies) {
    if (!enemy.alive) {
      continue;
    }
    const vr = Math.floor(enemy.y) - originRow;
    const vc = Math.floor(enemy.x) - originCol;
    if (vr >= 0 && vr < viewTilesH && vc >= 0 && vc < viewTilesW) {
      const px = padX + vc * tilePx;
      const py = padY + vr * tilePx;
      canvas.fillRect(px, py, px + 1, py + 1, 1);
    }
  }

  const pr = playerRow - originRow;
  const pc = playerCol - originCol;
  if (pr >= 0 && pr < viewTilesH && pc >= 0 && pc < viewTilesW) {
    const px = padX + pc * tilePx;
    const py = padY + pr * tilePx;
    canvas.fillRect(px, py, px + 2, py + 2, 0);
    const dir = getPlayerDirectionGlyph(state.player.angle);
    if (dir === ">") {
      canvas.drawVLine(px, py, py + 2);
      canvas.drawHLine(px, px + 2, py + 1);
    } else if (dir === "<") {
      canvas.drawVLine(px + 2, py, py + 2);
      canvas.drawHLine(px, px + 2, py + 1);
    } else if (dir === "^") {
      canvas.drawHLine(px, px + 2, py + 1);
      canvas.setPixel(px + 1, py);
      canvas.setPixel(px, py + 2);
      canvas.setPixel(px + 2, py + 2);
    } else {
      canvas.drawHLine(px, px + 2, py + 1);
      canvas.setPixel(px + 1, py + 2);
      canvas.setPixel(px, py);
      canvas.setPixel(px + 2, py);
    }
  }

  return canvas.toString();
}

function createAsciiBuffer(width: number, height: number): string[][] {
  return Array.from({ length: height }, () => Array<string>(width).fill(" "));
}

function asciiBufferToString(buffer: string[][]): string {
  return buffer.map((row) => row.join("")).join("\n");
}

function getAsciiEnemyPattern(
  kind: EnemyKind,
  distance: number,
): readonly string[] {
  if (distance >= 5.0) {
    return kind === "baron" ? ["B"] : ["i"];
  }
  if (distance >= 3.8) {
    if (kind === "baron") {
      return ["{B}"];
    }
    return kind === "demon" ? ["M"] : ["Y"];
  }
  if (distance >= 2.5) {
    if (kind === "baron") {
      return ["/W\\", "{B}"];
    }
    return kind === "demon" ? ["M", "H"] : ["Y", "^"];
  }
  if (distance >= 1.4) {
    if (kind === "baron") {
      return ["/W\\", "{B}", "{@}", "/ \\"];
    }
    return kind === "demon"
      ? ["/M\\", "{X}", "/ \\"]
      : ["\\o/", "[X]", "/ \\"];
  }
  if (kind === "baron") {
    return ["\\ W /", "|{B}|", "|{@}|", "/   \\"];
  }
  return kind === "demon"
    ? ["\\ M /", "|{X}|", "| H |", "/   \\"]
    : ["\\o/", "[X]", "| |", "/ \\"];
}

function getAsciiBarrelPattern(distance: number): readonly string[] {
  if (distance >= 4.0) {
    return ["o"];
  }
  if (distance >= 2.2) {
    return ["[O]"];
  }
  return ["[O]", "|_|"];
}

function drawAsciiPattern(
  buffer: string[][],
  pattern: readonly string[],
  startCol: number,
  startRow: number,
  spriteDistance: number,
  zBuffer: readonly number[],
  width: number,
  height: number,
): void {
  const patHeight = pattern.length;
  const patWidth = pattern[0]?.length ?? 1;
  for (let dy = 0; dy < patHeight; dy++) {
    const row = startRow + dy;
    if (row < 0 || row >= height) {
      continue;
    }
    const line = pattern[dy]!;
    for (let dx = 0; dx < patWidth; dx++) {
      const ch = line[dx];
      if (!ch) {
        continue;
      }
      const col = startCol + dx;
      if (col < 0 || col >= width) {
        continue;
      }
      if (spriteDistance < (zBuffer[col] ?? Infinity)) {
        // Clear interior spaces so distant wireframe edges do not poke through.
        if (ch !== " " || patWidth > 1) {
          buffer[row]![col] = ch;
        }
      }
    }
  }
}

function drawAsciiTelegraphMarker(
  buffer: string[][],
  startCol: number,
  startRow: number,
  patWidth: number,
  screenX: number,
  spriteDistance: number,
  zBuffer: readonly number[],
  width: number,
  height: number,
): void {
  const visibleCol = findUnoccludedColumnNear(
    screenX,
    startCol,
    startCol + patWidth - 1,
    width,
    spriteDistance,
    zBuffer,
  );
  if (visibleCol === null) {
    return;
  }

  const aboveRow = startRow - 1;
  if (
    aboveRow >= 0 &&
    aboveRow < height &&
    isColumnUnoccluded(screenX, width, spriteDistance, zBuffer)
  ) {
    buffer[aboveRow]![screenX] = "!";
    return;
  }

  const sideRow = Math.max(0, Math.min(height - 1, startRow));
  const sideCandidates = [startCol + patWidth, startCol - 1];
  for (const col of sideCandidates) {
    if (isColumnUnoccluded(col, width, spriteDistance, zBuffer)) {
      buffer[sideRow]![col] = "!";
      return;
    }
  }

  const fallbackRow =
    aboveRow >= 0 && aboveRow < height ? aboveRow : sideRow;
  buffer[fallbackRow]![visibleCol] = "!";
}

function drawAsciiSprite(
  buffer: string[][],
  sprite: ProjectedSprite,
  zBuffer: readonly number[],
  width: number,
  height: number,
  horizon: number,
): void {
  if (sprite.category === "pickup") {
    const col = sprite.screenX;
    if (col < 0 || col >= width) {
      return;
    }
    if (!(sprite.distance < (zBuffer[col] ?? Infinity))) {
      return;
    }
    const dist = Math.max(0.5, sprite.distance);
    const projectedHeight = Math.max(1, height / dist);
    const floorRow = Math.floor(horizon + projectedHeight / 2);
    const minFloorRow = horizon + 1 < height ? horizon + 1 : horizon;
    const row = Math.min(height - 1, Math.max(minFloorRow, floorRow));
    buffer[row]![col] = ASCII_PICKUP_GLYPH[resolvePickupKind(sprite.kind)];
    return;
  }

  if (sprite.category === "barrel") {
    const pattern = getAsciiBarrelPattern(sprite.distance);
    const patHeight = pattern.length;
    const patWidth = pattern[0]?.length ?? 1;
    const dist = Math.max(0.5, sprite.distance);
    const projectedHeight = Math.max(1, height / dist);
    const floorRow = Math.floor(horizon + projectedHeight / 2);
    const minFloorRow = horizon + 1 < height ? horizon + 1 : horizon;
    const bottomRow = Math.min(height - 1, Math.max(minFloorRow, floorRow));
    const startCol = sprite.screenX - Math.floor(patWidth / 2);
    const startRow = Math.max(0, bottomRow - (patHeight - 1));
    drawAsciiPattern(
      buffer,
      pattern,
      startCol,
      startRow,
      sprite.distance,
      zBuffer,
      width,
      height,
    );
    return;
  }

  const kind = resolveEnemyKind(sprite.kind);
  const pattern = getAsciiEnemyPattern(kind, sprite.distance);
  const patHeight = pattern.length;
  const patWidth = pattern[0]?.length ?? 1;
  const startCol = sprite.screenX - Math.floor(patWidth / 2);
  const startRow = horizon - Math.floor((patHeight - 1) / 2);

  drawAsciiPattern(
    buffer,
    pattern,
    startCol,
    startRow,
    sprite.distance,
    zBuffer,
    width,
    height,
  );

  if (sprite.telegraphing === true) {
    drawAsciiTelegraphMarker(
      buffer,
      startCol,
      startRow,
      patWidth,
      sprite.screenX,
      sprite.distance,
      zBuffer,
      width,
      height,
    );
  }
}

function renderAsciiViewport(
  state: GameState,
  raycast: RaycastResult,
): string {
  const cfg = state.config;
  const width = cfg.width;
  const height = cfg.height;
  const horizon = Math.floor(height / 2);
  const buffer = createAsciiBuffer(width, height);

  const spans: Array<{
    top: number;
    bot: number;
    col: RayColumn;
  } | null> = [];

  for (let col = 0; col < width; col++) {
    const colData = raycast.columns[col];
    if (!colData || !Number.isFinite(colData.distance)) {
      spans.push(null);
      continue;
    }
    const dist = Math.max(0.0001, colData.distance);
    const lineHeight = Math.max(1, Math.round(height / dist));
    const top = Math.max(0, Math.floor(horizon - (lineHeight - 1) / 2));
    const bot = Math.min(height - 1, top + lineHeight - 1);
    spans.push({ top, bot, col: colData });

    if (colData.tile === 2) {
      buffer[top]![col] = "=";
      buffer[bot]![col] = "=";
      if (bot - top >= 2) {
        buffer[horizon]![col] = "D";
      }
    } else if (top === bot) {
      buffer[top]![col] = "-";
    } else {
      buffer[top]![col] = "-";
      buffer[bot]![col] = "-";
    }
  }

  // Draw vertical corner and tile seam lines for wireframe walls.
  for (let col = 1; col < width; col++) {
    const prev = spans[col - 1];
    const curr = spans[col];
    if (!prev || !curr) {
      continue;
    }
    const sameTile =
      curr.col.mapX === prev.col.mapX &&
      curr.col.mapY === prev.col.mapY &&
      curr.col.side === prev.col.side;
    const isJump =
      Math.abs(prev.top - curr.top) > 1 || Math.abs(prev.bot - curr.bot) > 1;

    if (!sameTile || isJump) {
      if (curr.col.distance <= prev.col.distance) {
        for (let r = curr.top; r <= curr.bot; r++) {
          buffer[r]![col] = "|";
        }
      } else {
        for (let r = prev.top; r <= prev.bot; r++) {
          buffer[r]![col - 1] = "|";
        }
      }
    }
  }

  // Frame exit door jambs cleanly.
  let col = 0;
  while (col < width) {
    const startSpan = spans[col];
    if (!startSpan || startSpan.col.tile !== 2) {
      col++;
      continue;
    }
    let endCol = col;
    while (endCol + 1 < width && spans[endCol + 1]?.col.tile === 2) {
      endCol++;
    }
    const endSpan = spans[endCol]!;
    if (endCol - col >= 2) {
      for (let r = startSpan.top; r <= startSpan.bot; r++) {
        buffer[r]![col] = "[";
      }
      for (let r = endSpan.top; r <= endSpan.bot; r++) {
        buffer[r]![endCol] = "]";
      }
    }
    col = endCol + 1;
  }

  const sortedSprites = [...raycast.sprites].sort(
    (a, b) => b.distance - a.distance,
  );
  for (const sprite of sortedSprites) {
    drawAsciiSprite(buffer, sprite, raycast.zBuffer, width, height, horizon);
  }

  if (state.status === "playing") {
    const sprite = state.muzzleFlash
      ? state.player.shells > 0
        ? ASCII_SHOTGUN_FLASH
        : ASCII_PISTOL_FLASH
      : ASCII_PISTOL_IDLE;
    const centerCol = Math.floor(width / 2);
    const startCol = centerCol - Math.floor(sprite[0].length / 2);
    const startRow = height - sprite.length;
    for (let dy = 0; dy < sprite.length; dy++) {
      const row = startRow + dy;
      if (row < 0 || row >= height) {
        continue;
      }
      const line = sprite[dy]!;
      for (let dx = 0; dx < line.length; dx++) {
        const c = startCol + dx;
        if (c >= 0 && c < width) {
          buffer[row]![c] = line[dx]!;
        }
      }
    }
  } else {
    const banner =
      state.status === "victory"
        ? ASCII_VICTORY_BANNER
        : ASCII_GAMEOVER_BANNER;
    const startRow = Math.max(0, Math.floor((height - banner.length) / 2));
    const startCol = Math.max(0, Math.floor((width - banner[0].length) / 2));
    for (let dy = 0; dy < banner.length; dy++) {
      const row = startRow + dy;
      if (row < 0 || row >= height) {
        continue;
      }
      const line = banner[dy]!;
      for (let dx = 0; dx < line.length; dx++) {
        const c = startCol + dx;
        if (c >= 0 && c < width) {
          buffer[row]![c] = line[dx]!;
        }
      }
    }
  }

  return asciiBufferToString(buffer);
}

function renderAsciiMinimap(state: GameState): string {
  const cfg = state.config;
  const width = cfg.width;
  const height = cfg.height;
  const buffer = createAsciiBuffer(width, height);

  const mapH = state.grid.length;
  const mapW = state.grid[0]?.length ?? 0;
  if (mapH === 0 || mapW === 0) {
    return asciiBufferToString(buffer);
  }

  const playerRow = Math.max(0, Math.min(mapH - 1, Math.floor(state.player.y)));
  const playerCol = Math.max(0, Math.min(mapW - 1, Math.floor(state.player.x)));

  const originRow = computeAxisOrigin(mapH, height, playerRow);
  const originCol = computeAxisOrigin(mapW, width, playerCol);

  for (let sr = 0; sr < height; sr++) {
    const mr = originRow + sr;
    if (mr < 0 || mr >= mapH) {
      continue;
    }
    const gridRow = state.grid[mr]!;
    for (let sc = 0; sc < width; sc++) {
      const mc = originCol + sc;
      if (mc < 0 || mc >= mapW) {
        continue;
      }
      const tile = gridRow[mc];
      buffer[sr]![sc] = tile === 1 ? "#" : tile === 2 ? "E" : ".";
    }
  }

  for (const pickup of state.pickups) {
    if (pickup.collected) {
      continue;
    }
    const sr = Math.floor(pickup.y) - originRow;
    const sc = Math.floor(pickup.x) - originCol;
    if (sr >= 0 && sr < height && sc >= 0 && sc < width) {
      buffer[sr]![sc] = ASCII_PICKUP_GLYPH[pickup.kind];
    }
  }

  for (const barrel of state.barrels) {
    if (!barrel.alive) {
      continue;
    }
    const sr = Math.floor(barrel.y) - originRow;
    const sc = Math.floor(barrel.x) - originCol;
    if (sr >= 0 && sr < height && sc >= 0 && sc < width) {
      buffer[sr]![sc] = "o";
    }
  }

  for (const enemy of state.enemies) {
    if (!enemy.alive) {
      continue;
    }
    const sr = Math.floor(enemy.y) - originRow;
    const sc = Math.floor(enemy.x) - originCol;
    if (sr >= 0 && sr < height && sc >= 0 && sc < width) {
      buffer[sr]![sc] = "e";
    }
  }

  const pr = playerRow - originRow;
  const pc = playerCol - originCol;
  if (pr >= 0 && pr < height && pc >= 0 && pc < width) {
    buffer[pr]![pc] = getPlayerDirectionGlyph(state.player.angle);
  }

  return asciiBufferToString(buffer);
}

/**
 * Renders the 3D wireframe raycast viewport into a fixed `height x width` grid.
 * Uses 2x4 sub-pixel Unicode Braille (`U+2800`..`U+28FF`) in `"braille"` mode
 * or pure printable ASCII (`0x20`..`0x7E`) in `"ascii"` mode.
 */
export function renderViewport(state: GameState, raycast: RaycastResult): string {
  const cfg = state.config;
  const theme = normalizeTheme(cfg.theme);

  if (theme === "ascii") {
    const rc =
      raycast.width === cfg.width && raycast.height === cfg.height
        ? raycast
        : castScene(state, cfg.width, cfg.height);
    return renderAsciiViewport(state, rc);
  }

  const pw = cfg.width * 2;
  const ph = cfg.height * 4;
  const rc =
    raycast.width === pw && raycast.height === ph
      ? raycast
      : castScene(state, pw, ph);

  const canvas = new BrailleCanvas(cfg.width, cfg.height);
  drawBrailleWalls(canvas, rc);
  drawBrailleSprites(canvas, rc);

  if (state.status === "playing") {
    drawBrailleWeapon(canvas, state);
  } else {
    drawBrailleStatusBanner(canvas, state.status);
  }

  return canvas.toString();
}

/**
 * Renders a fixed `height x width` 2D top-down minimap centered on the player.
 */
export function renderMinimap(state: GameState): string {
  const theme = normalizeTheme(state.config.theme);
  return theme === "ascii"
    ? renderAsciiMinimap(state)
    : renderBrailleMinimap(state);
}

/**
 * Renders either the minimap or the 3D raycast viewport based on `state.showMap`.
 */
export function renderFrame(state: GameState, raycast?: RaycastResult): string {
  if (state.showMap) {
    return renderMinimap(state);
  }

  const cfg = state.config;
  const theme = normalizeTheme(cfg.theme);
  if (theme === "braille") {
    const pw = cfg.width * 2;
    const ph = cfg.height * 4;
    const rc =
      raycast && raycast.width === pw && raycast.height === ph
        ? raycast
        : castScene(state, pw, ph);
    return renderViewport(state, rc);
  }

  const rc =
    raycast && raycast.width === cfg.width && raycast.height === cfg.height
      ? raycast
      : castScene(state, cfg.width, cfg.height);
  return renderViewport(state, rc);
}
