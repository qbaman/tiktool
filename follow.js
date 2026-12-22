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
function scrollArea(dialog) {
  const link = dialog.querySelector('a[href*="/@"]')
  for (let node = link?.parentElement; node && dialog.contains(node); node = node.parentElement) {
    if (node.scrollHeight > node.clientHeight && /auto|scroll/.test(getComputedStyle(node).overflowY))
      return node
  }
  return dialog
}

async function scanList(name, expected, report) {
  const handles = new Set()
  const inactive = '[aria-selected=false], [aria-pressed=false]'
  if (!expected) return []
  const trigger = counter(name)
  if (!trigger || !new RegExp(name, 'i').test(words(trigger.parentElement)))
    throw Error('Cannot identify the ' + name + ' count.')
  trigger.click()
  const dialog = await until(listDialog)
  if (!dialog) throw Error('Cannot identify the ' + name + ' window.')
  const active = await until(() => findText(new RegExp('^' + name + '(?:\\s*[\\d,]+)?
  if (!active || active.closest(inactive)) throw Error('Check the selected list.')
  const other = listNames.find(label => label !== name)
  const otherTab = findText(new RegExp('^' + other + '(?:\\s*[\\d,]+)?
  while (stale < 12 && handles.size < expected) {
    await report(name, handles.size, expected)
    if (listChanged() || !visible(dialog) || !visible(active) || active.closest(inactive))
      throw Error('List changed during scan.')
    const previous = handles.size
    const area = scrollArea(dialog)
    for (const link of all('a[href*="/@"]', area).filter(visible)) {
      const match = link.pathname.match(/^\/@([\w.]+)\/?$/)
      if (match && link.origin === location.origin && !link.closest('footer, nav, aside'))
        handles.add(match[1].toLowerCase())
    }
    stale = previous === handles.size ? stale + 1 : 0
    if (handles.size === expected) break
    area.scrollTop += Math.max(100, Math.floor(area.clientHeight * 0.75))
    await wait(650)
  }
  await report(name, handles.size, expected)
  if (listChanged() || handles.size !== expected) throw Error(name + ' incomplete (' + handles.size + '/' + expected + ').')
  const close = all('[aria-label="Close" i], [data-e2e="modal-close-inner-button"], [data-e2e="modal-close-outer-button"], [class*="DivCloseWrapper"]', dialog).find(visible)
  if (close) close.click()
  else {
    await report('Close the ' + name + ' list to continue', handles.size, expected)
  }
  if (!await until(() => !visible(dialog), 30000)) throw Error('Close the list and retry.')
  return [...handles]
}

async function compareLists() {
  const {handle} = profile()
  if (!handle || listDialog()) throw Error('Open your own profile with list windows closed.')
  const expected = totals()
  const report = async (name, found, total) => {
    const {state: current} = await local.get('state')
    if (current && !['finished', 'stopped'].includes(current.phase)) throw Error('Stop the unsave session first.')
    if (warning() || location.pathname.replace(/\/$/, '') !== '/@' + handle)
      throw Error(warning() || 'Profile changed.')
    await local.set({follow: {handle, status: name + ' · ' + found + '/' + total, busy: Date.now()}})
  }
  const lists = []
  for (const [index, name] of listNames.entries()) {
    await report(name, 0, expected[index])
    lists.push(await scanList(name, expected[index], report))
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
  await local.set({follow: {handle, groups, status: '@' + handle + ' · ' + expected[0] +
    ' following · ' + expected[1] + ' followers · ' + new Date().toLocaleString()}})
}

chrome.runtime.onMessage.addListener((request, sender, reply) => {
  if (request !== 'compare') return
  reply(true)
  compareLists().catch(error => local.set({follow: {status: 'Incomplete · ' + error.message}}))
}), 'i'), dialog), 3000)
  if (!active || active.closest(inactive)) throw Error('Check the selected list.')
  let stale = 0
  while (stale < 12 && handles.size < expected) {
    await report(name, handles.size, expected)
    if (!visible(dialog) || !visible(active) || active.closest(inactive))
      throw Error('List changed during scan.')
    const previous = handles.size
    const area = scrollArea(dialog)
    for (const link of all('a[href*="/@"]', area).filter(visible)) {
      const match = link.pathname.match(/^\/@([\w.]+)\/?$/)
      if (match && link.origin === location.origin && !link.closest('footer, nav, aside'))
        handles.add(match[1].toLowerCase())
    }
    stale = previous === handles.size ? stale + 1 : 0
    area.scrollTop += Math.max(100, Math.floor(area.clientHeight * 0.75))
    await wait(650)
  }
  await report(name, handles.size, expected)
  if (handles.size !== expected) throw Error(name + ' incomplete (' + handles.size + '/' + expected + ').')
  const close = all('[aria-label="Close" i], [data-e2e="modal-close-inner-button"], [data-e2e="modal-close-outer-button"], [class*="DivCloseWrapper"]', dialog).find(visible)
  if (close) close.click()
  else {
    await report('Close the ' + name + ' list to continue', handles.size, expected)
  }
  if (!await until(() => !visible(dialog), 30000)) throw Error('Close the list and retry.')
  return [...handles]
}

async function compareLists() {
  const {handle} = profile()
  if (!handle || listDialog()) throw Error('Open your own profile with list windows closed.')
  const expected = totals()
  const report = async (name, found, total) => {
    const {state: current} = await local.get('state')
    if (current && !['finished', 'stopped'].includes(current.phase)) throw Error('Stop the unsave session first.')
    if (warning() || location.pathname.replace(/\/$/, '') !== '/@' + handle)
      throw Error(warning() || 'Profile changed.')
    await local.set({follow: {handle, status: name + ' · ' + found + '/' + total, busy: Date.now()}})
  }
  const lists = []
  for (const [index, name] of listNames.entries()) {
    await report(name, 0, expected[index])
    lists.push(await scanList(name, expected[index], report))
  }
  if (profile().handle !== handle || totals().some((n, i) => n !== expected[i]))
    throw Error('Account or totals changed. Retry the scan.')
  const [following, followers] = lists.map(list => new Set(list))
  const groups = {
    "Doesn’t follow back": [...following].filter(h => !followers.has(h)),
    "Mutual": [...following].filter(h => followers.has(h)),
    "Not followed back": [...followers].filter(h => !following.has(h))
  }
  await local.set({follow: {handle, groups, status: '@' + handle + ' · ' + expected[0] +
    ' following · ' + expected[1] + ' followers · ' + new Date().toLocaleString()}})
}

chrome.runtime.onMessage.addListener((request, sender, reply) => {
  if (request !== 'compare') return
  reply(true)
  compareLists().catch(error => local.set({follow: {status: 'Incomplete · ' + error.message}}))
}), 'i'), dialog)
  const listChanged = () => otherTab?.closest('[aria-selected=true], [aria-pressed=true]') ||
    /suggested accounts|suggested for you|people you may know/i.test(words(dialog))
  let stale = 0
  while (stale < 12 && handles.size < expected) {
    await report(name, handles.size, expected)
    if (!visible(dialog) || !visible(active) || active.closest(inactive))
      throw Error('List changed during scan.')
    const previous = handles.size
    const area = scrollArea(dialog)
    for (const link of all('a[href*="/@"]', area).filter(visible)) {
      const match = link.pathname.match(/^\/@([\w.]+)\/?$/)
      if (match && link.origin === location.origin && !link.closest('footer, nav, aside'))
        handles.add(match[1].toLowerCase())
    }
    stale = previous === handles.size ? stale + 1 : 0
    area.scrollTop += Math.max(100, Math.floor(area.clientHeight * 0.75))
    await wait(650)
  }
  await report(name, handles.size, expected)
  if (handles.size !== expected) throw Error(name + ' incomplete (' + handles.size + '/' + expected + ').')
  const close = all('[aria-label="Close" i], [data-e2e="modal-close-inner-button"], [data-e2e="modal-close-outer-button"], [class*="DivCloseWrapper"]', dialog).find(visible)
  if (close) close.click()
  else {
    await report('Close the ' + name + ' list to continue', handles.size, expected)
  }
  if (!await until(() => !visible(dialog), 30000)) throw Error('Close the list and retry.')
  return [...handles]
}

