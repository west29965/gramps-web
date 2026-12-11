/*
Zeitleiste-Medien: a vertical timeline of the tree's events, each row with
the images and videos, notes and PDFs attached to the event.
*/

import {html, css, nothing} from 'lit'
import {
  mdiCalendarClock,
  mdiChevronDown,
  mdiChevronUp,
  mdiClose,
  mdiDownload,
  mdiFilePdfBox,
  mdiFilterVariant,
  mdiPlayCircle,
} from '@mdi/js'
import '@material/web/button/text-button.js'
import '@material/web/progress/circular-progress.js'
import '../components/GrampsjsIcon.js'

import {GrampsjsView} from './GrampsjsView.js'
import {getMediaUrl, getThumbnailUrl} from '../api.js'
import {unsafeHTML} from 'lit/directives/unsafe-html.js'
import {fireEvent, linkUrls} from '../util.js'
import {_parseGrampsHref} from '../components/GrampsjsNoteContent.js'
import {
  COLUMNS,
  buildRows,
  filterRows,
  loadAll,
  peopleOnImages,
  personName,
} from '../mediaTimelineData.js'
import {formatDateLines} from '../mediaTimelineDates.js'

const STORAGE_KEY = 'zeitleiste-medien:settings'
const PAGE = 60
// Relative widths of the media columns; the user can drag them
const DEFAULT_WIDTHS = {images: 1, notes: 1, pdfs: 1}
const MIN_COLUMN_PX = 90

const COLUMN_LABELS = {
  images: 'Images/Videos',
  notes: 'Notes',
  pdfs: 'PDFs',
}

function loadSettings() {
  try {
    return JSON.parse(window.localStorage.getItem(STORAGE_KEY)) ?? {}
  } catch (e) {
    return {}
  }
}

function saveSettings(settings) {
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(settings))
  } catch (e) {
    // z.B. privater Modus: dann bleibt die Auswahl nur bis zum Neuladen
  }
}

export function thumbnailUrl(media, size = 200) {
  return getThumbnailUrl(media.handle, size, true, media.checksum)
}

export function fileUrl(media, download = false) {
  return getMediaUrl(media.handle, download)
}

function fileName(media) {
  return (
    media.desc || (media.path ?? '').split(/[\\/]/).pop() || media.gramps_id
  )
}

export class GrampsjsViewMediaTimeline extends GrampsjsView {
  static get properties() {
    return {
      ...super.properties,
      _rows: {state: true},
      _onImages: {state: true},
      _people: {state: true},
      _places: {state: true},
      _loading: {state: true},
      _error: {state: true},
      _columns: {state: true},
      _widths: {state: true},
      _hideEmpty: {state: true},
      _types: {state: true},
      _personOnImage: {state: true},
      _participant: {state: true},
      _place: {state: true},
      _filtersOpen: {state: true},
      _limit: {state: true},
      _expanded: {state: true},
      _lightbox: {state: true},
      _windows: {state: true},
    }
  }

  constructor() {
    super()
    this._rows = null
    this._onImages = new Map()
    this._people = []
    this._places = []
    this._loading = false
    this._error = ''
    const saved = loadSettings()
    this._columns = {images: true, notes: true, pdfs: true, ...saved.columns}
    this._hideEmpty = saved.hideEmpty ?? true
    this._widths = {...DEFAULT_WIDTHS, ...saved.widths}
    this._types = new Set()
    this._personOnImage = ''
    this._participant = ''
    this._place = ''
    this._filtersOpen = false
    this._limit = PAGE
    this._expanded = new Set()
    this._lightbox = null
    this._windows = []
    this._topZ = 0
    this._observer = null
    this._handleDbChanged = () => {
      if (this.active) {
        this._load()
      } else {
        this._rows = null
      }
    }
  }

  connectedCallback() {
    super.connectedCallback()
    window.addEventListener('db:changed', this._handleDbChanged)
  }

  firstUpdated() {
    this._resizeObserver = new ResizeObserver(entries => {
      const height = entries[0]?.target?.offsetHeight ?? 0
      this.style.setProperty('--sticky-height', `${height}px`)
    })
  }

  disconnectedCallback() {
    this._resizeObserver?.disconnect()
    window.removeEventListener('db:changed', this._handleDbChanged)
    this._observer?.disconnect()
    super.disconnectedCallback()
  }

  updated(changed) {
    if (
      changed.has('active') &&
      this.active &&
      this._rows === null &&
      !this._loading
    ) {
      this._load()
    }
    this._observeSentinel()
    const sticky = this.renderRoot?.querySelector('.sticky')
    if (sticky && sticky !== this._stickyEl && this._resizeObserver) {
      this._resizeObserver.disconnect()
      this._resizeObserver.observe(sticky)
      this._stickyEl = sticky
    }
    if (changed.has('_lightbox') && this._lightbox) {
      const dialog = this.renderRoot.querySelector('dialog.lightbox')
      if (dialog && !dialog.open) {
        dialog.showModal()
      }
      const pages = this.renderRoot.querySelector('.lightbox .pdf-pages')
      if (pages) {
        this._renderPdfPages(pages, fileUrl(this._lightbox))
      }
    }
  }

