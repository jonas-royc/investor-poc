// Port of ROYC apps/api/libs/services/src/document-citations/verify-cited-value.ts (kept faithful; only the
// @royc/common imports are replaced by local types). Client-safe: no server imports.
import type { CitationVerification as CitationVerificationType, CitedTextSpan as CitedTextSpanType } from '../types'

/** @royc/common CurrencySymbolEnum */
const CurrencySymbolEnum = {
  AUD: 'AU$',
  BRL: 'R$',
  CAD: '$',
  CHF: 'CHF',
  CNY: '¥',
  DKK: 'kr',
  EUR: '€',
  GBP: '£',
  INR: '₹',
  ISK: 'kr',
  JPY: '¥',
  KRW: '₩',
  KWD: 'د.ك',
  NOK: 'kr',
  NZD: '$',
  RUB: '₽',
  SEK: 'kr',
  SGD: '$',
  USD: '$',
  ZAR: 'R',
} as const

const AMOUNT_TOLERANCE = 0.005
const FLOAT_SLACK = 1e-9
/** Half the last of the 4 decimals a rate is stored with. */
const RATE_TOLERANCE = 0.00005

const CURRENCY_AFFIX = String.raw`(?:\s|\p{Sc}|\b\p{L}{3}\b)*`
const NEGATIVE = new RegExp(`^${CURRENCY_AFFIX}[-−(]|[-−)]${CURRENCY_AFFIX}$`, 'u')

interface PrintedAmountReading {
  amount: number
  /** How many decimals the document prints. */
  decimals: number
  /** The decimal reading of a lone separator before three digits, which equally groups thousands. */
  eitherWay: boolean
}

/**
 * Every amount `printed` reads as, the way a document prints it: `12,500.00`, `12.500,00 €`,
 * `12 500,00`, `CHF 12'500.00`, `1.2500`. The last `,` or `.` is the decimal separator unless
 * three digits follow it: then it groups thousands when the same separator comes before it,
 * is the decimal separator when the other one does, and reads both ways when it is the only
 * one, so `1,250` reads as 1250 and, `eitherWay`, as 1.25. A minus or accounting parenthesis counts on either
 * side of the currency: `€ -300.00`, `-€300.00`, `(300.00) EUR`.
 */
export const printedAmountReadings = (printed: string): PrintedAmountReading[] => {
  const sign = NEGATIVE.test(printed) ? -1 : 1
  const digits = printed.replace(/[^\d.,]/g, '')
  if (!/\d/.test(digits)) return []

  const lastSeparator = Math.max(digits.lastIndexOf('.'), digits.lastIndexOf(','))
  const read = (decimalAt: number | null, eitherWay = false): PrintedAmountReading | null => {
    const whole = (decimalAt === null ? digits : digits.slice(0, decimalAt)).replace(/[.,]/g, '')
    const decimals = decimalAt === null ? '' : digits.slice(decimalAt + 1)
    const amount = Number(decimals === '' ? whole : `${whole}.${decimals}`)
    if (!Number.isFinite(amount)) return null
    return { amount: sign * amount, decimals: decimals.length, eitherWay }
  }

  if (lastSeparator === -1) return [read(null)].filter((reading) => reading !== null)
  const separator = digits[lastSeparator]
  const before = digits.slice(0, lastSeparator)
  const readings = !/^\d{3}$/.test(digits.slice(lastSeparator + 1))
    ? [read(lastSeparator)]
    : before.includes(separator)
      ? [read(null)]
      : /[.,]/.test(before)
        ? [read(lastSeparator)]
        : [read(null), read(lastSeparator, true)]
  return readings.filter((reading) => reading !== null)
}

/**
 * Reads an exchange rate the way a document prints it: `1.0845`, `1,084532`. Its last `,`
 * or `.` is always the decimal separator, since a rate prints more decimals than an amount.
 */
const parsePrintedRate = (printed: string): number | null => {
  const digits = printed.replace(/[^\d.,]/g, '')
  if (!/\d/.test(digits)) return null
  const lastSeparator = Math.max(digits.lastIndexOf('.'), digits.lastIndexOf(','))
  const rate = Number(
    lastSeparator === -1
      ? digits
      : `${digits.slice(0, lastSeparator).replace(/[.,]/g, '')}.${digits.slice(lastSeparator + 1)}`,
  )
  return Number.isFinite(rate) ? rate : null
}

