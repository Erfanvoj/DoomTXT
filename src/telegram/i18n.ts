/**
 * Bilingual localization (English & Persian) for DOOM-TG Telegram UI,
 * onboarding/channel gate, /help guide, and engine log translation.
 */

export type BotLanguage = "en" | "fa";

const HTML_ESCAPES: Record<string, string> = {
  "&": "&amp;",
  "<": "&lt;",
  ">": "&gt;",
};

/**
 * Escapes HTML special characters (`&`, `<`, `>`) for Telegram `parse_mode: "HTML"`.
 */
export function escapeHtml(text: string): string {
  return text.replace(/[&<>]/g, (ch) => HTML_ESCAPES[ch] ?? ch);
}

/**
 * Bilingual `/start` onboarding prompt asking the user to pick English or Persian.
 */
export function getLanguagePromptText(): string {
  return [
    "🎮 <b>Welcome to DOOM-TG!</b>",
    "A turn-based 3D wireframe raycaster running inside a single Telegram message.",
    "Choose your preferred language (🇬🇧 English / 🇮🇷 فارسی):",
    "",
    "🎮 <b>به DOOM-TG خوش آمدید!</b>",
    "یک بازی سه‌بعدی نوبتی (شبیه Superhot) داخل همین یک پیام تلگرام.",
    "زبان مورد نظر خود را انتخاب کنید (🇬🇧 English / 🇮🇷 فارسی):",
  ].join("\n");
}

/**
 * Channel membership prompt shown before starting gameplay.
 */
export function getChannelJoinText(
  lang: BotLanguage,
  channelHandle = "@Erfan_Builds",
): string {
  const safeHandle = escapeHtml(channelHandle);
  if (lang === "fa") {
    return [
      "📢 <b>عضویت در کانال الزامی است</b>",
      "",
      `برای بازی کردن <b>DOOM-TG</b>، ابتدا باید در کانال ${safeHandle} عضو شوید:`,
      `۱. روی دکمه <b>عضویت در ${safeHandle}</b> بزنید و به کانال بپیوندید.`,
      "۲. به ربات برگردید و دکمه <b>✅ عضو شدم — بررسی</b> را لمس کنید.",
    ].join("\n");
  }

  return [
    "📢 <b>Channel Membership Required</b>",
    "",
    `To play <b>DOOM-TG</b>, please join ${safeHandle} first:`,
    `1. Tap <b>Join ${safeHandle}</b> below and join the channel.`,
    "2. Return here and tap <b>✅ I Joined — Verify</b>.",
  ].join("\n");
}

/**
 * Short toast shown when the user has not joined `@Erfan_Builds` yet (<= 120 chars).
 */
export function getChannelNotJoinedToast(lang: BotLanguage): string {
  return lang === "fa"
    ? "❌ هنوز عضو @Erfan_Builds نشده‌اید. ابتدا عضو شوید و دوباره بزنید!"
    : "❌ You haven't joined @Erfan_Builds yet. Join the channel and try again!";
}

/**
 * Short toast shown when Telegram cannot verify channel membership right now (<= 120 chars).
 */
export function getChannelCheckErrorToast(lang: BotLanguage): string {
  return lang === "fa"
    ? "⚠️ امکان بررسی عضویت نیست (ربات باید ادمین کانال باشد). کمی بعد تلاش کنید."
    : "⚠️ Cannot verify membership right now (bot may need channel admin). Try again.";
}

/**
 * Short toast shown once channel membership is verified (<= 120 chars).
 */
export function getChannelWelcomeToast(lang: BotLanguage): string {
  return lang === "fa"
    ? "✅ عضویت تایید شد! به DOOM-TG خوش آمدید — مرحله ۱ آماده است."
    : "✅ Membership verified! Welcome to DOOM-TG — loading Level 1!";
}

/**
 * Helper to localize a join-channel button for an arbitrary channel handle.
 */
export function getJoinChannelBtnLabel(
  lang: BotLanguage,
  channelHandle = "@Erfan_Builds",
): string {
  return lang === "fa"
    ? `📢 عضویت در ${channelHandle}`
    : `📢 Join ${channelHandle}`;
}

/**
 * Complete localized `/help` guide in Telegram HTML (strictly <= 3800 chars).
 */
