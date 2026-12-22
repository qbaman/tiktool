const el = id => document.getElementById(id)
let tab
async function send(action) {
  return chrome.tabs.sendMessage(tab.id, action)
}

function showDetection(info) {
  const {handle, count, debug} = info
  const route = debug?.route
  el('profile').textContent = (route ? '@' + route : 'No profile handle') +
    ' · ' + (handle ? 'own profile' : 'unverified')
  el('detected').textContent = [
    'Tab ' + (debug?.tab || 'unknown'),
    'Posts ' + (debug?.posts == null ? 'unknown' : debug.posts.toLocaleString('en-US')),
    'Collections ' + (debug?.collections ? 'visible' : 'unseen')
  ].join(' · ')
  el('evidence').textContent = debug?.source || 'Page reader unavailable'
  el('reason').textContent = debug?.reason || (count === 0 ? 'No saved posts.' : '')
  return info
}

async function refresh() {
  try {
    ;[tab] = await chrome.tabs.query({active: true, currentWindow: true})
    const info = await send('read')
    if (info?.debug) return showDetection(info)
    return showDetection({debug: {reason: 'Older page reader. Refresh TikTok and reselect Favourites.'}})
  } catch {
    return showDetection({debug: {reason: 'No connection to the page. Refresh www.tiktok.com.'}})
  }
}
el('recheck').onclick = refresh
refresh()
async function start(test) {
  const {handle, count} = await refresh()
  if (!handle || !count) {
    el('reason').focus()
    return
  }
  if (test && count < 10) return alert('Test 10 needs at least ten favourites.')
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
  const result = await send({action: 'begin', test, handle, count, limit, settings, marker})
  if (result?.error) alert(result.error)
}
el('test').onclick = () => start(true)
async function render() {
  const {state, passed, collectObservation} = await chrome.storage.local.get(['state', 'passed', 'collectObservation'])
  renderCollectObservation(collectObservation)
  el('start').disabled = !passed
  el('gate').textContent = passed ? 'Test 10 passed for @' + passed : 'Start locked until Test 10 verifies a drop of 10.'
  if (!state) return
  const ended = ['stopped', 'finished'].includes(state.phase)
  el('resume').hidden = ended || state.phase === 'resume-navigation'
  el('resume').disabled = state.phase !== 'paused'
  el('start').disabled = !ended || !passed
  el('test').disabled = !ended
  el('pause').disabled = !running(state)
  el('stop').disabled = ended
  el('session').textContent = ended ? '' : '@' + state.handle + ' · ' + state.count + ' at start'
  el('status').textContent = state.status
  const seconds = Math.floor(((running(state) ? Date.now() : state.updated) - state.started) / 1000)
  const pace = seconds ? Math.round(3600 * state.done / seconds) : 0
  el('stats').textContent = (state.verified || 0) + ' verified · ' + (state.done - (state.verified || 0)) + ' pending · ' + (state.skippedCount ?? state.skipped.length) + ' skipped · ' +
    Math.floor(seconds / 60) + 'm ' + seconds % 60 + 's · ' + pace + '/h'
  const itemLog = el('itemLog')
  itemLog.replaceChildren()
  const items = state.items || []
  if (!items.length) {
    const empty = document.createElement('p')
    empty.textContent = 'No video items recorded yet.'
    itemLog.append(empty)
  }
  for (const item of items.slice(-12).reverse()) {
    const row = document.createElement('article')
    const title = document.createElement('strong')
    title.textContent = '@' + (item.creator || 'unknown') + ' · ' + item.id + ' · ' + item.result
    const url = document.createElement('a')
    url.href = item.url
    url.target = '_blank'
    url.rel = 'noopener noreferrer'
    url.textContent = item.url
    const diagnostic = document.createElement('div')
    diagnostic.textContent = item.diagnostic || ''
    row.append(title, url, diagnostic)
    itemLog.append(row)
  }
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
function renderCollectObservation(observation) {
  el('collectObservationStatus').textContent = observation?.status ||
    'Open a saved TikTok video or photo. Start observation, then click its bookmark manually. tiktool will not send input.'
  el('observeCollect').textContent = observation?.phase === 'listening' ? 'Stop observation' : 'Observe manual click'
}
el('observeCollect').onclick = async () => {
  const {collectObservation} = await chrome.storage.local.get('collectObservation')
  let result
  if (collectObservation?.phase === 'listening') {
    result = await chrome.runtime.sendMessage({action: 'stopManualCollect', tabId: collectObservation.tabId})
  } else {
    await refresh()
    if (!tab?.id) {
      await chrome.storage.local.set({collectObservation: {phase: 'error', status: 'Select a TikTok tab first.'}})
      return render()
    }
    result = await chrome.runtime.sendMessage({action: 'observeManualCollect', tabId: tab.id})
  }
  if (result?.error) await chrome.storage.local.set({collectObservation: {phase: 'error', status: result.error}})
  await render()
}
async function historyRows() {
  const data = await chrome.storage.local.get(null)
  return Object.entries(data).filter(([key]) => key.startsWith('history:'))
    .sort((a, b) => b[1].time.localeCompare(a[1].time))
}
el('recent').parentElement.ontoggle = async () => {
  const rows = await historyRows()
  el('recent').textContent = rows.length ? rows.length + ' entries · Latest: ' +
    rows[0][1].result + ' · ' + rows[0][1].url : 'No entries yet.'
  const historyRowsView = el('historyRows')
  historyRowsView.replaceChildren()
  for (const [, item] of rows.slice(0, 20)) {
    const row = document.createElement('article')
    const title = document.createElement('strong')
    title.textContent = item.time + ' · ' + item.result
    const url = document.createElement('a')
    url.href = item.url
    url.target = '_blank'
    url.rel = 'noopener noreferrer'
    url.textContent = item.url
    const diagnosis = document.createElement('div')
    diagnosis.textContent = item.diagnostic || ''
    row.append(title, url, diagnosis)
    historyRowsView.append(row)
  }
}
el('export').onclick = async () => {
  const rows = await historyRows()
  const {collectObservation} = await chrome.storage.local.get('collectObservation')
  if (collectObservation?.started) rows.push(['collectObservation', {
    time: new Date(collectObservation.started).toISOString(),
    result: 'Manual collect observer · ' + collectObservation.phase,
    diagnostic: collectObservation.status
  }])
  const columns = ['time', 'account', 'creator', 'url', 'result', 'diagnostic']
  const lines = rows.map(([, row]) => columns.map(key =>
    '"' + String(row[key] ?? '').replaceAll('"', '""') + '"').join(','))
  download([columns.join(','), ...lines].join('\r\n'), 'tiktool-history.csv')
}
function download(csv, filename) {
  const link = document.createElement('a')
  link.href = URL.createObjectURL(new Blob([csv], {type: 'text/csv'}))
  link.download = filename
  link.click()
  setTimeout(() => URL.revokeObjectURL(link.href), 5000)
}
el('clear').onclick = async () => {
  const {state, collectObservation} = await chrome.storage.local.get(['state', 'collectObservation'])
  if (state && !['finished', 'stopped'].includes(state.phase))
    return el('recent').textContent = 'Stop the session before clearing history.'
  if (collectObservation?.phase === 'listening')
    return el('recent').textContent = 'Stop manual observation before clearing history.'
  if (!confirm('Permanently clear all history? Export your CSV first.')) return
  await chrome.storage.local.remove([...(await historyRows()).map(([key]) => key), 'collectObservation'])
  if (state) {
    const {queue, item, skipped, entry, batch, ...summary} = state
    summary.skipped = []
    summary.skippedCount = state.skippedCount ?? skipped.length
    await chrome.runtime.sendMessage({commit: summary, previous: state.revision})
  }
  el('recent').textContent = 'History cleared.'
}
el('resume').onclick = async () => {
  const {state: paused} = await chrome.storage.local.get('state')
  if (paused?.phase !== 'paused') return
  if (paused.failedCheck) return alert('This count check failed. Stop and review History before starting a fresh Test 10.')
  const {handle, count} = await refresh()
  if (handle !== paused.handle || count == null) {
    const expected = paused.count - paused.done
    const marker = paused.missing ? ' The marker was missing, so this includes newer saves.' : ''
    if (!confirm('Resume @' + paused.handle + '? Tiktool will return to Favourites and verify the exact Posts count before continuing. Expected ' + expected + '.' + marker + ' No more videos will be clicked unless the count matches. Unsaving is irreversible.')) return
    const result = await send({action: 'resume', revision: paused.revision, fromTop: !!paused.missing, navigate: true}).catch(error => ({error: error.message}))
    if (result?.error) alert(result.error)
    else el('status').textContent = 'Returning to Favourites and checking the count before resume.'
    return
  }
  const message = paused.missing ? 'Marker not found. Start from the top, including newer saves?' :
    'Resume with up to ' + (paused.limit - paused.done) + ' more removals?'
  if (!confirm('@' + handle + ' · ' + count + ' favourites. ' + message + ' Unsaving is irreversible.')) return
  const result = await send({action: 'resume', count, revision: paused.revision, fromTop: !!paused.missing, navigate: true})
  if (result?.error) alert(result.error)
}
const followView = el('followView')
function selectView(showFollow) {
  followView.hidden = !showFollow
  el('unsaveView').hidden = showFollow
  el('favourites').setAttribute('aria-pressed', !showFollow)
  el('follow').setAttribute('aria-pressed', showFollow)
  chrome.storage.local.set({showFollow})
}
el('favourites').onclick = () => selectView(false)
el('follow').onclick = () => selectView(true)
chrome.storage.local.get('showFollow').then(({showFollow}) => selectView(!!showFollow))

let comparison
async function showComparison() {
  const {follow, state} = await chrome.storage.local.get(['follow', 'state'])
  const busy = Date.now() - follow?.busy < 35000
  el('scan').disabled = busy || !!state && !['finished', 'stopped'].includes(state.phase)
  el('comparison').textContent = follow?.busy && !busy ? 'Incomplete · scan interrupted' :
    follow?.status || 'Open your own profile to compare both lists.'
  comparison = undefined
  if (follow?.groups && follow.totals) {
    const [outgoing, mutual, incoming] = Object.values(follow.groups)
    const unique = new Set([...outgoing, ...mutual, ...incoming])
    if (unique.size === outgoing.length + mutual.length + incoming.length &&
        outgoing.length + mutual.length === follow.totals[0] &&
        incoming.length + mutual.length === follow.totals[1]) comparison = follow.groups
  }
  if (follow?.groups && !comparison) el('comparison').textContent = 'Run a new scan to verify both totals.'
  el('download').disabled = !comparison
  el('groups').replaceChildren()
  for (const [name, handles] of Object.entries(comparison || {})) {
    const box = document.createElement('details')
    const summary = document.createElement('summary')
    summary.textContent = name + ' · ' + handles.length
    const people = document.createElement('div')
    people.className = 'people'
    for (const handle of handles.sort()) {
      const link = document.createElement('a')
      link.textContent = '@' + handle
      link.href = 'https://www.tiktok.com/@' + handle
      link.target = '_blank'
      link.rel = 'noopener noreferrer'
      people.append(link)
    }
    box.append(summary, people)
    el('groups').append(box)
  }
}
el('scan').onclick = async () => {
  comparison = undefined
  el('download').disabled = true
  el('groups').replaceChildren()
  await refresh()
  try { await send('compare') }
  catch { el('comparison').textContent = 'Refresh your TikTok profile and retry.' }
}
el('download').onclick = () => {
  if (!comparison) return
  const rows = ['group,handle,url']
  for (const [name, handles] of Object.entries(comparison))
    for (const h of handles) rows.push(name + ',' + h + ',https://www.tiktok.com/@' + h)
  download(rows.join('\r\n'), 'tiktool-follow-back.csv')
}
showComparison()
chrome.storage.onChanged.addListener(changes => {
  if (changes.follow || changes.state) showComparison()
})

el('observe').onclick = async () => {
  await refresh()
  if (!await send('observeFriends').catch(() => false))
    el('friendsHint').textContent = 'Open your profile first.'
}
async function showHint() {
  const {friendsHint} = await chrome.storage.local.get('friendsHint')
  el('friendsHint').textContent = friendsHint || 'Watch while opening Friends on your profile.'
}
chrome.storage.onChanged.addListener(changes => {
  if (changes.friendsHint) showHint()
})
showHint()
