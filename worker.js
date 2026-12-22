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

// Keep only safe summaries of same-origin API writes during one bookmark
// action. Never retain headers, request bodies, response text or query strings.
const activeNetworkCaptures = new Map()
function safeBodyCode(payload) {
  try {
    const text = payload.base64Encoded
      ? new TextDecoder().decode(Uint8Array.from(atob(payload.body), char => char.charCodeAt(0)))
      : payload.body
    if (!text?.trim()) return {bodyState: 'empty', bodyCode: null}
    const json = JSON.parse(text)
    const keys = ['status_code', 'statusCode', 'code', 'ret_code', 'retCode']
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
async function captureNetworkEvent(source, method, params) {
  const capture = activeNetworkCaptures.get(source.tabId)
  if (!capture) return
  if (method === 'Network.requestWillBeSent') {
    let url
    try { url = new URL(params.request?.url) } catch { return }
    if (url.origin !== 'https://www.tiktok.com' ||
        !/^\/(?:api|aweme\/v\d+)\//.test(url.pathname)) return
    const requestMethod = String(params.request.method || 'GET').toUpperCase()
    if (!['POST', 'PUT', 'PATCH', 'DELETE'].includes(requestMethod) && !/(?:collect|favou?rite|bookmark|save)/i.test(url.pathname)) return
    const path = url.pathname.split('/').map(part =>
      /^\d{12,}$/.test(part) || /^[A-Za-z0-9_-]{16,}$/.test(part) ? ':redacted' : part).join('/')
    capture.requests.set(params.requestId, {method: requestMethod, path, httpStatus: null,
      bodyState: 'pending', bodyCode: null, failed: false})
  } else {
    const item = capture.requests.get(params.requestId)
    if (!item) return
    if (method === 'Network.responseReceived') item.httpStatus = params.response?.status ?? null
    if (method === 'Network.loadingFailed') {
      item.failed = true
      item.bodyState = 'request-failed'
    }
    if (method === 'Network.loadingFinished') {
      try {
        Object.assign(item, safeBodyCode(await chrome.debugger.sendCommand(
          {tabId: source.tabId}, 'Network.getResponseBody', {requestId: params.requestId})))
      } catch {
        item.bodyState = item.httpStatus == null ? 'response-unavailable' : 'body-unavailable'
      }
    }
  }
}
chrome.debugger.onEvent.addListener((source, method, params) => {
  captureNetworkEvent(source, method, params).catch(() => {})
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
    const capture = {requests: new Map()}
    let captureError = ''
    try {
      await chrome.debugger.sendCommand(target, 'Network.enable')
      activeNetworkCaptures.set(tabId, capture)
    } catch (error) {
      captureError = 'Network capture unavailable · ' + (error?.message || String(error))
    }
    const locate = () => chrome.tabs.sendMessage(tabId, {action: 'locate', revision},
      {documentId: sender.documentId})
    let point = await locate()
    if (!point || point.saved !== true) throw Error('Bookmark obscured, unavailable or no longer saved.')
    const sameControl = (left, right) => !!left && !!right && left.saved === true && right.saved === true && left.controlType === right.controlType
    const controlReport = target => target ? 'control=' + target.controlType + ' state=' + target.saved : 'control unavailable'
    const mouse = (type, buttons) => chrome.debugger.sendCommand(target, 'Input.dispatchMouseEvent',
      {type, x: point.x, y: point.y, button: 'left', buttons, clickCount: 1})
    // Recheck the active tab, session and expected route. Chrome may keep the
    // TikTok window unfocused when Muse drives it in the background.
    await validate()
    const beforeHover = await locate()
    if (!sameControl(point, beforeHover))
      throw Error('Bookmark control or saved state changed before hover · expected ' + controlReport(point) + ' · actual ' + controlReport(beforeHover))
    point = beforeHover
    await chrome.debugger.sendCommand(target, 'Input.dispatchMouseEvent',
      {type: 'mouseMoved', x: point.x, y: point.y, button: 'none', buttons: 0})
    await new Promise(resolve => setTimeout(resolve, 180))
    const hovered = await locate()
    if (!sameControl(point, hovered))
      throw Error('Bookmark control disappeared or state changed after hover · expected ' + controlReport(point) + ' · actual ' + controlReport(hovered))
    // Hover may expand a panel and move the icon. Use the fresh centre returned
    // by the content script even when its coordinates changed.
    point = hovered
    await validate()
    const ready = await locate()
    if (!sameControl(point, ready))
      throw Error('Bookmark control disappeared or state changed before click · expected ' + controlReport(point) + ' · actual ' + controlReport(ready))
    point = ready
    await mouse('mousePressed', 1)
    await mouse('mouseReleased', 0)
    await new Promise(resolve => setTimeout(resolve, 3500))
    const network = [...capture.requests.values()].map(item => ({...item}))
    return {network, captureError}
  } finally {
    activeNetworkCaptures.delete(tabId)
    await chrome.debugger.sendCommand(target, 'Network.disable').catch(() => {})
    await chrome.debugger.detach(target).catch(() => {})
  }
}

chrome.runtime.onMessage.addListener((msg, sender, reply) => {
  if (msg.action !== 'pressBookmark') return
  pressBookmark(sender, msg.revision).then(result => reply({sent: true, ...result}),
    error => reply({error: error.message}))
  return true
})