async function compareLists() {
  const {handle} = profile()
  if (!handle || listDialog()) throw Error('Open your own profile with list windows closed.')
  const expected = totals()
  const report = async (name, found, total) => {
    const {state: current} = await local.get('state')
    if (current && !['finished', 'stopped'].includes(current.phase)) throw Error('Stop the unsave session first.')
    if (warning() || location.pathname.replace(/\/$/, '') !== '/@' + handle)
      throw Error(warning() || 'Profile changed.')
    await local.set({follow: {handle, status: name + ' · ' + found + '/' + total, busy: Date.now()}})
  }
  const lists = []
  for (const [index, name] of listNames.entries()) {
    await report(name, 0, expected[index])
    lists.push(await scanList(name, expected[index], report))
  }
  if (profile().handle !== handle || totals().some((n, i) => n !== expected[i]))
    throw Error('Account or totals changed. Retry the scan.')
  const [following, followers] = lists.map(list => new Set(list))
  const groups = {
    "Doesn’t follow back": [...following].filter(h => !followers.has(h)),
    "Mutual": [...following].filter(h => followers.has(h)),
    "Not followed back": [...followers].filter(h => !following.has(h))
  }
  await local.set({follow: {handle, groups, status: '@' + handle + ' · ' + expected[0] +
    ' following · ' + expected[1] + ' followers · ' + new Date().toLocaleString()}})
}

