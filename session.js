const local = chrome.storage.local
const tabKey = chrome.runtime.sendMessage('tabKey')
let state
let trustedActivationRevision = ''
async function save(status, phase = state.phase) {
  if (state.phase === 'paused') throw Error('Paused')
  Object.assign(state, {status, phase, updated: Date.now()})
  const revision = await chrome.runtime.sendMessage({commit: state, previous: state.revision})
  if (!revision) throw Error('Session changed. Reopen the popup.')
  state.revision = revision
}
async function pause(reason) {
  if (state.item && ['video', 'pending'].includes(state.phase)) {
    state.currentDiagnostic ||= reason
    const last = state.items?.at(-1)
    if (last?.id === state.item.id) Object.assign(last, {result: reason, diagnostic: state.currentDiagnostic})
    await record(reason)
  }
  state.interrupted = state.phase
  await save(reason, 'paused')
}

async function begin(request) {
  const {handle, count} = profile()
  if (!handle || count == null || !count || handle !== request.handle || count !== request.count)
    throw Error('Profile or count changed. Reopen Favourites → Posts.')
  const {state: prior, follow, passed} = await local.get(['state', 'follow', 'passed'])
  if (Date.now() - follow?.busy < 35000) throw Error('Finish the Follow-back scan first.')
  if (prior && !['finished', 'stopped'].includes(prior.phase)) throw Error('Stop the current session first.')
  if (request.test ? count < 10 || request.limit !== 10 : passed !== handle)
    throw Error('Start requires an exact Test 10 drop on this account.')
  const owner = await tabKey
  state = {owner, input: "cdp1", test: request.test, handle, count, marker: request.marker, revision: prior?.revision, settings: request.settings, done: 0, started: Date.now(), limit: request.limit, skipped: [], items: []}
  if (warning()) throw Error(warning())
  state.verified = 0
  await save('Reading Favourites', 'reading')
  monitor()
  prepare().catch(failure)
}

async function prepare() {
  const {posts} = profile()
  if (!posts || warning()) return pause(warning() || 'Open Favourites → Posts.')
  window.scrollTo(0, 0)
  await wait(1200)
  const seen = new Map()
  let stale = 0
  let start = -1
  while (stale < 4 && seen.size < state.count) {
    const current = profile()
    if (warning() || current.handle !== state.handle || current.count !== state.count)
      return pause(warning() || 'Profile or count changed during scan.')
    const size = seen.size
    const items = grid()
    for (const {link, ...item} of items) {
      if (seen.has(item.id)) continue
      if (item.id === state.marker || (!state.marker && !seen.size)) start = seen.size
      seen.set(item.id, item)
    }
    if (start >= 0 && seen.size - start >= state.limit + 1) break
    stale = seen.size === size ? stale + 1 : 0
    await save('Scanning Favourites · ' + seen.size + ' found')
    items.at(-1)?.link.scrollIntoView({block: 'center'})
    window.scrollBy(0, innerHeight)
    await wait(1200)
  }
  if (!seen.size) return pause('No visible Favourites posts.')
  if (start < 0) {
    state.missing = true
    return pause('Marker not found. Resume to confirm starting from the top or stop.')
  }
  state.queue = [...seen.values()].slice(start)
  await next()
}