const escapeRegExp = (text: string): string => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

const compact = (text: string): string => text.replace(/\s+/g, '').toLowerCase()

/**
 * `text` with look-alike characters made equal: footnote markers dropped, ligatures and full-width
 * forms spelled out, every dash a `-`, curly quotes and primes straight, zero-width characters gone.
 * Markers go first, as NFKC would turn a superscript `²` into a `2` glued to a year.
 * A number or rate is never folded: `Fr. 1'250.–` prints a dash for no cents, not a minus.
 */
const fold = (text: string): string =>
  text
    .replace(/[*†‡§⁰¹²³⁴⁵⁶⁷⁸⁹]/gu, '')
    .normalize('NFKC')
    .replace(/[\p{Pd}\u2212]/gu, '-')
    .replace(/[‘’‚‛′‵]/gu, "'")
    .replace(/[“”„‟]/gu, '"')
    .replace(/[\u200B-\u200D\u2060\u00AD\uFEFF]/gu, '')

/**
 * Whether `printed` occurs in a run of text items, allowing it to span item
 * boundaries (`€` + `1,250.00`) but never to start or end inside a number, so
 * `2,500.00` is not found in `12,500.00`.
 */
const occursIn = (items: string[], printed: string): boolean => {
  const target = compact(printed).split('').map(escapeRegExp)
  if (target.length === 0) return false
  const pattern = new RegExp(`(?<![\\d.,])${target.join('\\|?')}(?![\\d])`)
  return pattern.test(items.map(compact).join('|'))
}

/**
 * `period` checks a reporting period, `Q3 2026`, `September 2026` or `2026`, against how the
 * document prints it.
 */
export type CitedFieldKind = 'text' | 'number' | 'rate' | 'currency' | 'date' | 'period'

const CURRENCY_SYMBOLS = new Map<string, string>(Object.entries(CurrencySymbolEnum))

const SHARED_SYMBOLS = new Set(
  [...CURRENCY_SYMBOLS.values()].filter(
    (symbol, index, symbols) => symbol !== '' && symbols.indexOf(symbol) !== index,
  ),
)

/** Names a document prints for a currency besides its code and its `CurrencySymbolEnum` symbol. */
const PRINTED_NAMES = new Map([
  ['USD', ['US$']],
  ['CAD', ['C$', 'CA$']],
  ['AUD', ['A$', 'AU$']],
  ['CHF', ['Fr.', 'SFr.', 'Fr']],
])

/** `CurrencySymbolEnum` gives AUD `AU$`, but an Australian document prints a bare `$` too. */
const BARE_DOLLAR_CODES = new Set(['USD', 'CAD', 'AUD'])

const symbolOf = (code: string): string =>
  BARE_DOLLAR_CODES.has(code) ? '$' : (CURRENCY_SYMBOLS.get(code) ?? '')

const printsToken = (printed: string, token: string): boolean =>
  new RegExp(`(?<!\\p{L})${escapeRegExp(token)}(?!\\p{L})`, 'iu').test(printed)

/** Whether `printed` names `code`, by the code itself or by another name only it prints (`US$`, `SFr.`). */
const namesCurrency = (printed: string, code: string): boolean =>
  [code, ...(PRINTED_NAMES.get(code) ?? [])].some((name) => printsToken(printed, name))

/** Whether `printed` names `code` or prints a symbol that stands for it; `$` stands for USD, CAD and AUD alike. */
const printsCurrency = (printed: string, code: string): boolean => {
  if (namesCurrency(printed, code)) return true
  const symbol = symbolOf(code)
  return symbol !== '' && printsToken(printed, symbol)
}

/** Whether `printed` stands for `code` only by a symbol other currencies print too, so it cannot tell them apart. */
const printsOnlySharedSymbol = (printed: string, code: string): boolean =>
  !namesCurrency(printed, code) && SHARED_SYMBOLS.has(symbolOf(code))

const MONTH_LOCALES = ['en', 'de', 'fr', 'es', 'it', 'sv', 'nb', 'da']

/** Abbreviations documents print that `Intl` does not give. */
const EXTRA_MONTH_NAMES: [string, number][] = [
  ['fév', 2],
  ['mrz', 3],
  ['aoû', 8],
  ['sept', 9],
]