chrome.runtime.onMessage.addListener((request, sender, reply) => {
  if (request !== 'compare') return
  reply(true)
  compareLists().catch(error => local.set({follow: {status: 'Incomplete · ' + error.message}}))
}), 'i'), dialog), 3000)
  if (!active || active.closest(inactive)) throw Error('Check the selected list.')
  let stale = 0
  while (stale < 12 && handles.size < expected) {
    await report(name, handles.size, expected)
    if (!visible(dialog) || !visible(active) || active.closest(inactive))
      throw Error('List changed during scan.')
    const previous = handles.size
    const area = scrollArea(dialog)
    for (const link of all('a[href*="/@"]', area).filter(visible)) {
      const match = link.pathname.match(/^\/@([\w.]+)\/?$/)
      if (match && link.origin === location.origin && !link.closest('footer, nav, aside'))
        handles.add(match[1].toLowerCase())
    }
    stale = previous === handles.size ? stale + 1 : 0
    area.scrollTop += Math.max(100, Math.floor(area.clientHeight * 0.75))
    await wait(650)
  }
  await report(name, handles.size, expected)
  if (handles.size !== expected) throw Error(name + ' incomplete (' + handles.size + '/' + expected + ').')
  const close = all('[aria-label="Close" i], [data-e2e="modal-close-inner-button"], [data-e2e="modal-close-outer-button"], [class*="DivCloseWrapper"]', dialog).find(visible)
  if (close) close.click()
  else {
    await report('Close the ' + name + ' list to continue', handles.size, expected)
  }
  if (!await until(() => !visible(dialog), 30000)) throw Error('Close the list and retry.')
  return [...handles]
}

async function compareLists() {
  const {handle} = profile()
  if (!handle || listDialog()) throw Error('Open your own profile with list windows closed.')
  const expected = totals()
  const report = async (name, found, total) => {
    const {state: current} = await local.get('state')
    if (current && !['finished', 'stopped'].includes(current.phase)) throw Error('Stop the unsave session first.')
    if (warning() || location.pathname.replace(/\/$/, '') !== '/@' + handle)
      throw Error(warning() || 'Profile changed.')
    await local.set({follow: {handle, status: name + ' · ' + found + '/' + total, busy: Date.now()}})
  }
  const lists = []
  for (const [index, name] of listNames.entries()) {
    await report(name, 0, expected[index])
    lists.push(await scanList(name, expected[index], report))
  }
  if (profile().handle !== handle || totals().some((n, i) => n !== expected[i]))
    throw Error('Account or totals changed. Retry the scan.')
  const [following, followers] = lists.map(list => new Set(list))
  const groups = {
    "Doesn’t follow back": [...following].filter(h => !followers.has(h)),
    "Mutual": [...following].filter(h => followers.has(h)),
    "Not followed back": [...followers].filter(h => !following.has(h))
  }
  await local.set({follow: {handle, groups, status: '@' + handle + ' · ' + expected[0] +
    ' following · ' + expected[1] + ' followers · ' + new Date().toLocaleString()}})
}

chrome.runtime.onMessage.addListener((request, sender, reply) => {
  if (request !== 'compare') return
  reply(true)
  compareLists().catch(error => local.set({follow: {status: 'Incomplete · ' + error.message}}))
})
