/*
Datumsregeln der Zeitleiste-Medien (Konzept 0.1).

Ein Gramps-Datum kommt von der Web-API als Objekt mit `modifier`,
`dateval` = [Tag, Monat, Jahr, slash] (bei Zeiträumen acht Werte, die
zweite Hälfte ist das Ende) und `calendar`. Fehlender Tag oder Monat ist 0.

Einsortiert wird nach diesen Regeln:
- genaues Datum oder "um X": X, fehlender Monat/Tag wird 1
- "vor X" und "bis X": der Tag vor X
- "nach X": der Tag nach X
- "zwischen A und B" und "von A bis B": der Tag vor B
- "ab X": X
- ohne Datum oder nur Text: nicht anzeigen (null)
*/

export const MOD_NONE = 0
export const MOD_BEFORE = 1
export const MOD_AFTER = 2
export const MOD_ABOUT = 3
export const MOD_RANGE = 4
export const MOD_SPAN = 5
export const MOD_TEXTONLY = 6
export const MOD_FROM = 7
export const MOD_TO = 8

const CAL_GREGORIAN = 0

function hasDate(day, month, year) {
  return Boolean(year || month || day)
}

// Julianische Tageszahl (wie Gramps' sortval) in ein gregorianisches Datum
export function fromJdn(jdn) {
  const a = jdn + 32044
  const b = Math.floor((4 * a + 3) / 146097)
  const c = a - Math.floor((146097 * b) / 4)
  const d = Math.floor((4 * c + 3) / 1461)
  const e = c - Math.floor((1461 * d) / 4)
  const m = Math.floor((5 * e + 2) / 153)
  return {
    day: e - Math.floor((153 * m + 2) / 5) + 1,
    month: m + 3 - 12 * Math.floor(m / 10),
    year: 100 * b + d - 4800 + Math.floor(m / 10),
  }
}

function toUtc(day, month, year) {
  const date = new Date(Date.UTC(2000, (month || 1) - 1, day || 1))
  date.setUTCFullYear(year)
  return date
}

function shift(date, days) {
  const copy = new Date(date.getTime())
  copy.setUTCDate(copy.getUTCDate() + days)
  return copy
}

function toKey(date) {
  return {
    year: date.getUTCFullYear(),
    month: date.getUTCMonth() + 1,
    day: date.getUTCDate(),
    key:
      date.getUTCFullYear() * 10000 +
      (date.getUTCMonth() + 1) * 100 +
      date.getUTCDate(),
  }
}

/*
Gibt {year, month, day, key} zurück, nach dem einsortiert wird, oder null,
wenn das Datum fehlt. `key` ist JJJJMMTT als Zahl.
*/
export function sortDate(date) {
  if (!date || !Array.isArray(date.dateval)) {
    return null
  }
  const modifier = date.modifier ?? MOD_NONE
  if (modifier === MOD_TEXTONLY) {
    return null
  }
  let [day, month, year] = date.dateval
  let [day2, month2, year2] = date.dateval.slice(4, 7)
  if (!hasDate(day, month, year)) {
    return null
  }
  // Andere Kalender: Gramps' sortval ist die julianische Tageszahl
  if ((date.calendar ?? CAL_GREGORIAN) !== CAL_GREGORIAN && date.sortval) {
    ;({day, month, year} = fromJdn(date.sortval))
    day2 = 0
    month2 = 0
    year2 = 0
  }
  const start = toUtc(day, month, year)
  switch (modifier) {
    case MOD_BEFORE:
    case MOD_TO:
      return toKey(shift(start, -1))
    case MOD_AFTER:
      return toKey(shift(start, 1))
    case MOD_RANGE:
    case MOD_SPAN:
      if (hasDate(day2, month2, year2)) {
        return toKey(shift(toUtc(day2, month2, year2), -1))
      }
      return toKey(start)
    default:
      return toKey(start)
  }
}

function pad(n) {
  return String(n).padStart(2, '0')
}

// "12.03.1921", "03.1921" oder "1921"
export function formatPart(day, month, year) {
  if (day && month) {
    return `${pad(day)}.${pad(month)}.${year}`
  }
  if (month) {
    return `${pad(month)}.${year}`
  }
  return `${year}`
}

/*
Datum zur Anzeige. `t` übersetzt die Wörter "about", "before", "after",
"between %s and %s", "from %s to %s", "from %s", "to %s".
*/
export function formatDate(date, t = s => s) {
  if (!date || !Array.isArray(date.dateval)) {
    return ''
  }
  const modifier = date.modifier ?? MOD_NONE
  if (modifier === MOD_TEXTONLY) {
    return date.text ?? ''
  }
  const [day, month, year] = date.dateval
  if (!hasDate(day, month, year)) {
    return ''
  }
  const first = formatPart(day, month, year)
  const [day2, month2, year2] = date.dateval.slice(4, 7)
  const second = hasDate(day2, month2, year2)
    ? formatPart(day2, month2, year2)
    : ''
  switch (modifier) {
    case MOD_BEFORE:
      return t('before %s', first)
    case MOD_AFTER:
      return t('after %s', first)
    case MOD_ABOUT:
      return t('about %s', first)
    case MOD_RANGE:
      return second ? t('between %s and %s', first, second) : first
    case MOD_SPAN:
      return second ? t('from %s to %s', first, second) : first
    case MOD_FROM:
      return t('from %s', first)
    case MOD_TO:
      return t('to %s', first)
    default:
      return first
  }
}

/*
Date for display as lines: a range or span gives two lines, everything else
one; a span ("von A bis B") is written short as "A – B" on one line.
`t` translates "between %s", "and %s"
and the words of formatDate.
*/
export function formatDateLines(date, t = s => s) {
  if (!date || !Array.isArray(date.dateval)) {
    return []
  }
  const modifier = date.modifier ?? MOD_NONE
  if (modifier === MOD_RANGE || modifier === MOD_SPAN) {
    const [day, month, year] = date.dateval
    const [day2, month2, year2] = date.dateval.slice(4, 7)
    if (hasDate(day, month, year) && hasDate(day2, month2, year2)) {
      const first = formatPart(day, month, year)
      const second = formatPart(day2, month2, year2)
      return modifier === MOD_RANGE
        ? [t('between %s', first), t('and %s', second)]
        : [`${first} – ${second}`]
    }
  }
  const text = formatDate(date, t)
  return text ? [text] : []
}
