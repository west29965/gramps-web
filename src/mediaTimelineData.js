/*
Lädt Ereignisse, Personen, Familien, Medien, Notizen und Orte über die
Gramps-Web-API und baut daraus die Zeilen der Zeitleiste.
*/

import {sortDate} from './mediaTimelineDates.js'

export const COLUMNS = ['images', 'notes', 'pdfs']

const KEYS = {
  events:
    'handle,gramps_id,type,date,description,place,media_list,note_list,private',
  people: 'handle,gramps_id,primary_name,event_ref_list,family_list,media_list',
  families:
    'handle,gramps_id,father_handle,mother_handle,event_ref_list,media_list',
  media: 'handle,gramps_id,mime,desc,path,date,checksum',
  notes: 'handle,gramps_id,text,type',
  places: 'handle,gramps_id,name,title',
}

// Spalte eines Mediums nach Dateityp, oder null für andere Dateitypen
export function columnOf(mime) {
  if (!mime) {
    return null
  }
  if (mime.startsWith('image/') || mime.startsWith('video/')) {
    return 'images'
  }
  if (mime === 'application/pdf') {
    return 'pdfs'
  }
  return null
}

export function personName(person) {
  if (!person) {
    return ''
  }
  const name = person.primary_name ?? {}
  const surname = (name.surname_list ?? [])
    .map(s => s.surname)
    .filter(Boolean)
    .join(' ')
  return (
    [name.first_name, surname].filter(Boolean).join(' ') || person.gramps_id
  )
}

function familyName(family, peopleByHandle) {
  if (!family) {
    return ''
  }
  const names = [family.father_handle, family.mother_handle]
    .map(h => personName(peopleByHandle.get(h)))
    .filter(Boolean)
  return names.join(' & ') || family.gramps_id
}

function placeName(place) {
  if (!place) {
    return ''
  }
  return place.name?.value || place.title || place.gramps_id
}

function typeString(type) {
  if (typeof type === 'string') {
    return type
  }
  return type?.string ?? ''
}

function emptyColumns() {
  return {images: [], notes: [], pdfs: []}
}

function addMediaRef(columns, ref, mediaByHandle) {
  const media = mediaByHandle.get(ref.ref)
  const column = columnOf(media?.mime)
  if (column) {
    columns[column].push({media, rect: ref.rect ?? null})
  }
}

