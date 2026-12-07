import {describe, expect, it} from 'vitest'
import {
  sortDate,
  formatDate,
  formatDateLines,
} from '../../src/mediaTimelineDates.js'
import {
  buildRows,
  filterRows,
  peopleOnImages,
  columnOf,
} from '../../src/mediaTimelineData.js'

describe('Media timeline dates', () => {
  const d = (modifier, dateval, extra = {}) => ({
    modifier,
    dateval,
    calendar: 0,
    ...extra,
  })
  const key = date => sortDate(date)?.key ?? null

  it('Regeln aus dem Konzept', () => {
    expect(key(d(3, [0, 0, 1955, false]))).toBe(19550101) // um 1955
    expect(key(d(3, [1, 5, 1955, false]))).toBe(19550501) // um 1955-05-01
    expect(key(d(1, [1, 5, 1955, false]))).toBe(19550430) // vor
    expect(key(d(2, [1, 5, 1955, false]))).toBe(19550502) // nach
    expect(key(d(4, [0, 0, 1950, false, 1, 5, 1955, false]))).toBe(19550430) // zwischen
  })

  it('weitere Fälle', () => {
    expect(key(d(0, [12, 3, 1921, false]))).toBe(19210312)
    expect(key(d(0, [0, 3, 1921, false]))).toBe(19210301)
    expect(key(d(1, [1, 3, 1900, false]))).toBe(19000228) // kein Schaltjahr
    expect(key(d(1, [1, 1, 1955, false]))).toBe(19541231)
    expect(key(d(5, [0, 0, 1950, false, 0, 0, 1960, false]))).toBe(19591231) // von bis
    expect(key(d(7, [0, 0, 1950, false]))).toBe(19500101) // ab
    expect(key(d(8, [0, 0, 1950, false]))).toBe(19491231) // bis
    expect(key(d(0, [5, 6, 48, false]))).toBe(480605) // frühes Jahr
  })

  it('ohne Datum', () => {
    expect(sortDate(null)).toBe(null)
    expect(sortDate(d(0, [0, 0, 0, false]))).toBe(null)
    expect(sortDate(d(6, [0, 0, 0, false], {text: 'irgendwann'}))).toBe(null)
  })

  it('anderer Kalender nutzt sortval', () => {
    // 1. Januar 1700 julianisch = 12. Januar 1700 gregorianisch, JDN 2341984
    expect(
      key(d(0, [1, 1, 1700, false], {calendar: 1, sortval: 2341984}))
    ).toBe(17000112)
  })

  it('Anzeige', () => {
    const t = (s, ...a) =>
      a.reduce(
        (r, x) => r.replace('%s', x),
        s
          .replace('about', 'um')
          .replace('between', 'zwischen')
          .replace('and', 'und')
      )
    expect(formatDate(d(0, [12, 3, 1921, false]), t)).toBe('12.03.1921')
    expect(formatDate(d(3, [0, 0, 1955, false]), t)).toBe('um 1955')
    expect(formatDate(d(4, [0, 0, 1950, false, 1, 5, 1955, false]), t)).toBe(
      'zwischen 1950 und 01.05.1955'
    )
  })
})

