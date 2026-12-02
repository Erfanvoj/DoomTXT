import { describe, expect, it } from "vitest";
import { createInitialState } from "../src/engine/simulation.js";
import {
  TOTAL_LEVELS,
  VIEWPORT_PRESETS,
  type GameState,
  type GameStatus,
  type ThemePalette,
  type WidthPreset,
} from "../src/engine/types.js";
import {
  buildCalibrateKeyboard,
  buildGameKeyboard,
  buildSettingsKeyboard,
  escapeHtml,
  formatCalibrateMessage,
  formatChannelJoinMessage,
  formatGameMessage,
  formatHelpMessage,
  formatLanguagePromptMessage,
  formatSettingsMessage,
  type BotLanguage,
  type TgInlineKeyboard,
} from "../src/telegram/formatter.js";
import {
  getHelpText,
  localizeLevelName,
  localizeLog,
} from "../src/telegram/i18n.js";

const ASCII_LINE_RE = /^[\x20-\x7E]+$/;
const BRAILLE_LINE_RE = /^[\u2800-\u28FF]+$/;
// eslint-disable-next-line no-control-regex
const ANSI_ESCAPE_RE = /\x1b/;
const UNESCAPED_AMP_RE = /&(?!amp;|lt;|gt;)/;
const SHADE_CHAR_RE = /[█▓▒░║╬]/;

function unescapeHtml(escaped: string): string {
  return escaped.replace(/&(amp|lt|gt);/g, (_, entity: string) => {
    switch (entity) {
      case "amp":
        return "&";
      case "lt":
        return "<";
      case "gt":
        return ">";
      default:
        return `&${entity};`;
    }
  });
}

function extractPreInner(html: string): string {
  const match = html.match(/<pre>([\s\S]*?)<\/pre>/);
  expect(match).not.toBeNull();
  return match![1]!;
}

function assertValidPreEscaping(rawPreInner: string): void {
  expect(rawPreInner).not.toContain("<");
  expect(rawPreInner).not.toContain(">");
  expect(UNESCAPED_AMP_RE.test(rawPreInner)).toBe(false);
}

function assertPreBufferInvariants(
  html: string,
  width: number,
  height: number,
  theme: ThemePalette,
): string[] {
  const rawInner = extractPreInner(html);
  assertValidPreEscaping(rawInner);

  const decoded = unescapeHtml(rawInner);
  expect(ANSI_ESCAPE_RE.test(decoded)).toBe(false);
  expect(SHADE_CHAR_RE.test(decoded)).toBe(false);

  const lines = decoded.split("\n");
  expect(lines).toHaveLength(height);
  const allowedRe = theme === "ascii" ? ASCII_LINE_RE : BRAILLE_LINE_RE;

  for (const line of lines) {
    expect(line).toHaveLength(width);
    expect(allowedRe.test(line)).toBe(true);
  }
  return lines;
}

function assertKeyboardButtonsValid(keyboard: TgInlineKeyboard): void {
  expect(keyboard.inline_keyboard.length).toBeGreaterThan(0);
  for (const row of keyboard.inline_keyboard) {
    expect(row.length).toBeGreaterThan(0);
    for (const btn of row) {
      expect(btn.text.length).toBeGreaterThan(0);
      if (btn.callback_data !== undefined) {
        expect(btn.callback_data.length).toBeGreaterThan(0);
        expect(Buffer.byteLength(btn.callback_data, "utf8")).toBeLessThan(32);
      } else {
        expect(typeof btn.url).toBe("string");
        expect(btn.url!.startsWith("https://")).toBe(true);
      }
    }
  }
}

describe("escapeHtml", () => {
  it("escapes &, <, and > in a single pass before wrapping in <pre>", () => {
    expect(escapeHtml("a & b < c > d")).toBe("a &amp; b &lt; c &gt; d");
    expect(escapeHtml("<script>&test</script>")).toBe(
      "&lt;script&gt;&amp;test&lt;/script&gt;",
    );
    expect(escapeHtml("&lt;")).toBe("&amp;lt;");
    expect(escapeHtml("⠀⣿ [|] /|_\\")).toBe("⠀⣿ [|] /|_\\");
  });
});

