// A tab id can survive a page reload. The session key expires on browser exit.
chrome.runtime.onMessage.addListener((request, sender, reply) => {
  if (request !== 'tabKey' || !sender.tab) return
  identify(sender.tab.id).then(reply)
  return true
})

let browserKey
async function identify(id) {
  browserKey ??= (async () => {
    const {key} = await chrome.storage.session.get('key')
    if (key) return key
    const fresh = crypto.randomUUID()
    await chrome.storage.session.set({key: fresh})
    return fresh
  })()
  return (await browserKey) + ':' + id
}

// Serialize controls and progress so an old tab cannot overwrite a stop.
let writes = Promise.resolve()
chrome.runtime.onMessage.addListener((msg, sender, reply) => {
  if (!msg.commit) return
  writes = writes.then(async () => {
    const {state} = await chrome.storage.local.get('state')
    if (state?.revision !== msg.previous) return reply(false)
    const revision = crypto.randomUUID()
    const next = {...msg.commit, revision}
    const update = {state: next}
    if ((next.phase === 'reading' && next.test) || next.failedCheck) update.passed = null
    if (state?.phase === 'checking' && next.phase === 'finished' && next.test && next.input === 'cdp1' &&
        next.done === 10 && next.verified === 10 && next.remaining === next.count - 10)
      update.passed = next.handle
    await chrome.storage.local.set(update)
    reply(revision)
  }).catch(() => reply(false))
  return true
})