describe('Media timeline rows', () => {
  const date = (y, m = 0, dd = 0, modifier = 0) => ({
    modifier,
    calendar: 0,
    dateval: [dd, m, y, false],
  })
  const data = {
    people: [
      {
        handle: 'p1',
        gramps_id: 'I1',
        primary_name: {first_name: 'Anna', surname_list: [{surname: 'Müller'}]},
        event_ref_list: [{ref: 'e1', role: 'Primary'}],
        media_list: [{ref: 'm1', rect: [10, 10, 50, 50]}, {ref: 'm6'}],
      },
      {
        handle: 'p2',
        gramps_id: 'I2',
        primary_name: {
          first_name: 'Karl',
          surname_list: [{surname: 'Schmidt'}],
        },
        event_ref_list: [],
        media_list: [],
      },
    ],
    families: [
      {
        handle: 'f1',
        gramps_id: 'F1',
        father_handle: 'p2',
        mother_handle: 'p1',
        event_ref_list: [{ref: 'e2', role: 'Family'}],
        media_list: [],
      },
    ],
    events: [
      {
        handle: 'e1',
        gramps_id: 'E1',
        type: 'Birth',
        date: date(1921, 3, 12),
        media_list: [{ref: 'm1'}, {ref: 'm3'}, {ref: 'm4'}],
        note_list: ['n1'],
      },
      {
        handle: 'e2',
        gramps_id: 'E2',
        type: 'Marriage',
        date: date(1948, 6, 5),
        media_list: [{ref: 'm2'}],
        note_list: [],
      },
      {
        handle: 'e3',
        gramps_id: 'E3',
        type: 'Death',
        date: date(0),
        media_list: [],
        note_list: [],
      },
      {
        handle: 'e4',
        gramps_id: 'E4',
        type: 'Residence',
        date: date(1955, 0, 0, 3),
        media_list: [],
        note_list: [],
      },
    ],
    media: [
      {handle: 'm1', gramps_id: 'O1', mime: 'image/jpeg'},
      {handle: 'm2', gramps_id: 'O2', mime: 'video/mp4'},
      {handle: 'm3', gramps_id: 'O3', mime: 'application/pdf'},
      {handle: 'm4', gramps_id: 'O4', mime: 'audio/mpeg'},
      {handle: 'm6', gramps_id: 'O6', mime: 'image/png', date: date(1930)},
    ],
    notes: [{handle: 'n1', gramps_id: 'N1', text: {string: 'Hebamme'}}],
  }

  it('Spalten nach Dateityp', () => {
    expect(columnOf('image/png')).toBe('images')
    expect(columnOf('video/mp4')).toBe('images')
    expect(columnOf('application/pdf')).toBe('pdfs')
    expect(columnOf('audio/mpeg')).toBe(null)
  })

  it('Zeilen', () => {
    const rows = buildRows(data)
    expect(rows.map(r => r.id)).toEqual([
      'event-e1',
      'person-p1-m6',
      'event-e2',
      'event-e4',
    ])
    const birth = rows[0]
    expect(birth.title).toBe('Anna Müller')
    expect(birth.images.length).toBe(1)
    expect(birth.pdfs.length).toBe(1)
    expect(birth.notes.length).toBe(1)
    expect(rows[2].title).toBe('Karl Schmidt & Anna Müller')
    expect(rows[2].people.has('p1')).toBe(true)
  })

  it('Filter', () => {
    const rows = buildRows(data)
    const onImages = peopleOnImages(data.people, data.media)
    const ids = f => filterRows(rows, f, onImages).map(r => r.id)
    expect(ids({types: new Set(['Marriage'])})).toEqual(['event-e2'])
    expect(ids({personOnImage: 'p1'})).toEqual(['event-e1', 'person-p1-m6'])
    expect(ids({participant: 'p2'})).toEqual(['event-e2'])
    expect(ids({hideEmpty: true})).toEqual([
      'event-e1',
      'person-p1-m6',
      'event-e2',
    ])
    expect(
      ids({hideEmpty: true, columns: {images: false, notes: true, pdfs: false}})
    ).toEqual(['event-e1'])
  })
})

describe('Media timeline date lines', () => {
  const d = (modifier, dateval) => ({modifier, dateval, calendar: 0})
  const t = (s, ...args) => args.reduce((r, x) => r.replace('%s', x), s)
  it('splits ranges and spans into two lines', () => {
    expect(
      formatDateLines(d(5, [12, 5, 1916, false, 0, 0, 1919, false]), t)
    ).toEqual(['Span from 12.05.1916', 'Span to 1919'])
    expect(
      formatDateLines(d(4, [0, 0, 1950, false, 1, 5, 1955, false]), t)
    ).toEqual(['between 1950', 'and 01.05.1955'])
  })
  it('keeps single dates on one line', () => {
    expect(formatDateLines(d(2, [12, 5, 1916, false]), t)).toEqual([
      'after 12.05.1916',
    ])
    expect(formatDateLines(d(0, [0, 0, 0, false]), t)).toEqual([])
  })
})