  // Phones show only the first page of an embedded PDF, so the full view
  // draws every page itself with pdf.js, loaded only when needed.
  async _renderPdfPages(container, url) {
    const token = {}
    this._pdfToken = token
    try {
      const pdfjs = await import('pdfjs-dist')
      // Runs pdf.js in the page itself, without a separate worker file
      await import('pdfjs-dist/build/pdf.worker.min.mjs')
      const doc = await pdfjs.getDocument({url}).promise
      container.replaceChildren()
      const ratio = Math.min(window.devicePixelRatio || 1, 3)
      for (let n = 1; n <= doc.numPages; n += 1) {
        if (this._pdfToken !== token) {
          return
        }
        // eslint-disable-next-line no-await-in-loop
        const page = await doc.getPage(n)
        const width = container.clientWidth || window.innerWidth
        const scale = width / page.getViewport({scale: 1}).width
        const viewport = page.getViewport({scale: scale * ratio})
        const canvas = document.createElement('canvas')
        canvas.width = Math.floor(viewport.width)
        canvas.height = Math.floor(viewport.height)
        canvas.style.width = `${width}px`
        container.append(canvas)
        // eslint-disable-next-line no-await-in-loop
        await page.render({canvas, viewport}).promise
      }
    } catch (e) {
      if (this._pdfToken === token) {
        container.replaceChildren(
          Object.assign(document.createElement('p'), {
            textContent: this._('Error loading data: %s', e.message ?? e),
          })
        )
      }
    }
  }

  async _load() {
    if (!this.appState?.apiGet) {
      return
    }
    this._loading = true
    this._error = ''
    try {
      const data = await loadAll(this.appState.apiGet)
      this._rows = buildRows(data)
      this._onImages = peopleOnImages(data.people, data.media)
      const byName = (a, b) => a.name.localeCompare(b.name)
      this._people = data.people
        .map(p => ({handle: p.handle, name: personName(p)}))
        .sort(byName)
      const usedPlaces = new Set(this._rows.map(r => r.place).filter(Boolean))
      this._places = this._rows
        .filter(r => r.place && usedPlaces.delete(r.place))
        .map(r => ({handle: r.place, name: r.placeName}))
        .sort(byName)
    } catch (e) {
      this._error = e.message ?? String(e)
      this._rows = []
    }
    this._loading = false
  }

  _save() {
    saveSettings({
      columns: this._columns,
      hideEmpty: this._hideEmpty,
      widths: this._widths,
    })
  }

  get _filtered() {
    return filterRows(
      this._rows ?? [],
      {
        types: this._types,
        personOnImage: this._personOnImage,
        participant: this._participant,
        place: this._place,
        hideEmpty: this._hideEmpty,
        columns: this._columns,
      },
      this._onImages
    )
  }

  get _visibleColumns() {
    return COLUMNS.filter(c => this._columns[c])
  }

  _observeSentinel() {
    const sentinel = this.renderRoot?.querySelector('#sentinel')
    this._observer?.disconnect()
    if (!sentinel) {
      return
    }
    this._observer = new IntersectionObserver(
      entries => {
        if (entries.some(e => e.isIntersecting)) {
          this._limit += PAGE
        }
      },
      {rootMargin: '600px'}
    )
    this._observer.observe(sentinel)
  }

  _resetLimit() {
    this._limit = PAGE
  }

  // Dragging the border between two media columns moves width from one to
  // the other; the date and event columns keep their width.
  _startResize(e, left, right) {
    e.preventDefault()
    const handle = e.currentTarget
    const cell = c =>
      this.renderRoot.querySelector(`.head-cell[data-column="${c}"]`)
    const pxLeft = cell(left).getBoundingClientRect().width
    const pxRight = cell(right).getBoundingClientRect().width
    const total = this._widths[left] + this._widths[right]
    const startX = e.clientX
    handle.setPointerCapture(e.pointerId)
    handle.classList.add('active')
    const move = ev => {
      const newLeft = Math.min(
        Math.max(pxLeft + ev.clientX - startX, MIN_COLUMN_PX),
        pxLeft + pxRight - MIN_COLUMN_PX
      )
      const wLeft = (total * newLeft) / (pxLeft + pxRight)
      this._widths = {...this._widths, [left]: wLeft, [right]: total - wLeft}
    }
    const up = () => {
      handle.removeEventListener('pointermove', move)
      handle.removeEventListener('pointerup', up)
      handle.removeEventListener('pointercancel', up)
      handle.classList.remove('active')
      this._save()
    }
    handle.addEventListener('pointermove', move)
    handle.addEventListener('pointerup', up)
    handle.addEventListener('pointercancel', up)
  }

  _resetWidths() {
    this._widths = {...DEFAULT_WIDTHS}
    this._save()
  }

  // Links in a note to Gramps objects open the object in the app, like on the
  // note page
  _handleNoteLinkClick(e) {
    const a = e.target.closest?.('a[href]')
    if (
      !a ||
      e.button !== 0 ||
      e.metaKey ||
      e.ctrlKey ||
      e.shiftKey ||
      e.altKey
    ) {
      return
    }
    const parsed = _parseGrampsHref(a.getAttribute('href'))
    if (!parsed) {
      return
    }
    e.preventDefault()
    fireEvent(this, 'nav', {path: `${parsed.objectType}/${parsed.grampsId}`})
  }

  _toggleColumn(column) {
    this._columns = {...this._columns, [column]: !this._columns[column]}
    this._save()
  }

