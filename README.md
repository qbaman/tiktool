# tiktool

A local Chrome extension for testing TikTok bookmark removal and comparing your Following and Followers lists.

[by aman](https://qbaman.xyz/)

**Experimental · bulk unsaving unverified.** In the v0.1.7 live trial a bookmark turned white and `POST /api/item/collect/` returned HTTP 200 with code 0, but Posts stayed at 6,160 after refresh and the bookmark was saved again. A prior manual removal did persist. The action fields and manual request still need comparison in Aman's Chrome.

## Install

1. Clone the repository on your Mac.

   ```sh
   git clone https://github.com/qbaman/tiktool.git
   ```

2. Open `chrome://extensions` in Chrome and enable **Developer mode**.
3. Click **Load unpacked** and choose the cloned `tiktool` folder containing `manifest.json`. No build step is needed.
4. Pin tiktool. Sign in directly at [TikTok](https://www.tiktok.com/) and refresh the tab after installing. The current page reader expects English labels.

For updates, replace the files in the loaded extension folder with this repository's latest `main` or download the current ZIP, then click Reload on the extension card. This build identifies as v0.1.8. Chrome may require you to re-enable the extension and accept the debugger permission. Stop any session left over from the previous version.

## Input choice

| Option | Trade-off |
| --- | --- |
| DOM click | Minimal permissions. A scripted click is untrusted and a white icon proved insufficient evidence of persistence. |
| Chrome debugger (selected for testing) | Uses the signed-in tab and Chrome DevTools Protocol (CDP) without another process. Chrome grants broad debugging power and can show a banner. |
| Local Playwright with CDP | Adds a companion process, dependencies and a persistent automation profile with a separate sign-in. It offers no established persistence advantage here. |

The worker checks that the active tab and content document are on the queued TikTok video by origin and path. Query and fragment changes are allowed. The Chrome window can be unfocused, but TikTok must remain the active tab. It focuses the saved control and tries Enter first when the control accepts focus. If no trusted bookmark activation occurs, it moves along a short pointer path, re-reads the bookmark position and clicks the fresh SVG centre. It pauses if the saved control disappears, changes type or is no longer saved. It waits eight seconds for network events before detaching. Debugger attachment errors appear in the item diagnostics.

The content script requires an `isTrusted` click on the bookmark and a white icon. These are local observations. Only the fresh Favourites → Posts count can unlock Start for that account. A new Test 10 clears the previous pass. Input failure pauses the run with no fallback click.

## First run on your MacBook

**Unsaving is irreversible.** Test 10 attempts real removals. Keep the Mac awake, plugged in, lid open and the TikTok tab visible. Avoid changing accounts, saving other posts or navigating mid-session.

1. Open your own profile → **Favourites → Posts**. Open tiktool. Check the handle and exact Posts total against the tab. Rounded figures such as 6.2K cannot start a run.
2. Review **Settings → Stop-at video ID**. The default is `7712894907471416590` (@jayixide). The scan skips everything above this ID and includes the marker itself. If it cannot find the ID, choose Stop or explicitly confirm starting from the top through Resume. Starting from the top includes newer saves.
3. Choose **Test 10**, read the count and confirm. Closing the popup leaves the tab running. Reopen it to see progress, elapsed time, pace and skips.
4. Refresh Favourites manually after completion. Check that the first eligible posts changed and the count fell by **exactly 10**. For example, 6,160 should become 6,150.
5. If the drop is short or unexpected, **stop**. Save a screenshot of the popup and export History. Do not keep clicking. If the check passes, set the session cap to **50**, check the new boundary ID, choose **Start** and verify again before longer sessions.

## How sessions work

- The extension queues links in grid order. It opens the requested video or photo and checks the ID and bookmark state. It sends input only when the icon fill is yellow; white fill means already unsaved and is never clicked. A trusted keyboard activation prevents a second pointer attempt. If Enter did not activate the bookmark, it sends a pointer path and one press/release at the freshly read SVG centre, then waits for white. Fill state takes priority over contradictory TikTok labels. It tries ArrowDown where available and loads the exact queued URL for the next check.
- Unavailable posts, already white bookmarks and unrecognised controls are logged with each URL, exact reason and diagnostic. The video item list appears in the popup and History, and CSV includes the diagnostic column. The bookmark control lookup waits 10 seconds. An uncertain click pauses the run. A scan can end early if the grid stops loading or contains skipped items.
- During an input attempt, the debugger watches all non-read HTTP methods across hosts, save-like GET paths, Fetch/XHR/other API requests and outbound WebSocket frames for eight seconds. For `/api/item/collect/` only, it also records safe action/type values, whether an item ID was present, HTTP and body status codes, and recognised collect-state fields. It never records the item ID value, query strings, tokens, cookies, signatures, headers, request bodies or raw response text. Other captured events keep only the method, host, redacted path, HTTP status, response type and whitelisted numeric body code. Captured events can include unrelated page activity; they show what was observed, not whether TikTok persisted the change.
- Defaults are 3–7 seconds between removals, a 60–120 second break every 100 and a cap of 250 per Start. Page loads add time. TikTok may still rate-limit activity.
- During Test 10, tiktool returns to Favourites and checks the exact Posts count after each successful click. If the first count differs, it reloads the page with cache bypass and checks once more before pausing. Longer sessions check after every 50 removals and at completion.
- **Pause** keeps the queue. **Stop** ends the session. Neither undoes an in-flight click. After a restart or pause, choose **Resume**. If TikTok is on a video page, tiktool returns to the saved account profile and Favourites, then checks the exact Posts count before continuing. The count must match the expected total. An interrupted item is skipped for manual review. A completed run suggests the next queued ID when available.
- A hidden tab, a detected slow-down warning, CAPTCHA or slider challenge pauses the run. Handle it yourself in TikTok. The extension cannot solve challenges. A changed TikTok layout can prevent detection. Stop if anything looks wrong.

## History

Open **Items in this session** to see each queued URL, current result and control diagnostic. Open **History** to review the latest recorded items, including why a bookmark control was missing or unreadable. **Export CSV** includes time, account, creator, URL, result and diagnostic. Pending rows need review. Export regularly and before clearing history or uninstalling. **Clear history** deletes local entries after confirmation. There is no remote backup.

### Observe a manual collect request

Open an already-saved TikTok video or photo. In tiktool, open **Collect request diagnostic** and choose **Observe manual click**. Close the popup, then click the bookmark yourself once within 30 seconds. The observer sends no input and stops after the request response. Reopen tiktool to inspect the safe action/type, item-ID presence, status codes and collect state. Export History to include the observation row. Stop observation from the popup if you do not want to click.

## Follow-back

Open your own profile with list windows closed and no active unsave session. Choose **Follow-back → Scan lists**. Keep the tab visible while tiktool opens each list and reads pages. Close a list manually if prompted. This view only navigates and reads accounts. It never follows or unfollows anyone.

| Group | Meaning |
| --- | --- |
| Doesn’t follow back | You follow them and they don’t follow you |
| Mutual | You follow each other |
| Not followed back | They follow you and you don’t follow them |

Both unique handle counts must match the exact profile totals and the totals must remain stable. Rounded, inaccessible, mixed or incomplete lists block results and CSV export. For example, at 165 following and 587 followers, the first two groups must add to 165 and the last two to 587. **Export CSV** saves the group, handle and profile URL. The latest comparison is stored locally and replaced on the next scan.

### Pagination and limits

The live dialogs stopped at 30 entries each. The sidebar reached 161/165 Following, and Friends returned only 30 mutuals. None of these samples are used to fill gaps.

The experimental reader watches resource timing entries as each profile dialog opens. It expects same-origin `/api/user/list/` requests with matching account identifiers and scenes 21 (Following) and 67 (Followers). This shape comes from [public connector source](https://github.com/PDP-Connect/data-connectors/blob/HEAD/connectors/tiktok/index.ts) and [a second implementation](https://github.com/omkarcloud/tiktok-scraper/blob/HEAD/tiktok/users.py). It still needs confirmation in the local session.

The reader sends read-only GETs to TikTok with the observed profile identifier, scene, count 30, maxCursor 0 and minCursor starting at 0. It advances with each response’s minCursor while hasMore is true. It discards duplicate handles. Missing routes, unsupported responses, truncation, stalled cursors, empty progress or mismatched totals block the report. Cached dialogs may generate no request. Refresh the profile before scanning. TikTok may decline these reads or return only a first page.

**Friends diagnostics → Watch list paths** listens for 20 seconds while you open Friends. It shows recognised paths and numeric scenes only. A separate Friends endpoint is unconfirmed. Mutuals come from the intersection of the two complete lists.

## Privacy and permissions

| Permission | Purpose |
| --- | --- |
| `https://www.tiktok.com/*` | Read the signed-in profile, list windows, grid, bookmark state and warnings. Navigate and click the saved bookmark on eligible videos. |
| `debugger` | [Chrome debugger access](https://developer.chrome.com/docs/extensions/reference/api/debugger) is broader than the TikTok host permission. The worker uses it for bookmark input, short-lived network diagnostics and an optional observe-only manual collect capture. |
| `storage` | Keep settings, the session, history and latest comparison in Chrome locally. A temporary session key distinguishes browser restarts. |

No companion server, analytics or external libraries. The Follow-back reader requests pages directly from TikTok in your existing session. Collect diagnostics parse only allowlisted action/type/item-ID-presence request fields and safe response codes/state in memory; raw request and response text are discarded. Other network diagnostics discard query strings, headers, request bodies and raw response text. Long variable path segments are redacted. Credentials and tokens are not logged or exported. The credit link opens only when clicked. tiktool never asks for or stores passwords or login codes.

## FAQ

**Do I have to keep my MacBook on?** Yes. Keep it plugged in with the lid open and the tab visible while running.

**How long for 6,000?** Budget roughly 7–12 hours across sessions, potentially longer with page loads, breaks or rate limits. This is an estimate pending live use.

**Can I undo?** No. Export history first if you have earlier runs. Save another copy after each batch so you can revisit individual URLs manually.

**Does it touch Liked?** No. Use Favourites → Posts. The extension does not click Like, Follow, Share or Comment.

## Screenshot

A MacBook screenshot will go here after live verification.

## Roadmap

- Refine Follow-back using live results
- Collections cleanup
- Packaged release