async function next() {
  if (state.phase === 'paused') return
  const verificationInterval = state.test ? 1 : 50
  if (state.done >= state.limit || !state.queue.length || state.done - state.verified >= verificationInterval) {
    await save('Reloading Favourites to check count', 'checking')
    location.assign('/@' + state.handle)
    return
  }
  if (warning()) return pause(warning())
  const item = state.queue.shift()
  state.following = state.queue[0]?.id
  state.item = item
  state.entry = 'history:' + crypto.randomUUID()
  state.time = new Date().toISOString()
  state.currentDiagnostic = ''
  state.items ??= []
  state.items.push({id: item.id, url: item.url, creator: item.creator, kind: item.kind, result: 'Opening video'})
  if (state.items.length > 30) state.items.shift()
  const inViewer = /^\/@[\w.]+\/(?:video|photo)\/\d+/.test(location.pathname)
  await save('Opening video', 'video')
  if (inViewer && !warning() && document.querySelector('[data-e2e="arrow-right"], [data-e2e="arrow-down"]')) {
    document.dispatchEvent(new KeyboardEvent('keydown', {key: 'ArrowDown', code: 'ArrowDown', bubbles: true}))
    const matched = await until(() => location.pathname === new URL(item.url).pathname, 1500)
    if (warning()) return pause(warning())
    if (matched) {
      // Reload the exact destination so stale controls cannot belong to the previous post.
      location.reload()
      return
    }
  }
  if ((await local.get('state')).state.revision !== state.revision) return
  location.assign(item.url)
}

async function record(result) {
  const {url, creator} = state.item
  const diagnostic = state.currentDiagnostic || ''
  await local.set({[state.entry]: {url, creator, time: state.time, result, diagnostic, account: state.handle}})
}
async function skip(reason, diagnostic = '') {
  const detail = diagnostic || state.currentDiagnostic || ''
  state.currentDiagnostic = detail
  await record(reason)
  state.skipped.push({url: state.item.url, id: state.item.id, reason, diagnostic: detail})
  const last = state.items?.at(-1)
  if (last?.id === state.item.id) Object.assign(last, {result: reason, diagnostic: detail})
  await save(reason, 'delay')
  await wait(3000)
  await next()
}

async function video() {
  const {id} = state.item
  const button = await until(() => warning() || bookmark(id).found)
  if (state.phase !== 'video') return
  if (warning()) return pause(warning())
  if (!button) {
    const diagnosis = bookmark(id)
    return skip('Bookmark control not found after 10 seconds', diagnosis.diagnostic || diagnosis.reason)
  }
  const arrival = bookmark(id)
  state.currentDiagnostic = arrival.diagnostic
  const last = state.items?.at(-1)
  if (last?.id === id) Object.assign(last, {result: arrival.reason, diagnostic: arrival.diagnostic})
  if (arrival.saved === false) return skip('Already white on arrival. No click sent.', arrival.diagnostic)
  if (arrival.saved !== true) return skip('Bookmark state unclear. No click sent.', arrival.diagnostic)
  await save('Saved bookmark found · ' + id, 'video')
  await save('Checking bookmark', 'pending')
  const current = bookmark(id)
  if (current.saved !== true || warning()) return pause(warning() || 'Bookmark changed before click · ' + (current.diagnostic || current.reason))
  if ((await local.get('state')).state.revision !== state.revision) return
  if (warning() || bookmark(id).icon !== current.icon || !bookmark(id).saved)
    return pause(warning() || 'Viewer changed.')
  state.time = new Date().toISOString()
  await record('Attempt pending')
  if (warning() || bookmark(id).saved !== true || (await local.get('state')).state.revision !== state.revision) return pause('Interrupted before click · ' + (bookmark(id).diagnostic || 'bookmark changed'))
  if (bookmark(id).icon !== current.icon || bookmark(id).saved !== true || warning()) return pause('Viewer changed before click · ' + (bookmark(id).diagnostic || 'bookmark changed'))
  if (state.phase !== 'pending') return
  const input = await trustedPress(current.icon)
  const network = input?.network || []
  state.currentDiagnostic += ' · input=' + (input?.inputMethod || 'unknown')
  state.currentDiagnostic += ' · trusted-click=' + (input?.trustedClick ? 'confirmed' : 'unconfirmed')
  state.currentDiagnostic += network.length
    ? ' · network events observed=' + network.map(event => (event.kind || 'write') + ' ' + event.method + ' ' + event.host + event.path + ' [' + (event.requestType || 'websocket') + '] HTTP ' + (event.httpStatus ?? 'none') + ' body=' + event.bodyState + ' code=' + (event.bodyCode ?? 'none') + (event.collectEndpoint ? ' collectFields action=' + event.collectRequest?.action + ' type=' + event.collectRequest?.type + ' collect=' + event.collectRequest?.collect + ' itemId=' + event.collectRequest?.itemId + ' body=' + event.collectRequest?.body + ' responseCodes=' + (event.responseCodes || 'absent') + ' collectState=' + (event.collectState || 'absent') : '') + (event.frames ? ' frames=' + event.frames : '') + (event.failed ? ' failed' : '')).join(' | ')
    : input?.captureActive
      ? ' · network capture active across hosts and methods · no HTTP writes, API requests or WebSocket frames observed within ' + input.captureWindowMs + 'ms'
      : ' · network write capture unavailable'
  if (input?.captureError) state.currentDiagnostic += ' · ' + input.captureError
  if (last?.id === id) last.diagnostic = state.currentDiagnostic
  if (!await until(() => bookmark(id).saved === false || warning()) || warning())
    return pause(warning() || 'Bookmark did not turn white · ' + (bookmark(id).diagnostic || 'state unavailable'))
  state.currentDiagnostic += ' · post-input ' + (bookmark(id).diagnostic || 'white bookmark state confirmed')
  await record('White bookmark · count pending')
  if (last?.id === id) Object.assign(last, {result: 'Bookmark turned white · waiting for count check', diagnostic: state.currentDiagnostic})
  ;(state.batch ??= []).push(state.entry)
  state.done++
  await save('White bookmark · count pending', 'delay')
  const {low, high, every, restMin, restMax} = state.settings
  const rest = state.done % every === 0 && state.done < state.limit
  if (rest) await save('Taking a break')
  await wait(1000 * (rest ? restMin + Math.random() * (restMax - restMin) : low + Math.random() * (high - low)))
  await next()
}