  _toggleType(type) {
    const types = new Set(this._types)
    if (types.has(type)) {
      types.delete(type)
    } else {
      types.add(type)
    }
    this._types = types
    this._resetLimit()
  }

  _resetFilters() {
    this._types = new Set()
    this._personOnImage = ''
    this._participant = ''
    this._place = ''
    this._resetLimit()
  }

  get _filterCount() {
    return (
      this._types.size +
      [this._personOnImage, this._participant, this._place].filter(Boolean)
        .length
    )
  }

  _t = (s, ...args) => this._(s, ...args)

  renderContent() {
    const rows = this._filtered
    const shown = rows.slice(0, this._limit)
    const columns = this._visibleColumns
    return html`
      <div class="sticky">
        <div class="header">
          <button
            class="filter-toggle"
            aria-expanded="${this._filtersOpen}"
            @click="${() => {
              this._filtersOpen = !this._filtersOpen
            }}"
          >
            <grampsjs-icon
              path="${mdiFilterVariant}"
              color="currentColor"
            ></grampsjs-icon>
            ${this._('Filters')}${this._filterCount
              ? html` (${this._filterCount})`
              : ''}
            <grampsjs-icon
              path="${this._filtersOpen ? mdiChevronUp : mdiChevronDown}"
              color="currentColor"
            ></grampsjs-icon>
          </button>
        </div>
        <div class="controls ${this._filtersOpen ? 'open' : ''}">
          ${this._renderControls()}
        </div>
      </div>
      ${this._loading
        ? html`<div class="status">
            <md-circular-progress indeterminate></md-circular-progress>
            <span>${this._('Loading…')}</span>
          </div>`
        : nothing}
      ${this._error
        ? html`<div class="status error">
            ${this._('Error loading data: %s', this._error)}
          </div>`
        : nothing}
      ${!this._loading && this._rows
        ? html`
            <div class="count">${this._('%s entries', rows.length)}</div>
            ${rows.length === 0
              ? html`<div class="status">
                  ${this._('No entries match the filters.')}
                </div>`
              : html`
                  <div
                    class="timeline"
                    style="--media-columns: ${columns
                      .map(
                        c => `minmax(${MIN_COLUMN_PX}px, ${this._widths[c]}fr)`
                      )
                      .join(' ')}"
                  >
                    <div class="row head" role="row">
                      <div>${this._('Date')}</div>
                      <div>${this._('Event')}</div>
                      ${columns.map(
                        (c, i) =>
                          html`<div class="head-cell" data-column="${c}">
                            ${this._(COLUMN_LABELS[c])}
                            ${i < columns.length - 1
                              ? html`<span
                                  class="resizer"
                                  title="${this._(
                                    'Drag to change the width, double-click to reset'
                                  )}"
                                  @pointerdown="${e =>
                                    this._startResize(e, c, columns[i + 1])}"
                                  @dblclick="${this._resetWidths}"
                                ></span>`
                              : nothing}
                          </div>`
                      )}
                    </div>
                    ${shown.map(row => this._renderRow(row, columns))}
                  </div>
                  ${shown.length < rows.length
                    ? html`<div id="sentinel"></div>`
                    : nothing}
                `}
          `
        : nothing}
      ${this._renderLightbox()} ${this._renderWindows()}
    `
  }

  _renderControls() {
    const types = [
      ...new Set(
        (this._rows ?? []).filter(r => r.kind === 'event').map(r => r.type)
      ),
    ]
      .filter(Boolean)
      .sort((a, b) => this._(a).localeCompare(this._(b)))
    const onImages = this._people.filter(p => this._onImages.has(p.handle))
    return html`
      <div class="group">
        <span class="label">${this._('Columns')}</span>
        <div class="chips">
          ${COLUMNS.map(
            c => html`<button
              class="chip"
              aria-pressed="${this._columns[c]}"
              @click="${() => this._toggleColumn(c)}"
            >
              ${this._(COLUMN_LABELS[c])}
            </button>`
          )}
          <button
            class="chip"
            aria-pressed="${this._hideEmpty}"
            @click="${() => {
              this._hideEmpty = !this._hideEmpty
              this._save()
              this._resetLimit()
            }}"
          >
            ${this._('Hide events without media')}
          </button>
        </div>
      </div>
      <div class="group">
        <span class="label">${this._('Event type')}</span>
        <div class="chips">
          ${types.map(
            type => html`<button
              class="chip"
              aria-pressed="${this._types.has(type)}"
              @click="${() => this._toggleType(type)}"
            >
              ${this._(type)}
            </button>`
          )}
        </div>
      </div>
      <div class="selects">
        ${this._renderSelect(
          'Person on image',
          this._personOnImage,
          onImages,
          'Anyone',
          v => {
            this._personOnImage = v
          }
        )}
        ${this._renderSelect(
          'Participant',
          this._participant,
          this._people,
          'Anyone',
          v => {
            this._participant = v
          }
        )}
        ${this._renderSelect(
          'Place',
          this._place,
          this._places,
          'Anywhere',
          v => {
            this._place = v
          }
        )}
      </div>
      ${this._filterCount
        ? html`<md-text-button @click="${this._resetFilters}"
            >${this._('Reset filters')}</md-text-button
          >`
        : nothing}
    `
  }