export function getHelpText(lang: BotLanguage): string {
  if (lang === "fa") {
    return [
      "📖 <b>راهنمای کامل DOOM-TG</b>",
      "",
      "⏱ <b>گیم‌پلی نوبتی (سبک Superhot):</b>",
      "این یک بازی تیراندازی اول‌شخص سه‌بعدی داخل یک پیام تلگرام است. زمان و دشمنان فقط وقتی حرکت می‌کنند که شما حرکت یا شلیک کنید؛ پس با آرامش تصمیم بگیرید! هر بازی شامل <b>۱۰ مرحله کاملاً تصادفی</b> است.",
      "",
      "👁 <b>خواندن نمای سه‌بعدی:</b>",
      "• <b>دیوارها:</b> به‌صورت قاب خطی توخالی (Wireframe) با خطوط عمودی گوشه‌ها و مرز سقف/کف رسم می‌شوند تا عمق راهروها واضح باشد.",
      "• <b>درِ خروجی (<code>╬</code> / قاب در):</b> تا وقتی دشمنی در طبقه زنده باشد قفل می‌ماند. پس از پاکسازی، وارد در شوید تا جایزه طبقه (<code>+15 جان</code>، <code>+4 تیر</code>) را بگیرید.",
      "• <b>دشمنان و هشدار <code>!</code>:</b> <b>ایمپ‌ها</b> (<code>Y</code> / <code>i</code>)، <b>دیوها</b> (<code>M</code> / <code>{X}</code>) و رئیس‌های <b>بارون</b> (<code>B</code> / <code>/W\\</code> در طبقات بالا). دشمنان فقط با دید مستقیم شما را می‌بینند و پیش از حمله علامت <code>!</code> نشان می‌دهند — پشت ستون پناه بگیرید یا زودتر شلیک کنید!",
      "• <b>آیتم‌ها و بشکه‌ها:</b> <code>+</code> بسته درمان، <code>=</code> جعبه تیر، <code>A</code> زره (<code>🛡</code> جذب ۵۰٪ آسیب)، <code>S</code> فشنگ شاتگان (<code>💥</code> شلیک عریض و سنگین) و بشکه‌های انفجاری (<code>[O]</code> / <code>o</code> — با شلیک منفجر می‌شوند و به دشمنان اطراف آسیب می‌زنند!).",
      "• <b>اسلحه و HUD:</b> تفنگ پایین صفحه هنگام شلیک یک نوبت شعله نشان می‌دهد. نوار بالا ❤️ جان، 🛡 زره، 🔫 تیر، 💥 شاتگان، 💀 کشته‌ها و 🚪 مرحله (<code>1/10</code>) را نمایش می‌دهد.",
      "",
      "🎮 <b>کنترل‌های صفحه‌کلید زیر پیام:</b>",
      "• <code>↺</code> / <code>↻</code> : چرخش به چپ / راست (۳۰ درجه)",
      "• <code>▲</code> / <code>▼</code> : حرکت به جلو / عقب",
      "• <code>◀</code> / <code>▶</code> : حرکت جانبی (Strafe) به چپ / راست",
      "• <code>🔥 شلیک</code> : شلیک شاتگان (اگر 💥 &gt; 0 باشد) یا کلت به هدف وسط صفحه",
      "• <code>🗺 نقشه</code> : باز/بسته کردن نقشه دوبعدی از بالا (نوبت دشمن را جلو نمی‌برد)",
      "• <code>⚙ منو</code> : تنظیم عرض، حالت نمایش، زبان و شروع مجدد (رایگان بدون مصرف نوبت)",
      "",
      "🖥 <b>حالت‌های نمایش و کالیبراسیون:</b>",
      "• <b>حالت A — بریل (TI-83):</b> پیش‌فرض با نقاط پیکسلی ۲×۴ برای دیوارهای خطی بسیار تمیز.",
      "• <b>حالت B — ASCII خطی:</b> جایگزین خالص با کاراکترهای ساده اگر فونت گوشی شما نقاط بریل را تراز نشان نمی‌دهد.",
      "• <b>عرض صفحه (<code>/calibrate</code>):</b> گزینه‌های <code>20</code> (کوچک)، <code>24</code> (موبایل — پیش‌فرض)، <code>28</code> (گوشی بزرگ) و <code>34</code> (دسکتاپ). پهن‌ترین خطی را انتخاب کنید که در یک سطر بماند.",
      "",
      "⌨️ <b>دستورات ربات:</b>",
      "• <code>/start</code> — شروع بازی یا تغییر زبان",
      "• <code>/help</code> — نمایش همین راهنما",
      "• <code>/calibrate</code> — کالیبراسیون عرض صفحه",
      "• <code>/reset</code> — شروع بازی تصادفی جدید از مرحله ۱",
    ].join("\n");
  }

  return [
    "📖 <b>DOOM-TG Field Manual</b>",
    "",
    "⏱ <b>Turn-Based Mechanic (Superhot-Style):</b>",
    "DOOM-TG is a 3D raycaster running inside a single Telegram message. Time only moves when you move, turn, or fire — enemies freeze while you plan your next step! Every run generates <b>10 completely randomized levels</b>.",
    "",
    "👁 <b>Reading the 3D Viewport:</b>",
    "• <b>Walls:</b> Hollow wireframe edges with vertical corner seams so corridors and depth stay crisp on small screens.",
    "• <b>Exit Door (<code>╬</code> / framed door):</b> Locked while any enemy on the floor is alive. Clear all enemies, then step into the exit for a floor-clear bonus (<code>+15 HP</code>, <code>+4 Ammo</code>).",
    "• <b>Enemies &amp; <code>!</code> Telegraph:</b> <b>Imps</b> (<code>Y</code> / <code>i</code>), tougher <b>Demons</b> (<code>M</code> / <code>{X}</code>), and mini-boss <b>Barons</b> (<code>B</code> / <code>/W\\</code> on deep floors). Enemies only spot you with line of sight and flash a <code>!</code> warning before attacking — step behind cover or shoot before they fire!",
    "• <b>Pickups &amp; Hazards:</b> <code>+</code> Medkit (HP), <code>=</code> Ammo, <code>A</code> Armor (<code>🛡</code> absorbs 50% damage), <code>S</code> Shotgun Shells (<code>💥</code> wide-cone heavy blast), and Explosive Barrels (<code>[O]</code> / <code>o</code> — shoot to detonate AoE chain blasts!).",
    "• <b>Weapon &amp; HUD:</b> Your bottom-center gun flashes for 1 turn when firing. The HUD bar tracks ❤️ HP, 🛡 Armor, 🔫 Ammo, 💥 Shells, 💀 Kills, and 🚪 Level (<code>1/10</code>).",
    "",
    "🎮 <b>Inline Controls:</b>",
    "• <code>↺</code> / <code>↻</code> : Turn Left / Right (30°)",
    "• <code>▲</code> / <code>▼</code> : Move Forward / Backward",
    "• <code>◀</code> / <code>▶</code> : Strafe Left / Right",
    "• <code>🔥 SHOOT</code> : Fire Shotgun Shells (when 💥 &gt; 0) or Pistol down center aim",
    "• <code>🗺 Map</code> : Toggle 2D top-down minimap (free action — no enemy turn)",
    "• <code>⚙ Menu</code> : Open settings, language &amp; restart (free action — no enemy turn)",
    "",
    "🖥 <b>Display Modes &amp; Calibration:</b>",
    "• <b>Option A — Braille (TI-83):</b> Default high-res 2×4 sub-pixel wireframe using Unicode Braille dots.",
    "• <b>Option B — Wireframe ASCII:</b> Pure-ASCII fallback if Braille characters misalign on your phone font.",
    "• <b>Viewport Width (<code>/calibrate</code>):</b> Presets <code>20</code> (Tiny), <code>24</code> (Mobile Safe — default), <code>28</code> (Large Phone), <code>34</code> (Desktop). Pick the widest bar that fits on one line.",
    "",
    "⌨️ <b>Commands:</b>",
    "• <code>/start</code> — Launch game or language onboarding",
    "• <code>/help</code> — Show this guide",
    "• <code>/calibrate</code> — Test screen width &amp; fix wrapping",
    "• <code>/reset</code> — Start a fresh randomized 10-level run",
  ].join("\n");
}