describe("inline keyboards and callback_data byte bounds", () => {
  it("builds the 3x3 controller keyboard in English and Persian", () => {
    const enKb = buildGameKeyboard("playing", "en");
    expect(enKb.inline_keyboard).toEqual([
      [
        { text: "↺", callback_data: "act:tl" },
        { text: "▲", callback_data: "act:f" },
        { text: "↻", callback_data: "act:tr" },
      ],
      [
        { text: "◀", callback_data: "act:sl" },
        { text: "🔥 SHOOT", callback_data: "act:sh" },
        { text: "▶", callback_data: "act:sr" },
      ],
      [
        { text: "🗺 Map", callback_data: "act:map" },
        { text: "▼", callback_data: "act:b" },
        { text: "⚙ Menu", callback_data: "act:menu" },
      ],
    ]);
    assertKeyboardButtonsValid(enKb);

    const faKb = buildGameKeyboard("playing", "fa");
    expect(faKb.inline_keyboard[1]?.[1]).toEqual({
      text: "🔥 شلیک",
      callback_data: "act:sh",
    });
    expect(faKb.inline_keyboard[2]?.[0]).toEqual({
      text: "🗺 نقشه",
      callback_data: "act:map",
    });
    expect(faKb.inline_keyboard[2]?.[2]).toEqual({
      text: "⚙ منو",
      callback_data: "act:menu",
    });
    assertKeyboardButtonsValid(faKb);
  });

  it("builds the end-of-run keyboard for gameover and victory in both languages", () => {
    for (const status of ["gameover", "victory"] as const satisfies readonly GameStatus[]) {
      const enKb = buildGameKeyboard(status, "en");
      expect(enKb.inline_keyboard).toEqual([
        [
          { text: "🔄 Play Again", callback_data: "sys:new" },
          { text: "🗺 Map", callback_data: "act:map" },
          { text: "⚙ Menu", callback_data: "act:menu" },
        ],
      ]);
      assertKeyboardButtonsValid(enKb);

      const faKb = buildGameKeyboard(status, "fa");
      expect(faKb.inline_keyboard).toEqual([
        [
          { text: "🔄 بازی مجدد", callback_data: "sys:new" },
          { text: "🗺 نقشه", callback_data: "act:map" },
          { text: "⚙ منو", callback_data: "act:menu" },
        ],
      ]);
      assertKeyboardButtonsValid(faKb);
    }
  });

  it("builds the settings keyboard with active width, theme, and language checkmarks", () => {
    const kb24BrailleEn = buildSettingsKeyboard(
      { width: 24, height: 13, theme: "braille" },
      "en",
    );
    expect(kb24BrailleEn.inline_keyboard).toEqual([
      [
        { text: "20", callback_data: "cfg:w:20" },
        { text: "✓ 24", callback_data: "cfg:w:24" },
        { text: "28", callback_data: "cfg:w:28" },
        { text: "34", callback_data: "cfg:w:34" },
      ],
      [
        { text: "✓ Braille (TI-83)", callback_data: "cfg:theme:braille" },
        { text: "Wireframe ASCII", callback_data: "cfg:theme:ascii" },
      ],
      [
        { text: "✓ 🇬🇧 English", callback_data: "cfg:lang:en" },
        { text: "🇮🇷 فارسی", callback_data: "cfg:lang:fa" },
      ],
      [
        { text: "📏 Calibrate", callback_data: "act:cal" },
        { text: "🔄 Restart", callback_data: "sys:new" },
      ],
      [{ text: "◀ Back to Game", callback_data: "act:back" }],
    ]);
    assertKeyboardButtonsValid(kb24BrailleEn);

    const kb34AsciiFa = buildSettingsKeyboard(
      { width: 34, height: 18, theme: "ascii" },
      "fa",
    );
    expect(kb34AsciiFa.inline_keyboard[0]).toEqual([
      { text: "20", callback_data: "cfg:w:20" },
      { text: "24", callback_data: "cfg:w:24" },
      { text: "28", callback_data: "cfg:w:28" },
      { text: "✓ 34", callback_data: "cfg:w:34" },
    ]);
    expect(kb34AsciiFa.inline_keyboard[1]).toEqual([
      { text: "بریل (TI-83)", callback_data: "cfg:theme:braille" },
      { text: "✓ ASCII خطی", callback_data: "cfg:theme:ascii" },
    ]);
    expect(kb34AsciiFa.inline_keyboard[2]).toEqual([
      { text: "🇬🇧 English", callback_data: "cfg:lang:en" },
      { text: "✓ 🇮🇷 فارسی", callback_data: "cfg:lang:fa" },
    ]);
    expect(kb34AsciiFa.inline_keyboard[4]).toEqual([
      { text: "◀ بازگشت به بازی", callback_data: "act:back" },
    ]);
    assertKeyboardButtonsValid(kb34AsciiFa);
  });

  it("builds the calibration keyboard with preset buttons and localized back button", () => {
    const enKb = buildCalibrateKeyboard("en");
    expect(enKb.inline_keyboard).toEqual([
      [
        { text: "1: 20", callback_data: "cfg:w:20" },
        { text: "2: 24", callback_data: "cfg:w:24" },
        { text: "3: 28", callback_data: "cfg:w:28" },
        { text: "4: 34", callback_data: "cfg:w:34" },
      ],
      [{ text: "◀ Back to Game", callback_data: "act:back" }],
    ]);
    assertKeyboardButtonsValid(enKb);

    const faKb = buildCalibrateKeyboard("fa");
    expect(faKb.inline_keyboard[1]).toEqual([
      { text: "◀ بازگشت به بازی", callback_data: "act:back" },
    ]);
    assertKeyboardButtonsValid(faKb);
  });
});

