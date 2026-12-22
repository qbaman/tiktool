const el = id => document.getElementById(id)
let tab
async function send(action) {
  return chrome.tabs.sendMessage(tab.id, action)
}

async function refresh() {
  try {
    ;[tab] = await chrome.tabs.query({active: true, currentWindow: true})
    const {handle, count} = await send('read')
    el('profile').textContent = handle ? '@' + handle + ' · ' +
      (count == null ? 'Open Favourites → Posts' : count.toLocaleString() + ' favourites')
      : 'Open your own TikTok profile'
    return {handle, count}
  } catch {
    el('profile').textContent = 'Open or refresh www.tiktok.com'
    return {}
  }
}
refresh()
async function start(test) {
  const {handle, count} = await refresh()
  if (!count) return el('status').textContent = 'Open Favourites → Posts with an exact count.'
  const marker = el('marker').value.trim()
  if (!/^\d{1,25}$/.test(marker)) return el('status').textContent = 'Enter a video ID.'
  const settings = Object.fromEntries(fields.map(id => [id, Number(el(id).value)]))
  if (Object.values(settings).some(n => !Number.isSafeInteger(n) || n < 1 || n > 86400)
    || settings.low > settings.high || settings.restMin > settings.restMax)
    return el('status').textContent = 'Use positive whole numbers and ordered ranges.'
  await chrome.storage.local.set({settings, marker})
  const limit = Math.min(count, test ? 10 : settings.cap)
  if (!confirm('@' + handle + ' has ' + count + ' favourite posts. Remove up to ' + limit +
    '? Unsaving is irreversible. Test 10 is recommended first.')) return
  const result = await send({action: 'begin', handle, count, limit, settings, marker})
  if (result?.error) el('status').textContent = result.error
}
el('test').onclick = () => start(true)
async function render() {
  const {state} = await chrome.storage.local.get('state')
  if (!state) return
  const ended = ['stopped', 'finished'].includes(state.phase)
  el('resume').hidden = ended
  el('start').disabled = el('test').disabled = !ended
  el('pause').disabled = !running(state)
  el('stop').disabled = ended
  el('status').textContent = state.status
  const seconds = Math.floor(((running(state) ? Date.now() : state.updated) - state.started) / 1000)
  const pace = seconds ? Math.round(3600 * state.done / seconds) : 0
  el('stats').textContent = state.done + ' unsaved · ' + state.skipped.length + ' skipped · ' +
    Math.floor(seconds / 60) + 'm ' + seconds % 60 + 's · ' + pace + '/h'
}
chrome.storage.onChanged.addListener(render)
render()
const fields = ['low', 'high', 'every', 'restMin', 'restMax', 'cap']
chrome.storage.local.get(['settings', 'marker', 'state']).then(({settings, marker, state}) => {
  if (marker) el('marker').value = state?.phase === 'finished' && state.following ? state.following : marker
  if (settings) for (const id of fields) el(id).value = settings[id]
})
function running(s) {
  return !['stopped', 'finished', 'paused'].includes(s.phase)
}
async function control(phase, retries = 3) {
  const {state} = await chrome.storage.local.get('state')
  if (!state || (!running(state) && !(phase === 'stopped' && state.phase === 'paused'))) return
  const commit = {...state, interrupted: state.phase, phase, updated: Date.now(), status: phase === 'paused' ? 'Paused' : 'Stopped'}
  if (!await chrome.runtime.sendMessage({commit, previous: state.revision})) {
    if (retries) return control(phase, retries - 1)
    alert('Could not change session. Close the TikTok tab.')
  }
}
el('start').onclick = () => start(false)
el('pause').onclick = () => control('paused')
el('stop').onclick = () => control('stopped')
setInterval(render, 1000)
async function historyRows() {
  const data = await chrome.storage.local.get(null)
  return Object.entries(data).filter(([key]) => key.startsWith('history:'))
    .sort((a, b) => b[1].time.localeCompare(a[1].time))
}
el('recent').parentElement.ontoggle = async () => {
  const rows = await historyRows()
  el('recent').textContent = rows.length ? rows.length + ' entries · Latest: ' +
    rows[0][1].result + ' · ' + rows[0][1].url : 'No entries yet.'
}
el('export').onclick = async () => {
  const rows = await historyRows()
  const columns = ['time', 'account', 'creator', 'url', 'result']
  const lines = rows.map(([, row]) => columns.map(key =>
    '"' + row[key].replaceAll('"', '""') + '"').join(','))
  const link = document.createElement('a')
  link.href = URL.createObjectURL(new Blob([[columns.join(','), ...lines].join('\r\n')], {type: 'text/csv'}))
  link.download = 'tiktool-history.csv'
  link.click()
  setTimeout(() => URL.revokeObjectURL(link.href), 5000)
}
el('clear').onclick = async () => {
  const {state} = await chrome.storage.local.get('state')
  if (state && !['finished', 'stopped'].includes(state.phase))
    return el('recent').textContent = 'Stop the session before clearing history.'
  if (!confirm('Permanently clear all history? Export your CSV first.')) return
  await chrome.storage.local.remove((await historyRows()).map(([key]) => key))
  el('recent').textContent = 'History cleared.'
}
el('resume').onclick = async () => {
  const {state} = await chrome.storage.local.get('state')
  if (running(state)) await control('paused')
  const {state: paused} = await chrome.storage.local.get('state')
  if (paused.phase !== 'paused') return
  const {handle, count} = await refresh()
  if (handle !== paused.handle || count == null)
    return alert('Open @' + paused.handle + ' → Favourites → Posts and click Resume again.')
  const message = paused.missing ? 'Marker not found. Start from the top, including newer saves?' :
    'Resume with up to ' + (paused.limit - paused.done) + ' more removals?'
  if (!confirm('@' + handle + ' · ' + count + ' favourites. ' + message + ' Unsaving is irreversible.')) return
  const result = await send({action: 'resume', count, revision: paused.revision, fromTop: !!paused.missing})
  if (result?.error) alert(result.error)
}