/** Every full and short month name of `MONTH_LOCALES`, lower case and without the short form's dot. */
const MONTHS = new Map<string, number>([
  ...MONTH_LOCALES.flatMap((locale) =>
    (['long', 'short'] as const).flatMap((width) => {
      const format = new Intl.DateTimeFormat(locale, { month: width, timeZone: 'UTC' })
      return Array.from({ length: 12 }, (_, index): [string, number] => [
        format
          .format(Date.UTC(2025, index, 15))
          .replaceAll('.', '')
          .toLowerCase(),
        index + 1,
      ])
    }),
  ),
  ...EXTRA_MONTH_NAMES,
])

const fullYear = (year: string): string => (year.length === 2 ? `20${year}` : year)

/** The ISO date, or null for a month or day the calendar does not have. */
const isoOf = (year: string, month: number | undefined, day: string): string | null => {
  if (month === undefined) return null
  const date = new Date(Date.UTC(Number(fullYear(year)), month - 1, Number(day)))
  if (date.getUTCMonth() !== month - 1 || date.getUTCDate() !== Number(day)) return null
  return date.toISOString().slice(0, 10)
}

/** A day's ordinal suffix: `1st`, French `1er`, Spanish and Italian `1º`, `1.º` and `1°`, with `º` folded to `o`. */
const ORDINAL = String.raw`(?:st|nd|rd|th|er|\.?[o°](?!\p{L}))?`

const monthNamed = (name: string): number | undefined => MONTHS.get(name.toLowerCase())

const DateOrder = { DAY_FIRST: 'day-first', MONTH_FIRST: 'month-first' } as const
type DateOrder = (typeof DateOrder)[keyof typeof DateOrder]

interface DateReading {
  date: string | null
  /** Set for a slashed or dashed date that reads as another valid date with day and month swapped. */
  eitherWay: { order: DateOrder; separator: string; shortYear: boolean } | null
}

/**
 * Every date `printed` can be read as: ISO, `DD.MM.YYYY`, a slashed or dashed date
 * read both day-first and month-first, and a named month (`12 April 2025`, `April 12, 2025`,
 * `30 de junio de 2025`). A named month takes a two-digit year, as 20yy, only in `04-Mar-25`:
 * elsewhere two digits after a month name are the next day of a range (`1. Januar - 31. Dezember 2025`).
 */
const printedDates = (printed: string): DateReading[] => {
  const text = printed.trim()
  const readings: DateReading[] = []
  const read = (date: string | null) => {
    readings.push({ date, eitherWay: null })
  }
  for (const [, year, month, day] of text.matchAll(
    /(?<![\d./])(?<!(?<![\d-])\d{1,2}-\d{1,2}-)(\d{4})[-./](\d{1,2})[-./](\d{1,2})(?!\d)/g,
  )) {
    read(isoOf(year, Number(month), day))
  }
  for (const [, first, separator, second, year] of text.matchAll(
    /(?<!\d)(\d{1,2})([./-])(\d{1,2})\2(\d{4}|\d{2})(?!\d)/g,
  )) {
    const dayFirst = isoOf(year, Number(second), first)
    const monthFirst = separator === '.' ? null : isoOf(year, Number(first), second)
    const eitherWay = dayFirst !== null && monthFirst !== null && dayFirst !== monthFirst
    const readIn = (order: DateOrder) =>
      eitherWay ? { order, separator, shortYear: year.length === 2 } : null
    readings.push(
      { date: dayFirst, eitherWay: readIn(DateOrder.DAY_FIRST) },
      { date: monthFirst, eitherWay: readIn(DateOrder.MONTH_FIRST) },
    )
  }
  for (const [, day, name, year] of text.matchAll(
    new RegExp(
      String.raw`(?<!\d)(\d{1,2})${ORDINAL}\.?[\s-]*(?:del?\s+)?(\p{L}{3,})\.?[\s,-]*(?:del?\s+)?(\d{4})(?!\d)`,
      'giu',
    ),
  )) {
    read(isoOf(year, monthNamed(name), day))
  }
  for (const [, day, name, year] of text.matchAll(/(?<!\d)(\d{1,2})-(\p{L}{3,})-(\d{2})(?!\d)/gu)) {
    read(isoOf(year, monthNamed(name), day))
  }
  for (const [, name, day, year] of text.matchAll(
    new RegExp(
      String.raw`(?<!\p{L})(\p{L}{3,})\.?\s*(\d{1,2})${ORDINAL}(?:,\s*|\s+)(\d{4})(?!\d)`,
      'giu',
    ),
  )) {
    read(isoOf(year, monthNamed(name), day))
  }
  return readings
}