function makeTestState(
  width: WidthPreset = 24,
  theme: ThemePalette = "braille",
  levelIndex = 0,
): GameState {
  const base = createInitialState({
    width,
    height: VIEWPORT_PRESETS[width].height,
    theme,
  }, levelIndex);
  return {
    ...base,
    player: {
      ...base.player,
      armor: base.player.armor ?? 0,
      maxArmor: base.player.maxArmor ?? 50,
      shells: base.player.shells ?? 0,
    },
    barrels: base.barrels ?? [],
  };
}

describe("formatGameMessage", () => {
  const widths: WidthPreset[] = [20, 24, 28, 34];
  const themes: ThemePalette[] = ["braille", "ascii"];

  for (const width of widths) {
    const preset = VIEWPORT_PRESETS[width];
    for (const theme of themes) {
      it(`preserves exact ${preset.width}x${preset.height} <pre> invariants in ${theme} theme`, () => {
        const base = makeTestState(preset.width, theme);

        const variants: GameState[] = [
          base,
          { ...base, muzzleFlash: true, lastAction: "shoot" },
          {
            ...base,
            showMap: true,
            player: { ...base.player, angle: Math.PI },
          },
          {
            ...base,
            player: { ...base.player, armor: 25, maxArmor: 50, shells: 4 },
            barrels: [{ id: "b1", x: 3.5, y: 4.5, alive: true }],
          },
          { ...base, status: "gameover", log: "YOU DIED! Game Over." },
          { ...base, status: "victory", log: "VICTORY! All 10 levels cleared!" },
        ];

        for (const variant of variants) {
          const msg = formatGameMessage(variant, "en");
          expect(msg.parse_mode).toBe("HTML");
          expect(msg.text.length).toBeLessThanOrEqual(4096);
          assertPreBufferInvariants(msg.text, preset.width, preset.height, theme);
        }
      });
    }
  }

  it("renders localized English and Persian HUDs with 1/10 level total and omits armor/shells when 0", () => {
    const base = makeTestState(24, "braille");
    const state: GameState = {
      ...base,
      totalKills: 3,
      player: {
        ...base.player,
        hp: 75,
        ammo: 11,
        armor: 0,
        maxArmor: 50,
        shells: 0,
      },
      barrels: [],
      log: "BANG! Imp down! Imp hits (-10 HP)!",
    };

    const enMsg = formatGameMessage(state, "en");
    expect(enMsg.text.split("\n")[0]).toBe(
      `❤️ HP 75/100  🔫 Ammo 11  💀 Kills 3  🚪 Lvl 1/${TOTAL_LEVELS}`,
    );
    expect(enMsg.text.split("\n")[0]).not.toContain("🛡");
    expect(enMsg.text.split("\n")[0]).not.toContain("💥");
    expect(enMsg.text.split("\n").at(-1)).toBe(
      "&gt; BANG! Imp down! Imp hits (-10 HP)!",
    );

    const faMsg = formatGameMessage(state, "fa");
    expect(faMsg.parse_mode).toBe("HTML");
    expect(faMsg.text.length).toBeLessThanOrEqual(4096);
    expect(faMsg.text.split("\n")[0]).toBe(
      `❤️ جان 75/100  🔫 تیر 11  💀 کشته 3  🚪 مرحله 1/${TOTAL_LEVELS}`,
    );
    expect(faMsg.text.split("\n").at(-1)).toBe(
      "&gt; بنگ! ایمپ از پا درآمد! | ضربه ایمپ (-10 جان)!",
    );
    assertPreBufferInvariants(faMsg.text, 24, 13, "braille");
  });

  it("conditionally renders armor (🛡) and shotgun shells (💥) in HUD only when > 0", () => {
    const base = makeTestState(24, "braille");

    const armorOnlyState: GameState = {
      ...base,
      player: { ...base.player, armor: 30, maxArmor: 50, shells: 0 },
    };
    const armorHud = formatGameMessage(armorOnlyState, "en").text.split("\n")[0]!;
    expect(armorHud).toBe(
      `❤️ HP 100/100  🛡 30  🔫 Ammo 16  💀 Kills 0  🚪 Lvl 1/${TOTAL_LEVELS}`,
    );
    expect(armorHud).not.toContain("💥");

    const shellsOnlyState: GameState = {
      ...base,
      player: { ...base.player, armor: 0, maxArmor: 50, shells: 6 },
    };
    const shellsHud = formatGameMessage(shellsOnlyState, "en").text.split("\n")[0]!;
    expect(shellsHud).toBe(
      `❤️ HP 100/100  🔫 Ammo 16  💥 6  💀 Kills 0  🚪 Lvl 1/${TOTAL_LEVELS}`,
    );
    expect(shellsHud).not.toContain("🛡");

    const bothState: GameState = {
      ...base,
      levelIndex: 9,
      totalKills: 12,
      player: { ...base.player, hp: 85, ammo: 14, armor: 45, maxArmor: 50, shells: 3 },
    };
    expect(formatGameMessage(bothState, "en").text.split("\n")[0]).toBe(
      `❤️ HP 85/100  🛡 45  🔫 Ammo 14  💥 3  💀 Kills 12  🚪 Lvl 10/${TOTAL_LEVELS}`,
    );
    expect(formatGameMessage(bothState, "fa").text.split("\n")[0]).toBe(
      `❤️ جان 85/100  🛡 45  🔫 تیر 14  💥 3  💀 کشته 12  🚪 مرحله 10/${TOTAL_LEVELS}`,
    );
  });

  it("escapes <, >, and & inside <pre> (minimap West/East) and bottom status log", () => {
    const base = makeTestState(24, "ascii");
    const westMapState: GameState = {
      ...base,
      showMap: true,
      player: { ...base.player, angle: Math.PI },
      log: "Imp < 5 & Demon > 2",
    };

    const westMsg = formatGameMessage(westMapState, "en");
    const westPre = extractPreInner(westMsg.text);
    expect(westPre).toContain("&lt;");
    assertValidPreEscaping(westPre);
    const decodedWest = assertPreBufferInvariants(westMsg.text, 24, 13, "ascii");
    expect(decodedWest.join("\n")).toContain("<");
    expect(westMsg.text.split("\n").at(-1)).toBe(
      "&gt; Imp &lt; 5 &amp; Demon &gt; 2",
    );

    const eastMapState: GameState = {
      ...base,
      showMap: true,
      player: { ...base.player, angle: 0 },
    };
    const eastMsg = formatGameMessage(eastMapState, "en");
    const eastPre = extractPreInner(eastMsg.text);
    expect(eastPre).toContain("&gt;");
    assertValidPreEscaping(eastPre);
    const decodedEast = assertPreBufferInvariants(eastMsg.text, 24, 13, "ascii");
    expect(decodedEast.join("\n")).toContain(">");
  });

  it("caps oversized logs at <= 4096 chars without splitting HTML entities", () => {
    const base = makeTestState(34, "braille");
    const hugeLogState: GameState = {
      ...base,
      log: "A<&>".repeat(1500),
    };

    const msg = formatGameMessage(hugeLogState, "en");
    expect(msg.text.length).toBeLessThanOrEqual(4096);
    assertPreBufferInvariants(msg.text, 34, 18, "braille");

    const afterPre = msg.text.slice(msg.text.indexOf("</pre>") + "</pre>".length);
    expect(afterPre).not.toContain("<");
    expect(afterPre).not.toContain(">");
    expect(UNESCAPED_AMP_RE.test(afterPre)).toBe(false);
  });
});