export interface UiLabels {
  // Game controller buttons & HUD labels
  shootBtn: string;
  mapBtn: string;
  menuBtn: string;
  playAgainBtn: string;
  hpLabel: string;
  armorLabel: string;
  ammoLabel: string;
  shellsLabel: string;
  killsLabel: string;
  lvlLabel: string;

  // Settings menu title/labels & buttons
  settingsTitle: string;
  settingsPrompt: string;
  widthLabel: string;
  themeLabel: string;
  brailleTheme: string;
  asciiTheme: string;
  langLabel: string;
  langDisplayName: string;
  statusLabel: string;
  switchLangBtn: string;
  calibrateBtn: string;
  restartBtn: string;
  backBtn: string;

  // Calibration screen
  calibrateTitle: string;
  calibratePrompt: string;
  calibrateBackBtn: string;

  // Channel gate buttons
  joinChannelBtn: string;
  iveJoinedBtn: string;
  changeLangBtn: string;

  // Help & language toggle buttons
  helpBtn: string;
  langEnBtn: string;
  langFaBtn: string;

  // Callback toasts
  slowDownToast: string;
  sessionExpiredToast: string;
  unknownActionToast: string;
  unavailableToast: string;
  updateFailedToast: string;
  languageSavedToast: string;
}

const EN_LABELS: UiLabels = {
  shootBtn: "🔥 SHOOT",
  mapBtn: "🗺 Map",
  menuBtn: "⚙ Menu",
  playAgainBtn: "🔄 Play Again",
  hpLabel: "HP",
  armorLabel: "Armor",
  ammoLabel: "Ammo",
  shellsLabel: "Shells",
  killsLabel: "Kills",
  lvlLabel: "Lvl",

  settingsTitle: "⚙ DOOM-TG Settings",
  settingsPrompt: "Select a viewport width, display mode, or language:",
  widthLabel: "Viewport",
  themeLabel: "Display Mode",
  brailleTheme: "Braille (TI-83)",
  asciiTheme: "Wireframe ASCII",
  langLabel: "Language",
  langDisplayName: "🇬🇧 English",
  statusLabel: "Status",
  switchLangBtn: "🇮🇷 فارسی / Language",
  calibrateBtn: "📏 Calibrate",
  restartBtn: "🔄 Restart",
  backBtn: "◀ Back to Game",

  calibrateTitle: "📏 Viewport Calibration",
  calibratePrompt: "Tap the widest bar below that stays on ONE line without wrapping:",
  calibrateBackBtn: "◀ Back to Game",

  joinChannelBtn: "📢 Join @Erfan_Builds",
  iveJoinedBtn: "✅ I Joined — Verify",
  changeLangBtn: "🌐 Change Language",

  helpBtn: "📖 Help",
  langEnBtn: "🇬🇧 English",
  langFaBtn: "🇮🇷 فارسی",

  slowDownToast: "Slow down!",
  sessionExpiredToast: "Session expired — started new run!",
  unknownActionToast: "Unknown action",
  unavailableToast: "Message unavailable. Send /start.",
  updateFailedToast: "Could not update message. Send /start.",
  languageSavedToast: "🇬🇧 Language set to English",
};