const readsAsDate = (printed: string, value: string): boolean =>
  printedDates(printed).some(({ date }) => date === value)

/** Whether `printed` reads as `value` only by a day and month order it does not settle (`03/04/2025`). */
const readsOnlyEitherWay = (printed: string, value: string): boolean =>
  !printedDates(printed).some(({ date, eitherWay }) => date === value && !eitherWay)

const DATE_ITEM = /^(\d{1,2})([/-])(\d{1,2})\2(\d{4})$/

/**
 * The day and month order `pages` print `separator` dates in, from their items that are a
 * date alone and read only one way (`03/31/2026`), or null when none does or they disagree. A date
 * typed into prose is left out, as is a two-digit year, since `13-05-22` is as often a reference.
 */
const orderPrintedIn = (pages: string[][], separator: string): DateOrder | null => {
  const seen = new Set<DateOrder>()
  for (const item of pages.flat()) {
    const [, first, itemSeparator, second, year] = DATE_ITEM.exec(item.trim()) ?? []
    if (itemSeparator !== separator) continue
    const dayFirst = isoOf(year, Number(second), first) !== null
    const monthFirst = isoOf(year, Number(first), second) !== null
    if (dayFirst !== monthFirst) seen.add(dayFirst ? DateOrder.DAY_FIRST : DateOrder.MONTH_FIRST)
  }
  return seen.size === 1 ? [...seen][0] : null
}

/**
 * A date `printed` reads as `value` only either way, checked in the order the pages it is cited on
 * settle. A two-digit year is never settled, as it never settles another date.
 */
const verifyInPrintedOrder = (
  printed: string,
  value: string,
  pages: string[][],
): CitationVerificationType => {
  const verdicts = printedDates(printed)
    .flatMap(({ date, eitherWay }) => (date === value && eitherWay !== null ? [eitherWay] : []))
    .map(({ order, separator, shortYear }) => {
      const printedOrder = shortYear ? null : orderPrintedIn(pages, separator)
      if (printedOrder === null) return 'ambiguous'
      return printedOrder === order ? 'verified' : 'order-differs'
    })
  if (verdicts.includes('verified')) return 'verified'
  return verdicts.every((verdict) => verdict === 'order-differs') ? 'order-differs' : 'ambiguous'
}

const halfPlace = (decimals: number): number => 0.5 * 10 ** -decimals

const decimalsOf = (value: string): number => /\.(\d+)$/.exec(value.trim())?.[1].length ?? 0

/**
 * Within half a cent, or half the last printed place when that is finer, so `1.2500` does not
 * read as 1.2549. A value stored to fewer places than printed, at least cents, matches the
 * printed amount rounded to them: `9,523.8095` reads as 9523.81.
 */
const readsAsAmount =
  (value: string) =>
  ({ amount, decimals }: PrintedAmountReading): boolean => {
    const difference = Math.abs(amount - Number(value))
    if (difference <= Math.min(AMOUNT_TOLERANCE, halfPlace(decimals))) return true
    const stored = decimalsOf(value)
    return stored >= 2 && stored < decimals && difference <= halfPlace(stored) + FLOAT_SLACK
  }

/** Whether `printed` reads as `value` only as decimals it could equally group as thousands (`1,250` for 1.25). */
const readsOnlyAsLoneDecimals = (printed: string, value: string): boolean =>
  !printedAmountReadings(printed).some(
    (reading) => readsAsAmount(value)(reading) && !reading.eitherWay,
  )

const ORDINAL_QUARTERS = new Map(
  [
    ['first', 'primo', 'erste', 'erstes', 'premier', 'primer', 'primero'],
    ['second', 'secondo', 'zweite', 'zweites', 'deuxième', 'segundo'],
    ['third', 'terzo', 'dritte', 'drittes', 'troisième', 'tercer', 'tercero'],
    ['fourth', 'quarto', 'vierte', 'viertes', 'quatrième', 'cuarto'],
  ].flatMap((words, index) => words.map((word) => [word, index + 1] as const)),
)
const ORDINAL_QUARTER_PATTERN = new RegExp(
  String.raw`(?<![\p{L}\p{N}])(?:([1-4])(?:st|nd|rd|th|\.|e|er|ème|o|°)?|(${[...ORDINAL_QUARTERS.keys()].join('|')}))\s*(?:quarter|quartal|trimestre|kvartal)[\s,]*(?:of\s+)?(\d{4})(?!\d)`,
  'giu',
)