describe("Persian localization of 10 biomes, combat telegraphs, barrels, and pickups", () => {
  it("translates all 10 biome names in English->Persian and Entered/Cleared logs", () => {
    const expectedBiomes: Array<readonly [string, string]> = [
      ["Entry Airlock", "هوابند ورودی"],
      ["Rust Corridor", "راهرو زنگ‌زده"],
      ["Storage Bay", "انبار تجهیزات"],
      ["Reactor Hall", "سالن راکتور"],
      ["Blood Foundry", "ریخته‌گری خون"],
      ["Obsidian Crypt", "دخمه‌گاه ابسیدین"],
      ["Crossfire Deck", "عرشه آتش متقاطع"],
      ["Hellgate Ward", "بخش دروازه دوزخ"],
      ["Infernal Sanctum", "محراب جهنمی"],
      ["The Overlord Vault", "خزانه ارباب"],
    ];

    expectedBiomes.forEach(([enName, faName], index) => {
      expect(localizeLevelName(enName, "fa")).toBe(faName);
      expect(localizeLevelName(enName, "en")).toBe(enName);

      const entered = localizeLog(`Entered Level ${index + 1}: ${enName}.`, "fa");
      expect(entered).toBe(`وارد مرحله ${index + 1} شدید: ${faName}.`);

      const cleared = localizeLog(
        `Cleared! +15 HP +4 Ammo. Entered Level ${index + 1}: ${enName}.`,
        "fa",
      );
      expect(cleared).toContain("+15 جان +4 تیر");
      expect(cleared).toContain(`وارد مرحله ${index + 1} شدید: ${faName}.`);
    });
  });

  it("translates sight-aware telegraphs, barrels, Baron, armor, shells, and 10-level victory", () => {
    expect(localizeLog("Imp spotted you!", "fa")).toBe("ایمپ شما را دید!");
    expect(localizeLog("Demon spotted you!", "fa")).toBe("دیو شما را دید!");
    expect(localizeLog("Baron spotted you!", "fa")).toBe("بارون شما را دید!");

    expect(localizeLog("⚠ Imp aims!", "fa")).toBe("⚠ ایمپ نشانه گرفت!");
    expect(localizeLog("⚠ Demon aims from your Left!", "fa")).toBe(
      "⚠ دیو از سمت چپ نشانه گرفت!",
    );
    expect(localizeLog("⚠ Baron aims from Right!", "fa")).toBe(
      "⚠ بارون از سمت راست نشانه گرفت!",
    );
    expect(localizeLog("⚠ Imp aims from your Behind!", "fa")).toBe(
      "⚠ ایمپ از پشت سر نشانه گرفت!",
    );

    expect(localizeLog("⚠ Imp tracks you on your Left!", "fa")).toBe(
      "⚠ ایمپ از سمت چپ شما را دنبال می‌کند!",
    );
    expect(localizeLog("⚠ Demon tracks you on your Right!", "fa")).toBe(
      "⚠ دیو از سمت راست شما را دنبال می‌کند!",
    );
    expect(localizeLog("⚠ Baron tracks you on your Behind!", "fa")).toBe(
      "⚠ بارون از پشت سر شما را دنبال می‌کند!",
    );

    expect(localizeLog("BOOM! Barrel hit 2 enemies!", "fa")).toBe(
      "بوم! انفجار بشکه به 2 دشمن آسیب زد!",
    );
    expect(localizeLog("BOOM! Barrel hit 1 enemy!", "fa")).toBe(
      "بوم! انفجار بشکه به 1 دشمن آسیب زد!",
    );
    expect(localizeLog("BOOM! Barrel exploded.", "fa")).toBe(
      "بوم! بشکه منفجر شد.",
    );

    expect(localizeLog("BANG! Baron down! +15 HP +4 Ammo", "fa")).toBe(
      "بنگ! بارون از پا درآمد! +15 جان +4 تیر",
    );
    expect(localizeLog("Hit Baron (-30 HP).", "fa")).toBe(
      "ضربه به بارون (-30 جان).",
    );
    expect(localizeLog("Baron hits (-18 HP)!", "fa")).toBe(
      "ضربه بارون (-18 جان)!",
    );
    expect(localizeLog("Blocked by barrel.", "fa")).toBe(
      "مسیر توسط بشکه مسدود شد.",
    );
    expect(localizeLog("Blocked by Baron.", "fa")).toBe(
      "مسیر توسط بارون مسدود شد.",
    );

    expect(localizeLog("+25 Armor", "fa")).toBe("+25 زره");
    expect(localizeLog("Armor full (armor left).", "fa")).toBe(
      "زره کامل است (باقی ماند).",
    );
    expect(localizeLog("+4 Shotgun Shells", "fa")).toBe("+4 فشنگ شاتگان");
    expect(localizeLog("VICTORY! All 10 levels cleared!", "fa")).toBe(
      "پیروزی! تمام 10 مرحله پاکسازی شدند!",
    );
  });
});

