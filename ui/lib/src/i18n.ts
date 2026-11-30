// for many users, using the islamic calendar is not practical on the internet
// due to international context, so we make sure it's displayed using the gregorian calendar
export const displayLocale: string = document.documentElement.lang.startsWith('ar-')
  ? 'ar-ly'
  : document.documentElement.lang;

const commonDateFormatter = new Intl.DateTimeFormat(displayLocale, {
  year: 'numeric',
  month: 'short',
  day: 'numeric',
  hour: 'numeric',
  minute: 'numeric',
});
const shortRelativeTimeFormatter = new Intl.RelativeTimeFormat(displayLocale, {
  numeric: 'always',
  style: 'narrow',
});

export const commonDateFormat: (d?: Date | number) => string = commonDateFormatter.format;

export const timeago: (d: DateLike) => string = (date: DateLike) =>
  formatAgo((Date.now() - toDate(date).getTime()) / 1000);

// format Date / string / timestamp to Date instance.
const IS_NUMBER = /^\d+$/;
export const toDate = (input: DateLike): Date => {
  if (input instanceof Date) return input;
  else if (typeof input === 'string') return new Date(IS_NUMBER.test(input) ? Number(input) : input);
  return new Date(input);
};

export const use24h = (): boolean => !commonDateFormatter.resolvedOptions().hour12;

// format the diff second to *** time ago
export const formatAgo = (seconds: number): string => {
  const absSeconds = Math.abs(seconds);
  const strIndex = seconds < 0 ? 1 : 0;
  const unit = agoUnits.find(unit => absSeconds >= unit[2] * unit[3] && unit[strIndex])!;
  const fmt = i18n.timeago[unit[strIndex]!];
  return typeof fmt === 'string' ? fmt : fmt(Math.floor(absSeconds / unit[2]));
};

export const formatAgoShort = (seconds: number): string => {
  const absSeconds = Math.abs(seconds);
  if (absSeconds < 60) return formatAgo(seconds);
  const unit = agoUnits.find(unit => absSeconds >= unit[2] * unit[3])!;
  const value = Math.floor(absSeconds / unit[2]) * (seconds < 0 ? 1 : -1);
  return shortRelativeTimeFormatter.format(value, unit[4]);
};

type DateLike = Date | number | string;

// past, future, divisor, at least
const agoUnits: [
  keyof I18n['timeago'] | undefined,
  keyof I18n['timeago'],
  number,
  number,
  Intl.RelativeTimeFormatUnit,
][] = [
  ['nbYearsAgo', 'inNbYears', 60 * 60 * 24 * 365, 1, 'year'],
  ['nbMonthsAgo', 'inNbMonths', (60 * 60 * 24 * 365) / 12, 1, 'month'],
  ['nbWeeksAgo', 'inNbWeeks', 60 * 60 * 24 * 7, 1, 'week'],
  ['nbDaysAgo', 'inNbDays', 60 * 60 * 24, 2, 'day'],
  ['nbHoursAgo', 'inNbHours', 60 * 60, 1, 'hour'],
  ['nbMinutesAgo', 'inNbMinutes', 60, 1, 'minute'],
  [undefined, 'inNbSeconds', 1, 9, 'second'],
  ['rightNow', 'justNow', 1, 0, 'second'],
];

let numberFormatter: false | Intl.NumberFormat | null = false;

const getNumberFormatter = (): Intl.NumberFormat | null => {
  if (numberFormatter === false)
    numberFormatter = window.Intl && Intl.NumberFormat ? new Intl.NumberFormat(displayLocale) : null;
  return numberFormatter;
};

export const numberFormat = (n: number): string => {
  const nf = getNumberFormatter();
  return nf ? nf.format(n) : String(n);
};

export const currencyFormat = (n: number, currency: string, options?: Intl.NumberFormatOptions): string => {
  const nf = getNumberFormatter();
  if (!nf) return currency + ' ' + n;
  return new Intl.NumberFormat(displayLocale, { style: 'currency', currency, ...options }).format(n);
};

const currencyDigitsCache = new Map<string, number>();

const getCurrencyDigits = (currency: string): number => {
  const cached = currencyDigitsCache.get(currency);
  if (cached !== undefined) return cached;

  try {
    const nf = new Intl.NumberFormat(displayLocale, {
      style: 'currency',
      currency,
    });
    const digits = nf.resolvedOptions().maximumFractionDigits ?? 2;
    currencyDigitsCache.set(currency, digits);
    return digits;
  } catch {
    return 2;
  }
};

export const roundToCurrency = (n: number, currency: string): number => {
  const digits = getCurrencyDigits(currency);
  const factor = Math.pow(10, digits);
  return Math.round((n + Number.EPSILON) * factor) / factor;
};

export const percentFormat = (n: number, precision: number): string =>
  getNumberFormatter()
    ? new Intl.NumberFormat(displayLocale, { style: 'percent', minimumFractionDigits: precision }).format(n)
    : n.toFixed(precision) + '%';

export const numberSpread = (el: HTMLElement, nbSteps: number, duration: number, previous: number) => {
  let displayed: string;
  const display = (prev: number, cur: number, it: number) => {
    const val = numberFormat(Math.round((prev * (nbSteps - 1 - it) + cur * (it + 1)) / nbSteps));
    if (val !== displayed) {
      el.textContent = val;
      displayed = val;
    }
  };
  let timeouts: Timeout[] = [];
  return (nb: number, overrideNbSteps?: number): void => {
    if (!el || (!nb && nb !== 0)) return;
    if (overrideNbSteps) nbSteps = Math.abs(overrideNbSteps);
    timeouts.forEach(clearTimeout);
    timeouts = [];
    const prev = previous === 0 ? 0 : previous || nb;
    previous = nb;
    const interv = Math.abs(duration / nbSteps);
    for (let i = 0; i < nbSteps; i++)
      timeouts.push(setTimeout(display.bind(null, prev, nb, i), Math.round(i * interv)));
  };
};