const QUARTER_WORDS = /quarter|quartal|trimestre|kvartal|three months|3 months/i

const monthKey = (year: string, month: number): string =>
  `${fullYear(year)}-${String(month).padStart(2, '0')}`

/**
 * Every quarter (`Q3 2026`), month (`2026-09`) and year (`2026`) `printed` names: `Q3 2026`,
 * `3Q26`, `Q3 FY2026`, `third quarter 2026`, `3. Quartal 2026`, `terzo trimestre 2026`,
 * `September 2026`, `09/2026`, a full date, `2026` and `FY26`. A quarter's last month names
 * that quarter beside a quarter word: `quarter ended 30 September 2026`. A two-digit year counts
 * only beside a quarter or after `FY`: after a month name it is a day (`September 30, 2026`).
 * `withEitherWayDates: false` leaves out a date that reads day-first or month-first.
 */
const printedPeriods = (printed: string, { withEitherWayDates = true } = {}): Set<string> => {
  const periods = new Set<string>()
  const quarter = (number: number | undefined, year: string) => {
    if (number !== undefined) periods.add(`Q${number} ${fullYear(year)}`)
  }
  const month = (number: number | undefined, year: string) => {
    if (number !== undefined && number >= 1 && number <= 12) periods.add(monthKey(year, number))
  }
  for (const [, number, year] of printed.matchAll(
    /(?<![\p{L}\p{N}])Q([1-4])[\s/'-]*(?:FY\s*)?(\d{4}|\d{2})(?!\d)/giu,
  )) {
    quarter(Number(number), year)
  }
  for (const [, number, year] of printed.matchAll(/(?<!\d)([1-4])Q[\s']*(\d{4}|\d{2})(?!\d)/gi)) {
    quarter(Number(number), year)
  }
  for (const [, number, word, year] of printed.matchAll(ORDINAL_QUARTER_PATTERN)) {
    quarter(number === undefined ? ORDINAL_QUARTERS.get(word.toLowerCase()) : Number(number), year)
  }
  for (const [, name, year] of printed.matchAll(/(?<!\p{L})(\p{L}{3,})\.?[\s,-]*(\d{4})(?!\d)/gu)) {
    month(monthNamed(name), year)
  }
  for (const [, number, year] of printed.matchAll(
    /(?<![\d./])(?<!(?<!\d)\d{1,2}-)(\d{1,2})[./-](\d{4})(?!\d)/g,
  )) {
    month(Number(number), year)
  }
  for (const { date, eitherWay } of printedDates(printed)) {
    if (date !== null && (withEitherWayDates || !eitherWay)) {
      month(Number(date.slice(5, 7)), date.slice(0, 4))
    }
  }
  if (QUARTER_WORDS.test(printed)) {
    for (const period of periods) {
      const [, year, monthNumber] = /^(\d{4})-(03|06|09|12)$/.exec(period) ?? []
      if (year !== undefined) periods.add(`Q${Number(monthNumber) / 3} ${year}`)
    }
  }
  for (const [, year] of printed.matchAll(/(?<!\d)(\d{4})(?!\d)/g)) periods.add(year)
  for (const [, year] of printed.matchAll(/(?<!\p{L})FY\s*'?(\d{2})(?!\d)/giu)) {
    periods.add(fullYear(year))
  }
  return periods
}

/** A stored period as `printedPeriods` keys it, or null for a value that is no period. */
const periodKey = (value: string): string | null => {
  const [, quarter, quarterYear] = /^Q([1-4])\s+(\d{4})$/i.exec(value.trim()) ?? []
  if (quarter !== undefined) return `Q${quarter} ${quarterYear}`
  const [, name, monthYear] = /^(\p{L}+)\s+(\d{4})$/u.exec(value.trim()) ?? []
  const month = name === undefined ? undefined : monthNamed(name)
  if (month !== undefined) return monthKey(monthYear, month)
  return /^\d{4}$/.test(value.trim()) ? value.trim() : null
}

const readsAsPeriod = (printed: string, value: string): boolean => {
  const key = periodKey(value)
  return key !== null && printedPeriods(printed).has(key)
}

/** Whether `printed` names `value` only through a date that reads day-first or month-first. */
const readsAsPeriodOnlyEitherWay = (printed: string, value: string): boolean => {
  const key = periodKey(value)
  return key === null || !printedPeriods(printed, { withEitherWayDates: false }).has(key)
}

const VALUE_MATCHES: Record<
  Exclude<CitedFieldKind, 'text'>,
  (printed: string, value: string) => boolean
> = {
  number: (printed, value) => printedAmountReadings(printed).some(readsAsAmount(value)),
  // A notice may quote the pair the other way round: "EUR/USD 1.0845" for a stored 0.9221.
  rate: (printed, value) => {
    const printedRate = parsePrintedRate(printed)
    if (printedRate === null || printedRate === 0) return false
    return [printedRate, 1 / printedRate].some(
      (rate) => Math.abs(rate - Number(value)) <= RATE_TOLERANCE,
    )
  },
  currency: printsCurrency,
  date: readsAsDate,
  period: readsAsPeriod,
}

/** A printed value that reads as the value but equally as another one, so the operator checks it. */
const CANNOT_TELL_APART: Partial<
  Record<CitedFieldKind, (printed: string, value: string) => boolean>
> = {
  number: readsOnlyAsLoneDecimals,
  currency: printsOnlySharedSymbol,
  date: readsOnlyEitherWay,
  period: readsAsPeriodOnlyEitherWay,
}

const READS_AS_NOTHING: Partial<Record<CitedFieldKind, (printed: string) => boolean>> = {
  number: (printed) => printedAmountReadings(printed).length === 0,
  rate: (printed) => parsePrintedRate(printed) === null,
  date: (printed) => !printedDates(printed).some(({ date }) => date !== null),
  period: (printed) => printedPeriods(printed).size === 0,
}

const containsText = (items: string[], printed: string): boolean =>
  compact(printed) !== '' && items.map(compact).join('').includes(compact(printed))

const isCut = (value: string, rawValue: string | null): boolean =>
  (rawValue?.trim().length ?? 0) > value.length

/** Without each line's leading bullet, or the `; ` a value joined from several lines carries between them. */
const compactLines = (text: string): string =>
  compact(text.replace(/(^|;)\s*[•·▪◦‣]\s+/gmu, '$1')).replaceAll(';', '')

/** `value` as a case-insensitive pattern that allows any spacing between its words, or null when it is blank. */
const wordsPattern = (value: string): string | null => {
  const words = value
    .trim()
    .toLowerCase()
    .replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
    .replace(/\s+/g, String.raw`\s*`)
  return words === '' ? null : words
}

/**
 * Whether `item` ends with `value` after its label, as in `Invoice No: INV-1`.
 * Only at the end: a value that only starts the item is one the model shortened.
 */
const printedAfterLabel = (item: string, value: string): boolean => {
  const words = wordsPattern(value)
  if (words === null) return false
  return new RegExp(`(?<![\\p{L}\\p{N}])${words}\\s*$`, 'u').test(item.toLowerCase())
}

/** Whether `item` prints `value` as whole words, so `INV-123` is not found in `INV-1235`. A cut value may end mid-word. */
const printedInItem = (item: string, value: string, cut: boolean): boolean => {
  const words = wordsPattern(value)
  if (words === null) return false
  const end = cut ? '' : String.raw`(?![\p{L}\p{N}])`
  return new RegExp(`(?<![\\p{L}\\p{N}])${words}${end}`, 'u').test(item.toLowerCase())
}

/**
 * Whether a run of whole items on the page prints `value`, or one item prints it as whole
 * words. A cut value only has to start the run.
 */
const printsText = (items: string[], value: string, cut: boolean): boolean => {
  const target = compactLines(value).split('').map(escapeRegExp)
  if (target.length === 0) return false
  const run = new RegExp(`(?:^|\\|)${target.join('\\|?')}${cut ? '' : '(?:\\||$)'}`)
  return (
    run.test(
      items
        .map(compactLines)
        .filter((item) => item !== '')
        .join('|'),
    ) || items.some((item) => printedInItem(item, value, cut))
  )
}

interface VerifyCitedValueInput {
  /**
   * Text is matched line by line. A number, rate, currency or date is normalised away
   * from how the document prints it, so its printed text must also read as the value.
   */
  kind: CitedFieldKind
  value: string | null
  /** The model's answer before normalising; longer than a text `value` that `text(max)` cut. */
  rawValue: string | null
  sourceText: string | null
  spans: CitedTextSpanType[]
  /** Every text item of every page, as pdf.js reports them. */
  pages: string[][]
}

const MAX_ITEMS_IN_ANY_ORDER = 4

const orders = (items: string[]): string[][] =>
  items.length <= 1
    ? [items]
    : items.flatMap((item, index) =>
        orders(items.toSpliced(index, 1)).map((rest) => [item, ...rest]),
      )

/** Whether `order` puts two items' digits next to each other, reading `34` then `12` as `3412`. */
const gluesDigits = (order: string[]): boolean =>
  order.some((item, index) => index > 0 && /\d$/.test(order[index - 1]) && /^\d/.test(item))

/** pdf.js may report a page's items in another order than they read, as `2025/`, `959`, then `COT-AFIL`. */
const joinsInSomeOrder = (cited: string[], value: string): boolean => {
  const items = cited.map(compactLines).filter((item) => item !== '')
  return (
    items.length >= 2 &&
    items.length <= MAX_ITEMS_IN_ANY_ORDER &&
    orders(items).some((order) => !gluesDigits(order) && order.join('') === compactLines(value))
  )
}

const verifyText = (
  value: string,
  cut: boolean,
  cited: string[],
  readPages: () => string[][],
): CitationVerificationType => {
  const citedLines = cited.map(compactLines).join('')
  const located =
    cited.length > 0 &&
    (cut
      ? citedLines.startsWith(compactLines(value))
      : citedLines === compactLines(value) ||
        joinsInSomeOrder(cited, value) ||
        printedAfterLabel(cited.join(' '), value))
  if (located) return 'verified'
  return readPages().some((items) => printsText(items, value, cut))
    ? 'not-at-location'
    : 'not-in-pdf'
}

const verifyPrinted = (
  kind: Exclude<CitedFieldKind, 'text'>,
  value: string,
  printed: string,
  cited: string[],
  readPages: () => string[][],
  readCitedPages: () => string[][],
): CitationVerificationType => {
  if (!VALUE_MATCHES[kind](printed, value)) {
    return READS_AS_NOTHING[kind]?.(printed) ? 'unparsed' : 'value-differs'
  }

  // The number guard would refuse a code or date printed against an amount (`EUR 4,250.00`).
  const found = kind === 'number' || kind === 'rate' ? occursIn : containsText
  if (found(cited, printed)) {
    if (!CANNOT_TELL_APART[kind]?.(printed, value)) return 'verified'
    return kind === 'date' ? verifyInPrintedOrder(printed, value, readCitedPages()) : 'ambiguous'
  }
  return readPages().some((items) => found(items, printed)) ? 'not-at-location' : 'not-in-pdf'
}

/**
 * Checks the model's answer for one field against the PDF text alone, so a
 * value the model misread or invented never reaches the operator unflagged.
 * Text may be joined from several lines (`A; B`), so it must equal the cited
 * lines joined in order (any order when two to four are cited), or the cited
 * text must end with the value after its label. A value cut to its column
 * length must start the cited text. Text, dates and periods are compared after
 * `fold`.
 */
export const verifyCitedValue = ({
  kind,
  value,
  rawValue,
  sourceText,
  spans,
  pages,
}: VerifyCitedValueInput): CitationVerificationType => {
  if (value === null) return 'not-stated'
  const cited = spans.map((span) => span.text)
  const printed = sourceText ?? value
  const citedPageIndexes = new Set(spans.map(({ pageIndex }) => pageIndex))
  const citedPages = () => pages.filter((_, index) => citedPageIndexes.has(index))
  if (kind === 'number' || kind === 'rate' || kind === 'currency') {
    return verifyPrinted(kind, value, printed, cited, () => pages, citedPages)
  }

  const folded = (some: string[][]) => some.map((items) => items.map(fold))
  if (kind === 'text') {
    return verifyText(fold(value), isCut(value, rawValue), cited.map(fold), () => folded(pages))
  }
  return verifyPrinted(
    kind,
    fold(value),
    fold(printed),
    cited.map(fold),
    () => folded(pages),
    () => folded(citedPages()),
  )
}