describe("formatSettingsMessage and formatCalibrateMessage", () => {
  it("formats localized settings messages in English and Persian within 4096 chars", () => {
    const level2State = makeTestState(24, "braille", 1);
    const enMsg = formatSettingsMessage(level2State, "en");
    expect(enMsg.parse_mode).toBe("HTML");
    expect(enMsg.text.length).toBeLessThanOrEqual(4096);
    expect(enMsg.text).toContain("24x13");
    expect(enMsg.text).toContain("Braille (TI-83)");
    expect(enMsg.text).toContain(`2/${TOTAL_LEVELS}`);
    expect(enMsg.text).toContain(escapeHtml(level2State.levelName));
    expect(UNESCAPED_AMP_RE.test(enMsg.text)).toBe(false);
    assertKeyboardButtonsValid(enMsg.reply_markup);

    const escapedSettingsMsg = formatSettingsMessage(
      {
        ...level2State,
        levelName: "Pillars & Crossfire <Boss>",
        player: { ...level2State.player, armor: 20, shells: 3 },
      },
      "en",
    );
    expect(escapedSettingsMsg.text).toContain("Pillars &amp; Crossfire &lt;Boss&gt;");
    expect(escapedSettingsMsg.text).toContain("🛡 20");
    expect(escapedSettingsMsg.text).toContain("💥 3");

    const asciiFaState = {
      ...makeTestState(34, "ascii", 0),
      levelName: "Entry Airlock",
    };
    const faMsg = formatSettingsMessage(asciiFaState, "fa");
    expect(faMsg.parse_mode).toBe("HTML");
    expect(faMsg.text.length).toBeLessThanOrEqual(4096);
    expect(faMsg.text).toContain("34x18");
    expect(faMsg.text).toContain("ASCII خطی");
    expect(faMsg.text).toContain(`1/${TOTAL_LEVELS}`);
    expect(faMsg.text).toContain("هوابند ورودی");
    expect(faMsg.text).toContain("تنظیمات DOOM-TG");
    assertKeyboardButtonsValid(faMsg.reply_markup);
  });

  it("formats calibration screen with exact 20/24/28/34 pure-ASCII ruler lines in both languages", () => {
    for (const lang of ["en", "fa"] as const satisfies readonly BotLanguage[]) {
      const msg = formatCalibrateMessage(lang);
      expect(msg.parse_mode).toBe("HTML");
      expect(msg.text.length).toBeLessThanOrEqual(4096);

      const beforePre = msg.text.slice(0, msg.text.indexOf("<pre>")).trim();
      const headerLines = beforePre.split("\n");
      expect(headerLines.length).toBeGreaterThanOrEqual(1);
      expect(headerLines.length).toBeLessThanOrEqual(2);

      const rawPre = extractPreInner(msg.text);
      assertValidPreEscaping(rawPre);
      expect(ANSI_ESCAPE_RE.test(rawPre)).toBe(false);

      const rulerLines = unescapeHtml(rawPre).split("\n");
      expect(rulerLines).toHaveLength(4);
      expect(rulerLines.map((l) => l.length)).toEqual([20, 24, 28, 34]);
      for (const line of rulerLines) {
        expect(ASCII_LINE_RE.test(line)).toBe(true);
      }

      expect(rulerLines).toEqual([
        "1: 20 [============]",
        "2: 24 [================]",
        "3: 28 [====================]",
        "4: 34 [==========================]",
      ]);

      assertKeyboardButtonsValid(msg.reply_markup);
    }
  });
});