function failure(error) {
  if (state) return pause(error.message).catch(() => {})
}
chrome.runtime.onMessage.addListener((message, sender, reply) => {
  if (!['begin', 'resume'].includes(message.action)) return
  const action = message.action === 'begin' ? begin : resume
  action(message).then(result => reply(result || {}), error => reply({error: error.message}))
  return true
})

async function load() {
  const {state: last} = await local.get('state')
  if (!last || last.owner !== await tabKey) return
  if (last.input !== 'cdp1') return
  state = last
  monitor()
  if (state.phase === 'checking') return checkCount()
  if (state.phase === 'resume-navigation') {
    if (location.pathname.replace(/\/$/, '') !== '/@' + state.handle)
      return pause('Resume navigation mismatch · expected /@' + state.handle + ' · current ' + location.pathname)
    await save('Checking Favourites count before resume', 'checking')
    return checkCount()
  }
  if (state.phase === 'video') {
    const elapsed = Math.round((Date.now() - state.updated) / 1000)
    if (elapsed > 120) return pause('Navigation expired after ' + elapsed + 's · expected ' + state.item.url + ' · current ' + location.href)
    if (location.pathname !== new URL(state.item.url).pathname) return pause('Unexpected video · expected ' + new URL(state.item.url).pathname + ' · current ' + location.pathname)
    return video()
  }
  if (['reading', 'delay', 'pending'].includes(state.phase)) return pause('Session interrupted. Review before resuming.')
}
load().catch(failure)
async function checkCount() {
  if (!location.pathname.startsWith('/@' + state.handle)) return pause('Profile navigation interrupted.')
  const self = await until(() => profile().handle || warning(), 15000)
  if (warning() || self !== state.handle) return pause(warning() || 'Cannot confirm your profile.')
  if (!profile().posts) {
    const fav = await until(() => profile().fav)
    if (!fav || warning()) return pause(warning() || 'Open Favourites manually.')
    fav.click()
  }
  const posts = await until(() => profile().posts)
  if (!posts || warning()) return pause(warning() || 'Cannot read exact Posts count.')
  await wait(3000)
  if (warning()) return pause(warning())
  const {handle, count} = profile()
  const expected = state.count - state.done
  if (handle !== state.handle || count !== expected) {
    if (!state.countCacheRechecked) {
      state.countCacheRechecked = true
      state.currentDiagnostic = (state.currentDiagnostic || '') + ' · Posts verification before hard refresh expected=' + expected + ' actual=' + (count ?? 'unknown')
      const last = state.items?.at(-1)
      if (last?.id === state.item?.id) Object.assign(last, {result: 'Count pending · hard refresh', diagnostic: state.currentDiagnostic})
      if (state.item && state.entry) await record('Count mismatch · hard refresh pending')
      await save('Hard refreshing Favourites to confirm the Posts count', 'checking')
      const refreshed = await chrome.runtime.sendMessage({action: 'hardRefreshCount', revision: state.revision})
      if (refreshed?.reloading) return
      state.failedCheck = true
      state.currentDiagnostic += ' · hard refresh failed=' + (refreshed?.error || 'no response')
      const lastAfterRefreshError = state.items?.at(-1)
      if (lastAfterRefreshError?.id === state.item?.id)
        Object.assign(lastAfterRefreshError, {result: 'Count check failed · hard refresh unavailable', diagnostic: state.currentDiagnostic})
      if (state.item && state.entry) await record('Count check failed · hard refresh unavailable')
      return pause('Could not hard refresh Favourites for the count check.')
    }
    state.failedCheck = true
    const reason = 'Count check failed after ' + (state.item?.id || 'session') + '. Expected ' + expected + ', saw ' + (count ?? 'unknown') + '. Check for reverted saves.'
    state.currentDiagnostic = (state.currentDiagnostic || '') + ' · Posts verification after hard refresh expected=' + expected + ' actual=' + (count ?? 'unknown')
    const last = state.items?.at(-1)
    if (last?.id === state.item?.id) Object.assign(last, {result: reason, diagnostic: state.currentDiagnostic})
    if (state.item && state.entry) await record('Count check failed · ' + reason)
    return pause(reason)
  }
  if (state.countCacheRechecked) {
    state.currentDiagnostic = (state.currentDiagnostic || '') + ' · Posts count confirmed after hard refresh'
    const last = state.items?.at(-1)
    if (last?.id === state.item?.id) Object.assign(last, {result: 'Unsaved · count confirmed after hard refresh', diagnostic: state.currentDiagnostic})
    if (state.item && state.entry) await record('Unsaved · count confirmed after hard refresh')
  }
  state.countCacheRechecked = false
  state.remaining = count
  if (state.batch?.length) {
    const rows = await local.get(state.batch)
    for (const row of Object.values(rows)) row.result = 'Unsaved · batch count verified'
    await local.set(rows)
    state.batch = []
  }
  state.verified = state.done
  if (!state.queue) return prepare()
  if (state.test && !state.queue.length && state.done < 10)
    return save('Test incomplete · fewer than ten removals. Start locked.', 'finished')
  if (state.done >= state.limit || !state.queue.length)
    return save((state.test ? 'Test 10 passed · ' : 'Finished · ') + state.done + ' verified · ' + count + ' remaining', 'finished')
  await next()
}