// Keep only redacted network summaries during one bookmark action. Never retain
// headers, request bodies, response text or query strings.
const activeNetworkCaptures = new Map()
const captureWindowMs = 8000
function redactedHost(hostname) {
  return hostname.split('.').map(part => /^[A-Za-z0-9_-]{24,}$/.test(part) ? ':redacted' : part).join('.')
}
function redactedPath(pathname) {
  let redactNext = false
  const secretMarker = /^(?:token|access[_-]?token|auth|session|secret|key|signature|sig|ticket|credential)$/i
  return pathname.split('/').map(part => {
    if (!part) return part
    if (redactNext) { redactNext = false; return ':redacted' }
    if (secretMarker.test(part)) { redactNext = true; return part }
    if (part.startsWith('@') || part.includes('.') || /^\d+$/.test(part) || /^[0-9a-f]{8}-[0-9a-f-]{27,}$/i.test(part) ||
        (part.length >= 12 && /^[A-Za-z0-9_-]+$/.test(part))) return ':redacted'
    return part
  }).join('/')
}
function safeHost(url) {
  return redactedHost(url.hostname) + (url.port ? ':' + url.port : '')
}
function safeBodyCode(payload) {
  try {
    const text = payload.base64Encoded
      ? new TextDecoder().decode(Uint8Array.from(atob(payload.body), char => char.charCodeAt(0)))
      : payload.body
    if (!text?.trim()) return {bodyState: 'empty', bodyCode: null}
    const json = JSON.parse(text)
    const keys = ['status_code', 'statusCode', 'code', 'ret_code', 'retCode', 'error_code', 'errorCode', 'err_code', 'errCode']
    for (const object of [json, json?.data, json?.result]) {
      for (const key of keys) {
        const value = object?.[key]
        if (Number.isSafeInteger(value)) return {bodyState: 'json-code', bodyCode: value}
        if (typeof value === 'string' && /^-?\d{1,9}$/.test(value)) return {bodyState: 'json-code', bodyCode: Number(value)}
      }
    }
    return {bodyState: 'json-no-code', bodyCode: null}
  } catch {
    return {bodyState: 'non-json', bodyCode: null}
  }
}
function safeSignal(value) {
  if (value == null || value === '') return 'absent'
  const text = String(value)
  if (/^-?\d{1,4}$/.test(text) || /^(?:collect|uncollect|save|unsave|add|remove|collected|uncollected|saved|unsaved|true|false)$/i.test(text))
    return text.toLowerCase()
  return 'present'
}
function collectRequestFields(url, request) {
  const fields = new Map()
  let bodyVisible = false
  let bodyParsed = false
  const accept = (key, value) => {
    const name = String(key).toLowerCase().replace(/[-_]/g, '')
    let target
    if (['action', 'actiontype', 'collectaction'].includes(name)) target = 'action'
    else if (['type', 'collecttype'].includes(name)) target = 'type'
    else if (['collect', 'iscollect', 'collectstatus'].includes(name)) target = 'collect'
    else if (['awemeid', 'itemid', 'id'].includes(name)) target = 'itemId'
    if (target) {
      if (!fields.has(target)) fields.set(target, [])
      fields.get(target).push(value)
    }
  }
  for (const [key, value] of url.searchParams) accept(key, value)
  const readObject = (object, depth = 0) => {
    if (!object || typeof object !== 'object' || depth > 2) return
    for (const [key, value] of Object.entries(object)) {
      if (value == null || ['string', 'number', 'boolean'].includes(typeof value)) accept(key, value)
      else if (typeof value === 'object') readObject(value, depth + 1)
    }
  }
  const readBody = raw => {
    if (typeof raw !== 'string' || !raw) return
    bodyVisible = true
    try { readObject(JSON.parse(raw)); bodyParsed = true; return } catch {}
    try {
      if (raw.includes('=')) bodyParsed = true
      for (const [key, value] of new URLSearchParams(raw)) accept(key, value)
    } catch {}
  }
  readBody(request.postData)
  for (const entry of request.postDataEntries || []) {
    if (!entry.bytes) continue
    try {
      const bytes = Uint8Array.from(atob(entry.bytes), char => char.charCodeAt(0))
      readBody(new TextDecoder().decode(bytes))
    } catch {}
  }
  const unknownBodyFields = !!request.hasPostData && (!bodyVisible || !bodyParsed)
  const value = name => fields.has(name)
    ? [...new Set(fields.get(name).map(safeSignal))].join('|')
    : unknownBodyFields ? 'unknown' : 'absent'
  return {
    action: value('action'),
    type: value('type'),
    collect: value('collect'),
    itemId: fields.has('itemId') ? 'present' : unknownBodyFields ? 'unknown' : 'absent',
    body: request.hasPostData || bodyVisible ? bodyVisible ? 'present' : 'not-captured' : 'absent'
  }
}
function safeCollectResponse(payload) {
  const summary = safeBodyCode(payload)
  const states = []
  const codes = []
  try {
    const text = payload.base64Encoded
      ? new TextDecoder().decode(Uint8Array.from(atob(payload.body), char => char.charCodeAt(0)))
      : payload.body
    const json = JSON.parse(text)
    const visit = (object, depth = 0) => {
      if (!object || typeof object !== 'object' || depth > 4) return
      for (const [key, value] of Object.entries(object)) {
        const normalized = key.toLowerCase().replace(/[-_]/g, '')
        if (['status', 'statuscode', 'retcode', 'errorcode', 'errcode', 'code'].includes(normalized) &&
            (Number.isSafeInteger(value) || typeof value === 'string' && /^-?\d{1,9}$/.test(value)))
          codes.push(key + '=' + String(value))
        if (['collect', 'collectstatus', 'iscollect', 'iscollected', 'collected', 'collectstate'].includes(normalized)) {
          if (typeof value === 'boolean' || value === 0 || value === 1 ||
              typeof value === 'string' && /^(?:0|1|true|false|collect|uncollect|collected|uncollected|saved|unsaved)$/i.test(value))
            states.push(key + '=' + String(value).toLowerCase())
          else states.push(key + '=present')
        }
        if (value && typeof value === 'object') visit(value, depth + 1)
      }
    }
    visit(json)
  } catch {}
  return {...summary, responseCodes: [...new Set(codes)].join(',') || 'absent',
    collectState: [...new Set(states)].join(',') || 'absent'}
}
function collectDiagnostic(item) {
  const request = item.collectRequest || {action: 'absent', type: 'absent', collect: 'absent', itemId: 'absent', body: 'unknown'}
  return item.method + ' ' + item.host + item.path + ' [' + item.requestType + '] request action=' + request.action + ' type=' + request.type + ' collect=' + request.collect +
    ' itemId=' + request.itemId + ' body=' + request.body + ' · response HTTP=' + (item.httpStatus ?? 'none') +
    ' body=' + item.bodyState + ' code=' + (item.bodyCode ?? 'none') + ' codes=' + (item.responseCodes || 'absent') +
    ' collectState=' + (item.collectState || 'absent') + (item.failed ? ' failed' : '')
}
async function finishManualCollect(tabId, reason, item = null) {
  const capture = activeNetworkCaptures.get(tabId)
  if (!capture?.manual) return
  await item?.collectRequestPromise?.catch(() => {})
  activeNetworkCaptures.delete(tabId)
  clearTimeout(capture.timeout)
  const status = item ? reason + ' · ' + collectDiagnostic(item) : reason
  await chrome.storage.local.set({collectObservation: {
    tabId, phase: item ? item.bodyState === 'pending' ? 'partial' : item.failed ? 'failed' : 'complete' : 'stopped',
    started: capture.started, completed: Date.now(), status
  }})
  await chrome.debugger.sendCommand({tabId}, 'Network.disable').catch(() => {})
  await chrome.debugger.detach({tabId}).catch(() => {})
}
async function captureNetworkEvent(source, method, params) {
  const capture = activeNetworkCaptures.get(source.tabId)
  if (!capture) return
  if (capture.manual && method.startsWith('Network.webSocket')) return
  if (method === 'Network.webSocketCreated') {
    try {
      const url = new URL(params.url)
      capture.webSockets.set(params.requestId, {host: safeHost(url), path: redactedPath(url.pathname)})
    } catch {}
    return
  }
  if (method === 'Network.webSocketFrameSent') {
    const socket = capture.webSockets.get(params.requestId) || {host: 'unknown', path: '(websocket)'}
    const item = capture.webSocketWrites.get(params.requestId) || {...socket, method: 'WS-FRAME',
      httpStatus: null, bodyState: 'frame-sent', bodyCode: null, failed: false, frames: 0}
    item.frames++
    capture.webSocketWrites.set(params.requestId, item)
    return
  }
  if (method === 'Network.requestWillBeSent') {
    let url
    try { url = new URL(params.request?.url) } catch { return }
    const collectEndpoint = url.hostname === 'www.tiktok.com' && url.pathname.replace(/\/+$/, '') === '/api/item/collect'
    if (capture.manual && !collectEndpoint) return
    const requestMethod = String(params.request?.method || 'GET').toUpperCase()
    const writeMethod = !['GET', 'HEAD', 'OPTIONS'].includes(requestMethod)
    const writeLikeGet = requestMethod === 'GET' && /(?:collect|favou?rite|bookmark|save)/i.test(url.pathname)
    const apiRequest = ['Fetch', 'XHR', 'Other', 'Ping'].includes(params.type)
    if (!writeMethod && !writeLikeGet && !apiRequest) return
    if (!['http:', 'https:'].includes(url.protocol)) return
    const item = {method: requestMethod, host: safeHost(url), path: redactedPath(url.pathname),
      requestType: String(params.type || 'unknown'), kind: writeMethod || writeLikeGet ? 'write' : 'request',
      collectEndpoint, collectRequest: collectEndpoint ? collectRequestFields(url, params.request) : null,
      httpStatus: null, bodyState: 'pending', bodyCode: null, failed: false}
    capture.requests.set(params.requestId, item)
    if (collectEndpoint && params.request.hasPostData && !params.request.postData && !params.request.postDataEntries?.length) {
      item.collectRequestPromise = chrome.debugger.sendCommand(
        {tabId: source.tabId}, 'Network.getRequestPostData', {requestId: params.requestId})
        .then(result => { item.collectRequest = collectRequestFields(url, {...params.request, postData: result.postData}) })
        .catch(() => {})
    }
  } else {
    const item = capture.requests.get(params.requestId)
    if (!item) return
    if (method === 'Network.responseReceived') item.httpStatus = params.response?.status ?? null
    if (method === 'Network.loadingFailed') {
      await item.collectRequestPromise?.catch(() => {})
      item.failed = true
      item.bodyState = 'request-failed'
      if (capture.manual && item.collectEndpoint) await finishManualCollect(source.tabId, 'Manual collect request failed.', item)
    }
    if (method === 'Network.loadingFinished') {
      await item.collectRequestPromise?.catch(() => {})
      try {
        const body = await chrome.debugger.sendCommand(
          {tabId: source.tabId}, 'Network.getResponseBody', {requestId: params.requestId})
        Object.assign(item, item.collectEndpoint ? safeCollectResponse(body) : safeBodyCode(body))
      } catch {
        item.bodyState = item.httpStatus == null ? 'response-unavailable' : 'body-unavailable'
      }
      if (capture.manual && item.collectEndpoint) await finishManualCollect(source.tabId, 'Manual collect response observed.', item)
    }
  }
}
chrome.debugger.onEvent.addListener((source, method, params) => {
  captureNetworkEvent(source, method, params).catch(() => {})
})
async function observeManualCollect(tabId) {
  if (!Number.isInteger(tabId)) throw Error('Select a TikTok video or photo first.')
  const tab = await chrome.tabs.get(tabId)
  let url
  try { url = new URL(tab.url) } catch { throw Error('Open a TikTok video or photo first.') }
  if (!tab.active || url.hostname !== 'www.tiktok.com' || !/^\/@[\w.]+\/(?:video|photo)\/\d+\/?$/.test(url.pathname))
    throw Error('Open the saved TikTok video or photo, then start observation.')
  const {state} = await chrome.storage.local.get('state')
  if (state && !['paused', 'finished', 'stopped'].includes(state.phase))
    throw Error('Stop the current tiktool session before observing a manual click.')
  if (activeNetworkCaptures.has(tabId)) throw Error('Network capture is already active on this tab.')
  const target = {tabId}
  try { await chrome.debugger.attach(target, '1.3') }
  catch (error) { throw Error('Debugger attach failed · ' + (error?.message || String(error))) }
  try {
    await chrome.debugger.sendCommand(target, 'Network.enable')
    const capture = {manual: true, started: Date.now(), requests: new Map(), webSockets: new Map(), webSocketWrites: new Map()}
    activeNetworkCaptures.set(tabId, capture)
    capture.timeout = setTimeout(() => {
      const pending = [...capture.requests.values()].find(item => item.collectEndpoint)
      finishManualCollect(tabId, 'Manual observation timed out.', pending).catch(() => {})
    }, 30000)
    await chrome.storage.local.set({collectObservation: {
      tabId, phase: 'listening', started: capture.started,
      status: 'Listening for one manual collect request for 30 seconds. No input will be sent.'
    }})
    return {started: true}
  } catch (error) {
    const capture = activeNetworkCaptures.get(tabId)
    if (capture?.manual) {
      clearTimeout(capture.timeout)
      activeNetworkCaptures.delete(tabId)
    }
    await chrome.debugger.detach(target).catch(() => {})
    throw Error('Could not start observe-only capture · ' + (error?.message || String(error)))
  }
}
async function stopManualCollect(tabId) {
  const capture = activeNetworkCaptures.get(tabId)
  if (!capture?.manual) return {error: 'No manual collect observation is active.'}
  const pending = [...capture.requests.values()].find(item => item.collectEndpoint)
  await finishManualCollect(tabId, 'Manual observation stopped.', pending)
  return {stopped: true}
}
async function hardRefreshCount(sender, revision) {
  const tabId = sender.tab?.id
  if (!tabId || sender.frameId !== 0) throw Error('Invalid count-check tab.')
  const [{state}, tab] = await Promise.all([
    chrome.storage.local.get('state'), chrome.tabs.get(tabId)
  ])
  const owner = await identify(tabId)
  let url
  try { url = new URL(tab.url) } catch { throw Error('Profile URL is unavailable.') }
  if (!tab.active || state?.phase !== 'checking' || state.revision !== revision || state.owner !== owner ||
      url.origin !== 'https://www.tiktok.com' || url.pathname.replace(/\/$/, '') !== '/@' + state.handle)
    throw Error('Profile or count-check session changed before hard refresh.')
  await chrome.tabs.reload(tabId, {bypassCache: true})
  return {reloading: true}
}
chrome.debugger.onDetach.addListener(source => {
  if (activeNetworkCaptures.get(source.tabId)?.manual)
    finishManualCollect(source.tabId, 'Debugger detached before observation finished.').catch(() => {})
})