const FA_LABELS: UiLabels = {
  shootBtn: "🔥 شلیک",
  mapBtn: "🗺 نقشه",
  menuBtn: "⚙ منو",
  playAgainBtn: "🔄 بازی مجدد",
  hpLabel: "جان",
  armorLabel: "زره",
  ammoLabel: "تیر",
  shellsLabel: "شاتگان",
  killsLabel: "کشته",
  lvlLabel: "مرحله",

  settingsTitle: "⚙ تنظیمات DOOM-TG",
  settingsPrompt: "عرض صفحه، حالت نمایش یا زبان را انتخاب کنید:",
  widthLabel: "ابعاد صفحه",
  themeLabel: "حالت نمایش",
  brailleTheme: "بریل (TI-83)",
  asciiTheme: "ASCII خطی",
  langLabel: "زبان",
  langDisplayName: "🇮🇷 فارسی",
  statusLabel: "وضعیت",
  switchLangBtn: "🇬🇧 English / تغییر زبان",
  calibrateBtn: "📏 تنظیم عرض",
  restartBtn: "🔄 شروع مجدد",
  backBtn: "◀ بازگشت به بازی",

  calibrateTitle: "📏 تنظیم عرض صفحه",
  calibratePrompt:
    "بزرگ‌ترین خط زیر را که در یک سطر (بدون شکستن) جا می‌شود انتخاب کنید:",
  calibrateBackBtn: "◀ بازگشت به بازی",

  joinChannelBtn: "📢 عضویت در @Erfan_Builds",
  iveJoinedBtn: "✅ عضو شدم — بررسی",
  changeLangBtn: "🌐 تغییر زبان",

  helpBtn: "📖 راهنما",
  langEnBtn: "🇬🇧 English",
  langFaBtn: "🇮🇷 فارسی",

  slowDownToast: "کمی آهسته‌تر!",
  sessionExpiredToast: "نشست منقضی شد — بازی جدید شروع شد!",
  unknownActionToast: "دستور نامعتبر",
  unavailableToast: "پیام در دسترس نیست. /start را بفرستید.",
  updateFailedToast: "بروزرسانی پیام ممکن نشد. /start را بفرستید.",
  languageSavedToast: "🇮🇷 زبان به فارسی تغییر یافت",
};

