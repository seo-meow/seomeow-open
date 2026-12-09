// Offline demo: everything comes from the inline plan built by format(); nothing is sent or fetched.
const data = JSON.parse(document.getElementById('plans').textContent)
const tabs = [...document.querySelectorAll('[role=tab][data-platform]')]

function select(tab, focus) {
  for (const t of tabs) {
    const on = t === tab
    t.setAttribute('aria-selected', String(on))
    t.tabIndex = on ? 0 : -1
    document.getElementById(`preview-${t.dataset.platform}`).hidden = !on
  }
  if (focus) tab.focus()
}
for (const tab of tabs) {
  tab.addEventListener('click', () => select(tab))
  tab.addEventListener('keydown', event => {
    const keys = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }
    if (!(event.key in keys) && event.key !== 'Home' && event.key !== 'End') return
    event.preventDefault()
    const i = tabs.indexOf(tab)
    select(event.key === 'Home' ? tabs[0] : event.key === 'End' ? tabs.at(-1) : tabs[(i + keys[event.key] + tabs.length) % tabs.length], true)
  })
}
const fromHash = tabs.find(t => `#${t.dataset.platform}` === location.hash)
if (fromHash) select(fromHash)
document.getElementById('theme').addEventListener('click', () => {
  const root = document.documentElement
  const dark = root.dataset.theme === 'dark' || (!root.dataset.theme && matchMedia('(prefers-color-scheme: dark)').matches)
  root.dataset.theme = dark ? 'light' : 'dark'
})

// Same counting rules as count() in format.ts.
const segmenter = new Intl.Segmenter('ru', { granularity: 'grapheme' })
const utf8 = s => new TextEncoder().encode(s).length
function count(s, platform) {
  if (platform === 'bluesky') return [...segmenter.segment(s)].length
  if (platform === 'threads') return Array.from(s).reduce((n, c) => n + (/[\p{Extended_Pictographic}\p{Emoji_Modifier}\u200d\ufe0f]/u.test(c) ? utf8(c) : c.length), 0)
  if (platform === 'x') return Array.from(s.replace(/https?:\/\/[^\s]+/g, 'a'.repeat(23))).reduce((n, c) => n + (c.codePointAt(0) > 0x10ff ? 2 : 1), 0)
  return s.length
}
function paintRing(ring, n, limit) {
  const left = limit - n
  ring.classList.toggle('over', left < 0)
  ring.setAttribute('aria-label', `${n} из ${limit}`)
  ring.querySelector('.fill').setAttribute('stroke-dasharray', `${(Math.min(n / limit, 1) * 100).toFixed(1)} 100`)
  ring.querySelector('.left').textContent = left < limit * 0.15 ? String(left) : ''
}

const zone = (() => {
  const part = new Intl.DateTimeFormat('ru', { timeZoneName: 'shortOffset' }).formatToParts(new Date()).find(p => p.type === 'timeZoneName')
  return part ? part.value : Intl.DateTimeFormat().resolvedOptions().timeZone
})()
const units = { m: 60_000, h: 3_600_000, d: 86_400_000 }
const unitText = { m: 'мин', h: 'ч', d: 'дн' }

