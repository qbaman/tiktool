const all = (selector, root = document) => [...root.querySelectorAll(selector)]
const visible = node => node && node.getClientRects().length && getComputedStyle(node).visibility !== 'hidden'
const words = node => node?.innerText?.trim().replace(/\s+/g, ' ') || ''
const clean = text => String(text || '').normalize('NFKC').replace(/[\u200b-\u200f\ufeff]/g, '').replace(/\s+/g, ' ').trim()
const shown = node => visible(node) && !node.closest('[hidden], [aria-hidden="true"], [inert]')
const labels = node => [node.innerText, node.getAttribute('aria-label'), node.title].map(clean).filter(Boolean)
const profilePath = path => path.match(/^\/(?:@|%40)([\w.]+)(?:\/(?:favou?rites|collections))?\/?$/i)?.[1]?.toLowerCase()

function accountEvidence(route) {
  if (!route) return {source: 'No profile URL'}
  // The profile heading can contain a nickname. Only use the signed-in user
  // from app context, never the viewed profile's user-detail record.
  let signedIn
  try {
    const data = document.getElementById('__UNIVERSAL_DATA_FOR_REHYDRATION__')
    const user = data && JSON.parse(data.textContent)?.__DEFAULT_SCOPE__?.['webapp.app-context']?.user
    signedIn = user?.uniqueId?.toLowerCase()
  } catch { /* Some layouts do not provide app context. */ }
  const links = all('a[href][data-e2e="nav-profile"], [data-e2e="nav-profile"] a[href], nav a[href], aside a[href], a[href]:has([data-e2e="nav-profile"]), a[href][aria-label="Profile" i]')
    .filter(a => a.origin === location.origin && shown(a) &&
      (a.closest('[data-e2e="nav-profile"]') || a.querySelector('[data-e2e="nav-profile"]') || labels(a).some(s => /^(?:my )?profile$/i.test(s))))
  const owners = new Set([signedIn, ...links.map(a => profilePath(a.pathname))].filter(Boolean))
  if (owners.size > 1 || (owners.size && !owners.has(route))) return {source: 'Account mismatch'}
  if (owners.has(route)) return {handle: route, source: signedIn ? 'Signed-in account' : 'Profile link'}
  const edit = all('[data-e2e*="edit-profile" i], [data-e2e*="profile-edit" i], button, [role=button], a, [aria-label], [title], span, div, p')
    .find(n => (n.childElementCount < 5 || n.dataset.e2e) &&
      (/^(edit-profile(-entrance|-button)?|profile-edit(-button)?)$/i.test(n.dataset.e2e) ||
       /^(?:edit profile)$/i.test(clean(n.getAttribute('aria-label') || n.title)) ||
       (n.textContent.length < 50 && /^edit profile$/i.test(clean(n.textContent)))) &&
      shown(n) && !n.closest('aside, [role=dialog], a[href*="/video/"], a[href*="/photo/"]'))
  return edit ? {handle: route, source: 'Edit profile'} : {source: 'Ownership unconfirmed'}
}