/**
 * Returns localized UI labels and button strings for English or Persian.
 */
export function getUiLabels(lang: BotLanguage): UiLabels {
  return lang === "fa" ? FA_LABELS : EN_LABELS;
}

const LEVEL_NAMES_FA: Record<string, string> = {
  // 10 procedural biomes
  "Entry Airlock": "هوابند ورودی",
  "Rust Corridor": "راهرو زنگ‌زده",
  "Storage Bay": "انبار تجهیزات",
  "Reactor Hall": "سالن راکتور",
  "Blood Foundry": "ریخته‌گری خون",
  "Obsidian Crypt": "دخمه‌گاه ابسیدین",
  "Crossfire Deck": "عرشه آتش متقاطع",
  "Hellgate Ward": "بخش دروازه دوزخ",
  "Infernal Sanctum": "محراب جهنمی",
  "The Overlord Vault": "خزانه ارباب",
  // Legacy level names (backward compatibility)
  "Entry Corridor": "راهرو ورودی",
  "Pillars & Crossfire": "ستون‌ها و آتش متقاطع",
  "The Vault": "گنجینه",
};

const ENEMY_NAMES_FA: Record<string, string> = {
  Imp: "ایمپ",
  Demon: "دیو",
  Baron: "بارون",
};

const THEME_NAMES_FA: Record<string, string> = {
  braille: "بریل (TI-83)",
  ascii: "ASCII خطی",
  shade: "بریل (TI-83)",
  blocks: "بریل (TI-83)",
};

function translateLevelNameFa(name: string): string {
  const trimmed = name.trim();
  return LEVEL_NAMES_FA[trimmed] ?? trimmed;
}

/**
 * Localizes a floor biome name into Persian when `lang === "fa"`.
 */
export function localizeLevelName(name: string, lang: BotLanguage): string {
  return lang === "fa" ? translateLevelNameFa(name) : name;
}

function translateEnemyFa(name: string): string {
  return ENEMY_NAMES_FA[name] ?? name;
}

function translateDirectionFromFa(dir: string): string {
  switch (dir) {
    case "Left":
      return "از سمت چپ";
    case "Right":
      return "از سمت راست";
    case "Behind":
      return "از پشت سر";
    default:
      return dir;
  }
}

function translateThemeFa(name: string): string {
  const key = name.trim().toLowerCase();
  return THEME_NAMES_FA[key] ?? name.trim();
}

interface LogTranslationRule {
  pattern: RegExp;
  translate: (match: RegExpExecArray) => string;
}