function monitor() {
  const active = state
  const timer = setInterval(() => {
    if (active !== state) return clearInterval(timer)
    if (!state || ['finished', 'stopped', 'paused'].includes(state.phase)) return clearInterval(timer)
    const reason = warning()
    if (reason) {
      clearInterval(timer)
      pause(reason).catch(() => {})
    }
  }, 500)
}
async function resume(request) {
  const {state: prior} = await local.get('state')
  const {handle, count} = profile()
  if (prior?.input !== 'cdp1' || prior.failedCheck) throw Error('Stop this session and run a fresh Test 10.')
  if (!prior || prior.phase !== 'paused' || prior.revision !== request.revision || warning())
    throw Error(warning() || 'Session is no longer paused. Reopen tiktool.')
  if (prior.missing && !request.fromTop) throw Error('Marker confirmation required.')
  if (handle !== prior.handle || count == null) {
    if (!request.navigate || location.origin !== 'https://www.tiktok.com')
      throw Error('Open TikTok in this tab to return to Favourites automatically.')
    state = {...prior, phase: 'resume-navigation', owner: await tabKey,
      started: prior.started + Date.now() - prior.updated}
    if (state.interrupted === 'video' || state.interrupted === 'pending') {
      const reason = 'Interrupted before resume · review manually'
      state.skipped.push({url: state.item.url, id: state.item.id, reason, diagnostic: state.currentDiagnostic || ''})
      const last = state.items?.at(-1)
      if (last?.id === state.item.id) Object.assign(last, {result: reason, diagnostic: state.currentDiagnostic || ''})
      await record(reason)
    }
    state.interrupted = null
    await save('Returning to Favourites to verify count before resume', 'resume-navigation')
    setTimeout(() => location.assign('/@' + state.handle), 0)
    return {navigating: true}
  }
  if (count !== request.count || count !== prior.count - prior.done)
    throw Error('Count mismatch. Expected ' + (prior.count - prior.done) + ', saw ' + count + '. Stop and review history before a new session.')
  state = {...prior, phase: 'resuming', owner: await tabKey, started: prior.started + Date.now() - prior.updated}
  if (state.missing) {
    state.marker = null
    state.missing = false
  }
  if (state.interrupted === 'video' || state.interrupted === 'pending') {
    const reason = 'Interrupted before resume · review manually'
    state.skipped.push({url: state.item.url, id: state.item.id, reason, diagnostic: state.currentDiagnostic || ''})
    const last = state.items?.at(-1)
    if (last?.id === state.item.id) Object.assign(last, {result: reason, diagnostic: state.currentDiagnostic || ''})
    await record(reason)
  }
  state.interrupted = null
  await save('Rechecking Favourites', 'checking')
  location.reload()
}

