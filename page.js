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

function bookmark(id) {
  if (location.pathname.split('/').filter(Boolean).at(-1) !== id) return {}
  const icons = all('[data-e2e="favorite-icon"], [data-e2e="bookmark-icon"], button[aria-label*="favorite" i] svg, button[aria-label*="favourite" i] svg')
    .filter(visible).filter(n => !n.parentElement.closest('[data-e2e="favorite-icon"], [data-e2e="bookmark-icon"]'))
    .filter(n => {
      const r = n.getBoundingClientRect()
      return r.top >= 0 && r.bottom <= innerHeight && r.left >= 0 && r.right <= innerWidth
    })
  if (icons.length !== 1) return {}
  const icon = icons[0]
  if (icon.closest('[data-e2e="like-icon"], [data-e2e="share-icon"], [data-e2e="comment-icon"], a')) return {}
  const control = icon.closest('button, [role=button]') || icon
  const label = control.getAttribute('aria-label') || ''
  if (/like|follow|share|comment/i.test(label)) return {}
  const fills = all('path, use, polygon', icon).map(n => getComputedStyle(n).fill)
  const yellow = fills.some(fill => {
    const rgb = fill.match(/^rgba?\((\d+), (\d+), (\d+)/)
    return rgb && +rgb[1] >= 230 && +rgb[2] >= 165 && +rgb[3] < 110
  })
  const white = fills.some(fill => /^rgba?\(255, 255, 255[,)]/.test(fill))
  if (yellow && !white && !/add to favou?rites/i.test(label) && !control.matches('[aria-pressed=false]'))
    return {icon, saved: true}
  if (white && !yellow) return {icon, saved: false}
  return {}
}