const LOG_TRANSLATION_RULES: readonly LogTranslationRule[] = [
  {
    pattern: /Cleared! \+(\d+) HP \+(\d+) Ammo\.\s*Entered Level (\d+): ([^\n.]+)\.?/y,
    translate: (m) =>
      `پاکسازی شد! +${m[1]!} جان +${m[2]!} تیر. وارد مرحله ${m[3]!} شدید: ${translateLevelNameFa(m[4]!)}.`,
  },
  {
    pattern: /Cleared! \+(\d+) HP \+(\d+) Ammo\.?/y,
    translate: (m) => `پاکسازی شد! +${m[1]!} جان +${m[2]!} تیر.`,
  },
  {
    pattern: /Entered Level (\d+): ([^\n.]+)\.?/y,
    translate: (m) =>
      `وارد مرحله ${m[1]!} شدید: ${translateLevelNameFa(m[2]!)}.`,
  },
  {
    pattern: /Moved to \(([^,]+),\s*([^)]+)\)\.?/y,
    translate: (m) => `حرکت به (${m[1]!.trim()}, ${m[2]!.trim()}).`,
  },
  {
    pattern: /Turned left\.?/y,
    translate: () => "چرخش به چپ.",
  },
  {
    pattern: /Turned right\.?/y,
    translate: () => "چرخش به راست.",
  },
  {
    pattern: /Strafed left\.?/y,
    translate: () => "حرکت جانبی به چپ.",
  },
  {
    pattern: /Strafed right\.?/y,
    translate: () => "حرکت جانبی به راست.",
  },
  {
    pattern: /Blocked by wall\.?/y,
    translate: () => "به دیوار برخورد کردید.",
  },
  {
    pattern: /Blocked by barrel\.?/y,
    translate: () => "مسیر توسط بشکه مسدود شد.",
  },
  {
    pattern: /Blocked by (Imp|Demon|Baron)\.?/y,
    translate: (m) => `مسیر توسط ${translateEnemyFa(m[1]!)} مسدود شد.`,
  },
  {
    pattern: /Exit locked! Defeat (\d+) enem(?:y|ies)\.?/y,
    translate: (m) => `در خروجی قفل است! ${m[1]!} دشمن را شکست دهید.`,
  },
  {
    pattern: /BOOM! Barrel hit (\d+) enem(?:y|ies)!?/y,
    translate: (m) => `بوم! انفجار بشکه به ${m[1]!} دشمن آسیب زد!`,
  },
  {
    pattern: /BOOM! Barrel exploded\.?/y,
    translate: () => "بوم! بشکه منفجر شد.",
  },
  {
    pattern: /BANG! (Imp|Demon|Baron) down!\s*\+(\d+) HP \+(\d+) Ammo\.?/y,
    translate: (m) =>
      `بنگ! ${translateEnemyFa(m[1]!)} از پا درآمد! +${m[2]!} جان +${m[3]!} تیر`,
  },
  {
    pattern: /BANG! (Imp|Demon|Baron) down!?/y,
    translate: (m) => `بنگ! ${translateEnemyFa(m[1]!)} از پا درآمد!`,
  },
  {
    pattern: /Hit (Imp|Demon|Baron) \(-(\d+) HP\)\.?/y,
    translate: (m) => `ضربه به ${translateEnemyFa(m[1]!)} (-${m[2]!} جان).`,
  },
  {
    pattern: /BANG! Missed\.?/y,
    translate: () => "بنگ! خطا رفت.",
  },
  {
    pattern: /Click! Out of ammo\.?/y,
    translate: () => "تیک! تیر تمام شد.",
  },
  {
    pattern: /HP full \(medkit left\)\.?/y,
    translate: () => "جان کامل است (بسته درمان باقی ماند).",
  },
  {
    pattern: /\+(\d+) HP \(Medkit\)/y,
    translate: (m) => `+${m[1]!} جان (بسته درمان)`,
  },
  {
    pattern: /Armor full \(armor left\)\.?/y,
    translate: () => "زره کامل است (باقی ماند).",
  },
  {
    pattern: /\+(\d+) Armor\.?/y,
    translate: (m) => `+${m[1]!} زره`,
  },
  {
    pattern: /\+(\d+) Shotgun Shells?\.?/y,
    translate: (m) => `+${m[1]!} فشنگ شاتگان`,
  },
  {
    pattern: /\+(\d+) Ammo/y,
    translate: (m) => `+${m[1]!} تیر`,
  },
  {
    pattern: /(Imp|Demon|Baron) spotted you!?/y,
    translate: (m) => `${translateEnemyFa(m[1]!)} شما را دید!`,
  },
  {
    pattern: /(?:⚠\s*)?(Imp|Demon|Baron) aims from (?:your )?(Left|Right|Behind)!?/y,
    translate: (m) =>
      `⚠ ${translateEnemyFa(m[1]!)} ${translateDirectionFromFa(m[2]!)} نشانه گرفت!`,
  },
  {
    pattern: /(?:⚠\s*)?(Imp|Demon|Baron) aims!?/y,
    translate: (m) => `⚠ ${translateEnemyFa(m[1]!)} نشانه گرفت!`,
  },
  {
    pattern: /(?:⚠\s*)?(Imp|Demon|Baron) tracks you on (?:your )?(Left|Right|Behind)!?/y,
    translate: (m) =>
      `⚠ ${translateEnemyFa(m[1]!)} ${translateDirectionFromFa(m[2]!)} شما را دنبال می‌کند!`,
  },
  {
    pattern: /(?:⚠\s*)?(Imp|Demon|Baron) closing on (?:your )?(Left|Right|Behind)!?/y,
    translate: (m) =>
      `⚠ ${translateEnemyFa(m[1]!)} ${translateDirectionFromFa(m[2]!)} نزدیک می‌شود!`,
  },
  {
    pattern: /(Imp|Demon|Baron) hits \(-(\d+) HP\)!?/y,
    translate: (m) => `ضربه ${translateEnemyFa(m[1]!)} (-${m[2]!} جان)!`,
  },
  {
    pattern: /YOU DIED! Game Over\.?/y,
    translate: () => "شما کشته شدید! بازی تمام شد.",
  },
  {
    pattern: /VICTORY! All (\d+) levels cleared!?/y,
    translate: (m) => `پیروزی! تمام ${m[1]!} مرحله پاکسازی شدند!`,
  },
  {
    pattern: /VICTORY! All levels cleared!?/y,
    translate: () => "پیروزی! تمام مراحل پاکسازی شدند!",
  },
  {
    pattern: /Waited 1 turn\.?/y,
    translate: () => "یک نوبت صبر کردید.",
  },
  {
    pattern: /Minimap ON\.?/y,
    translate: () => "نقشه کوچک روشن شد.",
  },
  {
    pattern: /Minimap OFF\.?/y,
    translate: () => "نقشه کوچک خاموش شد.",
  },
  {
    pattern: /Minimap opened\.?/y,
    translate: () => "نقشه کوچک باز شد.",
  },
  {
    pattern: /Minimap closed\.?/y,
    translate: () => "نقشه کوچک بسته شد.",
  },
  {
    pattern: /Viewport set to ([0-9]+x[0-9]+)\.?/y,
    translate: (m) => `ابعاد صفحه روی ${m[1]!} تنظیم شد.`,
  },
  {
    pattern: /Theme set to ([a-zA-Z0-9_-]+)\.?/y,
    translate: (m) => `حالت نمایش روی ${translateThemeFa(m[1]!)} تنظیم شد.`,
  },
];