const selected = '[aria-selected=true], [aria-pressed=true], [data-state=active]'
const inactive = '[aria-selected=false], [aria-pressed=false], [data-state=inactive]'
const exactPosts = /^posts\s*[:·]?\s*\(?\s*(\d+|\d{1,3}(?:[ ,]\d{3})+)\s*\)?$/i
function profile() {
  const route = profilePath(location.pathname)
  const account = accountEvidence(route)
  const debug = {route, source: account.source, tab: 'Unknown', posts: null, collections: false}
  if (!route) return {debug}
  const matches = []
  let fav, liked, collections, postsLabel
  // Walk the small label containers including wrappers around sibling counts.
  // Avoid reading the full grid as one string or treating a video caption as a tab.
  for (const node of all('button, [role=tab], [role=button], [aria-label], [data-e2e], a, strong, span, div, p, li, h2, h3').reverse()) {
    if (node.textContent.length > 120 && !node.hasAttribute('aria-label')) continue
    if (!/favou?rites|posts|collections|liked/i.test(node.textContent + ' ' + (node.getAttribute('aria-label') || '') + ' ' + node.title)) continue
    if (!shown(node) || node.closest('aside, [role=dialog], a[href*="/video/"], a[href*="/photo/"], [data-e2e="user-post-item"]')) continue
    for (const label of labels(node)) {
      if (/^favou?rites(?:\s*[\d,.]+[km]?)?$/i.test(label) && (!fav || node.closest(selected))) fav = node
      if (/^liked$/i.test(label) && node.closest(selected)) liked = node
      if (/^collections(?:\s*[:·]?\s*\(?[\d, ]+\)?)?$/i.test(label)) collections ??= node
      if (/^posts(?:\b|\d)/i.test(label) && label.length <= 32) postsLabel ??= node
      // Some layouts render the count and both labels as siblings in one row.
      const row = label.match(/^(posts\s*[:·]?\s*\(?[\d, ]+\)?)\s*collections\s*\(?[\d, ]+\)?$/i)
      if (row && !collections) collections = node
      const match = (row?.[1] || label).match(exactPosts)
      if (match) matches.push({node: row && postsLabel && node.contains(postsLabel) ? postsLabel : node, count: Number(match[1].replace(/[ ,]/g, ''))})
    }
  }
  debug.collections = !!collections
  const values = new Set(matches.map(m => m.count))
  const count = values.size === 1 ? matches[0].count : null
  const posts = matches[0]?.node
  debug.posts = count
  const activeFav = !!fav && !fav.closest(inactive) && !liked &&
    (fav.closest(selected) || collections)
  debug.tab = liked ? 'Liked' : !fav ? 'Favourites missing' : !activeFav ? 'Favourites inactive' :
    (collections && !collections.contains(posts) && collections.closest(selected)) ||
    (posts || postsLabel)?.closest(inactive) ? 'Collections' : 'Favourites'
  const result = {...account, debug, fav: account.handle ? fav : undefined}
  if (!account.handle) debug.reason = account.source
  else if (!activeFav) debug.reason = 'Select Favourites on your profile.'
  else if (debug.tab === 'Collections') debug.reason = 'Select Posts under Favourites.'
  else if (values.size > 1) debug.reason = 'Conflicting Posts counts.'
  else if (!Number.isSafeInteger(count)) debug.reason = postsLabel ? 'Posts visible without an exact total.' : 'Posts label missing.'
  else return {...result, posts, count}
  return result
}

chrome.runtime.onMessage.addListener((action, sender, reply) => {
  if (action !== 'read') return
  const {handle, count, debug} = profile()
  reply({handle, count, debug})
})

const wait = ms => new Promise(resolve => setTimeout(resolve, ms))
async function until(read, ms = 10000) {
  const end = Date.now() + ms
  do {
    const result = read()
    if (result) return result
    await wait(200)
  } while (Date.now() < end)
}

function warning() {
  if (document.hidden) return 'Keep the TikTok tab visible.'
  if (all('iframe[src*="captcha" i], [id*="captcha" i], [class*="captcha" i], [id*="verify-box"]').some(visible)
    || /tapping too fast|slow down|too many requests|take a break|drag the slider|complete the puzzle|verify (?:that )?you.re human|captcha/i.test(document.body.innerText))
    return 'TikTok warning or challenge. Check the tab before resuming.'
}

function grid() {
  const posts = profile().posts
  if (!posts || posts.closest('[aria-selected=false], [aria-pressed=false]')) return []
  const links = all('a[href*="/video/"], a[href*="/photo/"]').filter(visible)
  const items = new Map()
  for (const link of links) {
    if (!(posts.compareDocumentPosition(link) & Node.DOCUMENT_POSITION_FOLLOWING) ||
        link.closest('[data-e2e="user-liked-item-list"], [data-e2e="user-post-item-list"] [aria-hidden=true]')) continue
    const match = link.pathname.match(/^\/@([\w.]+)\/(video|photo)\/(\d+)\/?$/)
    if (!match || link.origin !== location.origin || link.closest('aside, nav, [role=dialog]')) continue
    const [, creator, kind, id] = match
    items.set(id, {url: link.origin + link.pathname, creator, kind, id, link})
  }
  return [...items.values()]
}

