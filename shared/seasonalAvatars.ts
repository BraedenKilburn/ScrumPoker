/**
 * Avatar emoji that rotate into the picker around US holidays and seasons.
 *
 * Every set here is always valid on the wire (see `isAvatarEmoji`), so an
 * avatar picked in December keeps working in January and nobody's clock or
 * time zone decides what the server accepts. Only the picker consults the
 * calendar, using the viewer's local date.
 */

interface CalendarDate {
  /** 1-12 */
  month: number;
  day: number;
}

interface SeasonalAvatarSet {
  id: string;
  name: string;
  /** The holiday itself, or the first day of a season. */
  anchor: (year: number) => CalendarDate;
  /** Days the set shows up before the anchor. */
  before: number;
  /** Days it stays after the anchor. */
  after: number;
  /** Holidays are listed before seasons in the picker. */
  kind: "holiday" | "season";
  emojis: readonly string[];
}

const fixed = (month: number, day: number) => (): CalendarDate => ({ month, day });

const SUN = 0;
const MON = 1;
const THU = 4;

/** The nth (1-based) given weekday of a month, e.g. the third Monday. */
function nthWeekday(month: number, weekday: number, n: number) {
  return (year: number): CalendarDate => {
    const first = new Date(Date.UTC(year, month - 1, 1)).getUTCDay();
    return { month, day: 1 + ((weekday - first + 7) % 7) + (n - 1) * 7 };
  };
}

/** The last given weekday of a month, e.g. the last Monday of May. */
function lastWeekday(month: number, weekday: number) {
  return (year: number): CalendarDate => {
    const days = new Date(Date.UTC(year, month, 0)).getUTCDate();
    const lastDay = new Date(Date.UTC(year, month - 1, days)).getUTCDay();
    return { month, day: days - ((lastDay - weekday + 7) % 7) };
  };
}

/** Western Easter Sunday (the anonymous Gregorian algorithm). */
export function easterSunday(year: number): CalendarDate {
  const a = year % 19;
  const b = Math.floor(year / 100);
  const c = year % 100;
  const d = Math.floor(b / 4);
  const e = b % 4;
  const f = Math.floor((b + 8) / 25);
  const g = Math.floor((b - f + 1) / 3);
  const h = (19 * a + b - d - g + 15) % 30;
  const i = Math.floor(c / 4);
  const k = c % 4;
  const l = (32 + 2 * e + 2 * i - h - k) % 7;
  const m = Math.floor((a + 11 * h + 22 * l) / 451);
  const month = Math.floor((h + l - 7 * m + 114) / 31);
  const day = ((h + l - 7 * m + 114) % 31) + 1;
  return { month, day };
}