  _renderSelect(label, value, options, emptyLabel, onChange) {
    return html`<label class="select">
      <span class="label">${this._(label)}</span>
      <select
        .value="${value}"
        @change="${e => {
          onChange(e.target.value)
          this._resetLimit()
        }}"
      >
        <option value="" ?selected="${!value}">${this._(emptyLabel)}</option>
        ${options.map(
          o =>
            html`<option value="${o.handle}" ?selected="${o.handle === value}">
              ${o.name}
            </option>`
        )}
      </select>
    </label>`
  }

  _renderRow(row, columns) {
    const dateLines = formatDateLines(row.date, this._t)
    const heading =
      row.kind === 'event'
        ? [this._(row.type), row.title].filter(Boolean).join(': ')
        : this._('Media of %s', row.title)
    const path =
      row.kind === 'event'
        ? `event/${row.grampsId}`
        : `${row.kind}/${row.grampsId}`
    return html`
      <div class="row" role="row">
        <div class="date">
          <grampsjs-icon
            class="mobile-only"
            path="${mdiCalendarClock}"
            color="currentColor"
            height="16"
            width="16"
          ></grampsjs-icon>
          <span class="date-lines">
            ${dateLines.map(
              line => html`<span class="date-line">${line}</span>`
            )}
          </span>
        </div>
        <div class="event">
          <a
            href="#"
            @click="${e => {
              e.preventDefault()
              fireEvent(this, 'nav', {path})
            }}"
            >${heading}</a
          >
          ${row.description && row.description !== heading
            ? html`<div class="sub">${row.description}</div>`
            : nothing}
          ${row.placeName
            ? html`<div class="sub">${row.placeName}</div>`
            : nothing}
        </div>
        ${columns.map(
          c =>
            html`<div
              class="cell ${c} ${row[c].length === 0 ? 'empty' : ''}"
              data-label="${this._(COLUMN_LABELS[c])}"
            >
              ${this._renderCell(c, row)}
            </div>`
        )}
      </div>
    `
  }