describe("onboarding, channel gate, and /help formatters", () => {
  it("formats bilingual /start language prompt with valid callbacks", () => {
    const msg = formatLanguagePromptMessage();
    expect(msg.parse_mode).toBe("HTML");
    expect(msg.text.length).toBeLessThanOrEqual(4096);
    expect(msg.text).toContain("DOOM-TG");
    expect(msg.text).toContain("خوش آمدید");
    expect(msg.reply_markup.inline_keyboard).toEqual([
      [
        { text: "🇬🇧 English", callback_data: "lang:en" },
        { text: "🇮🇷 فارسی", callback_data: "lang:fa" },
      ],
    ]);
    assertKeyboardButtonsValid(msg.reply_markup);
  });

  it("formats @Erfan_Builds channel gate message in English and Persian", () => {
    for (const lang of ["en", "fa"] as const satisfies readonly BotLanguage[]) {
      const msg = formatChannelJoinMessage(lang, "@Erfan_Builds");
      expect(msg.parse_mode).toBe("HTML");
      expect(msg.text.length).toBeLessThanOrEqual(4096);
      expect(msg.text).toContain("@Erfan_Builds");
      expect(msg.reply_markup.inline_keyboard).toHaveLength(3);
      expect(msg.reply_markup.inline_keyboard[0]?.[0]?.url).toBe(
        "https://t.me/Erfan_Builds",
      );
      expect(msg.reply_markup.inline_keyboard[1]?.[0]?.callback_data).toBe(
        "chk:join",
      );
      expect(msg.reply_markup.inline_keyboard[2]?.[0]?.callback_data).toBe(
        "act:lang",
      );
      assertKeyboardButtonsValid(msg.reply_markup);
    }
  });

  it("formats /help guide in English and Persian <= 3800/4096 chars with new mechanics", () => {
    const enRawHelp = getHelpText("en");
    expect(enRawHelp.length).toBeLessThanOrEqual(3800);

    const enHelp = formatHelpMessage("en");
    expect(enHelp.parse_mode).toBe("HTML");
    expect(enHelp.text.length).toBeLessThanOrEqual(4096);
    expect(enHelp.text).toContain("Braille");
    expect(enHelp.text).toContain("/calibrate");
    expect(enHelp.text).toContain("10 completely randomized levels");
    expect(enHelp.text).toContain("<code>!</code>");
    expect(enHelp.text).toContain("🛡");
    expect(enHelp.text).toContain("💥");
    expect(enHelp.text).toContain("Barons");
    expect(enHelp.text).toContain("Explosive Barrels");
    expect(UNESCAPED_AMP_RE.test(enHelp.text)).toBe(false);
    expect(enHelp.reply_markup.inline_keyboard).toEqual([
      [
        { text: "✓ 🇬🇧 English", callback_data: "help:en" },
        { text: "🇮🇷 فارسی", callback_data: "help:fa" },
      ],
    ]);
    assertKeyboardButtonsValid(enHelp.reply_markup);

    const faRawHelp = getHelpText("fa");
    expect(faRawHelp.length).toBeLessThanOrEqual(3800);

    const faHelp = formatHelpMessage("fa");
    expect(faHelp.parse_mode).toBe("HTML");
    expect(faHelp.text.length).toBeLessThanOrEqual(4096);
    expect(faHelp.text).toContain("راهنمای کامل");
    expect(faHelp.text).toContain("/calibrate");
    expect(faHelp.text).toContain("۱۰ مرحله کاملاً تصادفی");
    expect(faHelp.text).toContain("<code>!</code>");
    expect(faHelp.text).toContain("🛡");
    expect(faHelp.text).toContain("💥");
    expect(faHelp.text).toContain("بارون");
    expect(faHelp.text).toContain("بشکه‌های انفجاری");
    expect(UNESCAPED_AMP_RE.test(faHelp.text)).toBe(false);
    expect(faHelp.reply_markup.inline_keyboard).toEqual([
      [
        { text: "🇬🇧 English", callback_data: "help:en" },
        { text: "✓ 🇮🇷 فارسی", callback_data: "help:fa" },
      ],
    ]);
    assertKeyboardButtonsValid(faHelp.reply_markup);
  });
});