export const seasonalAvatarSets = [
  {
    id: "new-year",
    name: "New Year",
    anchor: fixed(1, 1),
    before: 5,
    after: 6,
    kind: "holiday",
    emojis: ["🎆", "🎇", "🥂", "🍾", "🎊", "🥳", "🎉", "⏳"],
  },
  {
    id: "mlk-day",
    name: "Martin Luther King Jr. Day",
    anchor: nthWeekday(1, MON, 3),
    before: 7,
    after: 0,
    kind: "holiday",
    emojis: ["🕊️", "✊", "🎙️", "🤝", "📜", "💭"],
  },
  {
    id: "winter",
    name: "Winter",
    // December 1 through the end of February.
    anchor: fixed(12, 1),
    before: 0,
    after: 89,
    kind: "season",
    emojis: ["⛄", "❄️", "🌨️", "🧣", "🧤", "⛷️", "🏂", "☕"],
  },
  {
    id: "valentines-day",
    name: "Valentine's Day",
    anchor: fixed(2, 14),
    before: 13,
    after: 0,
    kind: "holiday",
    emojis: ["❤️", "💘", "💝", "💖", "💌", "🌹", "🍫", "💋"],
  },
  {
    id: "presidents-day",
    name: "Presidents' Day",
    anchor: nthWeekday(2, MON, 3),
    before: 6,
    after: 0,
    kind: "holiday",
    emojis: ["🎩", "🏛️", "🦅", "🇺🇸", "🗳️", "📜", "🍒", "⭐"],
  },
  {
    id: "st-patricks-day",
    name: "St. Patrick's Day",
    anchor: fixed(3, 17),
    before: 13,
    after: 0,
    kind: "holiday",
    emojis: ["☘️", "🍀", "🌈", "🪙", "🎻", "🍺", "🥔", "🇮🇪"],
  },
  {
    id: "easter",
    name: "Easter",
    anchor: easterSunday,
    before: 13,
    after: 1,
    kind: "holiday",
    emojis: ["🐣", "🐤", "🐰", "🥚", "🌷", "🧺", "🦋", "🐑"],
  },
  {
    id: "mothers-day",
    name: "Mother's Day",
    anchor: nthWeekday(5, SUN, 2),
    before: 6,
    after: 0,
    kind: "holiday",
    emojis: ["💐", "🌸", "🌷", "🫖", "💕", "🎀", "💌", "🧁"],
  },
  {
    id: "memorial-day",
    name: "Memorial Day",
    anchor: lastWeekday(5, MON),
    before: 6,
    after: 0,
    kind: "holiday",
    emojis: ["🎖️", "🇺🇸", "🕯️", "🪖", "🫡", "⭐"],
  },
  {
    id: "fathers-day",
    name: "Father's Day",
    anchor: nthWeekday(6, SUN, 3),
    before: 6,
    after: 0,
    kind: "holiday",
    emojis: ["👔", "🛠️", "🎣", "🍔", "⛳", "🏈", "🧔", "🏆"],
  },
  {
    id: "juneteenth",
    name: "Juneteenth",
    anchor: fixed(6, 19),
    before: 6,
    after: 0,
    kind: "holiday",
    emojis: ["✊", "🎉", "🍓", "📜", "🎶", "🥁", "🎺", "🍖"],
  },
  {
    id: "independence-day",
    name: "Independence Day",
    anchor: fixed(7, 4),
    before: 7,
    after: 1,
    kind: "holiday",
    emojis: ["🎆", "🎇", "🗽", "🌭", "🇺🇸", "🦅", "🍔", "🧨"],
  },
  {
    id: "labor-day",
    name: "Labor Day",
    anchor: nthWeekday(9, MON, 1),
    before: 6,
    after: 0,
    kind: "holiday",
    emojis: ["🛠️", "👷", "🧰", "⚒️", "🔧", "🏗️", "🏖️", "⛱️"],
  },
  {
    id: "indigenous-peoples-day",
    name: "Indigenous Peoples' Day",
    anchor: nthWeekday(10, MON, 2),
    before: 6,
    after: 0,
    kind: "holiday",
    emojis: ["🌽", "🧭", "🗺️", "⛵", "🌎", "🏞️"],
  },
  {
    id: "halloween",
    name: "Halloween",
    anchor: fixed(10, 31),
    before: 30,
    after: 1,
    kind: "holiday",
    emojis: [
      "🎃",
      "👻",
      "🦇",
      "🕷️",
      "🕸️",
      "💀",
      "☠️",
      "🧙",
      "🧛",
      "🧟",
      "🍬",
      "🍭",
      "🌕",
      "🐈‍⬛",
      "🔮",
      "🪦",
    ],
  },
  {
    id: "veterans-day",
    name: "Veterans Day",
    anchor: fixed(11, 11),
    before: 6,
    after: 0,
    kind: "holiday",
    emojis: ["🎖️", "🇺🇸", "🪖", "🫡", "⭐", "🦅"],
  },
  {
    id: "thanksgiving",
    name: "Thanksgiving",
    anchor: nthWeekday(11, THU, 4),
    before: 13,
    after: 3,
    kind: "holiday",
    emojis: ["🦃", "🥧", "🌽", "🍂", "🍁", "🍗", "🥔", "🏈"],
  },
  {
    id: "christmas",
    name: "Christmas & Hanukkah",
    anchor: fixed(12, 25),
    // From December 1, which also covers Hanukkah in most years.
    before: 24,
    after: 1,
    kind: "holiday",
    emojis: [
      "🎄",
      "🎅",
      "🤶",
      "🧑‍🎄",
      "🎁",
      "🦌",
      "🛷",
      "🍪",
      "🥛",
      "🧦",
      "🔔",
      "🌟",
      "✨",
      "🎀",
      "🕯️",
      "🕎",
    ],
  },
] as const satisfies readonly SeasonalAvatarSet[];

export type SeasonalAvatarEmoji = (typeof seasonalAvatarSets)[number]["emojis"][number];

export const seasonalAvatarEmojis: readonly SeasonalAvatarEmoji[] = [
  ...new Set(seasonalAvatarSets.flatMap((set) => set.emojis)),
];

export interface ActiveSeasonalSet {
  id: string;
  name: string;
  kind: "holiday" | "season";
  /** Days from today to the anchor (0 on the day, negative once passed); orders the sets. */
  daysUntil: number;
  emojis: readonly SeasonalAvatarEmoji[];
}

const MS_PER_DAY = 86_400_000;

function dayNumber(year: number, { month, day }: CalendarDate) {
  return Date.UTC(year, month - 1, day) / MS_PER_DAY;
}

/**
 * The sets in season on `today`'s local calendar date, holidays first and
 * soonest first. Checks the neighbouring years too, so New Year shows up in
 * late December and Winter carries on into February.
 */
export function activeSeasonalSets(today: Date): ActiveSeasonalSet[] {
  const year = today.getFullYear();
  const todayNumber = dayNumber(year, { month: today.getMonth() + 1, day: today.getDate() });
  const active: ActiveSeasonalSet[] = [];

  for (const set of seasonalAvatarSets) {
    for (const candidate of [year - 1, year, year + 1]) {
      const daysUntil = dayNumber(candidate, set.anchor(candidate)) - todayNumber;
      if (daysUntil <= set.before && -daysUntil <= set.after) {
        active.push({ id: set.id, name: set.name, kind: set.kind, daysUntil, emojis: set.emojis });
        break;
      }
    }
  }

  return active.sort(
    (a, b) =>
      Number(a.kind === "season") - Number(b.kind === "season") || a.daysUntil - b.daysUntil,
  );
}
