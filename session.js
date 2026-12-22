const local = chrome.storage.local
const tabKey = chrome.runtime.sendMessage('tabKey')
let state
async function save(status, phase = state.phase) {
  Object.assign(state, {status, phase, updated: Date.now()})
  await local.set({state})
}
async function pause(reason) {
  await save(reason, 'paused')
}

async function begin(request) {
  const {handle, count} = profile()
  if (!handle || count == null || !count || handle !== request.handle || count !== request.count)
    throw Error('Profile or count changed. Reopen Favourites → Posts.')
  const owner = await tabKey
  state = {owner, handle, count, done: 0, started: Date.now(), limit: Math.min(count, 10), skipped: []}
  await prepare()
}

async function prepare() {
  const items = grid()
  state.queue = items.map(({link, ...item}) => item)
  if (!items.length) return pause('No visible Favourites posts.')
  await next()
}

async function next() {
  if (state.done >= state.limit || !state.queue.length)
    return save('Finished · refresh Favourites to verify the count.', 'finished')
  if (warning()) return pause(warning())
  const item = state.queue.shift()
  state.item = item
  if (item.kind === 'photo') return skip('Photo')
  await save('Opening video', 'video')
  location.assign(item.url)
}

async function skip(reason) {
  state.skipped.push({url: state.item.url, reason})
  await save(reason, 'delay')
  await wait(3000)
  await next()
}

async function video() {
  const {id} = state.item
  const button = await until(() => warning() || bookmark(id).icon)
  if (warning()) return pause(warning())
  if (!button) return skip('Unavailable or unrecognised bookmark')
  if (!bookmark(id).saved) return skip('Already white')
  await save('Checking bookmark', 'pending')
  const current = bookmark(id)
  if (!current.saved || warning()) return pause(warning() || 'Bookmark changed.')
  current.icon.click()
  if (!await until(() => bookmark(id).saved === false || warning()) || warning())
    return pause(warning() || 'Bookmark change unconfirmed. Check Favourites.')
  state.done++
  await save('Unsaved', 'delay')
  await wait(5000)
  await next()
}

function failure(error) {
  if (state) return pause(error.message)
}
chrome.runtime.onMessage.addListener((message, sender, reply) => {
  if (message.action !== 'begin') return
  begin(message).then(() => reply({}), error => reply({error: error.message}))
  return true
})

async function load() {
  const {state: last} = await local.get('state')
  if (!last || last.owner !== await tabKey) return
  state = last
  if (state.phase === 'video') await video()
}
load().catch(failure)
