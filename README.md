# tiktool

A local Chrome extension for removing saved TikTok posts and comparing your Following and Followers lists.

[by aman](https://qbaman.xyz/)

**v0.1 development source** · Pending live verification on macOS. TikTok has no bulk unsave control. tiktool uses the visible website in your signed-in Chrome tab. A bookmark can turn white and still revert after refresh, so the exact Favourites → Posts count is the final check.

## Install

1. Clone the repository on your Mac.

   ```sh
   git clone https://github.com/qbaman/tiktool.git
   ```

2. Open `chrome://extensions` in Chrome and enable **Developer mode**.
3. Click **Load unpacked** and choose the cloned `tiktool` folder containing `manifest.json`. No build step is needed.
4. Pin tiktool. Sign in directly at [TikTok](https://www.tiktok.com/) and refresh the tab after installing. The current page reader expects English labels.

For updates run `git pull --ff-only` inside the clone, click Reload on the extension card, then refresh TikTok.

## First run on your MacBook

**Unsaving is irreversible.** Test 10 makes real changes. Keep the Mac awake, plugged in, lid open and the TikTok tab visible. Avoid changing accounts, saving other posts or navigating mid-session.

1. Open your own profile → **Favourites → Posts**. Open tiktool. Check the handle and exact Posts total against the tab. Rounded figures such as 6.2K cannot start a run.
2. Review **Settings → Stop-at video ID**. The default is `7712894907471416590` (@jayixide). The scan skips everything above this ID and includes the marker itself. If it cannot find the ID, choose Stop or explicitly confirm starting from the top through Resume. Starting from the top includes newer saves.
3. Choose **Test 10**, read the count and confirm. Closing the popup leaves the tab running. Reopen it to see progress, elapsed time, pace and skips.
4. Refresh Favourites manually after completion. Check that the first eligible posts changed and the count fell by **exactly 10**. For example, 6,160 should become 6,150.
5. If the drop is short or unexpected, **stop**. Save a screenshot of the popup and export History. Do not keep clicking. If the check passes, set the session cap to **50**, check the new boundary ID, choose **Start** and verify again before longer sessions.

## How sessions work

- The extension queues links in grid order. It opens the requested video, checks the ID and a yellow bookmark, clicks once and waits for white. It tries ArrowDown where available and loads the exact queued URL for the next check.
- Photos, unavailable videos, already white bookmarks and unrecognised controls are logged as skips. The bookmark lookup times out after 10 seconds. An uncertain click pauses the run. A scan can end early if the grid stops loading or contains skipped items.
- Defaults are 3–7 seconds between removals, a 60–120 second break every 100 and a cap of 250 per Start. Page loads add time. TikTok may still rate-limit activity.
- Every 50 removals and at completion, tiktool returns to the profile and compares the exact Posts total with the starting total minus observed removals. A mismatch pauses the run. A matching total verifies the batch in aggregate. It cannot prove each individual URL was removed.
- **Pause** keeps the queue. **Stop** ends the session. Neither undoes an in-flight click. After a restart or pause, reopen your own Favourites → Posts and choose **Resume**. The account and count must match. An interrupted item is skipped for manual review. A completed run suggests the next queued ID when available.
- A hidden tab, a detected slow-down warning, CAPTCHA or slider challenge pauses the run. Handle it yourself in TikTok. The extension cannot solve challenges. A changed TikTok layout can prevent detection. Stop if anything looks wrong.

## History

Open **History → Export CSV** to keep the time, account, creator, URL and result of each recorded attempt. Pending rows need review. Export regularly and before clearing history or uninstalling. **Clear history** deletes local entries after confirmation. There is no remote backup.

## Follow-back

Open your own profile with list windows closed and no active unsave session. Choose **Follow-back → Scan lists**. Keep the tab visible while both lists scroll. Close a list manually if prompted. This view only navigates and reads accounts. It never follows or unfollows anyone.

| Group | Meaning |
| --- | --- |
| Doesn’t follow back | You follow them and they don’t follow you |
| Mutual | You follow each other |
| Not followed back | They follow you and you don’t follow them |

Both unique handle counts must match the exact profile totals and the totals must remain stable. Rounded, inaccessible, mixed or incomplete lists block results and CSV export. For example, at 165 following and 587 followers, the first two groups must add to 165 and the last two to 587. **Export CSV** saves the group, handle and profile URL. The latest comparison is stored locally and replaced on the next scan.

## Privacy and permissions

| Permission | Purpose |
| --- | --- |
| `https://www.tiktok.com/*` | Read the signed-in profile, list windows, grid, bookmark state and warnings. Navigate and click the saved bookmark on eligible videos. |
| `storage` | Keep settings, the session, history and latest comparison in Chrome locally. A temporary session key distinguishes browser restarts. |

No server, analytics, external libraries or background data transfers. TikTok serves the pages you navigate. The credit link opens only when clicked. tiktool never asks for or stores passwords or login codes.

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