/*
Baut die Zeilen aus den geladenen Objekten. Jede Zeile:
{id, kind: 'event'|'person'|'family', grampsId, type, title, date, sort,
 place, people: Set(handle), images, notes, pdfs}
Zeilen ohne Datum fallen weg. Sortiert älteste zuerst.
*/
export function buildRows({
  events = [],
  people = [],
  families = [],
  media = [],
  notes = [],
  places = [],
}) {
  const peopleByHandle = new Map(people.map(p => [p.handle, p]))
  const mediaByHandle = new Map(media.map(m => [m.handle, m]))
  const notesByHandle = new Map(notes.map(n => [n.handle, n]))
  const placesByHandle = new Map(places.map(p => [p.handle, p]))

  // Wer an einem Ereignis beteiligt ist; Hauptpersonen zuerst
  const primary = new Map()
  const participants = new Map()
  const add = (map, eventHandle, value) => {
    if (!map.has(eventHandle)) {
      map.set(eventHandle, [])
    }
    map.get(eventHandle).push(value)
  }
  people.forEach(person => {
    ;(person.event_ref_list ?? []).forEach(ref => {
      add(participants, ref.ref, person.handle)
      if (typeString(ref.role) === 'Primary') {
        add(primary, ref.ref, personName(person))
      }
    })
  })
  families.forEach(family => {
    ;(family.event_ref_list ?? []).forEach(ref => {
      ;[family.father_handle, family.mother_handle]
        .filter(Boolean)
        .forEach(h => add(participants, ref.ref, h))
      if (typeString(ref.role) === 'Family') {
        add(primary, ref.ref, familyName(family, peopleByHandle))
      }
    })
  })

  const rows = []

  events.forEach(event => {
    const sort = sortDate(event.date)
    if (!sort) {
      return
    }
    const columns = emptyColumns()
    ;(event.media_list ?? []).forEach(ref =>
      addMediaRef(columns, ref, mediaByHandle)
    )
    ;(event.note_list ?? []).forEach(handle => {
      const note = notesByHandle.get(handle)
      if (note) {
        columns.notes.push(note)
      }
    })
    rows.push({
      id: `event-${event.handle}`,
      kind: 'event',
      handle: event.handle,
      grampsId: event.gramps_id,
      type: typeString(event.type),
      title: (primary.get(event.handle) ?? []).join(', '),
      description: event.description ?? '',
      date: event.date,
      sort,
      place: event.place || '',
      placeName: placeName(placesByHandle.get(event.place)),
      people: new Set(participants.get(event.handle) ?? []),
      ...columns,
    })
  })

  // Medien mit Datum direkt an Personen und Familien
  const ownerRows = (owner, kind, title, peopleSet) => {
    ;(owner.media_list ?? []).forEach(ref => {
      const item = mediaByHandle.get(ref.ref)
      const column = columnOf(item?.mime)
      const sort = sortDate(item?.date)
      if (!column || !sort) {
        return
      }
      const columns = emptyColumns()
      columns[column].push({media: item, rect: ref.rect ?? null})
      rows.push({
        id: `${kind}-${owner.handle}-${item.handle}`,
        kind,
        handle: owner.handle,
        grampsId: owner.gramps_id,
        type: '',
        title,
        description: item.desc ?? '',
        date: item.date,
        sort,
        place: '',
        placeName: '',
        people: peopleSet,
        ...columns,
      })
    })
  }
  people.forEach(person =>
    ownerRows(person, 'person', personName(person), new Set([person.handle]))
  )
  families.forEach(family =>
    ownerRows(
      family,
      'family',
      familyName(family, peopleByHandle),
      new Set([family.father_handle, family.mother_handle].filter(Boolean))
    )
  )

  rows.sort((a, b) => a.sort.key - b.sort.key || a.title.localeCompare(b.title))
  return rows
}

/*
Wer auf welchen Bildern markiert ist: Map(personHandle -> Set(mediaHandle)).
Gramps speichert das als Medienverweis der Person, meist mit Bildbereich.
*/
export function peopleOnImages(people = [], media = []) {
  const images = new Set(
    media.filter(m => m.mime?.startsWith('image/')).map(m => m.handle)
  )
  const result = new Map()
  people.forEach(person => {
    const handles = (person.media_list ?? [])
      .map(ref => ref.ref)
      .filter(h => images.has(h))
    if (handles.length > 0) {
      result.set(person.handle, new Set(handles))
    }
  })
  return result
}

/*
Filtert die Zeilen. `filters`:
{types: Set, personOnImage: handle, participant: handle, place: handle,
 hideEmpty: bool, columns: {images, notes, pdfs}}
*/
export function filterRows(rows, filters, onImages = new Map()) {
  const {
    types = new Set(),
    personOnImage = '',
    participant = '',
    place = '',
    hideEmpty = false,
    columns = {images: true, notes: true, pdfs: true},
  } = filters
  const tagged = personOnImage ? onImages.get(personOnImage) ?? new Set() : null
  return rows.filter(row => {
    if (types.size > 0 && (row.kind !== 'event' || !types.has(row.type))) {
      return false
    }
    if (participant && !row.people.has(participant)) {
      return false
    }
    if (place && row.place !== place) {
      return false
    }
    if (tagged && !row.images.some(item => tagged.has(item.media.handle))) {
      return false
    }
    if (hideEmpty && !COLUMNS.some(c => columns[c] && row[c].length > 0)) {
      return false
    }
    return true
  })
}

// Lädt alle benötigten Objekte. `apiGet` ist appState.apiGet.
export async function loadAll(apiGet) {
  const entries = await Promise.all(
    Object.entries(KEYS).map(async ([name, keys]) => {
      const res = await apiGet(`/api/${name}/?keys=${keys}`)
      if (res?.error) {
        throw new Error(res.error)
      }
      return [name, res?.data ?? []]
    })
  )
  return Object.fromEntries(entries)
}