function bookmarkInfo(id) {
  const currentId = location.pathname.match(/\/(?:video|photo)\/(\d+)/)?.[1]
  if (currentId !== id) return {found: false, saved: null, reason: 'Video ID mismatch', diagnostic: 'expected=' + id + ' · route=' + (currentId || location.pathname)}
  const selectors = [
    '[data-e2e="browse-collect"]', '[data-e2e*="collect" i]',
    '[data-e2e*="favorite" i]', '[data-e2e*="favourite" i]', '[data-e2e*="bookmark" i]',
    '[aria-label*="favorite" i]', '[aria-label*="favourite" i]',
    '[title*="favorite" i]', '[title*="favourite" i]'
  ]
  const candidates = new Set()
  for (const selector of selectors) {
    for (const node of all(selector).filter(shown)) {
      const control = node.closest('button, [role="button"]') || node
      if (control.closest('a, nav, aside, [role="dialog"]')) continue
      if (!control.getClientRects().length) continue
      const rect = control.getBoundingClientRect()
      if (rect.width < 8 || rect.height < 8 || rect.bottom <= 0 || rect.top >= innerHeight || rect.right <= 0 || rect.left >= innerWidth) continue
      candidates.add(control)
    }
  }
  const describe = node => {
    const label = [node.getAttribute('aria-label'), node.title, node.innerText,
      ...all('svg', node).map(svg => svg.getAttribute('aria-label'))].map(clean).filter(Boolean).join(' / ').slice(0, 120)
    const e2e = node.getAttribute('data-e2e') || node.querySelector('[data-e2e]')?.getAttribute('data-e2e') || 'no data-e2e'
    const fills = all('path, use, polygon', node).map(path => getComputedStyle(path).fill).filter(Boolean)
    const icons = node.matches('svg') ? [node] : all('svg', node).filter(shown)
    const icon = icons.sort((a, b) => {
      const ar = a.getBoundingClientRect(), br = b.getBoundingClientRect()
      return ar.width * ar.height - br.width * br.height
    })[0] || node
    return {node, icon, label, e2e, fills}
  }
  const choices = [...candidates].map(describe).filter(item =>
    !/like|follow|share|comment/i.test(item.label + ' ' + item.e2e))
  const summary = choices.slice(0, 6).map(item => item.e2e + (item.label ? ' [' + item.label + ']' : '') + (item.fills.length ? ' fill=' + [...new Set(item.fills)].join('|') : ''))
  if (choices.length !== 1) return {found: false, saved: null, reason: choices.length ? 'Multiple possible bookmark controls' : 'No bookmark control found', diagnostic: 'route=' + currentId + ' · candidates=' + choices.length + (summary.length ? ' · ' + summary.join('; ') : '')}

  const item = choices[0]
  const control = item.node
  const icon = item.icon
  const text = item.label.toLowerCase()
  let saved = null
  let source = ''
  const colors = item.fills.map(fill => fill.match(/^rgba?\((\d+),\s*(\d+),\s*(\d+)/)).filter(Boolean).map(rgb => rgb.slice(1).map(Number))
  // TikTok sometimes exposes stale or mixed text such as "Add to Favourites
  // added to Favourites". The rendered icon is the current state, so use its
  // colour before the accessible label. White remains an explicit no-click.
  if (colors.some(([r, g, b]) => r >= 225 && g >= 145 && b <= 120)) { saved = true; source = 'yellow fill' }
  else if (colors.some(([r, g, b]) => r >= 235 && g >= 235 && b >= 235)) { saved = false; source = 'white fill' }
  else if (control.getAttribute('aria-pressed') === 'true' || control.getAttribute('aria-checked') === 'true') { saved = true; source = 'aria' }
  else if (control.getAttribute('aria-pressed') === 'false' || control.getAttribute('aria-checked') === 'false') { saved = false; source = 'aria' }
  else if (/remove from (?:my )?favou?rites?|unsave|saved to favou?rites?|added to favou?rites?/.test(text)) { saved = true; source = 'label' }
  else if (/add to favou?rites?|save to favou?rites?|save video|bookmark this/.test(text)) { saved = false; source = 'label' }
  const rect = control.getBoundingClientRect()
  const targetRect = icon.getBoundingClientRect()
  const diagnostic = 'route=' + currentId + ' · e2e=' + item.e2e + ' · label=' + (item.label || '(none)') + ' · state=' + (saved == null ? 'unknown' : saved ? 'saved' : 'white') + (source ? ' (' + source + ')' : '') + ' · control=' + [Math.round(rect.x), Math.round(rect.y), Math.round(rect.width), Math.round(rect.height)].join(',') + ' · icon=' + [Math.round(targetRect.x), Math.round(targetRect.y), Math.round(targetRect.width), Math.round(targetRect.height)].join(',') + (item.fills.length ? ' · fill=' + [...new Set(item.fills)].join('|') : '')
  return {found: true, control, icon, saved, controlType: item.e2e, reason: saved == null ? 'Bookmark state is not recognisable' : saved ? 'Saved bookmark found' : 'Bookmark already white', diagnostic}
}

function bookmark(id) {
  return bookmarkInfo(id)
}