for (const panel of document.querySelectorAll('[data-platform-panel]')) {
  const platform = panel.dataset.platformPanel
  const info = data[platform]
  const status = panel.querySelector('[role=status]')
  const editButton = panel.querySelector('[data-edit]')
  const resetButton = panel.querySelector('[data-reset]')
  const edited = {}
  let editing = false
  const variant = () => panel.querySelector('[name^=variant-]:checked').value
  const block = () => panel.querySelector(`[data-variant="${variant()}"]`)
  const currentParts = () => [...block().querySelectorAll('.post')].map(post => {
    const field = post.querySelector('textarea')
    return field ? field.value : post.querySelector('.txt').textContent
  })

  // Thread: first parts open, the rest behind one button.
  for (const more of panel.querySelectorAll('[data-more]')) more.addEventListener('click', () => {
    for (const post of more.previousElementSibling.querySelectorAll('[data-extra]')) post.hidden = false
    more.remove()
  })
  const expand = () => { const more = block().querySelector('[data-more]'); if (more) more.click() }

  // Format variant: blocks are pre-rendered by format(); switching keeps edits per variant.
  for (const radio of panel.querySelectorAll('[name^=variant-]')) radio.addEventListener('change', () => {
    if (editing) stopEditing()
    for (const b of panel.querySelectorAll('[data-variant]')) b.hidden = b.dataset.variant !== variant()
    resetButton.hidden = !edited[variant()]
    updateWhen()
  })

  // Edit: each part becomes a field with a live limit ring.
  function startEditing() {
    editing = true
    expand()
    for (const post of block().querySelectorAll('.post')) {
      const txt = post.querySelector('.txt')
      const field = document.createElement('textarea')
      field.value = txt.textContent
      field.setAttribute('aria-label', 'Текст поста')
      const ring = post.querySelector('.ring')
      const sync = () => { const n = count(field.value, platform); paintRing(ring, n, info.limit); post.classList.toggle('over', n > info.limit) }
      field.addEventListener('input', () => { sync(); edited[variant()] = true; resetButton.hidden = false })
      txt.replaceChildren(field)
      sync()
    }
    editButton.textContent = 'Готово'
    block().querySelector('textarea')?.focus()
  }
  function stopEditing() {
    editing = false
    for (const field of panel.querySelectorAll('.txt textarea')) field.parentElement.textContent = field.value
    editButton.textContent = 'Править'
    const over = [...block().querySelectorAll('.post.over')].length
    status.textContent = over ? `Длиннее лимита: ${over}. Перед публикацией расширение это не пропустит.` : ''
  }
  editButton.addEventListener('click', () => editing ? stopEditing() : startEditing())
  resetButton.addEventListener('click', () => {
    if (editing) stopEditing()
    const parts = info.variants[variant()]
    block().querySelectorAll('.post').forEach((post, i) => {
      post.querySelector('.txt').textContent = parts[i]
      post.classList.remove('over')
      paintRing(post.querySelector('.ring'), count(parts[i], platform), info.limit)
    })
    edited[variant()] = false
    resetButton.hidden = true
    status.textContent = 'Текст снова собран автоматически'
  })

  // Copy: the visible parts, edits included.
  panel.querySelector('[data-copy]')?.addEventListener('click', async () => {
    const text = currentParts().join('\n\n---\n\n')
    try {
      await navigator.clipboard.writeText(text)
      status.textContent = 'Скопировано'
    } catch {
      let field = panel.querySelector('textarea.copy')
      if (!field) { field = document.createElement('textarea'); field.className = 'copy'; field.setAttribute('aria-label', 'Текст для копирования'); panel.querySelector('.actions').after(field) }
      field.value = text
      field.select()
      status.textContent = 'Выделено - скопируй'
    }
  })

  // Time: same rules as scheduleFor() in service.ts; the demo treats the blog post as published right now.
  const whenSelect = panel.querySelector('[data-when]')
  const delayBox = panel.querySelector('.when-delay')
  const dateBox = panel.querySelector('.when-date')
  const out = panel.querySelector('[data-when-out]')
  const dateInput = dateBox.querySelector('input')
  dateBox.querySelector('.tz').textContent = zone
  const tomorrow = new Date(Date.now() + 86_400_000)
  tomorrow.setHours(10, 0, 0, 0)
  dateInput.value = `${tomorrow.getFullYear()}-${String(tomorrow.getMonth() + 1).padStart(2, '0')}-${String(tomorrow.getDate()).padStart(2, '0')}T10:00`
  function updateWhen() {
    const mode = whenSelect.value
    delayBox.hidden = mode !== 'delay'
    dateBox.hidden = mode !== 'date'
    let ahead = 0
    let label = 'сразу'
    if (mode === 'delay') {
      const n = Math.max(1, Number(delayBox.querySelector('input').value) || 1)
      const u = delayBox.querySelector('select').value
      ahead = n * units[u]
      label = `через ${n} ${unitText[u]} после поста`
    } else if (mode === 'date') {
      const at = new Date(dateInput.value)
      if (Number.isNaN(at.getTime())) { out.textContent = 'Укажи дату и время'; return }
      ahead = at.getTime() - Date.now()
      label = `${new Intl.DateTimeFormat('ru', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }).format(at)} (${zone})`
    }
    if (!info.auto) { out.innerHTML = ''; out.append(`Напоминание: ${label}`); return }
    const parts = block().querySelectorAll('.post').length
    let how = ''
    if (ahead > 0) {
      const native = info.native && (info.native.thread || parts === 1) && ahead >= info.native.min && (info.native.max === null || ahead <= info.native.max)
      how = native ? "площадка отложит сама" : 'ждёт в очереди - нужен cron'
    }
    out.textContent = `Выйдет ${label}`
    if (how) { const small = document.createElement('small'); small.textContent = ` · ${how}`; out.append(small) }
  }
  whenSelect.addEventListener('change', updateWhen)
  for (const input of panel.querySelectorAll('.when-delay input, .when-delay select, .when-date input')) input.addEventListener('input', updateWhen)

  // Attach: local preview only, files never leave the browser.
  panel.querySelector('[data-file]').addEventListener('change', event => {
    const first = block().querySelector('.post')
    let photos = info.photos + panel.querySelectorAll('.media.local').length
    for (const file of event.target.files) {
      if (file.type.startsWith('image/') && photos < info.images) {
        photos++
        const figure = document.createElement('figure')
        figure.className = 'media local'
        const img = document.createElement('img')
        img.src = URL.createObjectURL(file)
        img.alt = file.name
        figure.append(img)
        first.querySelector('[data-files]').before(figure)
        continue
      }
      const chip = document.createElement('span')
      chip.className = 'file'
      const name = document.createElement('b')
      name.textContent = file.name
      const note = document.createElement('span')
      note.textContent = file.type.startsWith('image/') ? `не влезет: до ${info.images} фото, остальное в оригинале` : info.files && !info.auto ? 'прикрепишь сам' : 'файл - ссылкой на оригинал'
      chip.append(name, note)
      first.querySelector('[data-files]').append(chip)
    }
    event.target.value = ''
    status.textContent = 'Файл показан только здесь, никуда не отправлен'
  })
}