/**
 * Localizes single or compound engine status logs into Persian when `lang === "fa"`.
 * Returns `log` unchanged when `lang === "en"`.
 */
export function localizeLog(log: string, lang: BotLanguage): string {
  if (lang === "en" || log.length === 0) {
    return log;
  }

  const trimmed = log.trim();
  if (trimmed.length === 0) {
    return log;
  }

  const parts: Array<{ text: string; matched: boolean }> = [];
  let pos = 0;

  while (pos < trimmed.length) {
    const ch = trimmed[pos]!;
    if (ch === " " || ch === "\t" || ch === "\r" || ch === "\n") {
      pos += 1;
      continue;
    }

    let matchedRule = false;
    for (const rule of LOG_TRANSLATION_RULES) {
      rule.pattern.lastIndex = pos;
      const match = rule.pattern.exec(trimmed);
      if (match !== null && match[0].length > 0) {
        parts.push({ text: rule.translate(match), matched: true });
        pos = rule.pattern.lastIndex;
        matchedRule = true;
        break;
      }
    }

    if (!matchedRule) {
      let nextPos = pos + 1;
      while (nextPos < trimmed.length && !/\s/.test(trimmed[nextPos]!)) {
        nextPos += 1;
      }
      parts.push({ text: trimmed.slice(pos, nextPos), matched: false });
      pos = nextPos;
    }
  }

  if (parts.length === 0) {
    return log;
  }

  let result = parts[0]!.text;
  for (let i = 1; i < parts.length; i++) {
    const prev = parts[i - 1]!;
    const curr = parts[i]!;
    const sep = prev.matched && curr.matched ? " | " : " ";
    result += `${sep}${curr.text}`;
  }
  return result;
}