// Accept only an isolated top-frame request for the pending queue entry.
async function pressBookmark(sender, revision) {
  const tabId = sender.tab?.id
  if (!tabId || sender.frameId !== 0 || !sender.documentId) throw Error('Invalid tab.')
  const target = {tabId}
  const route = raw => {
    try {
      const url = new URL(raw)
      return {origin: url.origin, path: url.pathname.replace(/\/+$/, '') || '/'}
    } catch { return {origin: '(invalid)', path: String(raw || '(missing)').slice(0, 100)} }
  }
  async function validate() {
    const [{state}, tab] = await Promise.all([
      chrome.storage.local.get('state'), chrome.tabs.get(tabId)
    ])
    const expected = route(state?.item?.url)
    const actualTab = route(tab.url)
    const actualDocument = route(sender.url)
    const owner = await identify(tabId)
    const reasons = []
    if (!tab.active) reasons.push('tab inactive')
    if (state?.revision !== revision) reasons.push('revision expected ' + revision + ' got ' + (state?.revision || '(none)'))
    if (state?.phase !== 'pending') reasons.push('phase expected pending got ' + (state?.phase || '(none)'))
    if (state?.owner !== owner) reasons.push('owner expected current tab got ' + (state?.owner || '(none)'))
    if (state?.input !== 'cdp1') reasons.push('input mode expected cdp1 got ' + (state?.input || '(none)'))
    if (!state?.item?.url) reasons.push('queued video missing')
    else if (expected.origin !== 'https://www.tiktok.com') reasons.push('expected origin ' + expected.origin + ' is not TikTok')
    if (actualTab.origin !== expected.origin || actualTab.path !== expected.path)
      reasons.push('tab URL expected ' + expected.origin + expected.path + ' got ' + actualTab.origin + actualTab.path)
    if (actualDocument.origin !== expected.origin || actualDocument.path !== expected.path)
      reasons.push('content URL expected ' + expected.origin + expected.path + ' got ' + actualDocument.origin + actualDocument.path)
    if (reasons.length) throw Error('Bookmark input blocked · tab ' + tabId + ' · ' + reasons.join(' · '))
  }
  await validate()
  try {
    await chrome.debugger.attach(target, '1.3')
  } catch (error) {
    throw Error('Debugger attach failed · tab ' + tabId + ' · ' + (error?.message || String(error)))
  }
  try {
    const capture = {requests: new Map(), webSockets: new Map(), webSocketWrites: new Map()}
    let captureError = ''
    let captureActive = false
    try {
      await chrome.debugger.sendCommand(target, 'Network.enable')
      activeNetworkCaptures.set(tabId, capture)
      captureActive = true
    } catch (error) {
      captureError = 'Network capture unavailable · ' + (error?.message || String(error))
    }
    const locate = () => chrome.tabs.sendMessage(tabId, {action: 'locate', revision},
      {documentId: sender.documentId})
    let point = await locate()
    if (!point || point.saved !== true) throw Error('Bookmark obscured, unavailable or no longer saved.')
    const sameControl = (left, right) => !!left && !!right && left.saved === true && right.saved === true && left.controlType === right.controlType
    const controlReport = target => target ? 'control=' + target.controlType + ' state=' + target.saved : 'control unavailable'
    const mouse = (type, buttons, at = point) => chrome.debugger.sendCommand(target, 'Input.dispatchMouseEvent',
      {type, x: at.x, y: at.y, button: 'left', buttons, clickCount: 1, pointerType: 'mouse'})
    // Recheck the active tab, session and expected route. Chrome may keep the
    // TikTok window unfocused when Muse drives it in the background.
    await validate()
    const beforeHover = await locate()
    if (!sameControl(point, beforeHover))
      throw Error('Bookmark control or saved state changed before hover · expected ' + controlReport(point) + ' · actual ' + controlReport(beforeHover))
    point = beforeHover
    capture.requests.clear()
    capture.webSocketWrites.clear()
    let inputMethod = 'mouse-path'
    let focus = null
    try {
      focus = await chrome.tabs.sendMessage(tabId, {action: 'focusBookmark', revision},
        {documentId: sender.documentId})
    } catch {}
    if (focus?.focused) {
      inputMethod = 'enter-then-mouse-path'
      await validate()
      const afterFocus = await locate()
      if (!sameControl(point, afterFocus))
        throw Error('Bookmark control disappeared or state changed after focus · expected ' + controlReport(point) + ' · actual ' + controlReport(afterFocus))
      point = afterFocus
      try {
        await chrome.debugger.sendCommand(target, 'Input.dispatchKeyEvent',
          {type: 'keyDown', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13, nativeVirtualKeyCode: 13})
        await chrome.debugger.sendCommand(target, 'Input.dispatchKeyEvent',
          {type: 'keyUp', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13, nativeVirtualKeyCode: 13})
        const activation = await chrome.tabs.sendMessage(tabId, {action: 'bookmarkActivation', revision},
          {documentId: sender.documentId})
        if (activation?.clicked) inputMethod = 'focused-enter'
      } catch { inputMethod = 'enter-error-then-mouse-path' }
    }

    if (inputMethod !== 'focused-enter') {
      const keyboardCheck = await locate()
      if (keyboardCheck?.saved === false) inputMethod = 'keyboard-state-changed'
      else if (!sameControl(point, keyboardCheck))
        throw Error('Bookmark control disappeared or state changed after keyboard check · expected ' + controlReport(point) + ' · actual ' + controlReport(keyboardCheck))
      else {
        point = keyboardCheck
        const path = [
          {x: point.x - 12, y: point.y - 8},
          {x: point.x - 5, y: point.y - 3},
          {x: point.x, y: point.y}
        ]
        for (const at of path) await chrome.debugger.sendCommand(target, 'Input.dispatchMouseEvent',
          {type: 'mouseMoved', x: at.x, y: at.y, button: 'none', buttons: 0, pointerType: 'mouse'})
        await new Promise(resolve => setTimeout(resolve, 350))
        const hovered = await locate()
        if (!sameControl(point, hovered))
          throw Error('Bookmark control disappeared or state changed after pointer path · expected ' + controlReport(point) + ' · actual ' + controlReport(hovered))
        point = hovered
        await validate()
        const ready = await locate()
        if (!sameControl(point, ready))
          throw Error('Bookmark control disappeared or state changed before click · expected ' + controlReport(point) + ' · actual ' + controlReport(ready))
        point = ready
        await mouse('mousePressed', 1)
        await mouse('mouseReleased', 0)
      }
    }
    await new Promise(resolve => setTimeout(resolve, captureWindowMs))
    await Promise.all([...capture.requests.values()].map(item => item.collectRequestPromise).filter(Boolean))
    const network = [...capture.requests.values(), ...capture.webSocketWrites.values()].map(({collectRequestPromise, ...item}) => ({...item}))
    return {network, captureError, captureActive, captureWindowMs, inputMethod}
  } finally {
    activeNetworkCaptures.delete(tabId)
    await chrome.debugger.sendCommand(target, 'Network.disable').catch(() => {})
    await chrome.debugger.detach(target).catch(() => {})
  }
}

chrome.runtime.onMessage.addListener((msg, sender, reply) => {
  if (sender.id !== chrome.runtime.id) return
  if (msg.action === 'hardRefreshCount') {
    hardRefreshCount(sender, msg.revision).then(reply, error => reply({error: error.message}))
    return true
  }
  if (msg.action === 'observeManualCollect') {
    observeManualCollect(msg.tabId).then(reply, error => reply({error: error.message}))
    return true
  }
  if (msg.action === 'stopManualCollect') {
    stopManualCollect(msg.tabId).then(reply, error => reply({error: error.message}))
    return true
  }
  if (msg.action !== 'pressBookmark') return
  pressBookmark(sender, msg.revision).then(result => reply({sent: true, ...result}),
    error => reply({error: error.message}))
  return true
})