// Check the actual hit target after Chrome displays its debugger banner.
function bookmarkPoint(revision) {
  if (state?.phase !== 'pending' || state.revision !== revision || warning()) return null
  const {icon, saved, controlType, found} = bookmark(state.item.id)
  if (!found || !icon.isConnected) return null
  if (saved !== true) return {saved, controlType}
  const rect = icon.getBoundingClientRect()
  const x = Math.floor(rect.left + rect.width / 2)
  const y = Math.floor(rect.top + rect.height / 2)
  return icon.contains(document.elementFromPoint(x, y)) ? {x, y, controlType, saved} : null
}

chrome.runtime.onMessage.addListener((msg, sender, reply) => {
  if (msg.action === 'locate') reply(bookmarkPoint(msg.revision))
  if (msg.action === 'focusBookmark') {
    if (state?.phase !== 'pending' || state.revision !== msg.revision || warning()) return reply({focused: false})
    const info = bookmark(state.item.id)
    if (info.saved !== true || !info.control?.isConnected) return reply({focused: false})
    try { info.control.focus({preventScroll: true}) } catch {}
    const active = document.activeElement
    reply({focused: active === info.control || info.control.contains(active), controlType: info.controlType})
  }
  if (msg.action === 'bookmarkActivation') reply({clicked: trustedActivationRevision === msg.revision})
})

async function trustedPress(icon) {
  let received = false
  const revision = state.revision
  trustedActivationRevision = ''
  const onClick = event => {
    const live = bookmark(state.item.id)
    const path = event.composedPath()
    if (event.isTrusted && (path.includes(icon) || (live.found &&
        (path.includes(live.icon) || path.includes(live.control))))) {
      received = true
      trustedActivationRevision = revision
    }
  }
  window.addEventListener('click', onClick, true)
  try {
    const result = await chrome.runtime.sendMessage({action: 'pressBookmark', revision})
    if (!result?.sent) throw Error(result?.error || 'No debugger response.')
    const trustedClick = await until(() => received, 1000)
    return {...result, trustedClick: !!trustedClick}
  } finally {
    window.removeEventListener('click', onClick, true)
  }
}
