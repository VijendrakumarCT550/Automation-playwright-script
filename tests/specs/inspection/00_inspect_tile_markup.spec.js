const { test } = require('@playwright/test');
const { loginAsRole } = require('../../utils/helpers');
const MyTasksPage = require('../../pages/MyTasksPage');

// THROWAWAY, READ-ONLY (2026-11-02): the My Tasks tile's number is a
// <number-flow-react> web component (shadow DOM; a 0-9 wheel per digit, the
// shown digit in `--current`). Prints what MyTasksPage.getTileCount reads for
// all three tiles, to compare with the screen.
test('tile counts as getTileCount reads them', async ({ page }) => {
  test.setTimeout(15 * 60 * 1000);
  await loginAsRole(page, 'CI');
  const tasks = new MyTasksPage(page);
  const counts = {};
  for (const [name, tile] of [['pendingWithMe', tasks.pendingWithMeTile], ['pendingWithOthers', tasks.pendingWithOthersTile], ['approved', tasks.approvedTile]]) {
    counts[name] = await tasks.getTileCount(tile);
  }
  console.log(`  counts: ${JSON.stringify(counts)}`);
  await page.screenshot({ path: 'inspect-output/free-work-sections/ci-tiles-after-fix.png' });
});
