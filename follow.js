const listNames = ['Following', 'Followers']
const counter = name => all('[data-e2e="' + name.toLowerCase() + '-count"]').find(visible)
function totals() {
  return listNames.map(name => {
    const value = words(counter(name))
    if (!/^(?:\d+|\d{1,3}(?:,\d{3})+)$/.test(value))
      throw Error('Open your own profile with exact Following and Followers totals.')
    return Number(value.replaceAll(',', ''))
  })
}

function listDialog() {
  return all('[role=dialog], [aria-modal=true], [data-e2e="follow-info-popup"], [class*="DivModalContainer"], [class*="DivUserListContainer"]')
    .filter(visible).find(node => /following|followers/i.test(words(node)))
}
// Only retain list routing fields. Never copy a full request URL into storage.
const scenes = {Following: '21', Followers: '67'}
function watchLists(onList) {
  const observer = new PerformanceObserver(entries => {
    for (const entry of entries.getEntries()) {
      if (!['fetch', 'xmlhttprequest'].includes(entry.initiatorType)) continue
      const url = new URL(entry.name)
      if (url.origin !== location.origin || !/^\/api\/(?:user\/list|friends?\/(?:list|item_list))\/?$/.test(url.pathname)) continue
      const scene = url.searchParams.get('scene')
      const secUid = url.searchParams.get('secUid')
      onList({path: url.pathname, scene, secUid})
    }
  })
  observer.observe({entryTypes: ['resource']})
  return () => observer.disconnect()
}

async function identifyList(name) {
  const trigger = counter(name)
  if (!trigger || !new RegExp(name, 'i').test(words(trigger.parentElement)))
    throw Error('Cannot identify the ' + name + ' count.')
  let route
  const stop = watchLists(request => {
    if (request.path === '/api/user/list/' && request.scene === scenes[name] && request.secUid)
      route = request
  })
  try {
    trigger.click()
    const dialog = await until(listDialog)
    if (!dialog || !await until(() => route || warning(), 6000))
      throw Error(name + ' request missing. Refresh your profile and retry.')
    if (warning()) throw Error(warning())
    const close = all('[aria-label="Close" i], [data-e2e="modal-close-inner-button"], [data-e2e="modal-close-outer-button"], [class*="DivCloseWrapper"]', dialog).find(visible)
    if (close) close.click()
    else await local.set({follow: {status: 'Close the ' + name + ' window to continue.', busy: Date.now()}})
    if (!await until(() => !visible(dialog), 30000)) throw Error('Close the list and retry.')
    return route.secUid
  } finally {
    stop()
  }
}

async function scanList(name, expected, report, secUid) {
  if (!expected) return []
  const handles = new Set()
  const cursors = new Set()
  let cursor = '0'
  for (let page = 1; page <= expected + 1; page++) {
    await report(name + ' · page ' + page, handles.size, expected)
    if (cursors.has(cursor)) throw Error(name + ' repeated cursor.')
    cursors.add(cursor)
    const url = new URL('/api/user/list/', location.origin)
    url.search = new URLSearchParams({secUid, scene: scenes[name], count: '30', minCursor: cursor, maxCursor: '0'})
    const response = await fetch(url, {
      method: 'GET', credentials: 'same-origin', redirect: 'error', cache: 'no-store',
      signal: AbortSignal.timeout(12000)
    })
    if (!response.ok) throw Error(name + ' HTTP ' + response.status)
    const data = await response.json().catch(() => null)
    if (!Array.isArray(data?.userList) || typeof data.hasMore !== 'boolean' ||
        data.isTruncated || Number(data.statusCode ?? data.status_code) !== 0)
      throw Error(name + ' unavailable, truncated or unrecognised response.')
    const before = handles.size
    for (const row of data.userList) {
      const handle = row?.user?.uniqueId
      if (typeof handle !== 'string' || !/^[\w.]+$/.test(handle)) throw Error('Missing list handle.')
      handles.add(handle.toLowerCase())
    }
    await report(name, handles.size, expected)
    if (handles.size > expected || (!data.hasMore && handles.size !== expected))
      throw Error(name + ' incomplete (' + handles.size + '/' + expected + ').')
    if (!data.hasMore) return [...handles]
    if (handles.size === before) throw Error(name + ' page added no handles.')
    const next = data.minCursor
    if ((typeof next !== 'string' && !Number.isSafeInteger(next)) || !/^\d+$/.test(String(next)))
      throw Error(name + ' missing or invalid cursor.')
    cursor = String(next)
    await wait(1000)
  }
  throw Error(name + ' exceeded page limit.')
}

async function compareLists() {
  await local.set({follow: {status: 'Checking profile totals', busy: Date.now()}})
  const {handle} = profile()
  if (!handle || listDialog()) throw Error('Open your own profile with list windows closed.')
  const expected = totals()
  const report = async (name, found, total) => {
    const {state: current} = await local.get('state')
    if (current && !['finished', 'stopped'].includes(current.phase)) throw Error('Stop the unsave session first.')
    if (profile().handle !== handle) throw Error('Profile changed.')
    if (warning() || location.pathname.replace(/\/$/, '') !== '/@' + handle)
      throw Error(warning() || 'Profile changed.')
    await local.set({follow: {handle, status: name + ' · ' + found + '/' + total, busy: Date.now()}})
  }
  let secUid
  for (const [index, name] of listNames.entries()) {
    if (!expected[index]) continue
    await report('Identifying ' + name, 0, expected[index])
    const id = await identifyList(name)
    if (secUid && id !== secUid) throw Error('Different list owners. Refresh your profile.')
    secUid = id
  }
  const lists = []
  for (const [index, name] of listNames.entries()) {
    await report(name, 0, expected[index])
    lists.push(await scanList(name, expected[index], report, secUid))
  }
  if (warning()) throw Error(warning())
  if (profile().handle !== handle || totals().some((n, i) => n !== expected[i]))
    throw Error('Account or totals changed. Retry the scan.')
  const [following, followers] = lists.map(list => new Set(list))
  const groups = {
    "Doesn’t follow back": [...following].filter(h => !followers.has(h)),
    "Mutual": [...following].filter(h => followers.has(h)),
    "Not followed back": [...followers].filter(h => !following.has(h))
  }
  await local.set({follow: {handle, groups, totals: expected, status: '@' + handle + ' · ' + expected[0] +
    ' following · ' + expected[1] + ' followers · ' + new Date().toLocaleString()}})
}

chrome.runtime.onMessage.addListener((request, sender, reply) => {
  if (request === 'observeFriends') {
    if (!profile().handle) return reply(false)
    observeFriends()
    reply(true)
    return
  }
  if (request !== 'compare') return
  reply(true)
  compareLists().catch(error => local.set({follow: {status: 'Incomplete · ' + error.message}}))
})

function observeFriends() {
  const routes = new Set()
  const stop = watchLists(({path, scene}) => {
    const suffix = /^\d{1,5}$/.test(scene) ? ' · scene ' + scene : ''
    routes.add(path + suffix)
  })
  local.set({friendsHint: 'Open Friends now. Watching list paths for 20 seconds.'})
  setTimeout(() => {
    stop()
    local.set({friendsHint: routes.size ? 'Observed list paths · ' + [...routes].join(', ') :
      'No recognised list request. Friends excluded from the comparison.'})
  }, 20000)
}