  _renderCell(column, row) {
    const items = row[column]
    if (items.length === 0) {
      return nothing
    }
    if (column === 'images') {
      return html`<div class="thumbs">
        ${items.map(({media}) => {
          const video = media.mime.startsWith('video/')
          return html`<button
            class="thumb"
            title="${fileName(media)}"
            @click="${() => {
              this._openMedia(media)
            }}"
          >
            <img
              loading="lazy"
              alt="${fileName(media)}"
              src="${thumbnailUrl(media)}"
            />
            ${video
              ? html`<grampsjs-icon
                  class="play"
                  path="${mdiPlayCircle}"
                  color="white"
                  height="36"
                  width="36"
                ></grampsjs-icon>`
              : nothing}
          </button>`
        })}
      </div>`
    }
    if (column === 'notes') {
      return items.map(note => {
        const key = `${row.id}-${note.handle}`
        const open = this._expanded.has(key)
        const text = note.text?.string ?? ''
        const long = text.length > 160 || text.split('\n').length > 3
        return html`<div class="note ${open ? 'open' : ''}">
          <a
            class="note-link"
            href="#"
            @click="${e => {
              e.preventDefault()
              fireEvent(this, 'nav', {path: `note/${note.gramps_id}`})
            }}"
            >${note.gramps_id}</a
          >
          ${note.formatted?.html
            ? // Clicks come from the links inside, which take the keyboard
              // eslint-disable-next-line lit-a11y/click-events-have-key-events
              html`<div
                class="note-text formatted"
                @click="${this._handleNoteLinkClick}"
              >
                ${unsafeHTML(linkUrls(note.formatted.html))}
              </div>`
            : html`<div class="note-text">${text}</div>`}
          ${long
            ? html`<button
                class="more"
                @click="${() => {
                  const expanded = new Set(this._expanded)
                  if (open) {
                    expanded.delete(key)
                  } else {
                    expanded.add(key)
                  }
                  this._expanded = expanded
                }}"
              >
                ${this._(open ? 'Show less' : 'Show more')}
              </button>`
            : nothing}
        </div>`
      })
    }
    return items.map(
      ({media}) => html`<a
        class="pdf"
        href="${fileUrl(media)}"
        title="${this._('Open PDF')}"
        @click="${e => {
          // Open in the app's own full view: in the iPhone home screen app a
          // new tab could not be closed again
          e.preventDefault()
          this._openMedia(media)
        }}"
      >
        <grampsjs-icon
          path="${mdiFilePdfBox}"
          color="#d32f2f"
          height="22"
          width="22"
        ></grampsjs-icon>
        <span>${fileName(media)}</span>
      </a>`
    )
  }

  _renderLightbox() {
    const media = this._lightbox
    if (!media) {
      return nothing
    }
    const pdf = media.mime === 'application/pdf'
    // Escape closes the dialog natively; a click on the dark area closes it too
    // eslint-disable-next-line lit-a11y/click-events-have-key-events
    return html`<dialog
      class="lightbox"
      aria-label="${fileName(media)}"
      @click="${e => {
        if (
          e.target === e.currentTarget ||
          e.target.classList.contains('stage')
        ) {
          this._closeLightbox()
        }
      }}"
      @close="${() => {
        this._lightbox = null
      }}"
    >
      <div class="stage">
        ${pdf
          ? html`<div class="pdf-pages">
              <md-circular-progress indeterminate></md-circular-progress>
            </div>`
          : this._renderFullMedia(media)}
      </div>
      <div class="bar">
        <a
          href="#"
          @click="${e => {
            e.preventDefault()
            this._closeLightbox()
            fireEvent(this, 'nav', {path: `media/${media.gramps_id}`})
          }}"
          >${fileName(media)}</a
        >
        ${pdf
          ? html`<a class="download" href="${fileUrl(media, true)}" download>
              <grampsjs-icon
                path="${mdiDownload}"
                color="currentColor"
              ></grampsjs-icon>
              ${this._('Download')}
            </a>`
          : nothing}
        <button class="close" @click="${() => this._closeLightbox()}">
          <grampsjs-icon
            path="${mdiClose}"
            color="currentColor"
          ></grampsjs-icon>
          ${this._('Close')}
        </button>
      </div>
    </dialog>`
  }

  _renderFullMedia(media) {
    if (media.mime === 'application/pdf') {
      return html`<iframe
        class="pdf-frame"
        title="${fileName(media)}"
        src="${fileUrl(media)}"
      ></iframe>`
    }
    if (media.mime.startsWith('video/')) {
      return html`<video
        controls
        autoplay
        playsinline
        src="${fileUrl(media)}"
      ></video>`
    }
    return html`<img src="${fileUrl(media)}" alt="${fileName(media)}" />`
  }

  // On the desktop every medium opens in a window of its own that can be
  // moved, resized and closed; on phones in the full view.
  _openMedia(media) {
    if (window.matchMedia('(max-width: 760px)').matches) {
      this._lightbox = media
      return
    }
    this._topZ += 1
    const existing = this._windows.find(w => w.media.handle === media.handle)
    if (existing) {
      this._updateWindow(existing.id, {z: this._topZ})
      return
    }
    const pdf = media.mime === 'application/pdf'
    const w = Math.min(pdf ? 640 : 520, window.innerWidth - 40)
    const h = Math.min(pdf ? 760 : 460, window.innerHeight - 100)
    const offset = (this._windows.length % 8) * 32
    this._windows = [
      ...this._windows,
      {
        id: `${media.handle}-${Date.now()}`,
        media,
        x: Math.max(20, window.innerWidth - w - 40 - offset),
        y: 90 + offset,
        w,
        h,
        z: this._topZ,
      },
    ]
  }

  _updateWindow(id, changes) {
    this._windows = this._windows.map(w =>
      w.id === id ? {...w, ...changes} : w
    )
  }

  _closeWindow(id) {
    this._windows = this._windows.filter(w => w.id !== id)
  }

  // Moves (mode 'move') or resizes (mode 'size') a window with the pointer
  _startWindowDrag(e, win, mode) {
    if (e.button !== 0 || e.target.closest('button, a')) {
      return
    }
    e.preventDefault()
    this._topZ += 1
    this._updateWindow(win.id, {z: this._topZ})
    const handle = e.currentTarget
    const start = {x: e.clientX, y: e.clientY, win: {...win}}
    const top = 64
    handle.setPointerCapture(e.pointerId)
    this.classList.add('dragging')
    const move = ev => {
      const dx = ev.clientX - start.x
      const dy = ev.clientY - start.y
      if (mode === 'move') {
        this._updateWindow(win.id, {
          x: Math.min(
            Math.max(start.win.x + dx, 40 - start.win.w),
            window.innerWidth - 60
          ),
          y: Math.min(Math.max(start.win.y + dy, top), window.innerHeight - 40),
        })
      } else {
        // mode names the edges being dragged: n, s, e, w or a corner
        const min = {w: 220, h: 160}
        let {x, y, w, h} = start.win
        if (mode.includes('e')) {
          w = Math.min(Math.max(w + dx, min.w), window.innerWidth - x - 8)
        }
        if (mode.includes('s')) {
          h = Math.min(Math.max(h + dy, min.h), window.innerHeight - y - 8)
        }
        if (mode.includes('w')) {
          const right = x + w
          x = Math.min(Math.max(x + dx, 8), right - min.w)
          w = right - x
        }
        if (mode.includes('n')) {
          const bottom = y + h
          y = Math.min(Math.max(y + dy, top), bottom - min.h)
          h = bottom - y
        }
        this._updateWindow(win.id, {x, y, w, h})
      }
    }
    const up = () => {
      handle.removeEventListener('pointermove', move)
      handle.removeEventListener('pointerup', up)
      handle.removeEventListener('pointercancel', up)
      this.classList.remove('dragging')
    }
    handle.addEventListener('pointermove', move)
    handle.addEventListener('pointerup', up)
    handle.addEventListener('pointercancel', up)
  }

  _renderWindows() {
    return this._windows.map(
      win => html`<section
        class="window"
        aria-label="${fileName(win.media)}"
        style="left: ${win.x}px; top: ${win.y}px; width: ${win.w}px; height: ${win.h}px; z-index: ${1000 +
        win.z}"
        @pointerdown="${() => {
          if (win.z !== this._topZ) {
            this._topZ += 1
            this._updateWindow(win.id, {z: this._topZ})
          }
        }}"
      >
        <header @pointerdown="${e => this._startWindowDrag(e, win, 'move')}">
          <a
            href="#"
            title="${fileName(win.media)}"
            @click="${e => {
              e.preventDefault()
              fireEvent(this, 'nav', {path: `media/${win.media.gramps_id}`})
            }}"
            >${fileName(win.media)}</a
          >
          ${win.media.mime === 'application/pdf'
            ? html`<a
                class="icon"
                href="${fileUrl(win.media, true)}"
                download
                title="${this._('Download')}"
                ><grampsjs-icon
                  path="${mdiDownload}"
                  color="currentColor"
                  height="20"
                  width="20"
                ></grampsjs-icon
              ></a>`
            : nothing}
          <button
            class="icon"
            title="${this._('Close')}"
            aria-label="${this._('Close')}"
            @click="${() => this._closeWindow(win.id)}"
          >
            <grampsjs-icon
              path="${mdiClose}"
              color="currentColor"
              height="20"
              width="20"
            ></grampsjs-icon>
          </button>
        </header>
        <div class="window-body">${this._renderFullMedia(win.media)}</div>
        ${['n', 's', 'e', 'w', 'ne', 'nw', 'se', 'sw'].map(
          edge => html`<span
            class="edge edge-${edge}"
            @pointerdown="${e => this._startWindowDrag(e, win, edge)}"
          ></span>`
        )}
        <span class="grip"></span>
      </section>`
    )
  }

  _closeLightbox() {
    const dialog = this.renderRoot.querySelector('dialog.lightbox')
    if (dialog?.open) {
      dialog.close()
    }
    this._pdfToken = null
    this._lightbox = null
  }

  static get styles() {
    return [
      super.styles,
      css`
        :host {
          color: var(--md-sys-color-on-surface, #1c1b1f);
          --line: var(--md-sys-color-outline-variant, #cac4d0);
          --accent: var(--md-sys-color-primary, #6750a4);
        }
        .sticky {
          position: sticky;
          top: var(--grampsjs-app-bar-height, 64px);
          z-index: 2;
          background: var(--md-sys-color-surface, #fff);
        }
        .header {
          display: flex;
          align-items: center;
          justify-content: space-between;
          gap: 8px;
        }
        button {
          font: inherit;
          color: inherit;
          cursor: pointer;
        }
        .filter-toggle {
          display: none;
          align-items: center;
          gap: 4px;
          border: 1px solid var(--line);
          background: none;
          border-radius: 8px;
          padding: 6px 10px;
        }
        .controls {
          display: flex;
          flex-direction: column;
          gap: 12px;
          padding: 12px 0 16px;
          border-bottom: 1px solid var(--line);
        }
        .controls md-text-button {
          align-self: flex-start;
        }
        .group {
          display: flex;
          flex-wrap: wrap;
          align-items: baseline;
          gap: 8px;
        }
        .label {
          font-size: 13px;
          opacity: 0.75;
          min-width: 90px;
        }
        .chips {
          display: flex;
          flex-wrap: wrap;
          gap: 6px;
        }
        .chip {
          border: 1px solid var(--line);
          background: none;
          border-radius: 8px;
          padding: 5px 12px;
          font-size: 14px;
        }
        .chip[aria-pressed='true'] {
          background: var(--md-sys-color-secondary-container, #e8def8);
          color: var(--md-sys-color-on-secondary-container, #1d192b);
          border-color: transparent;
        }
        .selects {
          display: flex;
          flex-wrap: wrap;
          gap: 12px;
        }
        .select {
          display: flex;
          flex-direction: column;
          align-items: stretch;
          place-items: stretch;
          text-align: start;
          gap: 4px;
        }
        select {
          font: inherit;
          padding: 6px 8px;
          border: 1px solid var(--line);
          border-radius: 6px;
          background: var(--md-sys-color-surface, #fff);
          color: inherit;
          max-width: 260px;
        }
        .status {
          display: flex;
          align-items: center;
          gap: 12px;
          padding: 24px 0;
        }
        .error {
          color: var(--md-sys-color-error, #b3261e);
        }
        .count {
          font-size: 13px;
          opacity: 0.7;
          margin: 12px 0 4px;
        }
        .timeline {
          display: grid;
          grid-template-columns: max-content 200px var(--media-columns);
        }
        .row {
          display: contents;
        }
        .row > div {
          margin: 0;
          padding: 10px 8px;
          border-bottom: 1px solid var(--line);
          min-width: 0;
        }
        .row.head > div {
          font-size: 13px;
          font-weight: 500;
          color: var(--md-sys-color-on-surface-variant, #49454f);
          position: sticky;
          top: calc(
            var(--grampsjs-app-bar-height, 64px) + var(--sticky-height, 0px)
          );
          background: var(--md-sys-color-surface, #fff);
          z-index: 1;
        }
        .date {
          font-variant-numeric: tabular-nums;
          text-align: right;
          font-size: 13px;
        }
        .row > div.date {
          padding-right: 12px;
        }
        /* Date, event title and note link share one line height, so the
           tops of their first lines are level */
        .event {
          font-size: 14px;
          line-height: 22px;
        }
        .date-line {
          line-height: 22px;
        }
        .event a {
          font-size: 14px;
        }
        .head-cell {
          user-select: none;
        }
        .resizer {
          position: absolute;
          top: 0;
          bottom: 0;
          right: 0;
          width: 12px;
          cursor: col-resize;
          touch-action: none;
          z-index: 2;
        }
        .resizer::after {
          content: '';
          position: absolute;
          top: 20%;
          bottom: 20%;
          right: 0;
          width: 2px;
          border-radius: 1px;
          background: var(--line);
        }
        .resizer:hover::after,
        .resizer.active::after {
          background: var(--accent);
          top: 0;
          bottom: 0;
        }
        .date-line {
          display: block;
          white-space: nowrap;
        }
        .row.head > div:first-child {
          text-align: right;
          padding-right: 12px;
        }
        .event a,
        .caption a {
          color: var(--accent);
          text-decoration: none;
          font-weight: 500;
        }
        .event a:hover {
          text-decoration: underline;
        }
        .sub {
          font-size: 12.5px;
          line-height: 1.4;
          opacity: 0.6;
          margin-top: 2px;
        }
        .thumbs {
          display: flex;
          flex-wrap: wrap;
          gap: 6px;
        }
        .thumb {
          position: relative;
          border: none;
          padding: 0;
          background: var(--line);
          border-radius: 6px;
          overflow: hidden;
          width: 72px;
          height: 72px;
          flex: none;
        }
        .thumb img {
          width: 100%;
          height: 100%;
          object-fit: cover;
          display: block;
        }
        .play {
          position: absolute;
          inset: 0;
          margin: auto;
          filter: drop-shadow(0 0 3px rgba(0, 0, 0, 0.6));
        }
        .note + .note {
          margin-top: 8px;
        }
        .note-text {
          white-space: pre-line;
          font-size: 14px;
          display: -webkit-box;
          -webkit-line-clamp: 3;
          -webkit-box-orient: vertical;
          overflow: hidden;
        }
        .note-text.formatted {
          white-space: normal;
          /* Safari does not clamp lines inside paragraphs */
          max-height: 3lh;
        }
        .note.open .note-text.formatted {
          max-height: none;
        }
        .note-text.formatted p {
          margin: 0;
        }
        .note-text.formatted p + p {
          margin-top: 1lh;
        }
        .note.open .note-text {
          display: block;
        }
        .more {
          border: none;
          background: none;
          padding: 2px 0;
          color: var(--accent);
          font-size: 13px;
        }
        a.pdf:link,
        a.pdf:visited {
          color: var(--md-sys-color-on-surface);
        }
        .pdf {
          display: flex;
          align-items: center;
          gap: 4px;
          color: inherit;
          text-decoration: none;
          font-size: 14px;
          padding: 2px 0;
          word-break: break-word;
        }
        .pdf:hover span {
          text-decoration: underline;
        }
        .mobile-only {
          display: none;
        }
        dialog.lightbox {
          width: 100vw;
          height: 100dvh;
          max-width: none;
          max-height: none;
          margin: 0;
          padding: 0;
          border: none;
          background: rgba(0, 0, 0, 0.92);
          color: white;
          box-sizing: border-box;
        }
        dialog.lightbox[open] {
          display: flex;
          flex-direction: column;
        }
        dialog.lightbox::backdrop {
          background: rgba(0, 0, 0, 0.92);
        }
        .lightbox .stage {
          flex: 1;
          min-height: 0;
          display: flex;
          align-items: center;
          justify-content: center;
          padding: 12px;
          padding-top: max(12px, env(safe-area-inset-top));
        }
        .lightbox img,
        .lightbox video {
          max-width: 100%;
          max-height: 100%;
          object-fit: contain;
        }
        .lightbox .bar {
          display: flex;
          align-items: center;
          justify-content: space-between;
          gap: 12px;
          padding: 8px 16px;
          padding-bottom: max(12px, env(safe-area-inset-bottom));
        }
        .lightbox .bar a:link,
        .lightbox .bar a:visited {
          color: white;
          overflow: hidden;
          text-overflow: ellipsis;
          white-space: nowrap;
        }
        .lightbox .pdf-pages {
          width: 100%;
          height: 100%;
          overflow-y: auto;
          -webkit-overflow-scrolling: touch;
          display: flex;
          flex-direction: column;
          align-items: center;
          gap: 8px;
          color: white;
        }
        .lightbox .pdf-pages canvas {
          display: block;
          background: white;
          flex: none;
        }
        .lightbox .pdf-frame {
          width: 100%;
          height: 100%;
          border: none;
          background: white;
          border-radius: 4px;
        }
        .lightbox .bar a.download:link,
        .lightbox .bar a.download:visited {
          display: flex;
          align-items: center;
          gap: 6px;
          flex: none;
          margin-left: auto;
          min-height: 44px;
          padding: 0 12px;
          color: white;
          overflow: visible;
        }
        .lightbox .close {
          display: flex;
          align-items: center;
          gap: 6px;
          flex: none;
          min-height: 44px;
          padding: 8px 16px;
          border: 1px solid rgba(255, 255, 255, 0.6);
          border-radius: 22px;
          background: rgba(255, 255, 255, 0.12);
          color: white;
          font-size: 16px;
        }

        .note-link:link,
        .note-link:visited {
          display: block;
          font-size: 12px;
          line-height: 22px;
          margin-bottom: 2px;
          color: var(--accent);
        }
        .window {
          position: fixed;
          display: flex;
          flex-direction: column;
          background: var(--md-sys-color-surface-container-high, #ece6f0);
          border: 1px solid var(--line);
          border-radius: 10px;
          box-shadow: 0 8px 28px rgba(0, 0, 0, 0.28);
          overflow: hidden;
        }
        .window header {
          display: flex;
          align-items: center;
          gap: 4px;
          padding: 4px 4px 4px 12px;
          cursor: move;
          user-select: none;
          touch-action: none;
          background: var(--md-sys-color-surface-container-highest, #e6e0e9);
          border-bottom: 1px solid var(--line);
        }
        .window header > a:first-child {
          flex: 0 1 auto;
          margin-right: auto;
          min-width: 0;
          overflow: hidden;
          text-overflow: ellipsis;
          white-space: nowrap;
          font-size: 14px;
          cursor: pointer;
        }
        .window .icon {
          display: flex;
          align-items: center;
          justify-content: center;
          width: 32px;
          height: 32px;
          border: none;
          border-radius: 16px;
          background: none;
          color: var(--md-sys-color-on-surface);
          cursor: pointer;
        }
        .window .icon:hover {
          background: rgba(0, 0, 0, 0.08);
        }
        .window-body {
          flex: 1;
          min-height: 0;
          display: flex;
          align-items: center;
          justify-content: center;
          background: #111;
        }
        .window-body img,
        .window-body video {
          max-width: 100%;
          max-height: 100%;
          object-fit: contain;
        }
        .window-body .pdf-frame {
          width: 100%;
          height: 100%;
          border: none;
          background: white;
        }
        :host(.dragging) iframe,
        :host(.dragging) video {
          pointer-events: none;
        }
        .edge {
          position: absolute;
          z-index: 3;
          touch-action: none;
        }
        .edge-n,
        .edge-s {
          left: 10px;
          right: 10px;
          height: 8px;
          cursor: ns-resize;
        }
        .edge-n {
          top: 0;
        }
        .edge-s {
          bottom: 0;
        }
        .edge-e,
        .edge-w {
          top: 10px;
          bottom: 10px;
          width: 8px;
          cursor: ew-resize;
        }
        .edge-e {
          right: 0;
        }
        .edge-w {
          left: 0;
        }
        .edge-ne,
        .edge-nw,
        .edge-se,
        .edge-sw {
          width: 16px;
          height: 16px;
        }
        .edge-ne {
          top: 0;
          right: 0;
          cursor: nesw-resize;
        }
        .edge-sw {
          bottom: 0;
          left: 0;
          cursor: nesw-resize;
        }
        .edge-nw {
          top: 0;
          left: 0;
          cursor: nwse-resize;
        }
        .edge-se {
          bottom: 0;
          right: 0;
          cursor: nwse-resize;
        }
        .grip {
          position: absolute;
          right: 0;
          bottom: 0;
          width: 18px;
          height: 18px;
          pointer-events: none;
          touch-action: none;
          background: linear-gradient(
            135deg,
            transparent 50%,
            var(--line) 50%,
            var(--line) 60%,
            transparent 60%,
            transparent 70%,
            var(--line) 70%,
            var(--line) 80%,
            transparent 80%
          );
        }

        /* Niedrige Bildschirme (z.B. Handy quer): Kopf scrollt mit */
        @media (max-height: 540px) {
          .sticky {
            position: static;
          }
          :host {
            --sticky-height: 0px !important;
          }
        }

        /* Schmale Bildschirme: jedes Ereignis wird eine Karte */
        @media (max-width: 760px) {
          .filter-toggle {
            display: flex;
          }
          .controls {
            display: none;
          }
          .controls.open {
            display: flex;
            max-height: 65vh;
            overflow-y: auto;
          }
          .sticky {
            padding-bottom: 8px;
          }
          .selects,
          .select,
          select {
            width: 100%;
            max-width: none;
          }
          .timeline {
            display: flex;
            flex-direction: column;
            gap: 10px;
          }
          .row.head {
            display: none;
          }
          .resizer,
          .note-link,
          .window {
            display: none;
          }
          .row {
            display: block;
            border: 1px solid var(--line);
            border-radius: 12px;
            padding: 10px 12px;
          }
          .row > div {
            border: none;
            padding: 2px 0;
          }
          .date {
            display: flex;
            align-items: center;
            gap: 4px;
            font-size: 13px;
            opacity: 0.8;
          }
          .row > div.date {
            padding-right: 0;
            text-align: left;
          }
          .date-line {
            display: inline;
          }
          .date-line + .date-line::before {
            content: ' ';
          }
          .mobile-only {
            display: inline-block;
          }
          .cell.empty {
            display: none;
          }
          .cell::before {
            content: attr(data-label);
            display: block;
            font-size: 12px;
            opacity: 0.6;
            margin: 8px 0 4px;
          }
          .thumbs {
            flex-wrap: nowrap;
            overflow-x: auto;
            scroll-snap-type: x mandatory;
            -webkit-overflow-scrolling: touch;
            padding-bottom: 4px;
          }
          .thumb {
            width: 96px;
            height: 96px;
            scroll-snap-align: start;
          }
        }
      `,
    ]
  }
}

window.customElements.define(
  'grampsjs-view-media-timeline',
  GrampsjsViewMediaTimeline
)
