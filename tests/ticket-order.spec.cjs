const { test, expect } = require('@playwright/test');
const fs = require('node:fs');
const path = require('node:path');

const html = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');
const origin = 'https://tracker.test';
const recoveryKey = 'jiraTrackerData_v3_2_recovery_/';
const viewKey = 'jiraTrackerData_v3_2_view_v1_/';
const syncKey = 'jiraTrackerData_v3_2_github_sync_v1_/';
const ticket = (num, fields = {}) => ({
  prefix: 'TEST', num: String(num), desc: 'Fixture ticket ' + num,
  priority: 'P2', type: '', status: 'Not Start', lastReview: '',
  remarks: '', foDashboard: false, edd: '', actionOwner: '', ...fields,
});
const topic = (id, fields = {}) => ({
  id, title: 'Topic ' + id, priority: '', status: 'Under discussion',
  actionOwner: '', lastReview: '', edd: '', remarks: '', ...fields,
});
const snapshot = (tickets, fields = {}) => ({
  version: 3, savedAt: '2026-01-01T00:00:00.000Z',
  tickets, actionOwners: [], discussionTopics: [], topicDrafts: [], ...fields,
});

async function boot(page, tickets, options = {}) {
  const remote = { state: snapshot(tickets), sha: 'fixture-sha', writes: [], reads: 0, ...options.remote };
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  page.on('dialog', dialog => dialog.accept());
  // All network traffic is intercepted. No real GitHub credentials or data are used.
  await page.route('**/*', async route => {
    const request = route.request();
    const url = new URL(request.url());
    if (url.origin === origin) return route.fulfill({ contentType: 'text/html', body: options.html || html });
    if (url.hostname === 'api.github.com' && options.github) {
      if (url.pathname.endsWith('/settings.json')) {
        expect(request.method()).toBe('GET');
        return route.fulfill({ json: { sha: 'fixture-settings-sha', encoding: 'base64', content: Buffer.from(JSON.stringify({
          jiraBrowseUrl: 'https://jira.example.test/browse/',
        })).toString('base64') } });
      }
      if (url.pathname.endsWith('/tickets.json')) {
        if (request.method() === 'PUT') {
          const body = request.postDataJSON();
          remote.writes.push(body);
          if (remote.beforeWrite) await remote.beforeWrite();
          if (body.sha !== remote.sha) return route.fulfill({ status: 409, json: { message: 'Stale fixture SHA' } });
          if (remote.failWrite) return route.fulfill({ status: 500, json: { message: 'Fixture failure' } });
          remote.state = JSON.parse(Buffer.from(body.content, 'base64').toString('utf8'));
          remote.sha = 'fixture-saved-' + remote.writes.length;
          return route.fulfill({ json: { content: { sha: remote.sha } } });
        }
        remote.reads++;
        if (remote.beforeRead) await remote.beforeRead();
        if (remote.failRead) return route.fulfill({ status: 503, json: { message: 'Fixture unavailable' } });
        return route.fulfill({ json: {
          sha: remote.sha, encoding: 'base64',
          content: Buffer.from(JSON.stringify(remote.state)).toString('base64'),
        } });
      }
    }
    return route.abort();
  });
  await page.addInitScript(({ state, recoveryKey, viewKey, view }) => {
    if (!localStorage.getItem(recoveryKey)) {
      localStorage.setItem(recoveryKey, JSON.stringify(state));
      localStorage.setItem(viewKey, JSON.stringify({ collapsed: {}, hideDoneDefaultApplied: true,
        filters: { hideDone: true }, ...view }));
    }
  }, { state: snapshot(tickets, options.state), recoveryKey, viewKey, view: options.view });
  await page.goto(origin);
  return { remote, errors };
}

const row = (page, id) => page.locator('#tbody tr[data-ticket="' + id + '"]');
const move = (page, id, action) => row(page, id).locator('[data-order-action="' + action + '"]');
const ids = page => page.locator('#tbody tr[data-ticket]').evaluateAll(rows => rows.map(row => row.dataset.ticket));
const topicRow = (page, id) => page.locator('#topicsBody tr[data-topic="' + id + '"]');
const topicMove = (page, id, action) => topicRow(page, id).locator('[data-order-action="' + action + '"]');
const topicIds = page => page.locator('#topicsBody tr[data-topic]').evaluateAll(rows => rows.map(row => row.dataset.topic));
const saved = page => page.evaluate(key => JSON.parse(localStorage.getItem(key)), recoveryKey);
async function importTickets(page, data) {
  await page.locator('#importBtn').click();
  await page.locator('#importText').fill(JSON.stringify(data));
  await page.locator('#confirmImport').click();
}
async function connect(page) {
  await page.locator('#managementTools').evaluate(element => { element.open = true; });
  await page.locator('#githubPanel').evaluate(element => { element.open = true; });
  await page.locator('#githubToken').fill('fixture-token-not-real');
  await page.locator('#connectGithub').click();
  await expect(page.locator('#githubConnection')).toHaveText('Connected');
}

async function githubOptions(page) {
  await page.locator('#githubOptions').evaluate(element => { element.open = true; });
}

async function checkGithub(page) {
  await githubOptions(page);
  await page.locator('#checkGithubUpdates').click();
  await expect(page.locator('#checkGithubUpdates')).toBeEnabled();
}

async function configPage(page, key = 'ticketStatuses') {
  await page.locator('#configTab').click();
  await page.locator('[data-config-list="' + key + '"]').click();
}
async function addOption(page, value) {
  await page.locator('#configName').fill(value);
  await page.locator('#configAdd button').click();
  await expect(page.locator('#configError')).toBeEmpty();
}
const configRow = (page, value) => page.locator('.config-row[data-option="' + value + '"]');

test('uses a self-contained blue W browser favicon', async ({ page }) => {
  const externalRequests = [];
  page.on('request', request => {
    if (new URL(request.url()).origin !== origin) externalRequests.push(request.url());
  });
  await boot(page, []);
  const favicon = page.locator('link[rel="icon"]');
  const href = await favicon.getAttribute('href');
  expect(href).toMatch(/^data:image\/svg\+xml,/);
  const result = await page.evaluate(async () => {
    const link = document.querySelector('link[rel="icon"]');
    const image = new Image();
    image.src = link.href;
    await image.decode();
    return {
      svg: decodeURIComponent(link.href.slice(link.href.indexOf(',') + 1)),
      width: image.naturalWidth,
      height: image.naturalHeight,
    };
  });
  expect(result.width).toBe(64);
  expect(result.height).toBe(64);
  expect(result.svg).toContain("fill='#0B65C2'");
  expect(result.svg).toContain('>W</text>');
  expect(externalRequests).toEqual([]);
});

test.describe('two-direction GitHub sync', () => {
  const upload = page => page.locator('#syncGithub');
  const download = page => page.locator('#loadGithubUpdates');
  const status = page => page.locator('#githubSyncState');
  const edit = async (page, text) => {
    const summary = row(page, 'TEST-1').locator('.mobile-card-toggle');
    if (await summary.isVisible() && await summary.getAttribute('aria-expanded') === 'false') await summary.click();
    const input = row(page, 'TEST-1').locator('[data-field="remarks"]');
    await input.fill(text);
    await input.blur();
  };
  const backups = page => page.evaluate(() => Object.keys(localStorage)
    .filter(key => key.includes('_conflict_backup_')).map(key => JSON.parse(localStorage.getItem(key))));

  test.beforeEach(async ({ page }) => {
    const time = new Date('2026-06-01T12:00:00Z');
    await page.clock.install({ time });
    await page.clock.pauseAt(time);
  });

  test('equal content stays dim despite timestamp, SHA and object-key changes; no redundant write', async ({ page }) => {
    const { remote, errors } = await boot(page, [ticket(1)], { github: true });
    await connect(page);
    await expect(upload(page)).toBeDisabled();
    await expect(download(page)).toBeDisabled();
    remote.state.savedAt = '2026-06-01T13:00:00Z';
    remote.state.tickets[0] = Object.fromEntries(Object.entries(remote.state.tickets[0]).reverse());
    remote.sha = 'metadata-only';
    await checkGithub(page);
    await expect(status(page)).toHaveText('Synced');
    await expect(upload(page)).toBeDisabled();
    await expect(download(page)).toBeDisabled();
    await edit(page, 'Same edit on both devices');
    remote.state.tickets[0].remarks = 'Same edit on both devices';
    remote.sha = 'matching-edit';
    await upload(page).click();
    await expect(status(page)).toHaveText('Synced');
    expect(remote.writes).toHaveLength(0);
    await edit(page, 'Local-only edit');
    await upload(page).click();
    await expect(status(page)).toHaveText('Synced');
    expect(remote.writes[0].sha).toBe('matching-edit');
    expect(errors).toEqual([]);
  });

  test('local edits batch 45 seconds from the first edit without resetting for later edits', async ({ page }) => {
    const { remote } = await boot(page, [ticket(1)], { github: true });
    await connect(page);
    await edit(page, 'First edit');
    await expect(upload(page)).toBeEnabled();
    await expect(download(page)).toBeEnabled();
    await page.clock.runFor(30000);
    expect(remote.writes).toHaveLength(0);
    await edit(page, 'Latest edit');
    remote.sha = 'same-content-new-sha';
    remote.state.savedAt = '2026-06-01T12:00:30Z';
    await page.clock.runFor(14999);
    expect(remote.writes).toHaveLength(0);
    await page.clock.runFor(1);
    await expect(status(page)).toHaveText('Synced');
    expect(remote.writes).toHaveLength(1);
    expect(remote.writes[0].sha).toBe('same-content-new-sha');
    expect(remote.state.tickets[0].remarks).toBe('Latest edit');
    await expect(upload(page)).toBeDisabled();
    await expect(download(page)).toBeDisabled();
  });

  test('status upload sends changes immediately and respects remote conflicts', async ({ page }) => {
    const { remote } = await boot(page, [ticket(1)], { github: true });
    await connect(page);
    await page.locator('#managementTools').evaluate(element => { element.open = false; });
    const action = page.locator('#syncGithubNow');
    await expect(action).toBeHidden();
    await edit(page, 'Immediate from status');
    await expect(action).toBeVisible();
    await expect(action).toBeEnabled();
    await action.focus();
    await edit(page, 'Latest status edit');
    await action.focus();
    await page.keyboard.press('Enter');
    await expect(status(page)).toHaveText('Synced');
    expect(remote.writes).toHaveLength(1);
    expect(remote.state.tickets[0].remarks).toBe('Latest status edit');
    await expect(action).toBeHidden();
    await page.clock.runFor(45000);
    expect(remote.writes).toHaveLength(1);

    await edit(page, 'Local conflict');
    remote.state.tickets[0].remarks = 'Remote conflict';
    remote.sha = 'status-conflict';
    await action.click();
    await expect(status(page)).toHaveText('Conflict');
    await expect(action).toBeHidden();
    expect(remote.writes).toHaveLength(1);
    expect(remote.state.tickets[0].remarks).toBe('Remote conflict');
    expect((await saved(page)).tickets[0].remarks).toBe('Local conflict');
  });

  test('status upload remains usable on mobile while the sync panel is closed', async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 844 });
    const { remote } = await boot(page, [ticket(1)], { github: true });
    await connect(page);
    await page.locator('#managementTools').evaluate(element => { element.open = false; });
    await edit(page, 'Mobile manual upload');
    const action = page.locator('#syncGithubNow');
    const box = await action.boundingBox();
    expect(box.height).toBeGreaterThanOrEqual(44);
    expect(box.x + box.width).toBeLessThanOrEqual(320);
    let release;
    remote.beforeRead = () => new Promise(resolve => { release = resolve; });
    await action.click();
    await expect.poll(() => !!release).toBe(true);
    await expect(status(page)).toHaveText('Syncing');
    await expect(action).toBeHidden();
    remote.beforeRead = null;
    release();
    await expect(status(page)).toHaveText('Synced');
    expect(remote.state.tickets[0].remarks).toBe('Mobile manual upload');
    expect(remote.writes).toHaveLength(1);
  });

  for (const width of [1400, 320]) {
    test(width + 'px inline replacement shares conflict, cancellation, recovery and in-flight safeguards', async ({ page }, testInfo) => {
      await page.setViewportSize({ width, height: 900 });
      const { remote, errors } = await boot(page, [ticket(1)], { github: true });
      await connect(page);
      await edit(page, 'Keep local recovery');
      const before = await saved(page);
      remote.state.tickets[0].remarks = 'Remote replacement';
      remote.sha = 'inline-conflict';
      await page.locator('#managementTools').evaluate(element => { element.open = false; });
      await page.locator('#syncGithubNow').click();
      await expect(status(page)).toHaveText('Conflict');
      const action = page.getByRole('button', { name: 'Replace with GitHub data', exact: true });
      await expect(action).toHaveAttribute('id', 'replaceGithubNow');
      await expect(action).toBeEnabled();
      await expect(download(page)).toBeEnabled();
      await expect(upload(page)).toBeDisabled();
      await page.keyboard.press('Tab');
      await action.focus();
      expect(await action.evaluate(element => getComputedStyle(element).outlineStyle)).toBe('solid');
      const box = await action.boundingBox();
      expect(box.x + box.width).toBeLessThanOrEqual(width);
      if (width === 320) expect(box.height).toBeGreaterThanOrEqual(44);
      for (const colorScheme of ['light', 'dark']) {
        await page.emulateMedia({ colorScheme });
        await page.locator('#githubStatus').screenshot({ path: testInfo.outputPath('inline-replace-' + colorScheme + '.png') });
      }
      page.removeAllListeners('dialog');
      page.on('dialog', dialog => dialog.dismiss());
      await page.keyboard.press('Enter');
      await expect(page.locator('#githubStatusDetail')).toContainText('Local changes kept');
      expect(await saved(page)).toEqual(before);
      expect(await backups(page)).toEqual([]);
      expect(remote.writes).toHaveLength(0);
      await expect(action).toBeEnabled();
      await expect(page.locator('#managementTools')).not.toHaveAttribute('open');

      page.removeAllListeners('dialog');
      page.on('dialog', dialog => dialog.accept());
      let release;
      remote.beforeRead = () => new Promise(resolve => { release = resolve; });
      await action.click();
      await expect.poll(() => !!release).toBe(true);
      await expect(action).toBeDisabled();
      await expect(download(page)).toBeDisabled();
      const reads = remote.reads;
      await page.locator('#replaceGithubNow').dispatchEvent('click');
      await download(page).dispatchEvent('click');
      expect(remote.reads).toBe(reads);
      remote.beforeRead = null;
      release();
      await expect(status(page)).toHaveText('Synced');
      expect((await saved(page)).tickets[0].remarks).toBe('Remote replacement');
      expect((await backups(page))[0].tickets).toEqual(before.tickets);
      await expect(page.locator('#replaceGithubNow')).toBeHidden();
      await expect(page.locator('#replaceGithubNow')).toBeDisabled();
      await expect(download(page)).toBeDisabled();
      await expect(upload(page)).toBeDisabled();
      expect(remote.writes).toHaveLength(0);
      expect(errors).toEqual([]);
    });
  }

  test('inline replacement handles remote-only changes and renders other errors as plain text', async ({ page }) => {
    const { remote } = await boot(page, [ticket(1)], { github: true });
    await connect(page);
    remote.state.tickets[0].remarks = 'Remote-only update';
    remote.sha = 'remote-only-inline';
    await checkGithub(page);
    const action = page.locator('#replaceGithubNow');
    await expect(action).toBeEnabled();
    await expect(page.locator('#githubReplaceMessage')).toHaveText('GitHub changed. Use Replace with GitHub data before uploading browser edits.');
    await page.context().setOffline(true);
    await expect(action).toBeDisabled();
    await expect(download(page)).toBeDisabled();
    await page.context().setOffline(false);
    await expect(action).toBeEnabled();
    await action.click();
    await expect(status(page)).toHaveText('Synced');
    expect((await saved(page)).tickets[0].remarks).toBe('Remote-only update');
    expect(await backups(page)).toEqual([]);
    await expect(action).toBeHidden();

    await edit(page, 'Local conflict');
    remote.state.tickets[0].remarks = 'Remote conflict';
    remote.sha = 'unsafe-error';
    await checkGithub(page);
    const errorText = '<img src=x onerror=alert(1)> Replace with GitHub data';
    await page.evaluate(message => {
      const original = Storage.prototype.setItem;
      Storage.prototype.setItem = function (key, value) {
        if (key.includes('_conflict_backup_')) throw new Error(message);
        return original.call(this, key, value);
      };
    }, errorText);
    await action.click();
    await expect(page.locator('#githubStatusMessage')).toContainText(errorText);
    await expect(page.locator('#githubStatusMessage img, #githubStatusMessage button')).toHaveCount(0);
    await expect(action).toBeDisabled();
    await expect(download(page)).toBeDisabled();
    expect((await saved(page)).tickets[0].remarks).toBe('Local conflict');
    expect(remote.writes).toHaveLength(0);
    await page.locator('#disconnectGithub').click();
    await expect(action).toBeHidden();
  });

  test('continuous editing batches, manual upload is immediate, and clean or reverted data never repeats a write', async ({ page }) => {
    const { remote } = await boot(page, [ticket(1)], { github: true });
    await connect(page);
    await edit(page, 'First');
    await page.clock.runFor(20000);
    await edit(page, 'Second');
    await page.clock.runFor(20000);
    await edit(page, 'Third');
    await page.clock.runFor(5000);
    await expect(status(page)).toHaveText('Synced');
    expect(remote.writes).toHaveLength(1);
    expect(remote.state.tickets[0].remarks).toBe('Third');
    await edit(page, 'Manual');
    await page.clock.runFor(10000);
    await upload(page).click();
    await expect(status(page)).toHaveText('Synced');
    expect(remote.writes).toHaveLength(2);
    expect(remote.state.tickets[0].remarks).toBe('Manual');
    await page.clock.runFor(90000);
    expect(remote.writes).toHaveLength(2);
    await edit(page, 'Temporary');
    await page.clock.runFor(20000);
    await edit(page, 'Manual');
    await page.clock.runFor(50000);
    expect(remote.writes).toHaveLength(2);
  });

  test('remote checks preserve the original batch deadline and cannot race an upload', async ({ page }) => {
    const { remote } = await boot(page, [ticket(1)], { github: true });
    await connect(page);
    await edit(page, 'Pending batch');
    await page.clock.runFor(30000);
    await checkGithub(page);
    await page.clock.runFor(14999);
    expect(remote.writes).toHaveLength(0);
    await page.clock.runFor(1);
    await expect(status(page)).toHaveText('Synced');
    expect(remote.writes).toHaveLength(1);
    await edit(page, 'Second batch');
    await page.clock.runFor(40000);
    await githubOptions(page);
    let release;
    remote.beforeRead = () => new Promise(resolve => { release = resolve; });
    await page.locator('#checkGithubUpdates').click();
    await expect.poll(() => !!release).toBe(true);
    await page.clock.runFor(10000);
    expect(remote.writes).toHaveLength(1);
    remote.beforeRead = null;
    release();
    await expect(page.locator('#checkGithubUpdates')).toBeEnabled();
    await page.clock.runFor(1);
    await expect(status(page)).toHaveText('Synced');
    expect(remote.writes).toHaveLength(2);
  });

  test('download warns for local-only edits, cancellation keeps connection, acceptance preserves recovery', async ({ page }) => {
    const { remote } = await boot(page, [ticket(1)], { github: true });
    await connect(page);
    await edit(page, 'Keep in recovery');
    const before = await saved(page);
    page.removeAllListeners('dialog');
    const warnings = [];
    page.on('dialog', dialog => { warnings.push(dialog.message()); return dialog.dismiss(); });
    await download(page).click();
    await expect(page.locator('#githubStatusDetail')).toContainText('Local changes kept');
    expect(await saved(page)).toEqual(before);
    await expect(page.locator('#githubConnection')).toHaveText('Connected');
    await page.clock.runFor(4000);
    expect(remote.writes).toHaveLength(0);
    expect(warnings[0]).toContain('unsynced changes');
    expect(warnings[0]).toContain('will be removed from the current data');
    expect(warnings[0]).toContain('keep a browser recovery copy');
    expect(warnings[0]).toContain('Cancel: keep the current data');
    page.removeAllListeners('dialog');
    page.on('dialog', dialog => dialog.accept());
    await download(page).click();
    await expect(status(page)).toHaveText('Synced');
    expect((await backups(page))[0].tickets[0].remarks).toBe('Keep in recovery');
    await githubOptions(page);
    const filePromise = page.waitForEvent('download');
    await page.locator('#exportConflictBackup').click();
    const recovery = JSON.parse(fs.readFileSync(await (await filePromise).path(), 'utf8'));
    expect(recovery.tickets).toEqual(before.tickets);
    remote.state.tickets[0].remarks = 'Next remote edit';
    remote.sha = 'next-remote';
    await checkGithub(page);
    await download(page).click();
    await expect(status(page)).toHaveText('Synced');
    expect((await backups(page))[0].tickets).toEqual(before.tickets);
    expect(remote.writes).toHaveLength(0);
  });

  test('remote-only edits are detected while visible and on return; download rechecks, upload stays protected', async ({ page }) => {
    const { remote } = await boot(page, [ticket(1)], { github: true });
    await connect(page);
    const reads = remote.reads;
    remote.state.tickets[0].remarks = 'Remote edit';
    remote.sha = 'remote-only';
    await page.clock.runFor(59999);
    expect(remote.reads).toBe(reads);
    await page.clock.runFor(1);
    await expect(status(page)).toHaveText('New remote version');
    await expect(download(page)).toBeEnabled();
    await expect(upload(page)).toBeDisabled();
    remote.state.tickets[0].remarks = 'Newer before download';
    remote.sha = 'newer-remote';
    await download(page).click();
    await expect(status(page)).toHaveText('Synced');
    expect((await saved(page)).tickets[0].remarks).toBe('Newer before download');
    for (const control of [download(page), upload(page)]) {
      await expect(control).toBeDisabled();
      await expect(control.locator('svg')).toHaveCount(1);
    }
    remote.state.tickets[0].remarks = 'Changed while away';
    remote.sha = 'changed-while-away';
    await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
    await expect(status(page)).toHaveText('New remote version');
    expect(remote.writes).toHaveLength(0);
    expect(await backups(page)).toEqual([]);
  });

  test('automatic upload detects simultaneous edits without writing; download cancellation is non-destructive', async ({ page }) => {
    const { remote } = await boot(page, [ticket(1)], { github: true });
    await connect(page);
    await edit(page, 'Browser edit');
    remote.state.tickets[0].remarks = 'Independent remote edit';
    remote.sha = 'both-changed';
    await page.clock.runFor(45000);
    await expect(status(page)).toHaveText('Conflict');
    await expect(upload(page)).toBeDisabled();
    await expect(download(page)).toBeEnabled();
    page.removeAllListeners('dialog');
    page.on('dialog', dialog => dialog.dismiss());
    await download(page).click();
    await expect(page.locator('#githubStatusDetail')).toContainText('Local changes kept');
    await page.clock.runFor(60000);
    expect((await saved(page)).tickets[0].remarks).toBe('Browser edit');
    expect(remote.state.tickets[0].remarks).toBe('Independent remote edit');
    expect(remote.writes).toHaveLength(0);
    expect(await backups(page)).toEqual([]);
  });

  test('checking, failed checks and offline states never claim a confirmed match; retry recovers', async ({ page }) => {
    const { remote } = await boot(page, [ticket(1)], { github: true });
    await connect(page);
    let release;
    remote.beforeRead = () => new Promise(resolve => { release = resolve; });
    await githubOptions(page);
    await page.locator('#checkGithubUpdates').click();
    await expect(status(page)).toHaveText('Checking');
    await expect(upload(page)).toBeDisabled();
    await expect(download(page)).toBeDisabled();
    await expect.poll(() => !!release).toBe(true);
    remote.failRead = true;
    release();
    await expect(status(page)).toHaveText('Not checked');
    await expect(page.locator('#githubStatusDetail')).toContainText('Could not check');
    await edit(page, 'Offline edit');
    await page.clock.runFor(4000);
    expect(remote.writes).toHaveLength(0);
    await expect(upload(page)).toBeDisabled();
    remote.beforeRead = null;
    remote.failRead = false;
    await page.context().setOffline(true);
    await expect(status(page)).toContainText('Offline');
    await expect(download(page)).toBeDisabled();
    await page.context().setOffline(false);
    await expect(status(page)).toHaveText('Unsynced');
    await expect(upload(page)).toBeEnabled();
    await upload(page).click();
    await expect(status(page)).toHaveText('Synced');
  });

  test('stale SHA between GET and PUT is rejected and must be checked before recovery', async ({ page }) => {
    const { remote } = await boot(page, [ticket(1)], { github: true });
    await connect(page);
    await edit(page, 'Local before race');
    remote.beforeWrite = () => {
      remote.sha = 'race-winner';
      remote.state.tickets[0].remarks = 'Remote race winner';
    };
    await upload(page).click();
    await expect(status(page)).toContainText('Not checked');
    await expect(page.locator('#githubStatusDetail')).toContainText('HTTP 409');
    await expect(upload(page)).toBeDisabled();
    await expect(download(page)).toBeDisabled();
    expect((await saved(page)).tickets[0].remarks).toBe('Local before race');
    expect(remote.state.tickets[0].remarks).toBe('Remote race winner');
    await checkGithub(page);
    await expect(status(page)).toHaveText('Conflict');
    await expect(download(page)).toBeEnabled();
    await page.clock.runFor(4000);
    expect(remote.writes).toHaveLength(1);
  });

  test('edits during an automatic upload remain local until their next fixed batch', async ({ page }) => {
    const { remote } = await boot(page, [ticket(1)], { github: true });
    await connect(page);
    await edit(page, 'Sent edit');
    let release;
    remote.beforeWrite = () => new Promise(resolve => { release = resolve; });
    await page.clock.runFor(45000);
    await expect.poll(() => !!release).toBe(true);
    await expect(status(page)).toHaveText('Syncing');
    await expect(download(page)).toBeDisabled();
    await edit(page, 'Edited while uploading');
    remote.beforeWrite = null;
    release();
    await expect(status(page)).toHaveText('Unsynced');
    expect((await saved(page)).tickets[0].remarks).toBe('Edited while uploading');
    expect(remote.state.tickets[0].remarks).toBe('Sent edit');
    await page.clock.runFor(44999);
    await expect(page.locator('#checkGithubUpdates')).toBeEnabled();
    expect(remote.writes).toHaveLength(1);
    await page.clock.runFor(1);
    await expect(status(page)).toHaveText('Synced');
    expect(remote.state.tickets[0].remarks).toBe('Edited while uploading');
  });

  test('invalid drafts block both directions and remain recoverable', async ({ page }) => {
    const state = snapshot([ticket(1)], { discussionTopics: [topic('a')] });
    const { remote } = await boot(page, state.tickets, { github: true, state, remote: { state } });
    await connect(page);
    await page.locator('#topicsTab').click();
    await topicRow(page, 'a').locator('[data-topic-field="title"]').fill('');
    await expect(upload(page)).toBeDisabled();
    await expect(download(page)).toBeDisabled();
    await expect(status(page)).toContainText('Error');
    await expect(page.locator('#githubStatusDetail')).toContainText('Fix invalid discussion fields');
    await page.clock.runFor(4000);
    expect((await saved(page)).topicDrafts).toEqual([{ topicId: 'a', field: 'title', value: '' }]);
    expect(remote.writes).toHaveLength(0);
    await topicRow(page, 'a').locator('[data-topic-field="title"]').fill('Repaired');
    await expect(upload(page)).toBeEnabled();
    await expect(download(page)).toBeEnabled();
  });

  test('failed download or recovery write cannot replace local data or disconnect', async ({ page }) => {
    const { remote } = await boot(page, [ticket(1)], { github: true });
    await connect(page);
    await edit(page, 'Protected local data');
    const before = await saved(page);
    remote.failRead = true;
    await download(page).click();
    await expect(page.locator('#githubStatusDetail')).toContainText('Could not download');
    await expect(page.locator('#githubConnection')).toHaveText('Connected');
    expect(await saved(page)).toEqual(before);
    remote.failRead = false;
    await checkGithub(page);
    await page.evaluate(() => {
      const set = Storage.prototype.setItem;
      Storage.prototype.setItem = function(key, value) {
        if (key.includes('_conflict_backup_')) throw new Error('Fixture quota exceeded');
        return set.call(this, key, value);
      };
    });
    await download(page).click();
    await expect(page.locator('#githubStatusDetail')).toContainText('Fixture quota exceeded');
    expect(await saved(page)).toEqual(before);
    expect(await backups(page)).toEqual([]);
    expect(remote.writes).toHaveLength(0);
  });

  test('connection remains reachable without a token; remembering and disconnecting keep browser data', async ({ page }) => {
    const { remote } = await boot(page, [ticket(1)], { github: true });
    await page.locator('#managementTools').evaluate(element => { element.open = true; });
    await page.locator('#githubPanel').evaluate(element => { element.open = true; });
    await expect(page.locator('#githubToken')).toBeVisible();
    await page.locator('#connectGithub').click();
    await expect(page.locator('#githubStatusDetail')).toContainText('Enter a GitHub token');
    await page.locator('#rememberGithub').check();
    await connect(page);
    await expect(page.locator('#githubOptions')).not.toHaveAttribute('open');
    await expect(page.locator('#githubToken')).toBeHidden();
    const tokenKey = 'jiraTrackerData_v3_2_github_token_v1_/';
    expect(await page.evaluate(key => localStorage.getItem(key), tokenKey)).toBe('fixture-token-not-real');
    await page.reload();
    await expect(page.locator('#githubConnection')).toHaveText('Connected');
    await page.locator('#managementTools').evaluate(element => { element.open = true; });
    await page.locator('#githubPanel').evaluate(element => { element.open = true; });
    await expect(status(page)).toHaveText('Synced');
    await edit(page, 'Keep after disconnect');
    await githubOptions(page);
    await page.locator('#disconnectGithub').click();
    await expect(page.locator('#githubConnection')).toHaveText('Disconnected');
    await expect(page.locator('#githubToken')).toBeVisible();
    await expect(page.locator('#githubDirections')).toBeHidden();
    expect(await page.evaluate(key => localStorage.getItem(key), tokenKey)).toBeNull();
    await page.clock.runFor(4000);
    expect((await saved(page)).tickets[0].remarks).toBe('Keep after disconnect');
    expect(remote.writes).toHaveLength(0);
  });

  test('initial connection failure and cancelled replacement keep local data without uploading', async ({ page }) => {
    const { remote } = await boot(page, [ticket(1)], { github: true, remote: { failRead: true } });
    await page.locator('#managementTools').evaluate(element => { element.open = true; });
    await page.locator('#githubPanel').evaluate(element => { element.open = true; });
    await page.locator('#githubToken').fill('fixture-token-not-real');
    await page.locator('#connectGithub').click();
    await expect(page.locator('#githubStatusDetail')).toContainText('Could not connect');
    await expect(page.locator('#githubConnection')).toHaveText('Disconnected');
    remote.failRead = false;
    remote.state = snapshot([ticket(2)]);
    const before = await saved(page);
    page.removeAllListeners('dialog');
    page.on('dialog', dialog => dialog.dismiss());
    await page.locator('#githubToken').fill('fixture-token-not-real');
    await page.locator('#connectGithub').click();
    await expect(page.locator('#githubStatusDetail')).toContainText('Local changes kept');
    await expect(page.locator('#githubConnection')).toHaveText('Disconnected');
    expect(await saved(page)).toEqual(before);
    await page.clock.runFor(4000);
    expect(remote.writes).toHaveLength(0);
  });

  test('failed browser snapshot replacement rolls back storage and leaves rendered local data intact', async ({ page }) => {
    const { remote } = await boot(page, [ticket(1)], { github: true });
    await connect(page);
    await edit(page, 'Recoverable local edit');
    const before = await saved(page);
    await page.evaluate(() => {
      const set = Storage.prototype.setItem;
      let failed = false;
      Storage.prototype.setItem = function(key, value) {
        if (key === 'jiraTrackerData_v3_2' && !failed) {
          failed = true;
          throw new Error('Fixture snapshot failure');
        }
        return set.call(this, key, value);
      };
    });
    await download(page).click();
    await expect(page.locator('#githubStatusDetail')).toContainText('Previous browser data was restored');
    expect(await saved(page)).toEqual(before);
    await expect(row(page, 'TEST-1').locator('[data-field="remarks"]')).toHaveValue('Recoverable local edit');
    expect((await backups(page))[0].tickets).toEqual(before.tickets);
    await expect(status(page)).toContainText('Not checked');
    expect(remote.writes).toHaveLength(0);
  });

  test('advanced reset confirms deletion, cancellation retains recovery, acceptance preserves view and token', async ({ page }) => {
    const { remote } = await boot(page, [ticket(1)], { github: true });
    await connect(page);
    await edit(page, 'Backup to retain');
    await download(page).click();
    await expect(status(page)).toHaveText('Synced');
    const before = await backups(page);
    await githubOptions(page);
    await page.locator('#rememberGithub').check();
    const view = await page.evaluate(key => localStorage.getItem(key), viewKey);
    page.removeAllListeners('dialog');
    const warnings = [];
    page.on('dialog', dialog => { warnings.push(dialog.message()); return dialog.dismiss(); });
    await page.locator('#resetBrowserData').click();
    await expect(page.locator('#resetBrowserData')).toBeEnabled();
    expect(await backups(page)).toEqual(before);
    expect(warnings[0]).toContain('permanently deleted');
    remote.state.tickets[0].remarks = 'Latest reset data';
    remote.sha = 'reset-data';
    page.removeAllListeners('dialog');
    page.on('dialog', dialog => dialog.accept());
    await page.locator('#resetBrowserData').click();
    await expect(status(page)).toHaveText('Synced');
    expect(await backups(page)).toEqual([]);
    expect((await saved(page)).tickets[0].remarks).toBe('Latest reset data');
    expect(await page.evaluate(key => localStorage.getItem(key), viewKey)).toBe(view);
    expect(await page.evaluate(() => localStorage.getItem('jiraTrackerData_v3_2_github_token_v1_/'))).toBe('fixture-token-not-real');
    expect(remote.writes).toHaveLength(0);
  });

  for (const width of [1400, 390, 320]) {
    test(width + 'px connected layout exposes just two direction buttons and keyboard-accessible options', async ({ page }, testInfo) => {
      await page.setViewportSize({ width, height: width <= 390 ? 844 : 1000 });
      const { remote } = await boot(page, [ticket(1)], { github: true });
      await connect(page);
      await expect(page.locator('#githubPanel button:visible')).toHaveText(['Upload to GitHub', 'Replace with GitHub data']);
      for (const control of [download(page), upload(page)]) {
        await expect(control).toBeDisabled();
        await expect(control.locator('svg')).toHaveCount(1);
        await expect(control.locator('svg')).toHaveAttribute('aria-hidden', 'true');
      }
      await edit(page, 'Enable directions');
      const panelSummary = page.locator('#githubPanel > summary');
      await panelSummary.focus();
      await page.keyboard.press('Enter');
      await expect(page.locator('#githubPanel')).not.toHaveAttribute('open');
      await page.keyboard.press('Enter');
      await expect(upload(page)).toBeEnabled();
      for (const control of [upload(page), download(page)]) {
        await expect(control.locator('svg')).toBeVisible();
        const rect = await control.boundingBox();
        expect(rect.x).toBeGreaterThanOrEqual(0);
        expect(rect.x + rect.width).toBeLessThanOrEqual(width);
        expect(rect.height).toBeGreaterThanOrEqual(44);
        expect(await control.evaluate(button => button.scrollWidth <= button.clientWidth)).toBe(true);
        await page.keyboard.press('Tab');
        await expect(control).toBeFocused();
        expect(await control.evaluate(button => getComputedStyle(button).outlineStyle)).toBe('solid');
      }
      expect(remote.writes).toHaveLength(0);
      const uploadRect = await upload(page).boundingBox();
      const downloadRect = await download(page).boundingBox();
      if (width === 1400) {
        expect(uploadRect.x + uploadRect.width).toBeLessThanOrEqual(downloadRect.x);
        expect(uploadRect.y).toBe(downloadRect.y);
      } else {
        expect(uploadRect.y + uploadRect.height).toBeLessThanOrEqual(downloadRect.y);
      }
      expect(await download(page).locator('path').getAttribute('d'))
        .not.toBe(await upload(page).locator('path').getAttribute('d'));
      const summary = page.locator('#githubOptions > summary');
      await summary.focus();
      await page.keyboard.press('Enter');
      await expect(page.locator('#disconnectGithub')).toBeVisible();
      await expect(page.locator('#resetBrowserData')).toBeVisible();
      await summary.press('Enter');
      await expect(page.locator('#resetBrowserData')).toBeHidden();
      for (const colorScheme of ['light', 'dark']) {
        await page.emulateMedia({ colorScheme });
        expect(await upload(page).evaluate(button => getComputedStyle(button).backgroundColor))
          .not.toBe(await download(page).evaluate(button => getComputedStyle(button).backgroundColor));
        await page.locator('#githubPanel').screenshot({ path: testInfo.outputPath('sync-' + colorScheme + '.png') });
      }
      await page.locator('#githubDirections').evaluate(element => { element.style.zoom = '2'; });
      for (const control of [download(page), upload(page)]) {
        const rect = await control.boundingBox();
        expect(rect.x + rect.width).toBeLessThanOrEqual(width);
        expect(await control.evaluate(button => button.scrollWidth <= button.clientWidth)).toBe(true);
      }
      await page.locator('#githubDirections').evaluate(element => { element.style.zoom = ''; });
      await upload(page).click();
      await expect(status(page)).toHaveText('Synced');
      for (const control of [download(page), upload(page)]) {
        await expect(control).toBeDisabled();
        await expect(control.locator('svg')).toHaveCount(1);
        expect(await control.evaluate(button => getComputedStyle(button).opacity)).toBe('0.5');
      }
      for (const colorScheme of ['light', 'dark']) {
        await page.emulateMedia({ colorScheme });
        await page.locator('#githubPanel').screenshot({ path: testInfo.outputPath('sync-disabled-' + colorScheme + '.png') });
      }
    });
  }

  test('touching the tray icons transfers data in the labeled direction', async ({ browser }) => {
    const context = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true });
    try {
      const page = await context.newPage();
      const { remote, errors } = await boot(page, [ticket(1)], { github: true });
      const files = [];
      page.on('download', file => files.push(file.suggestedFilename()));
      const tapIcon = async control => {
        await control.scrollIntoViewIfNeeded();
        const button = await control.boundingBox();
        const icon = await control.locator('svg').boundingBox();
        await control.tap({ position: {
          x: icon.x + icon.width / 2 - button.x,
          y: icon.y + icon.height / 2 - button.y,
        } });
      };
      await connect(page);
      await edit(page, 'Touch upload');
      await tapIcon(upload(page));
      await expect(status(page)).toHaveText('Synced');
      expect(remote.state.tickets[0].remarks).toBe('Touch upload');
      remote.state.tickets[0].remarks = 'Touch download';
      remote.sha = 'touch-remote';
      await checkGithub(page);
      await tapIcon(download(page));
      await expect(status(page)).toHaveText('Synced');
      expect((await saved(page)).tickets[0].remarks).toBe('Touch download');
      expect(remote.writes).toHaveLength(1);
      expect(files).toEqual([]);
      for (const control of [download(page), upload(page)]) {
        await expect(control).toBeDisabled();
        await expect(control.locator('svg')).toBeVisible();
      }
      expect(errors).toEqual([]);
    } finally {
      await context.close();
    }
  });
});

test.describe('FO dashboard quick filter', () => {
  const filters = page => page.evaluate(key => JSON.parse(localStorage.getItem(key)).filters, viewKey);
  const fixtures = () => [
    ticket(1, { foDashboard: true, desc: 'Matching dashboard ticket' }),
    ticket(2, { desc: 'Matching non-dashboard ticket' }),
    ticket(3, { foDashboard: true, desc: 'Other dashboard ticket' }),
    ticket(4, { foDashboard: undefined, desc: 'Matching legacy ticket' }),
    ticket(5, { foDashboard: true, desc: 'Matching completed ticket', status: 'Completed' }),
  ];

  test('checking shows Y only; unchecking clears only FO and preserves other filters and order', async ({ page }) => {
    const { errors } = await boot(page, fixtures());
    const quick = page.getByRole('checkbox', { name: 'FO Dashboard', exact: true });
    await page.locator('#search').fill('Matching');
    expect(await ids(page)).toEqual(['TEST-1', 'TEST-2', 'TEST-4']);
    await expect.poll(() => filters(page)).toMatchObject({ searchTerm: 'Matching' });
    const before = await filters(page);
    await quick.check();
    expect(await ids(page)).toEqual(['TEST-1']);
    await expect(page.locator('#foDashboardFilter')).toHaveValue('yes');
    await expect.poll(() => filters(page)).toEqual({ ...before, foDashboardFilter: 'yes' });
    await quick.uncheck();
    expect(await ids(page)).toEqual(['TEST-1', 'TEST-2', 'TEST-4']);
    await expect(page.locator('#foDashboardFilter')).toHaveValue('');
    await expect.poll(() => filters(page)).toEqual(before);
    await page.locator('#search').fill('');
    await quick.check();
    expect(await ids(page)).toEqual(['TEST-1', 'TEST-3']);
    await quick.uncheck();
    expect(await ids(page)).toEqual(['TEST-1', 'TEST-2', 'TEST-3', 'TEST-4']);
    expect(errors).toEqual([]);
  });

  test('existing All/Yes/No selection and restored state synchronize both controls', async ({ page }) => {
    const { errors } = await boot(page, fixtures());
    const quick = page.locator('#foDashboardQuickFilter');
    const select = page.locator('#foDashboardFilter');
    for (const [value, expectedIds] of [
      ['yes', ['TEST-1', 'TEST-3']],
      ['no', ['TEST-2', 'TEST-4']],
      ['', ['TEST-1', 'TEST-2', 'TEST-3', 'TEST-4']],
    ]) {
      await page.locator('#moreFilters summary').first().click();
      await select.selectOption(value);
      await expect.poll(() => filters(page)).toMatchObject({ foDashboardFilter: value });
      for (const restore of [false, true]) {
        if (restore) await page.reload();
        await expect(select).toHaveValue(value);
        await expect(quick).toHaveJSProperty('checked', value === 'yes');
        await expect(quick).toHaveJSProperty('indeterminate', value === 'no');
        expect(await ids(page)).toEqual(expectedIds);
      }
    }
    await page.locator('#moreFilters summary').first().click();
    await select.selectOption('no');
    await quick.focus();
    await page.keyboard.press('Space');
    await expect(quick).toBeChecked();
    await expect(quick).toHaveJSProperty('indeterminate', false);
    await expect(select).toHaveValue('yes');
    expect(await ids(page)).toEqual(['TEST-1', 'TEST-3']);
    await page.keyboard.press('Space');
    await expect(select).toHaveValue('');
    expect(await ids(page)).toEqual(['TEST-1', 'TEST-2', 'TEST-3', 'TEST-4']);
    await expect.poll(() => filters(page)).toMatchObject({ foDashboardFilter: '' });
    await page.reload();
    await expect(quick).not.toBeChecked();
    await expect(select).toHaveValue('');
    expect(errors).toEqual([]);
  });

  test('reset clears checked and mixed states, including after reload', async ({ page }) => {
    await boot(page, fixtures());
    for (const value of ['yes', 'no']) {
      await page.locator('#moreFilters').evaluate(element => { element.open = true; });
      await page.locator('#foDashboardFilter').selectOption(value);
      await page.locator('#resetFiltersBtn').click();
      await expect.poll(() => filters(page)).toMatchObject({ foDashboardFilter: '', hideDone: true });
      for (const restore of [false, true]) {
        if (restore) await page.reload();
        await expect(page.locator('#foDashboardQuickFilter')).not.toBeChecked();
        await expect(page.locator('#foDashboardQuickFilter')).toHaveJSProperty('indeterminate', false);
        await expect(page.locator('#foDashboardFilter')).toHaveValue('');
        expect(await ids(page)).toEqual(['TEST-1', 'TEST-2', 'TEST-3', 'TEST-4']);
      }
    }
  });

  async function expectControlContrast(control) {
    const contrast = await control.evaluate(el => {
      const style = getComputedStyle(el);
      const ctx = document.createElement('canvas').getContext('2d');
      const luminance = color => {
        ctx.fillStyle = color;
        ctx.fillRect(0, 0, 1, 1);
        return Array.from(ctx.getImageData(0, 0, 1, 1).data).slice(0, 3).map(v => {
          const s = v / 255;
          return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
        }).reduce((sum, channel, index) => sum + channel * [0.2126, 0.7152, 0.0722][index], 0);
      };
      const ratio = (a, b) => (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
      const bg = luminance(style.backgroundColor);
      const border = luminance(style.borderColor);
      return {
        text: ratio(luminance(style.color), bg),
        boundary: ratio(border, luminance(getComputedStyle(document.body).backgroundColor)),
        focus: ratio(luminance(getComputedStyle(el.querySelector('input')).outlineColor), bg),
      };
    });
    expect(contrast.text).toBeGreaterThanOrEqual(4.5);
    expect(contrast.boundary).toBeGreaterThanOrEqual(3);
    expect(contrast.focus).toBeGreaterThanOrEqual(3);
  }

  for (const width of [1400, 1024, 390, 320]) {
    test(`${width}px right-aligned FO control and keyboard order in both themes`, async ({ page }, testInfo) => {
      await page.setViewportSize({ width, height: width <= 390 ? 844 : 1000 });
      await boot(page, fixtures());
      const group = page.getByRole('group', { name: 'Filters', exact: true });
      const quick = group.getByRole('checkbox', { name: 'FO Dashboard', exact: true });
      const control = quick.locator('..');
      await expect(page.locator('#moreFilters')).not.toHaveAttribute('open');
      await expect(quick).toBeVisible();
      expect(await quick.evaluate(input => input.closest('#moreFilters'))).toBeNull();
      const label = await control.boundingBox();
      const more = await page.locator('#moreFilters').boundingBox();
      expect(label.x).toBeGreaterThanOrEqual(0);
      expect(label.x + label.width).toBeLessThanOrEqual(width);
      expect(label.x + label.width).toBeCloseTo(more.x + more.width, 0);
      expect(label.height).toBeGreaterThanOrEqual(44);
      expect(label.y + label.height).toBeLessThanOrEqual(more.y);
      if (width === 1400) {
        const edd = await group.getByRole('group', { name: 'EDD month filter' }).boundingBox();
        expect(label.y + label.height / 2).toBeCloseTo(edd.y + edd.height / 2, 0);
        expect(label.x).toBeGreaterThan(edd.x + edd.width);
      }
      expect(await group.evaluate(el => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(0);

      const background = () => control.evaluate(el => getComputedStyle(el).backgroundColor);
      const capture = (theme, state) => group.screenshot({
        path: testInfo.outputPath(`fo-${width}-${theme}-${state}.png`), animations: 'disabled',
      });
      for (const theme of ['light', 'dark']) {
        await page.emulateMedia({ colorScheme: theme });
        await page.mouse.move(0, 0);
        await capture(theme, 'all');
        const unselected = await background();
        await page.locator('#withoutEddBtn').focus();
        await page.keyboard.press('Tab');
        await expect(quick).toBeFocused();
        await expect(quick).toHaveCSS('outline-style', 'solid');
        await expectControlContrast(control);
        await page.keyboard.press('Space');
        await expect(quick).toBeChecked();
        expect(await ids(page)).toEqual(['TEST-1', 'TEST-3']);
        const selected = await background();
        expect(selected).not.toBe(unselected);
        await expectControlContrast(control);
        await capture(theme, 'yes-focused');

        await page.keyboard.press('Tab');
        const summary = page.locator('#moreFiltersSummary');
        await expect(summary).toBeFocused();
        await page.keyboard.press('Enter');
        const advanced = page.locator('#foDashboardFilter');
        await advanced.selectOption('no');
        await summary.click();
        await expect(quick).toHaveJSProperty('indeterminate', true);
        await expect(control).toHaveCSS('background-color', selected);
        await capture(theme, 'no-mixed');
        await summary.click();
        await advanced.selectOption('');
        await summary.click();
      }
    });
  }

  test('touching the label toggles only FO and stays out of Discussion and Config', async ({ browser }) => {
    const context = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true });
    try {
      const page = await context.newPage();
      await boot(page, fixtures());
      const quick = page.getByRole('checkbox', { name: 'FO Dashboard', exact: true });
      const control = quick.locator('..');
      const label = await control.boundingBox();
      const position = { x: label.width - 6, y: label.height / 2 };
      for (const colorScheme of ['light', 'dark']) {
        await page.emulateMedia({ colorScheme });
        await control.tap({ position });
        await expect(quick).toBeChecked();
        expect(await ids(page)).toEqual(['TEST-1', 'TEST-3']);
        await control.tap({ position });
        await expect(quick).not.toBeChecked();
        expect(await ids(page)).toEqual(['TEST-1', 'TEST-2', 'TEST-3', 'TEST-4']);
      }
      for (const tab of ['#topicsTab', '#configTab']) {
        await page.locator(tab).tap();
        await expect(control).toBeHidden();
      }
      await page.locator('#ticketsTab').tap();
      await expect(control).toBeVisible();
    } finally {
      await context.close();
    }
  });
});

test.describe('shared configuration', () => {
  test('distinct view manages all lists and propagates defaults, forms, filters and conversion', async ({ page }) => {
    const { errors } = await boot(page, [ticket(1)], { state: { discussionTopics: [topic('a')] } });
    await configPage(page);
    await expect(page.locator('#ticketsView')).toBeHidden();
    await expect(page.locator('#topicsView')).toBeHidden();
    await expect(page.locator('#configView')).toBeVisible();
    await addOption(page, 'Closed');
    await page.getByRole('combobox', { name: 'Default status', exact: true }).selectOption('Closed');
    await configPage(page, 'ticketTypes');
    await addOption(page, 'Service');
    await configPage(page, 'priorities');
    await addOption(page, 'Urgent');
    await configRow(page, 'Urgent').getByLabel('Sort rank').fill('0');
    await configRow(page, 'Urgent').getByRole('button', { name: 'Save', exact: true }).click();
    await configPage(page, 'topicStatuses');
    await addOption(page, 'Review');
    await page.getByRole('combobox', { name: 'Default status', exact: true }).selectOption('Review');
    await configPage(page, 'actionOwners');
    await addOption(page, 'Team A');
    await page.locator('#ticketsTab').click();
    await expect(page.locator('#eddMonthFilter')).toBeVisible();
    await page.locator('#addTicketBtn').click();
    await expect(page.locator('#newStatus')).toHaveValue('Closed');
    await page.locator('#newTicketId').fill('TEST-2');
    await page.locator('#newType').selectOption('Service');
    await page.locator('#newPriority').selectOption('Urgent');
    await page.locator('#newActionOwner').selectOption('Team A');
    await page.locator('#confirmAdd').click();
    expect(await ids(page)).toEqual(['TEST-2', 'TEST-1']);
    await page.locator('#statusFilter summary').click();
    await page.locator('#statusFilter').getByLabel('Closed', { exact: true }).check();
    expect(await ids(page)).toEqual(['TEST-2']);
    await page.locator('#topicsTab').click();
    await page.locator('#addTopic').click();
    await expect(page.locator('#topicStatus')).toHaveValue('Review');
    await page.locator('#topicTitle').fill('New configured topic');
    await page.locator('#topicPriority').selectOption('Urgent');
    await page.locator('#topicOwner').selectOption('Team A');
    await page.locator('#saveTopic').click();
    await page.locator('#topicStatusFilter').selectOption('Review');
    await expect(page.locator('#topicsBody tr')).toHaveCount(1);
    const newTopic = (await saved(page)).discussionTopics.find(item => item.title === 'New configured topic');
    await topicRow(page, newTopic.id).locator('.topic-actions > summary').click();
    await topicRow(page, newTopic.id).getByRole('button', { name: 'Convert to Jira', exact: true }).click();
    await page.locator('#convertId').fill('TEST-3');
    await page.locator('#confirmConvert').click();
    const state = await saved(page);
    expect(state.tickets.find(item => item.num === '3')).toMatchObject({
      status: 'Closed', priority: 'Urgent', actionOwner: 'Team A',
      discussionTopic: { status: 'Review' },
    });
    await page.reload();
    expect((await saved(page)).config).toEqual(state.config);
    await page.locator('#ticketsTab').click();
    expect(await ids(page)).toEqual(['TEST-2', 'TEST-3']);
    expect(errors).toEqual([]);
  });

  test('Done is explicit, custom aliases stay literal, and priority ranks preserve ties and manual order', async ({ page }) => {
    await boot(page, [ticket(1, { priority: 'P2 Inno' }), ticket(2, { priority: 'P2' }), ticket(3)]);
    expect(await ids(page)).toEqual(['TEST-1', 'TEST-2', 'TEST-3']);
    await configPage(page);
    await addOption(page, 'Open');
    await configRow(page, 'Open').getByLabel('Color').selectOption({ label: 'Purple' });
    await configRow(page, 'Open').getByLabel('Done', { exact: true }).check();
    await configRow(page, 'Open').getByRole('button', { name: 'Save', exact: true }).click();
    await page.locator('#ticketsTab').click();
    await row(page, 'TEST-1').locator('[data-field="status"]').selectOption('Open');
    await page.locator('#reapplyFiltersBtn').click();
    expect(await ids(page)).toEqual(['TEST-2', 'TEST-3']);
    await page.locator('#hideDoneBtn').click();
    await expect(row(page, 'TEST-1').locator('[data-field="status"]')).toHaveValue('Open');
    expect((await saved(page)).tickets[0].status).toBe('Open');
    await move(page, 'TEST-3', 'up').click();
    const manualOrder = (await saved(page)).tickets.map(item => item.manualOrder);
    await configPage(page, 'priorities');
    await configRow(page, 'P2 Inno').getByLabel('Sort rank').fill('0');
    await configRow(page, 'P2 Inno').getByRole('button', { name: 'Save', exact: true }).click();
    await page.locator('#ticketsTab').click();
    expect(await ids(page)).toEqual(['TEST-1', 'TEST-3', 'TEST-2']);
    expect((await saved(page)).tickets.map(item => item.manualOrder)).toEqual(manualOrder);
  });

  test('other config lists guard live references and converted history; unused options and defaults are editable', async ({ page }) => {
    await boot(page, [ticket(1, { type: 'FMS', actionOwner: 'Team A',
      discussionTopic: topic('archived', { status: 'Closed', actionOwner: 'Archive owner' }) })]);
    for (const [key, value] of [['ticketStatuses', 'Not Start'], ['ticketTypes', 'FMS'],
      ['priorities', 'P2'], ['topicStatuses', 'Closed']]) {
      await configPage(page, key);
      await configRow(page, value).getByRole('button', { name: 'Remove', exact: true }).click();
      await expect(page.locator('#configError')).toContainText('in use');
      await configRow(page, value).getByLabel('Name', { exact: true }).fill('Renamed');
      await configRow(page, value).getByRole('button', { name: 'Save', exact: true }).click();
      await expect(page.locator('#configError')).toContainText('in use');
    }
    await configPage(page, 'ticketTypes');
    await configRow(page, 'Others').getByLabel('Name', { exact: true }).fill('General');
    await configRow(page, 'Others').getByRole('button', { name: 'Save', exact: true }).click();
    await expect(configRow(page, 'General')).toBeVisible();
    await configRow(page, 'General').getByRole('button', { name: 'Remove', exact: true }).click();
    await expect(configRow(page, 'General')).toHaveCount(0);
    await configPage(page, 'topicStatuses');
    await configRow(page, 'Under discussion').getByRole('button', { name: 'Remove', exact: true }).click();
    await expect(page.locator('#configError')).toContainText('another default');
    await configRow(page, 'Under discussion').getByLabel('Name', { exact: true }).fill('Discovery');
    await configRow(page, 'Under discussion').getByRole('button', { name: 'Save', exact: true }).click();
    expect((await saved(page)).config.defaultTopicStatus).toBe('Discovery');
    await page.reload();
    expect((await saved(page)).tickets[0].discussionTopic.status).toBe('Closed');
  });

  test('assigned owner rename preserves selections and syncs every reference in one write', async ({ page }) => {
    const time = new Date('2026-06-01T12:00:00Z');
    await page.clock.install({ time });
    await page.clock.pauseAt(time);
    const records = [
      ticket(1, { actionOwner: 'Team A', remarks: 'Keep Team A in remarks',
        discussionTopic: topic('archived', { actionOwner: ' team a ', color: 'blue' }) }),
      ticket(2, { actionOwner: 'Team B', discussionTopic: topic('unrelated', { actionOwner: 'Team B' }) }),
      ticket(3),
    ];
    const topics = [topic('active', { actionOwner: 'TEAM A', title: 'Team A discussion' }),
      topic('other', { actionOwner: 'Team B' })];
    const state = snapshot(records, { actionOwners: ['Team B', 'Team A', 'Team C'], discussionTopics: topics });
    const { remote, errors } = await boot(page, records, { state, github: true, remote: { state } });
    await connect(page);
    const before = await saved(page);
    const historicalKey = recoveryKey + '_conflict_backup_fixture';
    await page.evaluate(({ key, before }) => localStorage.setItem(key, JSON.stringify(before)), { key: historicalKey, before });
    await page.locator('#actionOwnerFilter summary').click();
    await page.locator('#actionOwnerFilter').getByLabel('Team A', { exact: true }).check();
    await page.locator('#actionOwnerFilter').getByLabel('No action owner', { exact: true }).check();
    await page.locator('#actionOwnerFilter summary').click();
    await page.locator('#topicsTab').click();
    await page.locator('#topicOwnerFilter').selectOption('owner:team a');
    await configPage(page, 'actionOwners');
    const draft = configRow(page, 'Team B').getByLabel('Name', { exact: true });
    await draft.fill('Unsaved spelling');
    await page.locator('#newActionOwner, #topicOwner').evaluateAll(selects => selects.forEach(select => { select.value = 'Team A'; }));
    const edit = configRow(page, 'Team A');
    await edit.getByLabel('Name', { exact: true }).fill('New Team');
    await edit.getByRole('button', { name: 'Save', exact: true }).click();
    await expect(page.locator('#configError')).toBeEmpty();
    await expect(draft).toHaveValue('Unsaved spelling');
    await expect(page.locator('#newActionOwner')).toHaveValue('New Team');
    await expect(page.locator('#topicOwner')).toHaveValue('New Team');

    const expected = {
      actionOwners: ['Team B', 'New Team', 'Team C'],
      tickets: [{ ...before.tickets[0], actionOwner: 'New Team',
        discussionTopic: { ...before.tickets[0].discussionTopic, actionOwner: 'New Team' } }, ...before.tickets.slice(1)],
      discussionTopics: [{ ...before.discussionTopics[0], actionOwner: 'New Team' }, before.discussionTopics[1]],
    };
    expect(await saved(page)).toMatchObject(expected);
    expect(await page.evaluate(key => JSON.parse(localStorage.getItem(key)), historicalKey)).toEqual(before);
    await page.clock.runFor(45000);
    await expect(page.locator('#githubSyncState')).toHaveText('Synced');
    expect(remote.writes).toHaveLength(1);
    expect(remote.state).toMatchObject(expected);
    const download = page.waitForEvent('download');
    await page.locator('#exportJsonBtn').click();
    expect(JSON.parse(fs.readFileSync(await (await download).path(), 'utf8'))).toMatchObject(expected);
    await page.reload();
    await expect(page.locator('#topicOwnerFilter')).toHaveValue('owner:new team');
    expect(await topicIds(page)).toEqual(['active']);
    await page.locator('#ticketsTab').click();
    await page.locator('#actionOwnerFilter summary').click();
    await expect(page.locator('#actionOwnerFilter').getByLabel('New Team', { exact: true })).toBeChecked();
    await expect(page.locator('#actionOwnerFilter').getByLabel('No action owner', { exact: true })).toBeChecked();
    expect(await ids(page)).toEqual(['TEST-1', 'TEST-3']);
    expect(await saved(page)).toMatchObject(expected);
    expect(errors).toEqual([]);
  });

  test('owner rename accepts case changes, preserves topic drafts, and rejects blank, duplicate and in-use removal', async ({ page }) => {
    const records = [ticket(1, { discussionTopic: topic('archived', { actionOwner: 'Archive owner' }) })];
    await boot(page, records, { state: { actionOwners: ['Archive owner', 'Team B'],
      discussionTopics: [topic('active', { actionOwner: 'Team B' })],
      topicDrafts: [{ topicId: 'active', field: 'title', value: '' }] } });
    await configPage(page, 'actionOwners');
    const before = await saved(page);
    const edit = configRow(page, 'Archive owner');
    for (const invalid of ['', 'team b']) {
      await edit.getByLabel('Name', { exact: true }).fill(invalid);
      await edit.getByRole('button', { name: 'Save', exact: true }).click();
      await expect(page.locator('#configError')).toHaveText('Invalid or duplicate action owner');
      expect(await saved(page)).toEqual(before);
    }
    await edit.getByLabel('Name', { exact: true }).fill('ARCHIVE OWNER');
    await edit.getByRole('button', { name: 'Save', exact: true }).click();
    await expect(page.locator('#configError')).toBeEmpty();
    const after = await saved(page);
    expect(after.actionOwners).toEqual(['ARCHIVE OWNER', 'Team B']);
    expect(after.tickets[0].discussionTopic.actionOwner).toBe('ARCHIVE OWNER');
    expect(after.topicDrafts).toEqual(before.topicDrafts);
    await configRow(page, 'ARCHIVE OWNER').getByRole('button', { name: 'Remove', exact: true }).click();
    await expect(page.locator('#configError')).toContainText('in use');
    expect(await saved(page)).toEqual(after);
  });

  test('invalid and duplicate values never mutate configuration', async ({ page }) => {
    await boot(page, []);
    await configPage(page);
    await addOption(page, 'Review');
    const before = await saved(page);
    for (const value of ['review', '__none__', 'none']) {
      await page.locator('#configName').fill(value);
      await page.locator('#configAdd button').click();
      await expect(page.locator('#configError')).not.toBeEmpty();
      expect(await saved(page)).toEqual(before);
    }
    await configPage(page, 'actionOwners');
    await addOption(page, 'Team A');
    await page.locator('#configName').fill('team a');
    await page.locator('#configAdd button').click();
    await expect(page.locator('#configError')).toContainText('duplicate action owner');
  });

  test('config-only edits autosync, load on another device and survive JSON round-trip', async ({ page, browser }) => {
    const time = new Date('2026-06-01T12:00:00Z');
    await page.clock.install({ time });
    await page.clock.pauseAt(time);
    const { remote, errors } = await boot(page, [], { github: true });
    await connect(page);
    await configPage(page, 'ticketTypes');
    await addOption(page, 'Shared type');
    await expect(page.locator('#githubSyncState')).toHaveText('Unsynced');
    await page.clock.runFor(45000);
    await expect.poll(() => remote.writes.length).toBe(1);
    expect(remote.state.config.ticketTypes).toContain('Shared type');
    const downloadPromise = page.waitForEvent('download');
    await page.locator('#exportJsonBtn').click();
    const backup = JSON.parse(fs.readFileSync(await (await downloadPromise).path(), 'utf8'));
    const secondDevice = await browser.newContext();
    try {
      const second = await secondDevice.newPage();
      await boot(second, [], { github: true, remote: { state: remote.state, sha: remote.sha } });
      await connect(second);
      expect((await saved(second)).config).toEqual(remote.state.config);
      await configPage(second, 'ticketTypes');
      await configRow(second, 'Shared type').getByRole('button', { name: 'Remove', exact: true }).click();
      await importTickets(second, backup);
      expect((await saved(second)).config).toEqual(backup.config);
      await second.reload();
      await configPage(second, 'ticketTypes');
      await expect(configRow(second, 'Shared type')).toBeVisible();
    } finally { await secondDevice.close(); }
    expect(errors).toEqual([]);
  });

  test('config conflicts preserve a downloadable recovery copy and reset loads remote config', async ({ page }) => {
    const { remote } = await boot(page, [ticket(1), ticket(2)], { github: true });
    await connect(page);
    await move(page, 'TEST-2', 'up').click();
    await configPage(page, 'ticketTypes');
    await addOption(page, 'Local type');
    const local = await saved(page);
    remote.state = { ...local, config: structuredClone(local.config) };
    remote.state.config.ticketTypes.push('Remote type');
    remote.sha = 'config-conflict';
    await page.locator('#syncGithub').click();
    await expect(page.locator('#githubSyncState')).toHaveText('Conflict');
    await expect(configRow(page, 'Remote type')).toHaveCount(0);
    expect(remote.writes).toHaveLength(0);
    await page.locator('#loadGithubUpdates').click();
    await expect(configRow(page, 'Remote type')).toBeVisible();
    await githubOptions(page);
    const downloadPromise = page.waitForEvent('download');
    await page.locator('#exportConflictBackup').click();
    const backup = JSON.parse(fs.readFileSync(await (await downloadPromise).path(), 'utf8'));
    expect(backup.config).toEqual(local.config);
    expect(backup.tickets.map(item => item.manualOrder)).toEqual([1, 0]);
    await importTickets(page, backup);
    expect((await saved(page)).config).toEqual(local.config);
    await page.locator('#resetBrowserData').click();
    await expect.poll(async () => (await saved(page)).config).toEqual(remote.state.config);
    expect((await saved(page)).tickets.map(item => item.manualOrder)).toEqual([1, 0]);
  });

  test('malformed new config is rejected atomically by imports, remote reads and recovery', async ({ page }) => {
    const { remote } = await boot(page, [ticket(1)], { github: true });
    await configPage(page, 'ticketTypes');
    await addOption(page, 'Local');
    const before = await saved(page);
    const badConfigs = [undefined, null, {}, { ...before.config, defaultTicketStatus: 'Missing' },
      { ...before.config, priorities: [{ value: 'Urgent', color: 'var(--danger)', rank: '1' }] },
      { ...before.config, ticketTypes: ['Type', 'type'] }];
    for (const config of badConfigs) {
      await importTickets(page, { version: 7, tickets: [ticket(2)], actionOwners: [], config });
      await expect(page.locator('#toast')).toContainText('Invalid JSON import');
      expect(await saved(page)).toEqual(before);
      await page.locator('#cancelImport').click();
    }
    remote.state = { ...before, config: null };
    await page.locator('#managementTools').evaluate(element => { element.open = true; });
    await page.locator('#githubPanel').evaluate(element => { element.open = true; });
    await page.locator('#githubToken').fill('fixture-token-not-real');
    await page.locator('#connectGithub').click();
    await expect(page.locator('#githubStatusDetail')).toContainText('Shared config is missing or invalid');
    expect(await saved(page)).toEqual(before);
    expect(remote.writes).toHaveLength(0);
    await page.evaluate(({ key, state }) => localStorage.setItem(key, JSON.stringify(state)),
      { key: recoveryKey, state: remote.state });
    await page.reload();
    await expect(page.locator('#htmlSaveStatus')).toContainText('Browser recovery data could not be read');
    await configPage(page);
    await page.locator('#configName').fill('Must not overwrite');
    await page.locator('#configAdd button').click();
    await expect(page.locator('#configError')).toContainText('Repair browser recovery');
    expect((await saved(page)).config).toBeNull();
  });

  test('legacy aliases migrate once; new backups do not infer empty fields, and incompatible config imports are guarded', async ({ page }) => {
    await boot(page, [ticket(1, { status: 'PROD', actionOwner: ' Legacy owner ' }),
      ticket(2, { status: 'Open' })], { state: { version: 1 } });
    await configPage(page, 'ticketTypes');
    await addOption(page, 'Service');
    const state = await saved(page);
    expect(state.tickets.map(item => item.status)).toEqual(['Completed', 'Not Start']);
    expect(state.actionOwners).toContain('Legacy owner');
    await configPage(page, 'actionOwners');
    await configRow(page, 'Legacy owner').getByRole('button', { name: 'Remove', exact: true }).click();
    await expect(page.locator('#configError')).toContainText('in use');
    await importTickets(page, { tickets: [ticket(3)], discussionTopics: [topic('legacy')] });
    expect((await saved(page)).config.ticketTypes).toContain('Service');
    const bad = { ...state.config, ticketStatuses: state.config.ticketStatuses.filter(item => item.value !== 'Completed') };
    const before = await saved(page);
    await importTickets(page, { version: 7, tickets: [], actionOwners: [], config: bad });
    await expect(page.locator('#toast')).toContainText('Unsupported status');
    expect(await saved(page)).toEqual(before);
    await page.locator('#cancelImport').click();
    await importTickets(page, { version: 7, tickets: [ticket(4, { prefix: 'OBF', type: '', priority: '', remarks: 'P1 mentioned only' })],
      actionOwners: [], config: before.config });
    await page.reload();
    expect((await saved(page)).tickets.find(item => item.num === '4')).toMatchObject({ type: '', priority: '' });
  });

  test('owner-only imports persist and config backup failures remain visible', async ({ page }) => {
    await boot(page, []);
    await importTickets(page, { tickets: [], actionOwners: ['Team A'] });
    await page.reload();
    await configPage(page, 'actionOwners');
    await expect(configRow(page, 'Team A')).toBeVisible();
    await configRow(page, 'Team A').getByLabel('Name', { exact: true }).fill('Team B');
    await configRow(page, 'Team A').getByRole('button', { name: 'Save', exact: true }).click();
    await page.reload();
    expect((await saved(page)).actionOwners).toEqual(['Team B']);
    await configPage(page, 'actionOwners');
    await configRow(page, 'Team B').getByRole('button', { name: 'Remove', exact: true }).click();
    await expect(page.locator('#configRows')).toBeEmpty();
    await page.evaluate(key => {
      const original = Storage.prototype.setItem;
      Storage.prototype.setItem = function(name, value) {
        if (name === key) throw new DOMException('Fixture quota', 'QuotaExceededError');
        return original.call(this, name, value);
      };
    }, recoveryKey);
    await page.locator('#configName').fill('Unsaved owner');
    await page.locator('#configAdd button').click();
    await expect(page.locator('#htmlSaveStatus')).toContainText('Browser backup failed');
    await expect(page.locator('#toast')).toContainText('Config changed; browser backup failed');
    expect((await saved(page)).actionOwners).toEqual([]);
  });

  for (const device of ['desktop', 'mobile']) {
    test(device + ' configuration layout and keyboard access', async ({ page }, testInfo) => {
      if (device === 'mobile') await page.setViewportSize({ width: 390, height: 844 });
      await boot(page, [ticket(1)]);
      await configPage(page, 'priorities');
      await expect(page.locator('#configView')).toBeVisible();
      await page.locator('#configName').focus();
      await page.keyboard.type('Urgent');
      await page.keyboard.press('Enter');
      await expect(page.locator('#configName')).toBeFocused();
      await expect(configRow(page, 'Urgent')).toBeVisible();
      await expect(page.locator('#reapplyFiltersBtn')).toBeHidden();
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
      await page.screenshot({ path: testInfo.outputPath('config-' + device + '.png'), fullPage: true });
      await page.emulateMedia({ colorScheme: 'dark' });
      await page.locator('.btn').evaluateAll(elements => Promise.all(elements.flatMap(element =>
        element.getAnimations().map(animation => animation.finished))));
      await page.screenshot({ path: testInfo.outputPath('config-' + device + '-dark.png'), fullPage: true });
      await page.locator('#ticketsTab').click();
      await expect(page.locator('#eddMonthFilter')).toBeVisible();
    });
  }

  test('Config uses accessible orange in light and dark without changing other views', async ({ page }) => {
    await boot(page, [ticket(1)]);
    const color = selector => page.locator(selector).evaluate(element => getComputedStyle(element).color);
    const settle = selector => page.locator(selector).evaluate(element =>
      Promise.all(element.getAnimations().map(animation => animation.finished)));
    async function contrast(selector, foreground = 'color', backgroundSelector = selector, pseudo = null) {
      return page.evaluate(({ selector, foreground, backgroundSelector, pseudo }) => {
        const canvas = document.createElement('canvas');
        canvas.width = canvas.height = 1;
        const context = canvas.getContext('2d');
        function rgb(value, filter) {
          context.clearRect(0, 0, 1, 1);
          context.fillStyle = value;
          context.fillRect(0, 0, 1, 1);
          const brightness = filter.match(/^brightness\(([\d.]+)\)$/);
          return Array.from(context.getImageData(0, 0, 1, 1).data).slice(0, 3)
            .map(channel => channel * (brightness ? Number(brightness[1]) : 1));
        }
        function luminance(channels) {
          return channels.map(channel => {
            const value = channel / 255;
            return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
          }).reduce((sum, value, index) => sum + value * [0.2126, 0.7152, 0.0722][index], 0);
        }
        const frontStyle = getComputedStyle(document.querySelector(selector), pseudo);
        const backStyle = getComputedStyle(document.querySelector(backgroundSelector));
        const front = luminance(rgb(frontStyle[foreground], frontStyle.filter));
        const back = luminance(rgb(backStyle.backgroundColor, backStyle.filter));
        return (Math.max(front, back) + 0.05) / (Math.min(front, back) + 0.05);
      }, { selector, foreground, backgroundSelector, pseudo });
    }

    for (const scheme of ['light', 'dark']) {
      await page.emulateMedia({ colorScheme: scheme });
      await page.locator('#ticketsTab').click();
      const jira = await color('.header h1');
      await page.locator('#topicsTab').click();
      const discussion = await color('.header h1');
      await page.locator('#configTab').click();
      await page.mouse.move(0, 0);

      const orange = await page.locator('.header h1').evaluate(element =>
        getComputedStyle(element).color.match(/\d+/g).map(Number));
      expect(orange[0]).toBeGreaterThan(orange[1]);
      expect(orange[1]).toBeGreaterThan(orange[2]);
      expect(await color('.header h1')).not.toBe(jira);
      expect(await color('.header h1')).not.toBe(discussion);
      await expect(page.locator('#configTab')).toHaveAttribute('aria-pressed', 'true');
      await expect(page.locator('[data-config-list="ticketStatuses"]')).toHaveAttribute('aria-pressed', 'true');
      for (const [selector, background] of [
        ['.header h1', 'body'], ['#configHelp', 'body'],
        ['#configName', '#configName'],
        ['#configTab', '#configTab'], ['[data-config-list="ticketStatuses"]', '[data-config-list="ticketStatuses"]'],
        ['[data-config-list="priorities"]', '[data-config-list="priorities"]'],
        ['#configAdd button', '#configAdd button'],
      ]) {
        await settle(selector);
        expect(await contrast(selector, 'color', background), scheme + ': ' + selector).toBeGreaterThanOrEqual(4.5);
      }
      expect(await contrast('#configName', 'color', '#configName', '::placeholder')).toBeGreaterThanOrEqual(4.5);
      expect(await page.locator('#configTab').evaluate(element => getComputedStyle(element).backgroundColor))
        .toBe(await color('.header h1'));
      expect(await page.locator('[data-config-list="ticketStatuses"]').evaluate(element => getComputedStyle(element).backgroundColor))
        .toBe(await color('.header h1'));

      const inactive = page.locator('[data-config-list="priorities"]');
      await inactive.hover();
      await settle('[data-config-list="priorities"]');
      expect(await contrast('[data-config-list="priorities"]')).toBeGreaterThanOrEqual(4.5);
      expect(await contrast('[data-config-list="priorities"]', 'borderTopColor')).toBeGreaterThanOrEqual(3);
      await page.locator('#configAdd button').hover();
      await settle('#configAdd button');
      await expect(page.locator('#configAdd button')).toHaveCSS('filter', 'brightness(0.94)');
      expect(await contrast('#configAdd button')).toBeGreaterThanOrEqual(4.5);
      await inactive.focus();
      await page.keyboard.press('Tab');
      const focused = page.locator('[data-config-list="topicStatuses"]');
      await expect(focused).toBeFocused();
      expect(await focused.evaluate(element => getComputedStyle(element).outlineStyle)).toBe('solid');
      expect(await contrast('[data-config-list="topicStatuses"]', 'outlineColor', 'body')).toBeGreaterThanOrEqual(3);

      await page.locator('#ticketsTab').click();
      expect(await color('.header h1')).toBe(jira);
      await page.locator('#topicsTab').click();
      expect(await color('.header h1')).toBe(discussion);
    }
  });
});

test.describe('configuration ordering', () => {
  const keys = ['ticketStatuses', 'ticketTypes', 'priorities', 'topicStatuses', 'actionOwners'];
  const fixtures = () => snapshot([
    ticket(1, { type: 'Java', actionOwner: 'Zed', manualOrder: 1 }),
    ticket(2, { priority: 'P1', manualOrder: 0,
      discussionTopic: topic('archived', { status: 'Closed', actionOwner: 'Moe' }) }),
    ticket(3, { prefix: 'AUTO', priority: 'P2' }),
    ticket(4, { prefix: 'AUTO', priority: 'P1' }),
  ], {
    version: 5, actionOwners: ['Zed', 'Ada', 'Moe'],
    discussionTopics: [topic('a', { actionOwner: 'Zed', priority: 'P2' }), topic('b')],
    config: {
      ticketStatuses: [
        { value: 'Not Start', color: 'var(--status-neutral)', done: false },
        { value: 'Dev', color: 'var(--accent)', done: false },
        { value: 'Completed', color: 'var(--status-green)', done: true },
      ],
      ticketTypes: ['Java', 'FMS', 'e-form'],
      priorities: [
        { value: 'P2', color: 'var(--warning)', rank: 2 },
        { value: 'P1', color: 'var(--danger)', rank: 1 },
        { value: 'P2 Inno', color: 'var(--warning)', rank: 2 },
      ],
      topicStatuses: [
        { value: 'Under discussion', color: 'var(--status-neutral)' },
        { value: 'Ready for Jira', color: 'var(--status-green)' },
        { value: 'Closed', color: 'var(--status-neutral)' },
      ],
      defaultTicketStatus: 'Not Start', defaultTopicStatus: 'Under discussion',
    },
  });
  const list = (state, key) => key === 'actionOwners' ? state.actionOwners : state.config[key];
  const values = items => items.map(item => typeof item === 'string' ? item : item.value);
  const configIds = page => page.locator('#configRows > form').evaluateAll(rows => rows.map(row => row.dataset.option));
  const control = (page, value, action) => configRow(page, value).locator('[data-order-action="' + action + '"]');
  const selectValues = (page, selector) => page.locator(selector + ' option').evaluateAll(options => options.map(option => option.value));
  const filterValues = (page, id) => page.locator('#' + id + ' input').evaluateAll(inputs => inputs.map(input => input.value));

  for (const key of keys) {
    test(key + ' native drag before/after and keyboard reorder preserve semantics and references', async ({ page }) => {
      const state = fixtures();
      const { errors } = await boot(page, state.tickets, { state });
      const ticketOrder = await ids(page);
      await configPage(page, key);
      const original = values(list(state, key));
      const [first, second, last] = original;
      const rect = await configRow(page, last).boundingBox();
      await control(page, first, 'drag').dragTo(configRow(page, last),
        { targetPosition: { x: 10, y: rect.height - 4 } });
      expect(await configIds(page)).toEqual([second, last, first]);
      await control(page, first, 'drag').dragTo(configRow(page, second), { targetPosition: { x: 10, y: 4 } });
      expect(await configIds(page)).toEqual(original);
      await control(page, first, 'drag').focus();
      await page.keyboard.press('ArrowDown');
      await expect(control(page, first, 'drag')).toBeFocused();
      expect(await configIds(page)).toEqual([second, first, last]);
      const reordered = await saved(page);
      expect(list(reordered, key)).toEqual([list(state, key)[1], list(state, key)[0], list(state, key)[2]]);
      for (const other of keys.filter(item => item !== key)) expect(list(reordered, other)).toEqual(list(state, other));
      expect(reordered.tickets).toEqual(state.tickets);
      expect(reordered.discussionTopics).toEqual(state.discussionTopics);
      expect(reordered.config.defaultTicketStatus).toBe(state.config.defaultTicketStatus);
      expect(reordered.config.defaultTopicStatus).toBe(state.config.defaultTopicStatus);
      await expect(control(page, second, 'up')).toBeDisabled();
      await expect(control(page, last, 'down')).toBeDisabled();
      await configRow(page, first).getByRole('button', { name: 'Remove', exact: true }).click();
      await expect(page.locator('#configError')).toContainText('in use');
      await configRow(page, first).getByLabel('Name', { exact: true }).fill('Renamed');
      await configRow(page, first).getByRole('button', { name: 'Save', exact: true }).click();
      await expect(page.locator('#configError')).toContainText('in use');
      expect(await saved(page)).toEqual(reordered);
      await page.reload();
      expect(await ids(page)).toEqual(ticketOrder);
      await configPage(page, key);
      expect(await configIds(page)).toEqual([second, first, last]);
      expect(errors).toEqual([]);
    });
  }

  test('draft controls survive movement and subsequent Save/Remove address the current row', async ({ page }) => {
    const state = fixtures();
    await boot(page, state.tickets, { state });
    await configPage(page, 'priorities');
    const draft = configRow(page, 'P2 Inno');
    await draft.getByLabel('Name', { exact: true }).fill('Draft priority');
    await draft.getByLabel('Color').selectOption({ label: 'Purple' });
    await draft.getByLabel('Sort rank').fill('');
    await draft.getByLabel('Name', { exact: true }).evaluate(input => input.setSelectionRange(2, 5));
    const originalInput = await draft.getByLabel('Name', { exact: true }).elementHandle();
    await page.locator('#configName').fill('Unsubmitted new option');
    await control(page, 'P2', 'down').click();
    await control(page, 'P2 Inno', 'drag').focus();
    await page.keyboard.press('ArrowUp');
    await expect(control(page, 'P2 Inno', 'drag')).toBeFocused();
    await expect(draft.getByLabel('Name', { exact: true })).toHaveValue('Draft priority');
    await expect(draft.getByLabel('Color')).toHaveValue('var(--status-purple)');
    await expect(draft.getByLabel('Sort rank')).toHaveValue('');
    expect(await originalInput.evaluate(input => [input.isConnected, input.selectionStart, input.selectionEnd])).toEqual([true, 2, 5]);
    await expect(page.locator('#configName')).toHaveValue('Unsubmitted new option');
    expect((await saved(page)).config.priorities).toEqual([state.config.priorities[1], state.config.priorities[2], state.config.priorities[0]]);
    await draft.getByLabel('Sort rank').fill('77');
    await draft.getByRole('button', { name: 'Save', exact: true }).click();
    expect((await saved(page)).config.priorities).toEqual([
      state.config.priorities[1], { value: 'Draft priority', color: 'var(--status-purple)', rank: 77 }, state.config.priorities[0],
    ]);
    await control(page, 'Draft priority', 'up').click();
    await configRow(page, 'Draft priority').getByRole('button', { name: 'Remove', exact: true }).click();
    expect((await saved(page)).config.priorities).toEqual([state.config.priorities[1], state.config.priorities[0]]);

    await configPage(page);
    await configRow(page, 'Dev').getByLabel('Done', { exact: true }).check();
    await control(page, 'Dev', 'up').click();
    await expect(configRow(page, 'Dev').getByLabel('Done', { exact: true })).toBeChecked();
    expect((await saved(page)).config.ticketStatuses[0].done).toBe(false);
    await configRow(page, 'Dev').getByRole('button', { name: 'Save', exact: true }).click();
    expect((await saved(page)).config.ticketStatuses[0].done).toBe(true);
  });

  test('all consumers follow Config order, with fixed unassigned choices and unchanged record order', async ({ page }) => {
    const state = fixtures();
    await boot(page, state.tickets, { state });
    const ticketOrder = await ids(page);
    for (const key of keys) {
      await configPage(page, key);
      await control(page, values(list(state, key))[1], 'up').click();
      if (key.endsWith('Statuses')) {
        expect(await selectValues(page, '#configDefault select')).toEqual(await configIds(page));
      }
    }
    const result = await saved(page);
    const status = values(result.config.ticketStatuses);
    const types = result.config.ticketTypes;
    const priorities = values(result.config.priorities);
    const topicStatuses = values(result.config.topicStatuses);
    const owners = result.actionOwners;
    await page.locator('#ticketsTab').click();
    expect(await ids(page)).toEqual(ticketOrder);
    expect(await filterValues(page, 'statusFilter')).toEqual(status);
    expect(await filterValues(page, 'typeFilter')).toEqual([...types, '__none__']);
    expect(await filterValues(page, 'priorityFilter')).toEqual([...priorities, '__none__']);
    expect(await filterValues(page, 'actionOwnerFilter')).toEqual([...owners.map(name => 'owner:' + name.toLowerCase()), 'none']);
    for (const [field, expected] of [['status', status], ['type', ['', ...types]],
      ['priority', ['', ...priorities]], ['actionOwner', ['', ...owners]]]) {
      expect(await selectValues(page, '#tbody tr[data-ticket="TEST-1"] [data-field="' + field + '"]')).toEqual(expected);
    }
    await page.locator('#addTicketBtn').click();
    for (const [id, expected] of [['newStatus', status], ['newType', ['', ...types]],
      ['newPriority', ['', ...priorities]], ['newActionOwner', ['', ...owners]]]) {
      expect(await selectValues(page, '#' + id)).toEqual(expected);
    }
    await expect(page.locator('#newStatus')).toHaveValue('Not Start');
    await page.locator('#cancelAdd').click();
    await page.locator('#topicsTab').click();
    expect(await topicIds(page)).toEqual(['a', 'b']);
    expect(await selectValues(page, '#topicStatusFilter')).toEqual(['', ...topicStatuses]);
    expect(await selectValues(page, '#topicPriorityFilter')).toEqual(['', 'none', ...priorities]);
    expect(await selectValues(page, '#topicOwnerFilter')).toEqual(['', 'none', ...owners.map(name => 'owner:' + name.toLowerCase())]);
    for (const [field, expected] of [['status', topicStatuses], ['priority', ['', ...priorities]], ['actionOwner', ['', ...owners]]]) {
      expect(await selectValues(page, '#topicsBody tr[data-topic="a"] [data-topic-field="' + field + '"]')).toEqual(expected);
    }
    for (const editing of [false, true]) {
      if (editing) {
        await topicRow(page, 'a').locator('.topic-actions > summary').click();
        await topicRow(page, 'a').getByRole('button', { name: 'Edit', exact: true }).click();
      } else await page.locator('#addTopic').click();
      expect(await selectValues(page, '#topicStatus')).toEqual(topicStatuses);
      expect(await selectValues(page, '#topicPriority')).toEqual(['', ...priorities]);
      expect(await selectValues(page, '#topicOwner')).toEqual(['', ...owners]);
      await expect(page.locator('#topicStatus')).toHaveValue('Under discussion');
      await page.locator('#cancelTopic').click();
    }
    await topicRow(page, 'a').locator('.topic-actions > summary').click();
    await topicRow(page, 'a').getByRole('button', { name: 'Convert to Jira', exact: true }).click();
    await page.locator('#convertId').fill('TEST-9');
    await page.locator('#confirmConvert').click();
    expect((await saved(page)).tickets.find(item => item.num === '9')).toMatchObject({
      status: 'Not Start', actionOwner: 'Zed', priority: 'P2',
    });
  });

  test('Escape, list changes, foreign drags and invalid drops never reorder other lists', async ({ page }) => {
    const state = fixtures();
    await boot(page, state.tickets, { state });
    await configPage(page, 'priorities');
    const transfer = await page.evaluateHandle(() => new DataTransfer());
    await control(page, 'P2', 'drag').dispatchEvent('dragstart', { dataTransfer: transfer });
    await page.keyboard.press('Escape');
    await configRow(page, 'P1').dispatchEvent('drop', { dataTransfer: transfer });
    expect(await saved(page)).toEqual(state);
    await control(page, 'P2', 'drag').dispatchEvent('dragstart', { dataTransfer: transfer });
    await page.locator('[data-config-list="ticketStatuses"]').click();
    await configRow(page, 'Dev').dispatchEvent('drop', { dataTransfer: transfer });
    expect(await saved(page)).toEqual(state);
    await configRow(page, 'Dev').dispatchEvent('drop', { dataTransfer: transfer });
    await control(page, 'Dev', 'drag').dispatchEvent('dragstart', { dataTransfer: transfer });
    await page.locator('#configRows').dispatchEvent('drop', { dataTransfer: transfer });
    await expect(page.locator('#toast')).toContainText('same Config list');
    expect(await saved(page)).toEqual(state);
    await expect(page.locator('.drop-before, .drop-after, .order-dragging')).toHaveCount(0);
  });

  test('owner-only autosync shares order; backup import restores all lists and keeps local-only owners', async ({ page, browser }) => {
    const time = new Date('2026-06-01T12:00:00Z');
    await page.clock.install({ time });
    await page.clock.pauseAt(time);
    const state = fixtures();
    const { remote, errors } = await boot(page, state.tickets, { state, github: true, remote: { state } });
    await connect(page);
    await configPage(page, 'actionOwners');
    await control(page, 'Zed', 'down').click();
    await page.clock.runFor(45000);
    await expect.poll(() => remote.writes.length).toBe(1);
    expect(remote.state.actionOwners).toEqual(['Ada', 'Zed', 'Moe']);
    for (const key of keys.filter(key => key !== 'actionOwners')) {
      await configPage(page, key);
      await control(page, values(list(state, key))[1], 'up').click();
    }
    await page.locator('#syncGithub').click();
    await expect(page.locator('#githubSyncState')).toHaveText('Synced');
    const downloadPromise = page.waitForEvent('download');
    await page.locator('#exportJsonBtn').click();
    const backup = JSON.parse(fs.readFileSync(await (await downloadPromise).path(), 'utf8'));
    const secondDevice = await browser.newContext();
    try {
      const second = await secondDevice.newPage();
      await boot(second, [], { github: true, remote: { state: remote.state, sha: remote.sha } });
      await connect(second);
      for (const key of keys) {
        await configPage(second, key);
        expect(await configIds(second)).toEqual(values(list(backup, key)));
        await control(second, values(list(backup, key))[1], 'up').click();
      }
      await addOption(second, 'Local only');
      await importTickets(second, backup);
      const imported = await saved(second);
      expect(imported.config).toEqual(backup.config);
      expect(imported.actionOwners).toEqual([...backup.actionOwners, 'Local only']);
      expect(imported.tickets).toEqual(backup.tickets);
      await second.reload();
      await configPage(second, 'actionOwners');
      expect(await configIds(second)).toEqual(imported.actionOwners);
      await importTickets(second, { tickets: [], actionOwners: ['Moe', 'Legacy new', 'Ada'] });
      expect((await saved(second)).actionOwners).toEqual([...imported.actionOwners, 'Legacy new']);
    } finally { await secondDevice.close(); }
    expect(errors).toEqual([]);
  });

  test('owner order conflicts retain recovery and owner-only import confirmation is atomic', async ({ page }) => {
    const state = fixtures();
    const { remote } = await boot(page, state.tickets, { state, github: true, remote: { state } });
    await connect(page);
    await configPage(page, 'actionOwners');
    await control(page, 'Zed', 'down').click();
    const local = await saved(page);
    remote.state = { ...state, actionOwners: ['Moe', 'Ada', 'Zed'] };
    remote.sha = 'owner-order-conflict';
    await page.locator('#syncGithub').click();
    await expect(page.locator('#githubSyncState')).toHaveText('Conflict');
    expect(remote.writes).toHaveLength(0);
    await page.locator('#loadGithubUpdates').click();
    await expect.poll(() => configIds(page)).toEqual(remote.state.actionOwners);
    await githubOptions(page);
    const downloadPromise = page.waitForEvent('download');
    await page.locator('#exportConflictBackup').click();
    const recovery = JSON.parse(fs.readFileSync(await (await downloadPromise).path(), 'utf8'));
    expect(recovery.actionOwners).toEqual(local.actionOwners);
    const before = await saved(page);
    page.removeAllListeners('dialog');
    page.once('dialog', dialog => dialog.dismiss());
    await importTickets(page, recovery);
    expect(await saved(page)).toEqual(before);
    page.on('dialog', dialog => dialog.accept());
    await page.locator('#confirmImport').click();
    expect((await saved(page)).actionOwners).toEqual(local.actionOwners);
    await page.locator('#syncGithub').click();
    await expect(page.locator('#githubSyncState')).toHaveText('Synced');
    expect(remote.state.actionOwners).toEqual(local.actionOwners);
  });

  test('recovery repair guards reordering and backup failure remains visible', async ({ page }) => {
    const state = fixtures();
    await boot(page, state.tickets, { state });
    await configPage(page, 'ticketTypes');
    await page.evaluate(key => {
      const original = Storage.prototype.setItem;
      Storage.prototype.setItem = function(name, value) {
        if (name === key) throw new DOMException('Fixture quota', 'QuotaExceededError');
        return original.call(this, name, value);
      };
    }, recoveryKey);
    await control(page, 'Java', 'down').click();
    await expect(page.locator('#toast')).toContainText('browser backup failed');
    await expect(page.locator('#htmlSaveStatus')).toContainText('Browser backup failed');
    expect(await saved(page)).toEqual(state);
    await page.reload();
    await page.evaluate(({ key, state }) => localStorage.setItem(key, JSON.stringify({ ...state, config: null })),
      { key: recoveryKey, state });
    await page.reload();
    await configPage(page, 'ticketTypes');
    const before = await configIds(page);
    await control(page, before[0], 'down').click();
    await expect(page.locator('#configError')).toContainText('Repair browser recovery');
    expect(await configIds(page)).toEqual(before);
    expect((await saved(page)).config).toBeNull();
  });

  test('reordering retains frozen filter membership and invalid discussion drafts', async ({ page }) => {
    const state = fixtures();
    const { remote } = await boot(page, state.tickets, { state, github: true, remote: { state } });
    await connect(page);
    await page.locator('#search').fill('Fixture ticket 1');
    await row(page, 'TEST-1').locator('[data-field="desc"]').fill('Edited ticket');
    await page.locator('#topicsTab').click();
    await page.locator('#topicSearch').fill('Topic a');
    await topicRow(page, 'a').locator('[data-topic-field="title"]').fill('');
    const drafts = (await saved(page)).topicDrafts;
    await configPage(page, 'actionOwners');
    await control(page, 'Zed', 'down').click();
    expect((await saved(page)).topicDrafts).toEqual(drafts);
    await page.locator('#ticketsTab').click();
    expect(await ids(page)).toEqual(['TEST-1']);
    await page.locator('#topicsTab').click();
    expect(await topicIds(page)).toEqual(['a']);
    await expect(topicRow(page, 'a').locator('[data-topic-field="title"]')).toHaveValue('');
    await expect(topicRow(page, 'a').locator('[data-topic-field="title"]')).toHaveAttribute('aria-invalid', 'true');
    await expect(page.locator('#syncGithub')).toBeDisabled();
    await expect(page.locator('#githubStatusDetail')).toContainText('Fix invalid discussion fields');
    expect(remote.writes).toHaveLength(0);
  });

  test.describe('touch', () => {
    test.use({ hasTouch: true, viewport: { width: 390, height: 844 } });
    test('all lists reorder using touch targets without horizontal overflow', async ({ page }, testInfo) => {
      const state = fixtures();
      await boot(page, state.tickets, { state });
      for (const key of keys) {
        await configPage(page, key);
        const [first, second, last] = values(list(state, key));
        const button = control(page, first, 'down');
        const rect = await button.boundingBox();
        expect(rect.width).toBeGreaterThanOrEqual(44);
        expect(rect.height).toBeGreaterThanOrEqual(44);
        await button.tap();
        expect(await configIds(page)).toEqual([second, first, last]);
        await expect(button).toBeFocused();
        expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
      }
      await configPage(page, 'priorities');
      for (const colorScheme of ['light', 'dark']) {
        await page.emulateMedia({ colorScheme });
        await page.screenshot({ path: testInfo.outputPath('config-order-mobile-' + colorScheme + '.png'), fullPage: true });
      }
    });
  });

});

test.describe('discussion Last review date picker', () => {
  test('selecting, clearing, auto-review, sync and invalid draft correction preserve data', async ({ page }) => {
    const topics = [topic('a', { priority: 'P1', status: 'Under discussion', lastReview: '2026-01-15' })];
    const { remote, errors } = await boot(page, [], {
      state: { discussionTopics: topics },
      github: true,
      remote: { state: snapshot([], { discussionTopics: topics }) },
    });
    await page.locator('#topicsTab').click();
    await connect(page);
    const lastReview = topicRow(page, 'a').locator('[data-topic-field="lastReview"]');
    await expect(lastReview).toHaveAttribute('type', 'date');
    await expect(lastReview).toHaveValue('2026-01-15');

    await page.locator('#topicStatusFilter').selectOption('Under discussion');
    await lastReview.fill('2026-02-03');
    await expect(lastReview).toHaveValue('2026-02-03');
    expect((await saved(page)).discussionTopics[0].lastReview).toBe('2026-02-03');
    await lastReview.fill('');
    await expect(lastReview).toHaveValue('');
    expect((await saved(page)).discussionTopics[0].lastReview).toBe('');

    await topicRow(page, 'a').locator('[data-topic-field="status"]').selectOption('Pending feedback');
    const today = await page.evaluate(() => {
      const date = new Date();
      return [date.getFullYear(), String(date.getMonth() + 1).padStart(2, '0'), String(date.getDate()).padStart(2, '0')].join('-');
    });
    await expect(lastReview).toHaveValue(today);
    await expect(topicRow(page, 'a')).toBeVisible();
    await page.locator('#reapplyFiltersBtn').click();
    await expect(topicRow(page, 'a')).toHaveCount(0);
    await page.locator('#resetFiltersBtn').click();
    await expect(topicRow(page, 'a')).toBeVisible();

    await page.locator('#syncGithub').click();
    await expect.poll(() => remote.writes.length).toBe(1);
    expect(remote.state.discussionTopics[0].lastReview).toBe(today);
    expect(remote.state.discussionTopics[0].status).toBe('Pending feedback');

    await page.setViewportSize({ width: 390, height: 844 });
    await topicRow(page, 'a').locator('.mobile-card-toggle').click();
    await expect(lastReview).toHaveAttribute('type', 'date');
    await lastReview.fill('2026-04-12');
    await expect(lastReview).toHaveValue('2026-04-12');
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);

    const legacyDraft = '2026-02-31';
    const draftContext = await page.context().browser().newContext({ viewport: { width: 390, height: 844 } });
    const draftPage = await draftContext.newPage();
    const draftTopic = topic('draft', { lastReview: '2026-01-15' });
    const { errors: draftErrors, remote: draftRemote } = await boot(draftPage, [], {
      state: {
        discussionTopics: [draftTopic],
        topicDrafts: [{ topicId: 'draft', field: 'lastReview', value: legacyDraft }],
      },
      github: true,
      remote: { state: snapshot([], { discussionTopics: [draftTopic] }) },
    });
    await draftPage.locator('#topicsTab').click();
    const draftControl = topicRow(draftPage, 'draft').locator('[data-topic-field="lastReview"]');
    await expect(draftControl).toHaveAttribute('type', 'text');
    await expect(draftControl).toHaveValue(legacyDraft);
    await expect(draftControl).toHaveAttribute('aria-invalid', 'true');
    expect((await saved(draftPage)).topicDrafts).toEqual([
      { topicId: 'draft', field: 'lastReview', value: legacyDraft },
    ]);
    await draftPage.reload();
    await draftPage.locator('#topicsTab').click();
    const recovered = topicRow(draftPage, 'draft').locator('[data-topic-field="lastReview"]');
    await expect(recovered).toHaveValue(legacyDraft);
    await draftPage.locator('#managementTools').evaluate(element => { element.open = true; });
    await draftPage.locator('#githubPanel').evaluate(element => { element.open = true; });
    await draftPage.locator('#githubToken').fill('fixture-token-not-real');
    await draftPage.locator('#connectGithub').click();
    await expect(draftPage.locator('#githubStatusDetail')).toContainText('Fix invalid discussion fields');
    expect(draftRemote.writes).toHaveLength(0);
    await topicRow(draftPage, 'draft').locator('.mobile-card-toggle').click();
    await recovered.fill('2026-03-19');
    await expect(recovered).toHaveAttribute('type', 'date');
    await expect(recovered).toHaveValue('2026-03-19');
    expect((await saved(draftPage)).topicDrafts).toEqual([]);
    expect((await saved(draftPage)).discussionTopics[0].lastReview).toBe('2026-03-19');
    expect(draftRemote.reads).toBe(0);
    expect(draftRemote.writes).toHaveLength(0);
    expect(errors).toEqual([]);
    expect(draftErrors).toEqual([]);
    await draftContext.close();
  });
});

for (const version of [1, 2, 3]) {
  test('legacy snapshot ' + version + ' keeps priority/number order', async ({ page }, testInfo) => {
    const { errors } = await boot(page, [ticket(10), ticket(2), ticket(3, { priority: 'P1' }),
      ticket(1, { prefix: 'OTHER' })], { state: { version } });
    expect(await ids(page)).toEqual(['OTHER-1', 'TEST-3', 'TEST-2', 'TEST-10']);
    expect(errors).toEqual([]);
    if (version === 3) await page.screenshot({ path: testInfo.outputPath('desktop.png'), fullPage: true });
  });
}

test('keyboard reorder preserves hidden slots, other projects and browser recovery', async ({ page }) => {
  const { errors } = await boot(page, [ticket(1), ticket(2, { status: 'Completed' }),
    ticket(3), ticket(4, { prefix: 'OTHER' })]);
  await move(page, 'TEST-3', 'drag').focus();
  await page.keyboard.press('ArrowUp');
  expect(await ids(page)).toEqual(['OTHER-4', 'TEST-3', 'TEST-1']);
  await expect(move(page, 'TEST-3', 'drag')).toBeFocused();
  const state = await saved(page);
  expect(state.version).toBe(7);
  expect(state.tickets.map(t => [t.num, t.manualOrder])).toEqual([['1', 2], ['2', 1], ['3', 0], ['4', undefined]]);
  expect(state.tickets.every(t => t.lastReview === '')).toBe(true);
  await page.reload();
  await page.locator('#hideDoneBtn').click();
  expect(await ids(page)).toEqual(['OTHER-4', 'TEST-3', 'TEST-2', 'TEST-1']);
  await expect(move(page, 'TEST-3', 'up')).toBeDisabled();
  await expect(move(page, 'TEST-1', 'down')).toBeDisabled();
  expect(errors).toEqual([]);
});

test('native drag moves before and after rows but cannot cross projects', async ({ page }) => {
  await boot(page, [ticket(1), ticket(2), ticket(3), ticket(1, { prefix: 'OTHER' })]);
  await move(page, 'TEST-3', 'drag').dragTo(row(page, 'TEST-1'), { targetPosition: { x: 10, y: 4 } });
  expect(await ids(page)).toEqual(['OTHER-1', 'TEST-3', 'TEST-1', 'TEST-2']);
  const rect = await row(page, 'TEST-2').boundingBox();
  await move(page, 'TEST-3', 'drag').dragTo(row(page, 'TEST-2'),
    { targetPosition: { x: 10, y: rect.height - 4 } });
  expect(await ids(page)).toEqual(['OTHER-1', 'TEST-1', 'TEST-2', 'TEST-3']);
  const before = await saved(page);
  await move(page, 'TEST-3', 'drag').dragTo(row(page, 'OTHER-1'), { targetPosition: { x: 10, y: 4 } });
  expect(await saved(page)).toEqual(before);
  expect(await ids(page)).toEqual(['OTHER-1', 'TEST-1', 'TEST-2', 'TEST-3']);
  await expect(page.locator('.drop-before, .drop-after, .order-dragging')).toHaveCount(0);
});

test('explicit invalid cross-project drop is rejected and Escape cancels a drag', async ({ page }) => {
  await boot(page, [ticket(1), ticket(2), ticket(1, { prefix: 'OTHER' })]);
  const transfer = await page.evaluateHandle(() => new DataTransfer());
  await move(page, 'TEST-1', 'drag').dispatchEvent('dragstart', { dataTransfer: transfer });
  await row(page, 'OTHER-1').dispatchEvent('drop', { dataTransfer: transfer });
  await expect(page.locator('#toast')).toContainText('same Jira Project');
  expect((await saved(page)).version).toBe(3);
  await move(page, 'TEST-1', 'drag').dispatchEvent('dragstart', { dataTransfer: transfer });
  await page.keyboard.press('Escape');
  await row(page, 'TEST-2').dispatchEvent('drop', { dataTransfer: transfer });
  expect((await saved(page)).version).toBe(3);
  await expect(page.locator('.order-dragging')).toHaveCount(0);
});

test('search reorder uses visible slots and retains frozen filter membership', async ({ page }) => {
  await boot(page, [ticket(1, { desc: 'selected' }), ticket(2), ticket(3, { desc: 'selected' }), ticket(4)]);
  await page.locator('#search').fill('selected');
  await expect(page.locator('#tbody tr[data-ticket]')).toHaveCount(2);
  await row(page, 'TEST-1').locator('[data-field="desc"]').fill('changed');
  await row(page, 'TEST-1').locator('[data-field="desc"]').blur();
  await move(page, 'TEST-3', 'up').click();
  expect(await ids(page)).toEqual(['TEST-3', 'TEST-1']);
  await page.locator('#search').fill('');
  await expect(page.locator('#tbody tr[data-ticket]')).toHaveCount(4);
  expect(await ids(page)).toEqual(['TEST-3', 'TEST-2', 'TEST-1', 'TEST-4']);
});

test('manual order survives priority edits, additions, deletion and legacy imports', async ({ page }) => {
  await boot(page, [ticket(1), ticket(2), ticket(3)]);
  await move(page, 'TEST-3', 'up').click();
  await row(page, 'TEST-3').locator('[data-field="priority"]').selectOption('P99');
  await importTickets(page, { tickets: [ticket(4, { priority: 'P1' }), { prefix: 'TEST', num: '1', desc: 'Updated' }] });
  expect(await ids(page)).toEqual(['TEST-1', 'TEST-3', 'TEST-2', 'TEST-4']);
  await row(page, 'TEST-3').locator('[data-delete]').click();
  expect(await ids(page)).toEqual(['TEST-1', 'TEST-2', 'TEST-4']);
  expect((await saved(page)).tickets.find(t => t.num === '1').manualOrder).toBe(0);
});

test('first reorder follows rendered rows after a priority edit under frozen filters', async ({ page }) => {
  await boot(page, [ticket(1), ticket(2), ticket(3)]);
  await row(page, 'TEST-3').locator('[data-field="priority"]').selectOption('P1');
  expect(await ids(page)).toEqual(['TEST-1', 'TEST-2', 'TEST-3']);
  await move(page, 'TEST-3', 'up').click();
  expect(await ids(page)).toEqual(['TEST-1', 'TEST-3', 'TEST-2']);
  expect((await saved(page)).tickets.map(t => t.manualOrder)).toEqual([0, 2, 1]);
});

test('new and converted tickets append after manually ordered tickets', async ({ page }) => {
  await boot(page, [ticket(1), ticket(2)], { state: { discussionTopics: [{
    id: 'fixture-topic', title: 'Fixture discussion', project: 'TEST', priority: 'P1',
    status: 'Ready for Jira', actionOwner: '', lastReview: '', edd: '', remarks: '',
  }] } });
  await move(page, 'TEST-2', 'up').click();
  await page.locator('#addTicketBtn').click();
  await page.locator('#newTicketId').fill('TEST-3');
  await page.locator('#newDesc').fill('New fixture');
  await page.locator('#newPriority').selectOption('P1');
  await page.locator('#confirmAdd').click();
  expect(await ids(page)).toEqual(['TEST-2', 'TEST-1', 'TEST-3']);
  await page.locator('#topicsTab').click();
  await page.getByLabel('Actions for Fixture discussion', { exact: true }).click();
  await page.getByRole('button', { name: 'Convert to Jira', exact: true }).click();
  await page.locator('#convertId').fill('TEST-4');
  await page.locator('#confirmConvert').click();
  await page.locator('#ticketsTab').click();
  expect(await ids(page)).toEqual(['TEST-2', 'TEST-1', 'TEST-3', 'TEST-4']);
});

test('reset restores and persists hide done across counts and filtered exports', async ({ page }) => {
  const { errors } = await boot(page, [
    ticket(1), ticket(2, { status: 'Completed' }),
    ticket(3, { status: 'KIV' }), ticket(4, { status: 'Cancelled' }),
  ]);
  await page.locator('#hideDoneBtn').click();
  expect(await ids(page)).toEqual(['TEST-1', 'TEST-2', 'TEST-3', 'TEST-4']);
  await page.locator('#search').fill('TEST-2');
  await page.locator('#resetFiltersBtn').click();
  const button = page.locator('#hideDoneBtn');
  for (const reload of [false, true]) {
    if (reload) await page.reload();
    await expect(button).toHaveText('Show done');
    await expect(button).toHaveAttribute('aria-pressed', 'true');
    await expect(button).toHaveClass(/btn-primary/);
    await expect(page.locator('#search')).toHaveValue('');
    expect(await ids(page)).toEqual(['TEST-1']);
    await expect(page.locator('#filteredCount')).toHaveText('1');
    await expect(page.locator('#filteredTotalCount')).toHaveText('4');
    expect((await page.evaluate(key => JSON.parse(localStorage.getItem(key)), viewKey)).filters.hideDone).toBe(true);
    await page.evaluate(() => {
      window.fixtureClipboard = '';
      Object.defineProperty(navigator, 'clipboard', { configurable: true, value: {
        writeText: async text => { window.fixtureClipboard = text; },
      } });
    });
    await page.locator('#managementTools').evaluate(element => { element.open = true; });
    await page.locator('#copyFilteredIdsBtn').click();
    expect(await page.evaluate(() => window.fixtureClipboard)).toBe('TEST-1');
    await page.locator('#exportFilteredBtn').click();
    const markdown = await page.evaluate(() => window.fixtureClipboard);
    expect(markdown).toContain('Filtered count:** 1 of 4 tickets');
    expect(markdown).toContain('TEST-1');
    for (const id of ['TEST-2', 'TEST-3', 'TEST-4']) expect(markdown).not.toContain(id);
  }
  expect(errors).toEqual([]);
});

test('markdown and copied filtered IDs match the shared display order', async ({ page }) => {
  await boot(page, [ticket(1), ticket(2), ticket(3)]);
  await page.evaluate(() => {
    window.fixtureClipboard = '';
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: {
      writeText: async text => { window.fixtureClipboard = text; },
    } });
  });
  await move(page, 'TEST-3', 'up').click();
  await page.locator('#managementTools').evaluate(element => { element.open = true; });
  await page.locator('#exportBtn').click();
  const markdown = await page.evaluate(() => window.fixtureClipboard);
  expect(markdown.indexOf('TEST-1')).toBeLessThan(markdown.indexOf('TEST-3'));
  expect(markdown.indexOf('TEST-3')).toBeLessThan(markdown.indexOf('TEST-2'));
  await page.locator('#copyFilteredIdsBtn').click();
  expect(await page.evaluate(() => window.fixtureClipboard)).toBe('TEST-1\nTEST-3\nTEST-2');
});

test('JSON order round-trips and malformed order is rejected without partial import', async ({ page }) => {
  await boot(page, []);
  await importTickets(page, { version: 6, tickets: [ticket(1, { manualOrder: 1 }), ticket(2, { manualOrder: 0 })] });
  expect(await ids(page)).toEqual(['TEST-2', 'TEST-1']);
  await page.locator('#managementTools').evaluate(element => { element.open = true; });
  const downloadPromise = page.waitForEvent('download');
  await page.locator('#exportJsonBtn').click();
  const download = await downloadPromise;
  const data = JSON.parse(fs.readFileSync(await download.path(), 'utf8'));
  expect(data.version).toBe(9);
  expect(data.tickets.map(t => t.manualOrder)).toEqual([1, 0]);
  for (const invalid of [-1, 1.5, '0', null, Number.MAX_SAFE_INTEGER + 1]) {
    await importTickets(page, { tickets: [ticket(3), ticket(4, { manualOrder: invalid })] });
    await expect(page.locator('#toast')).toContainText('Manual order must be');
    expect((await saved(page)).tickets).toHaveLength(2);
    await page.locator('#cancelImport').click();
  }
  await importTickets(page, data);
  expect(await ids(page)).toEqual(['TEST-2', 'TEST-1']);
});

test('GitHub sync sends shared order and another device loads it', async ({ page, browser }) => {
  const time = new Date('2026-06-01T12:00:00Z');
  await page.clock.install({ time });
  await page.clock.pauseAt(time);
  const fixtures = [ticket(1), ticket(2), ticket(3)];
  const { remote, errors } = await boot(page, fixtures, { github: true });
  await connect(page);
  await move(page, 'TEST-3', 'up').click();
  await expect(page.locator('#githubSyncState')).toHaveText('Unsynced');
  await page.clock.runFor(45000);
  await expect.poll(() => remote.writes.length).toBe(1);
  await expect(page.locator('#githubSyncState')).toHaveText('Synced');
  expect(remote.writes[0].sha).toBe('fixture-sha');
  expect(remote.state.version).toBe(7);
  expect(remote.state.tickets.map(t => t.manualOrder)).toEqual([0, 2, 1]);
  const secondDevice = await browser.newContext();
  try {
    const second = await secondDevice.newPage();
    await boot(second, fixtures, { github: true, remote: { state: remote.state, sha: remote.sha } });
    await connect(second);
    expect(await ids(second)).toEqual(['TEST-1', 'TEST-3', 'TEST-2']);
  } finally {
    await secondDevice.close();
  }
  expect(errors).toEqual([]);
});

test('remote conflicts never write and preserve the local reordered recovery copy', async ({ page }) => {
  const { remote } = await boot(page, [ticket(1), ticket(2)], { github: true });
  await connect(page);
  await move(page, 'TEST-2', 'up').click();
  remote.state.tickets[0].remarks = 'Independent remote edit';
  remote.sha = 'changed-on-another-device';
  await page.locator('#syncGithub').click();
  await expect(page.locator('#githubStatusDetail')).toContainText('Nothing was overwritten');
  expect(remote.writes).toHaveLength(0);
  expect((await saved(page)).tickets.map(t => t.manualOrder)).toEqual([1, 0]);
  remote.state = snapshot([ticket(1, { manualOrder: 0 }), ticket(2, { manualOrder: 1 })], { version: 4 });
  await page.locator('#loadGithubUpdates').click();
  await expect(page.locator('#githubSyncState')).toHaveText('Synced');
  expect(await ids(page)).toEqual(['TEST-1', 'TEST-2']);
  const backup = await page.evaluate(() => {
    const key = Object.keys(localStorage).find(key => key.includes('_conflict_backup_'));
    return JSON.parse(localStorage.getItem(key));
  });
  expect(backup.tickets.map(t => t.manualOrder)).toEqual([1, 0]);
});

test('failed sync shows error, pauses automatic writes and retries without losing order', async ({ page }) => {
  const { remote } = await boot(page, [ticket(1), ticket(2)], { github: true, remote: { failWrite: true } });
  await connect(page);
  await move(page, 'TEST-2', 'up').click();
  await page.locator('#syncGithub').click();
  await expect(page.locator('#githubStatusDetail')).toContainText('Sync failed; automatic sync paused');
  expect((await saved(page)).tickets.map(t => t.manualOrder)).toEqual([1, 0]);
  remote.failWrite = false;
  await checkGithub(page);
  await page.locator('#syncGithub').click();
  await expect(page.locator('#githubSyncState')).toHaveText('Synced');
  expect(remote.state.tickets.map(t => t.manualOrder)).toEqual([1, 0]);
});

test('reset from GitHub retains shared order in recovery', async ({ page }) => {
  const { remote } = await boot(page, [ticket(1), ticket(2)], { github: true });
  await connect(page);
  remote.state = snapshot([ticket(1, { manualOrder: 1 }), ticket(2, { manualOrder: 0 })], { version: 4 });
  remote.sha = 'updated-order';
  await githubOptions(page);
  await page.locator('#resetBrowserData').click();
  await expect(page.locator('#githubSyncState')).toHaveText('Synced');
  expect(await ids(page)).toEqual(['TEST-2', 'TEST-1']);
  expect((await saved(page)).version).toBe(7);
  await page.reload();
  expect(await ids(page)).toEqual(['TEST-2', 'TEST-1']);
  expect(remote.writes).toHaveLength(0);
});

test('malformed remote order cannot replace valid local tickets', async ({ page }) => {
  await boot(page, [ticket(1)], { github: true,
    remote: { state: snapshot([ticket(2, { manualOrder: -1 })], { version: 4 }) } });
  await page.locator('#managementTools').evaluate(element => { element.open = true; });
  await page.locator('#githubPanel').evaluate(element => { element.open = true; });
  await page.locator('#githubToken').fill('fixture-token-not-real');
  await page.locator('#connectGithub').click();
  await expect(page.locator('#githubStatusDetail')).toContainText('Could not connect: Invalid saved tracker state');
  expect(await ids(page)).toEqual(['TEST-1']);
});

test.describe('discussion canvas', () => {
  const card = (page, id) => page.locator('.canvas-card[data-topic="' + id + '"]');
  const handle = (page, id) => card(page, id);
  const arrowHit = (page, from, to) => page.locator('.canvas-arrow[data-from="' + from + '"][data-to="' + to + '"] .canvas-arrow-hit');
  async function arrowPoint(hit) {
    await hit.scrollIntoViewIfNeeded();
    return hit.evaluate(path => {
      const point = path.getPointAtLength(50);
      const screen = new DOMPoint(point.x, point.y).matrixTransform(path.getScreenCTM());
      return { x: screen.x, y: screen.y };
    });
  }
  const position = async (page, id) => (await saved(page)).discussionCanvas.positions.find(p => p.topicId === id);
  const emptyCanvas = () => ({ positions: [], groups: [], arrows: [] });
  const layout = () => ({
    positions: [{ topicId: 'a', x: 40, y: 80, groupId: 'g' }, { topicId: 'b', x: 356, y: 80, groupId: 'g' },
      { topicId: 'c', x: 740, y: 80 }],
    groups: [{ id: 'g', title: 'Planning', x: 24, y: 24, width: 648, height: 360 }],
    arrows: [{ from: 'a', to: 'c' }],
  });
  async function canvas(page) {
    await page.locator('#topicsTab').click();
    await page.locator('#topicCanvasView').click();
  }
  async function actions(page, id) {
    await card(page, id).locator('.topic-actions').evaluate(menu => { menu.open = true; });
    return card(page, id).locator('.topic-actions');
  }
  async function keyMove(page, target, key, finish = 'Enter') {
    await target.focus();
    await page.keyboard.press('Space');
    await page.keyboard.press(key);
    await page.keyboard.press(finish);
  }
  async function connectCards(page, from, to) {
    await card(page, from).locator('[data-side="right"]').focus();
    await page.keyboard.press('Enter');
    await card(page, to).focus();
    await page.keyboard.press('Enter');
  }
  async function exportBackup(page) {
    await page.locator('#managementTools').evaluate(element => { element.open = true; });
    const download = page.waitForEvent('download');
    await page.locator('#exportJsonBtn').click();
    return JSON.parse(fs.readFileSync(await (await download).path(), 'utf8'));
  }

  for (const width of [1400, 390]) for (const scheme of ['light', 'dark']) {
    test(`readable compact canvas ${width} ${scheme}`, async ({ page }, testInfo) => {
      await page.setViewportSize({ width, height: 900 });
      await page.emulateMedia({ colorScheme: scheme });
      const time = new Date('2026-06-01T12:00:00Z');
      await page.clock.install({ time }); await page.clock.pauseAt(time);
      const topics = [
        topic('a', { title: 'Review payout', color: 'orange' }),
        topic('b', { title: 'Budget planning / 預算安排與跨部門審批流程'.repeat(4), color: 'cyan',
          remarks: 'Confirm review dates / 確認審批日期\nFollow up with the team.\nAdditional details remain in the editor.', priority: 'P1' }),
        topic('c', { title: 'Release checklist', color: 'lime', remarks: 'Review the agreed scope.' }),
      ];
      const fixture = layout();
      fixture.arrows = [{ from: 'a', to: 'b' }, { from: 'b', to: 'c' }];
      fixture.positions[2] = { topicId: 'c', x: 356, y: 480 };
      const state = snapshot([], { discussionTopics: topics, discussionCanvas: fixture });
      const { remote, errors } = await boot(page, [], { github: true, state, remote: { state } });
      await connect(page); await canvas(page);
      const before = await saved(page);
      const measurements = [];
      for (const zoom of [1, .65]) {
        if (zoom !== 1) await page.locator('#canvasViewport').dispatchEvent('wheel', { ctrlKey: true, deltaY: -Math.log(zoom) / .002 });
        await expect(page.locator('#canvasZoomReset')).toHaveText(Math.round(zoom * 100) + '%');
        for (const expanded of [false, true]) {
          if (expanded) await page.locator('#canvasExpand').click();
          await card(page, 'a').scrollIntoViewIfNeeded();
          measurements.push(await page.locator('.canvas-card').evaluateAll(cards => cards.map(card => {
            const title = card.querySelector('h3'), meta = card.querySelector('.canvas-meta');
            const remarks = card.querySelector('.canvas-remarks'), footer = card.querySelector('.canvas-card-footer');
            const content = remarks && remarks.textContent ? remarks : meta;
            return { height: card.offsetHeight, title: parseFloat(getComputedStyle(title).fontSize),
              meta: parseFloat(getComputedStyle(meta).fontSize), remarks: remarks ? parseFloat(getComputedStyle(remarks).fontSize) : null,
              gap: footer.offsetTop - content.offsetTop - content.offsetHeight,
              bottom: footer.offsetTop + footer.offsetHeight,
              target: card.querySelector('.canvas-edit').offsetHeight };
          })));
          if (expanded) {
            await page.screenshot({ path: testInfo.outputPath(`density-${width}-${scheme}-${zoom}.png`) });
            await page.locator('#canvasExpand').click();
          }
        }
      }
      for (const cards of measurements) {
        expect(cards[0].height).toBeLessThanOrEqual(150);
        for (const item of cards) {
          expect(item.height).toBeLessThanOrEqual(220);
          expect(item.title).toBeGreaterThanOrEqual(22);
          expect(item.meta).toBeGreaterThanOrEqual(17);
          if (item.remarks) expect(item.remarks).toBeGreaterThanOrEqual(18);
          expect(item.gap).toBeLessThanOrEqual(8);
          expect(item.bottom).toBeLessThan(item.height);
          expect(item.target).toBeGreaterThanOrEqual(width === 390 ? 44 : 32);
        }
      }
      const endpoints = await page.locator('.canvas-arrow-line').evaluateAll(paths => paths.map(path => {
        const group = path.parentElement;
        const a = document.querySelector(`[data-topic="${group.dataset.from}"].canvas-card`).getBoundingClientRect();
        const b = document.querySelector(`[data-topic="${group.dataset.to}"].canvas-card`).getBoundingClientRect();
        const point = length => {
          const p = path.getPointAtLength(length), screen = new DOMPoint(p.x, p.y).matrixTransform(path.getScreenCTM());
          return { x: screen.x, y: screen.y };
        };
        return { start: point(0), end: point(path.getTotalLength()),
          a: { x: a.x, y: a.y, right: a.right, bottom: a.bottom, width: a.width, height: a.height },
          b: { x: b.x, y: b.y, right: b.right, bottom: b.bottom, width: b.width, height: b.height },
          hit: group.querySelector('.canvas-arrow-hit').getAttribute('d') === path.getAttribute('d') };
      }));
      expect(endpoints[0].start.y).toBeCloseTo(endpoints[0].a.bottom, 0);
      expect(endpoints[0].end.y).toBeCloseTo(endpoints[0].b.bottom, 0);
      expect(endpoints[1].start.y).toBeCloseTo(endpoints[1].a.y + endpoints[1].a.height / 2, 0);
      expect(endpoints[1].end.y).toBeCloseTo(endpoints[1].b.y + endpoints[1].b.height / 2, 0);
      expect(endpoints.every(item => item.hit)).toBe(true);
      expect(await saved(page)).toEqual(before);
      await page.clock.runFor(45000);
      expect(remote.writes).toHaveLength(0);
      await page.reload(); await page.locator('#topicsTab').click();
      expect((await saved(page)).discussionCanvas).toEqual(fixture);
      await expect(page.locator('#canvasZoomReset')).toHaveText('65%');
      await card(page, 'b').getByRole('button', { name: 'Edit', exact: true }).click();
      await expect(page.locator('#topicTitle')).toHaveValue(topics[1].title);
      expect(errors).toEqual([]);
    });
  }

  test('compact card ports, blank space and group drops use visible geometry while keeping shared bounds', async ({ page }) => {
    const fixture = layout();
    await boot(page, [], { state: { discussionTopics: [topic('a'), topic('b'), topic('c')], discussionCanvas: fixture } });
    await canvas(page); await page.locator('#canvasExpand').click();
    await page.locator('#canvasViewport').dispatchEvent('wheel', { ctrlKey: true, deltaY: -Math.log(.65) / .002 });
    const before = await saved(page);
    await card(page, 'a').focus();
    const port = await card(page, 'a').locator('[data-side="bottom"]').boundingBox();
    await page.mouse.move(port.x + port.width / 2, port.y + port.height / 2);
    await page.mouse.down();
    await page.mouse.move(port.x + port.width / 2 + 40, port.y + port.height / 2 + 30, { steps: 4 });
    const preview = await page.locator('#canvasArrowPreview').evaluate(path => {
      const start = path.getPointAtLength(0);
      const screen = new DOMPoint(start.x, start.y).matrixTransform(path.getScreenCTM());
      return { x: screen.x, y: screen.y };
    });
    expect(preview.y).toBeCloseTo(port.y + port.height / 2, 0);
    expect(preview.x).toBeCloseTo(port.x + port.width / 2, 0);
    await page.keyboard.press('Escape'); await page.mouse.up();
    expect(await saved(page)).toEqual(before);
    const box = await card(page, 'a').boundingBox();
    await page.mouse.move(box.x + box.width - 25, box.y + box.height + 25);
    await page.mouse.down();
    await expect(page.locator('#canvasViewport')).toHaveClass(/canvas-panning/);
    await page.mouse.up();
    await card(page, 'c').locator('h3').click();
    await handle(page, 'c').focus(); await page.keyboard.press('Space');
    for (let i = 0; i < 5; i++) await page.keyboard.press('Shift+ArrowLeft');
    for (let i = 0; i < 4; i++) await page.keyboard.press('ArrowUp');
    await page.keyboard.press('Enter');
    expect(await position(page, 'c')).toEqual({ topicId: 'c', x: 240, y: 0 });
    await keyMove(page, handle(page, 'c'), 'ArrowDown');
    expect(await position(page, 'c')).toEqual({ topicId: 'c', x: 240, y: 72, groupId: 'g' });
    expect((await saved(page)).discussionCanvas.groups).toEqual(fixture.groups);
    expect(await position(page, 'a')).toEqual(fixture.positions[0]);
    await page.locator('#canvasExpand').click();
    const data = await exportBackup(page);
    expect(data.discussionCanvas.positions.find(p => p.topicId === 'c').y + 256)
      .toBeLessThanOrEqual(fixture.groups[0].y + fixture.groups[0].height);
  });

  const looseCanvas = () => ({
    positions: [{ topicId: 'a', x: 24, y: 24 }, { topicId: 'b', x: 724, y: 110 },
      { topicId: 'c', x: 120, y: 560 }, { topicId: 'd', x: 740, y: 650 }],
    groups: [], arrows: [{ from: 'a', to: 'c' }, { from: 'b', to: 'd' }]
  });
  const spacingTopics = () => [
    topic('a', { title: 'Review scope', color: 'cyan' }),
    topic('b', { title: 'Budget planning / 預算安排與跨部門審批流程', remarks: 'Confirm review dates.\n確認審批日期', color: 'orange' }),
    topic('c', { title: 'Release checklist', remarks: 'Use the agreed scope.', color: 'lime' }),
    topic('d', { title: 'Next steps', color: 'magenta' })
  ];
  test('Auto-layout aligns staggered cards in rows and columns and persists once through sync and reload', async ({ page, browser }) => {
    const time = new Date('2026-06-01T12:00:00Z');
    await page.clock.install({ time }); await page.clock.pauseAt(time);
    const state = snapshot([], { discussionTopics: spacingTopics(), discussionCanvas: looseCanvas() });
    const { remote, errors } = await boot(page, [], { github: true, state, remote: { state } });
    await connect(page); await canvas(page);
    const before = await saved(page);
    const heights = await page.locator('.canvas-card').evaluateAll(cards => Object.fromEntries(cards.map(card => [card.dataset.topic, card.offsetHeight])));
    const path = await arrowHit(page, 'a', 'c').getAttribute('d');
    await page.getByRole('button', { name: 'Auto-layout', exact: true }).focus();
    await page.keyboard.press('Enter');
    const result = (await saved(page)).discussionCanvas;
    expect(result.positions[0]).toEqual(looseCanvas().positions[0]);
    expect(result.positions[1]).toEqual({ topicId: 'b', x: 348, y: 24 });
    expect(result.positions[2]).toEqual({ topicId: 'c', x: 24, y: 24 + Math.max(heights.a, heights.b) + 24 });
    expect(result.positions[3].x).toBe(result.positions[1].x);
    expect(result.positions[3].y).toBe(result.positions[2].y);
    expect(await arrowHit(page, 'a', 'c').getAttribute('d')).not.toBe(path);
    expect(result.arrows).toEqual(looseCanvas().arrows);
    expect((await saved(page)).discussionTopics).toEqual(before.discussionTopics);
    const arranged = await saved(page);
    await page.getByRole('button', { name: 'Auto-layout', exact: true }).click();
    expect(await saved(page)).toEqual(arranged);
    await page.clock.runFor(45000);
    await expect(page.locator('#githubSyncState')).toHaveText('Synced');
    expect(remote.writes).toHaveLength(1);
    expect(remote.state.discussionCanvas).toEqual(result);
    await page.getByRole('button', { name: 'Auto-layout', exact: true }).click();
    await page.clock.runFor(45000);
    expect(remote.writes).toHaveLength(1);
    const backup = await exportBackup(page);
    const context = await browser.newContext();
    try {
      const fresh = await context.newPage();
      await boot(fresh, [], { github: true, remote: { state: remote.state } }); await connect(fresh); await canvas(fresh);
      expect((await saved(fresh)).discussionCanvas).toEqual(result);
      await importTickets(fresh, backup);
      expect((await saved(fresh)).discussionCanvas).toEqual(result);
    } finally { await context.close(); }
    await page.reload(); await page.locator('#topicsTab').click();
    expect((await saved(page)).discussionCanvas).toEqual(result);
    expect(errors).toEqual([]);
  });

  test('Auto-layout selection takes priority and leaves unselected cards and their reserved footprints intact', async ({ page }) => {
    const fixture = looseCanvas();
    fixture.positions.push({ topicId: 'block', x: 24, y: 210 });
    await boot(page, [], { state: { discussionTopics: [...spacingTopics(), topic('block')], discussionCanvas: fixture } });
    await canvas(page);
    for (const id of ['a', 'c']) await card(page, id).getByRole('checkbox').check();
    await page.getByRole('button', { name: 'Auto-layout', exact: true }).click();
    expect(await position(page, 'c')).toEqual({ topicId: 'c', x: 24, y: 490 });
    for (const id of ['a', 'b', 'd', 'block']) expect(await position(page, id)).toEqual(fixture.positions.find(p => p.topicId === id));
    await expect(card(page, 'c').getByRole('checkbox')).toBeChecked();
    const arranged = await saved(page);
    await page.getByRole('button', { name: 'Auto-layout', exact: true }).click();
    expect(await saved(page)).toEqual(arranged);
    await card(page, 'a').getByRole('checkbox').uncheck();
    await page.getByRole('button', { name: 'Auto-layout', exact: true }).click();
    expect(await saved(page)).toEqual(arranged);
  });

  test('Auto-layout produces identical shared coordinates across viewport, zoom and expanded modes', async ({ browser }) => {
    let baseline;
    for (const [width, zoom, expanded] of [[1400, 1, false], [390, .65, true], [1400, 1.5, true]]) {
      const context = await browser.newContext({ viewport: { width, height: 900 } });
      try {
        const page = await context.newPage();
        await boot(page, [], { state: { discussionTopics: spacingTopics(), discussionCanvas: looseCanvas() } });
        await canvas(page);
        if (expanded) await page.locator('#canvasExpand').click();
        await page.locator('#canvasViewport').dispatchEvent('wheel', { ctrlKey: true, deltaY: -Math.log(zoom) / .002 });
        await page.getByRole('button', { name: 'Auto-layout', exact: true }).click();
        const result = (await saved(page)).discussionCanvas;
        if (baseline) expect(result).toEqual(baseline);
        else baseline = result;
        await expect(page.locator('#canvasZoomReset')).toHaveText(Math.round(zoom * 100) + '%');
      } finally { await context.close(); }
    }
  });

  test('Auto-layout respects groups, filters, collapsed frames and hidden card reservations', async ({ page }) => {
    const fixture = {
      positions: [{ topicId: 'a', x: 40, y: 80, groupId: 'g' }, { topicId: 'b', x: 40, y: 700, groupId: 'g' },
        { topicId: 'hidden', x: 40, y: 300, groupId: 'g' }, { topicId: 'c', x: 1416, y: 80, groupId: 'k' },
        { topicId: 'd', x: 1416, y: 800, groupId: 'k' }, { topicId: 'e', x: 2600, y: 80 }, { topicId: 'f', x: 2600, y: 800 }],
      groups: [{ id: 'g', title: 'Planning', x: 24, y: 24, width: 1000, height: 1200 },
        { id: 'k', title: 'Folded', x: 1400, y: 24, width: 1000, height: 1200 },
        { id: 'empty', title: 'Reserved', x: 2500, y: 300, width: 600, height: 320 }],
      arrows: [{ from: 'a', to: 'b' }]
    };
    await boot(page, [], { state: { discussionTopics: ['a', 'b', 'c', 'd', 'e', 'f'].map(id => topic(id, { title: 'Keep ' + id })).concat(topic('hidden')), discussionCanvas: fixture } });
    await canvas(page);
    await card(page, 'c').getByRole('checkbox').check();
    await page.locator('.canvas-group[data-group="k"] .canvas-group-toggle').click();
    await expect(page.locator('.canvas-select input:checked')).toHaveCount(0);
    await page.locator('#topicSearch').fill('Keep');
    const path = await arrowHit(page, 'a', 'b').getAttribute('d');
    await page.getByRole('button', { name: 'Auto-layout', exact: true }).click();
    expect(await position(page, 'b')).toEqual({ topicId: 'b', x: 40, y: 580, groupId: 'g' });
    expect(await position(page, 'f')).toEqual({ topicId: 'f', x: 2600, y: 644 });
    for (const id of ['a', 'hidden', 'c', 'd', 'e']) expect(await position(page, id)).toEqual(fixture.positions.find(p => p.topicId === id));
    expect((await saved(page)).discussionCanvas.groups).toEqual(fixture.groups);
    expect(await arrowHit(page, 'a', 'b').getAttribute('d')).not.toBe(path);
    const result = await saved(page);
    await page.getByRole('button', { name: 'Auto-layout', exact: true }).click();
    expect(await saved(page)).toEqual(result);
    await page.locator('#topicSearch').fill('');
    await page.locator('.canvas-group[data-group="k"] .canvas-group-toggle').click();
    expect(await position(page, 'd')).toEqual(fixture.positions[4]);
  });

  test('Auto-layout closes legacy short-card gaps and preserves bottom-edge shared bounds', async ({ page }) => {
    const fixture = { positions: [
      { topicId: 'a', x: 7700, y: 7144 }, { topicId: 'b', x: 7700, y: 7424 }, { topicId: 'c', x: 7700, y: 7744 }
    ], groups: [], arrows: [{ from: 'a', to: 'b' }] };
    await boot(page, [], { state: { discussionTopics: [topic('a'), topic('b'), topic('c')], discussionCanvas: fixture } });
    await canvas(page);
    const height = await card(page, 'a').evaluate(card => card.offsetHeight);
    await page.getByRole('button', { name: 'Auto-layout', exact: true }).click();
    const result = (await saved(page)).discussionCanvas;
    expect(result.positions).toEqual(fixture.positions.map((position, index) => ({ ...position, y: 7144 + index * (height + 24) })));
    expect(height + 24).toBeLessThan(256);
    expect(result.positions.every(p => p.x + 300 <= 8000 && p.y + 256 <= 8000)).toBe(true);
    const before = await saved(page);
    await page.getByRole('button', { name: 'Auto-layout', exact: true }).click();
    expect(await saved(page)).toEqual(before);
    await page.reload(); await page.locator('#topicsTab').click();
    expect((await saved(page)).discussionCanvas).toEqual(result);
  });

  test('Auto-layout moves whole aligned rows around full collapsed frames, using visual order rather than list or arrow order', async ({ page }) => {
    const fixture = looseCanvas();
    fixture.positions.reverse();
    fixture.groups.push({ id: 'reserved', title: 'Reserved area', x: 348, y: 24, width: 340, height: 320 });
    fixture.arrows = [{ from: 'd', to: 'a' }];
    await boot(page, [], { state: { discussionTopics: spacingTopics().reverse(), discussionCanvas: fixture } });
    await canvas(page);
    await page.locator('.canvas-group[data-group="reserved"] .canvas-group-toggle').click();
    const before = await saved(page);
    const heights = await page.locator('.canvas-card').evaluateAll(cards => Object.fromEntries(cards.map(card => [card.dataset.topic, card.offsetHeight])));
    await page.getByRole('button', { name: 'Auto-layout', exact: true }).click();
    const result = (await saved(page)).discussionCanvas;
    expect(await position(page, 'a')).toEqual({ topicId: 'a', x: 24, y: 368 });
    expect(await position(page, 'b')).toEqual({ topicId: 'b', x: 348, y: 368 });
    expect(await position(page, 'c')).toEqual({ topicId: 'c', x: 24, y: 368 + Math.max(heights.a, heights.b) + 24 });
    expect((await position(page, 'd')).y).toBe((await position(page, 'c')).y);
    expect(result.positions.map(p => p.topicId)).toEqual(fixture.positions.map(p => p.topicId));
    expect(result.groups).toEqual(fixture.groups);
    expect(result.arrows).toEqual(fixture.arrows);
    expect((await saved(page)).discussionTopics).toEqual(before.discussionTopics);
    const arranged = await saved(page);
    await page.getByRole('button', { name: 'Auto-layout', exact: true }).click();
    expect(await saved(page)).toEqual(arranged);
  });

  test('Auto-layout moves rows back inside the canvas near the bottom edge instead of refusing', async ({ page }) => {
    const fixture = { positions: [{ topicId: 'a', x: 7700, y: 7600 }, { topicId: 'b', x: 7700, y: 7744 }],
      groups: [], arrows: [] };
    await boot(page, [], { state: { discussionTopics: [topic('a'), topic('b')], discussionCanvas: fixture } });
    await canvas(page);
    const height = await card(page, 'a').evaluate(card => card.offsetHeight);
    await page.getByRole('button', { name: 'Auto-layout', exact: true }).click();
    expect(await position(page, 'a')).toEqual({ topicId: 'a', x: 7700, y: 7744 - height - 24 });
    expect(await position(page, 'b')).toEqual({ topicId: 'b', x: 7700, y: 7744 });
    const result = await saved(page);
    await page.getByRole('button', { name: 'Auto-layout', exact: true }).click();
    expect(await saved(page)).toEqual(result);
    await expect(page.locator('#toast.show')).toHaveCount(0);
  });

  test('Auto-layout expands a short narrow frame automatically and syncs the complete layout once', async ({ page, browser }) => {
    const time = new Date('2026-06-01T12:00:00Z');
    await page.clock.install({ time }); await page.clock.pauseAt(time);
    const fixture = { positions: [
      { topicId: 'a', x: 24, y: 24 }, { topicId: 'b', x: 740, y: 40 },
      { topicId: 'c', x: 1024, y: 72, groupId: 'tight' }, { topicId: 'd', x: 1040, y: 88, groupId: 'tight' }
    ], groups: [{ id: 'tight', title: 'Too small', x: 1000, y: 24, width: 340, height: 320 }], arrows: [] };
    const state = snapshot([], { discussionTopics: ['a', 'b', 'c', 'd'].map(id => topic(id)), discussionCanvas: fixture });
    const { remote } = await boot(page, [], { github: true, state, remote: { state } });
    await connect(page); await canvas(page);
    const before = await saved(page);
    await page.getByRole('button', { name: 'Auto-layout', exact: true }).click();
    const result = await saved(page);
    const group = result.discussionCanvas.groups[0];
    expect(group).toMatchObject({ ...fixture.groups[0], height: expect.any(Number) });
    expect(group.height).toBeGreaterThan(fixture.groups[0].height);
    expect((await position(page, 'd')).x).toBe((await position(page, 'c')).x);
    expect((await position(page, 'd')).y + 256).toBeLessThanOrEqual(group.y + group.height);
    expect(result.discussionTopics).toEqual(before.discussionTopics);
    await expect(page.locator('#toast.show')).toHaveCount(0);
    await page.getByRole('button', { name: 'Auto-layout', exact: true }).click();
    expect(await saved(page)).toEqual(result);
    await page.clock.runFor(45000);
    await expect(page.locator('#githubSyncState')).toHaveText('Synced');
    expect(remote.writes).toHaveLength(1);
    expect(remote.state.discussionCanvas).toEqual(result.discussionCanvas);
    const backup = await exportBackup(page);
    const context = await browser.newContext();
    try {
      const fresh = await context.newPage();
      await boot(fresh, [], { github: true, remote: { state: remote.state } });
      await connect(fresh); await canvas(fresh);
      expect((await saved(fresh)).discussionCanvas).toEqual(result.discussionCanvas);
      await importTickets(fresh, backup);
      expect((await saved(fresh)).discussionCanvas).toEqual(result.discussionCanvas);
    } finally { await context.close(); }
    await page.reload(); await page.locator('#topicsTab').click();
    expect((await saved(page)).discussionCanvas).toEqual(result.discussionCanvas);
    await page.locator('#topicSearch').fill('not present');
    await page.getByRole('button', { name: 'Auto-layout', exact: true }).click();
    await expect(page.locator('#canvasAnnouncement')).toContainText('No layout changes needed');
    await page.clock.runFor(45000);
    expect(remote.writes).toHaveLength(1);
  });

  test('Auto-layout relocates an obstructed group with fixed hidden and unselected members, without moving unrelated items', async ({ page }) => {
    const fixture = {
      positions: [
        { topicId: 'a', x: 520, y: 360, groupId: 'g' }, { topicId: 'b', x: 530, y: 380, groupId: 'g' },
        { topicId: 'hidden', x: 516, y: 348, groupId: 'g' }, { topicId: 'fixed', x: 840, y: 348, groupId: 'g' },
        { topicId: 'outside', x: 2800, y: 300 }
      ],
      groups: [{ id: 'g', title: 'Planning', x: 500, y: 300, width: 680, height: 360, color: 'cyan' },
        { id: 'right', title: 'Unrelated', x: 1220, y: 300, width: 500, height: 360 },
        { id: 'below', title: 'Collapsed reservation', x: 400, y: 700, width: 1600, height: 320 }],
      arrows: [{ from: 'a', to: 'b' }, { from: 'b', to: 'outside' }]
    };
    await boot(page, [], { state: {
      discussionTopics: ['a', 'b', 'fixed', 'outside'].map(id => topic(id, { title: 'Keep ' + id })).concat(topic('hidden')),
      discussionCanvas: fixture
    } });
    await canvas(page);
    await page.locator('#canvasExpand').click();
    await page.locator('#canvasViewport').dispatchEvent('wheel', { ctrlKey: true, deltaY: -Math.log(.65) / .002 });
    await page.locator('.canvas-group[data-group="below"] .canvas-group-toggle').click();
    await page.locator('#topicSearch').fill('Keep');
    for (const id of ['a', 'b']) {
      await card(page, id).getByRole('checkbox').focus();
      await page.keyboard.press('Space');
    }
    const oldPath = await arrowHit(page, 'b', 'outside').getAttribute('d');
    await page.getByRole('button', { name: 'Auto-layout', exact: true }).click();
    const result = (await saved(page)).discussionCanvas;
    const group = result.groups.find(group => group.id === 'g');
    expect(group.x !== fixture.groups[0].x || group.y !== fixture.groups[0].y).toBe(true);
    expect(group.color).toBe('cyan');
    expect(group.width).toBeGreaterThanOrEqual(680);
    expect(group.height).toBeGreaterThanOrEqual(360);
    for (const id of ['hidden', 'fixed']) {
      const old = fixture.positions.find(position => position.topicId === id);
      const current = result.positions.find(position => position.topicId === id);
      expect(current).toEqual({ ...old, x: old.x + group.x - 500, y: old.y + group.y - 300 });
    }
    expect(await position(page, 'outside')).toEqual(fixture.positions[4]);
    expect(result.groups.slice(1)).toEqual(fixture.groups.slice(1));
    for (const other of result.groups.slice(1)) {
      expect(group.x >= other.x + other.width || group.x + group.width <= other.x ||
        group.y >= other.y + other.height || group.y + group.height <= other.y).toBe(true);
    }
    const heights = await page.locator('.canvas-card').evaluateAll(cards => Object.fromEntries(cards.map(card => [card.dataset.topic, card.offsetHeight])));
    for (const id of ['a', 'b']) {
      const current = result.positions.find(position => position.topicId === id);
      expect(current.groupId).toBe('g');
      expect(current.x).toBeGreaterThanOrEqual(group.x);
      expect(current.x + 300).toBeLessThanOrEqual(group.x + group.width);
      expect(current.y).toBeGreaterThanOrEqual(group.y + 48);
      expect(current.y + 256).toBeLessThanOrEqual(group.y + group.height);
      for (const fixedId of ['hidden', 'fixed']) {
        const fixed = result.positions.find(position => position.topicId === fixedId);
        expect(current.x >= fixed.x + 300 || current.x + 300 <= fixed.x ||
          current.y >= fixed.y + 256 || current.y + heights[id] <= fixed.y).toBe(true);
      }
    }
    expect(result.arrows).toEqual(fixture.arrows);
    expect(await arrowHit(page, 'b', 'outside').getAttribute('d')).not.toBe(oldPath);
    const arranged = await saved(page);
    await page.getByRole('button', { name: 'Auto-layout', exact: true }).click();
    expect(await saved(page)).toEqual(arranged);
    await page.locator('#topicSearch').fill('');
    expect(await position(page, 'hidden')).toEqual(result.positions.find(position => position.topicId === 'hidden'));
  });

  test('Auto-layout tries a different column count and free region for ungrouped cards', async ({ page }) => {
    const fixture = { positions: [
      { topicId: 'a', x: 5000, y: 24 }, { topicId: 'b', x: 6000, y: 40 }, { topicId: 'c', x: 7000, y: 60 }
    ], groups: [{ id: 'wall', title: 'Reserved', x: 324, y: 0, width: 7676, height: 8000 }], arrows: [] };
    await boot(page, [], { state: { discussionTopics: ['a', 'b', 'c'].map(id => topic(id)), discussionCanvas: fixture } });
    await canvas(page);
    const height = await card(page, 'a').evaluate(card => card.offsetHeight);
    await page.getByRole('button', { name: 'Auto-layout', exact: true }).click();
    const result = (await saved(page)).discussionCanvas;
    expect(result.positions).toEqual(fixture.positions.map((position, index) => ({ ...position, x: 0, y: 24 + index * (height + 24) })));
    expect(result.groups).toEqual(fixture.groups);
    const arranged = await saved(page);
    await page.getByRole('button', { name: 'Auto-layout', exact: true }).click();
    expect(await saved(page)).toEqual(arranged);
  });

  test('Auto-layout widens a narrow group in place when extra rows would exceed the bottom edge', async ({ page }) => {
    const fixture = { positions: [
      { topicId: 'a', x: 48, y: 7728, groupId: 'g' }, { topicId: 'b', x: 64, y: 7744, groupId: 'g' }
    ], groups: [{ id: 'g', title: 'Bottom edge', x: 24, y: 7680, width: 340, height: 320 }], arrows: [] };
    await boot(page, [], { state: { discussionTopics: [topic('a'), topic('b')], discussionCanvas: fixture } });
    await canvas(page);
    await page.getByRole('button', { name: 'Auto-layout', exact: true }).click();
    const result = (await saved(page)).discussionCanvas;
    expect(result.groups[0]).toMatchObject({ x: 24, y: 7680, height: 320 });
    expect(result.groups[0].width).toBeGreaterThan(340);
    expect(result.positions[1].y).toBe(result.positions[0].y);
    expect(result.positions[1].x - result.positions[0].x).toBe(324);
    const arranged = await saved(page);
    await page.getByRole('button', { name: 'Auto-layout', exact: true }).click();
    expect(await saved(page)).toEqual(arranged);
  });

  test('Auto-layout uses an edge-to-edge fit rather than rejecting only for obstacle clearance', async ({ page }) => {
    const fixture = { positions: [{ topicId: 'a', x: 1000, y: 24 }, { topicId: 'b', x: 1400, y: 30 }],
      groups: [{ id: 'wall', title: 'Reserved', x: 300, y: 0, width: 7700, height: 8000 }], arrows: [] };
    await boot(page, [], { state: { discussionTopics: [topic('a'), topic('b')], discussionCanvas: fixture } });
    await canvas(page);
    await page.getByRole('button', { name: 'Auto-layout', exact: true }).click();
    expect((await position(page, 'a')).x).toBe(0);
    expect((await position(page, 'b')).x).toBe(0);
    expect((await saved(page)).discussionCanvas.groups).toEqual(fixture.groups);
    const arranged = await saved(page);
    await page.getByRole('button', { name: 'Auto-layout', exact: true }).click();
    expect(await saved(page)).toEqual(arranged);
  });

  test('Auto-layout plans several affected frames without overlap and is independent of group array order', async ({ browser }) => {
    let expected;
    for (const reverse of [false, true]) {
      const context = await browser.newContext();
      try {
        const page = await context.newPage();
        const fixture = {
          positions: [
            { topicId: 'a', x: 40, y: 80, groupId: 'g' }, { topicId: 'b', x: 56, y: 88, groupId: 'g' },
            { topicId: 'c', x: 400, y: 80, groupId: 'k' }, { topicId: 'd', x: 416, y: 88, groupId: 'k' },
            { topicId: 'e', x: 800, y: 500 }, { topicId: 'f', x: 1300, y: 600 }
          ],
          groups: [{ id: 'g', title: 'First', x: 24, y: 24, width: 340, height: 320 },
            { id: 'k', title: 'Second', x: 384, y: 24, width: 340, height: 320 },
            { id: 'wall', title: 'Reserved', x: 24, y: 384, width: 700, height: 320 }],
          arrows: [{ from: 'a', to: 'c' }, { from: 'd', to: 'f' }]
        };
        if (reverse) { fixture.groups.reverse(); fixture.positions.reverse(); }
        await boot(page, [], { state: { discussionTopics: ['a', 'b', 'c', 'd', 'e', 'f'].map(id => topic(id)), discussionCanvas: fixture } });
        await canvas(page);
        await page.getByRole('button', { name: 'Auto-layout', exact: true }).click();
        const result = await saved(page);
        const groups = result.discussionCanvas.groups;
        for (let i = 0; i < groups.length; i++) for (let j = i + 1; j < groups.length; j++) {
          const a = groups[i], b = groups[j];
          expect(a.x >= b.x + b.width || a.x + a.width <= b.x || a.y >= b.y + b.height || a.y + a.height <= b.y).toBe(true);
        }
        for (const id of ['e', 'f']) {
          const position = result.discussionCanvas.positions.find(position => position.topicId === id);
          for (const group of groups) {
            expect(position.x >= group.x + group.width || position.x + 300 <= group.x ||
              position.y >= group.y + group.height || position.y + 256 <= group.y).toBe(true);
          }
        }
        const canonical = { groups: [...groups].sort((a, b) => a.id.localeCompare(b.id)),
          positions: [...result.discussionCanvas.positions].sort((a, b) => a.topicId.localeCompare(b.topicId)) };
        if (expected) expect(canonical).toEqual(expected);
        else expected = canonical;
        await page.getByRole('button', { name: 'Auto-layout', exact: true }).click();
        expect(await saved(page)).toEqual(result);
      } finally { await context.close(); }
    }
  });

  test('Auto-layout rejects an exhausted canvas atomically after planning an affected group', async ({ page }) => {
    const time = new Date('2026-06-01T12:00:00Z');
    await page.clock.install({ time }); await page.clock.pauseAt(time);
    const fixture = {
      positions: [{ topicId: 'a', x: 24, y: 60, groupId: 'g' }, { topicId: 'b', x: 524, y: 80, groupId: 'g' },
        { topicId: 'c', x: 1400, y: 24 }, { topicId: 'd', x: 1800, y: 30 }],
      groups: [{ id: 'g', title: 'Can arrange', x: 0, y: 0, width: 1000, height: 1000 },
        { id: 'right', title: 'Reserved', x: 1000, y: 0, width: 7000, height: 8000 },
        { id: 'below', title: 'Reserved', x: 0, y: 1000, width: 1000, height: 7000 }],
      arrows: [{ from: 'a', to: 'b' }]
    };
    const state = snapshot([], { discussionTopics: ['a', 'b', 'c', 'd'].map(id => topic(id)), discussionCanvas: fixture });
    const { remote } = await boot(page, [], { github: true, state, remote: { state } });
    await connect(page); await canvas(page);
    const before = await saved(page);
    await page.getByRole('button', { name: 'Auto-layout', exact: true }).click();
    await expect(page.locator('#toast.show')).toHaveText('Auto-layout could not fit within the available canvas space.');
    expect(await saved(page)).toEqual(before);
    await page.clock.runFor(45000);
    expect(remote.writes).toHaveLength(0);
  });

  for (const width of [1400, 390]) for (const scheme of ['light', 'dark']) {
    test(`Auto-layout automatic space preview ${width} ${scheme}`, async ({ browser }, testInfo) => {
      const context = await browser.newContext({ viewport: { width, height: 900 }, colorScheme: scheme, hasTouch: width === 390, isMobile: width === 390 });
      try {
        const page = await context.newPage();
        const x = width === 1400 ? 400 : 24;
        const fixture = {
          positions: [{ topicId: 'a', x: x + 16, y: 80, groupId: 'g' }, { topicId: 'b', x: x + 32, y: 88, groupId: 'g' }],
          groups: [{ id: 'g', title: 'Release plan', x, y: 24, width: 340, height: 320, color: 'cyan' },
            ...(width === 1400 ? [
              { id: 'right', title: 'Other work', x: 780, y: 24, width: 340, height: 320, color: 'orange' },
              { id: 'below', title: 'Reserved', x: 400, y: 384, width: 340, height: 320, color: 'purple' }
            ] : [])],
          arrows: [{ from: 'a', to: 'b' }]
        };
        await boot(page, [], { state: { discussionTopics: spacingTopics().slice(0, 2), discussionCanvas: fixture } });
        await canvas(page);
        await page.locator('#canvasViewport').dispatchEvent('wheel', { ctrlKey: true, deltaY: -Math.log(.65) / .002 });
        await page.locator('#canvasExpand').click();
        await page.screenshot({ path: testInfo.outputPath(`auto-layout-space-before-${width}-${scheme}.png`) });
        const button = page.getByRole('button', { name: 'Auto-layout', exact: true });
        if (width === 390) await button.tap(); else await button.click();
        await page.screenshot({ path: testInfo.outputPath(`auto-layout-space-after-${width}-${scheme}.png`) });
        const result = await saved(page);
        const group = result.discussionCanvas.groups[0];
        expect(group.height).toBeGreaterThan(320);
        if (width === 1400) expect(group.x).toBeLessThan(x);
        else expect(group).toMatchObject({ x, y: 24 });
        expect(result.discussionCanvas.groups.slice(1)).toEqual(fixture.groups.slice(1));
        expect(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth)).toBe(false);
        await button.click();
        expect(await saved(page)).toEqual(result);
      } finally { await context.close(); }
    });

    test(`Auto-layout preview and touch keyboard access ${width} ${scheme}`, async ({ browser }, testInfo) => {
      const context = await browser.newContext({ viewport: { width, height: 900 }, colorScheme: scheme, hasTouch: width === 390, isMobile: width === 390 });
      try {
        const page = await context.newPage();
        const fixture = looseCanvas();
        await boot(page, [], { state: { discussionTopics: spacingTopics(), discussionCanvas: fixture } });
        await canvas(page);
        await page.locator('#canvasViewport').dispatchEvent('wheel', { ctrlKey: true, deltaY: -Math.log(.65) / .002 });
        await page.locator('#canvasExpand').click();
        const button = page.getByRole('button', { name: 'Auto-layout', exact: true });
        await expect(button).toBeVisible();
        expect((await button.boundingBox()).height).toBeGreaterThanOrEqual(44);
        await page.screenshot({ path: testInfo.outputPath(`auto-layout-before-${width}-${scheme}.png`) });
        if (width === 390) await button.tap(); else { await button.focus(); await page.keyboard.press('Space'); }
        await page.screenshot({ path: testInfo.outputPath(`auto-layout-after-${width}-${scheme}.png`) });
        const result = await saved(page);
        expect(result.discussionCanvas.positions[1].x).toBe(348);
        expect(result.discussionCanvas.positions[1].y).toBe(24);
        expect(result.discussionCanvas.positions[3].x).toBe(348);
        expect(result.discussionCanvas.positions[3].y).toBe(result.discussionCanvas.positions[2].y);
        expect(result.discussionCanvas.positions[2].y).toBeLessThan(300);
        await expect(page.locator('#canvasZoomReset')).toHaveText('65%');
        expect(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth)).toBe(false);
        await page.locator('#canvasExpand').click();
        await expect(button).toBeVisible();
        await page.locator('#canvasZoomReset').click();
        await button.click();
        expect(await saved(page)).toEqual(result);
      } finally { await context.close(); }
    });
  }

  test('direct color menu preserves native editing, supports keyboard, reset, dismissal and viewport edges', async ({ page }) => {
    const { errors } = await boot(page, [], { state: { discussionTopics: [topic('a')] } });
    await page.locator('#topicsTab').click();
    const title = topicRow(page, 'a').locator('textarea').first();
    await title.fill('An edited topic');
    const native = await title.evaluate(input => !input.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true })));
    expect(native).toBe(false);
    await expect(page.locator('#topicColorPopup')).not.toBeVisible();
    const trigger = topicRow(page, 'a').locator('.topic-color-trigger');
    await trigger.click({ button: 'right' });
    await expect(page.locator('#topicColorPopup')).toBeVisible();
    await page.locator('#topicColorPopup').getByRole('radio', { name: 'Teal', exact: true }).check();
    expect((await saved(page)).discussionTopics[0]).toMatchObject({ title: 'An edited topic', color: 'teal' });
    await page.keyboard.press('Escape');
    await expect(trigger).toBeFocused();
    await trigger.press('Enter');
    await page.locator('#topicColorPopup').getByRole('radio', { name: 'No color', exact: true }).check();
    await page.locator('#topicSearch').click();
    await expect(page.locator('#topicColorPopup')).not.toBeVisible();
    expect((await saved(page)).discussionTopics[0]).not.toHaveProperty('color');
    await canvas(page);
    await card(page, 'a').locator('h3').click({ button: 'right' });
    await expect(page.locator('#topicColorPopup')).toBeVisible();
    await page.keyboard.press('Escape');
    await card(page, 'a').locator('h3').evaluate(element => {
      const selection = window.getSelection(); selection.selectAllChildren(element);
    });
    expect(await card(page, 'a').locator('h3').evaluate(element =>
      element.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true })))).toBe(true);
    await page.evaluate(() => window.getSelection().removeAllRanges());
    await page.setViewportSize({ width: 390, height: 600 });
    await card(page, 'a').locator('.topic-color-trigger').scrollIntoViewIfNeeded();
    await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
    await card(page, 'a').locator('.topic-color-trigger').dispatchEvent('contextmenu', { clientX: 389, clientY: 599 });
    const bounds = await page.locator('#topicColorPopup').boundingBox();
    expect(bounds.x).toBeGreaterThanOrEqual(0);
    expect(bounds.x + bounds.width).toBeLessThanOrEqual(390);
    expect(bounds.y + bounds.height).toBeLessThanOrEqual(600);
    expect(errors).toEqual([]);
  });

  test('mouse and keyboard movement persist independently of list order, filter membership, status and edits', async ({ page }) => {
    const topics = [topic('b', { priority: 'P1' }), topic('a'), topic('c')];
    const { errors } = await boot(page, [], { state: { discussionTopics: topics } });
    await canvas(page);
    const before = (await saved(page)).discussionCanvas;
    const origin = await position(page, 'a');
    const box = await handle(page, 'a').boundingBox();
    await page.mouse.move(box.x + 8, box.y + 8);
    await page.mouse.down();
    await page.mouse.move(box.x + 108, box.y + 68, { steps: 5 });
    // The drag preview is not persisted or auto-uploaded.
    expect((await saved(page)).discussionCanvas).toEqual(before);
    await page.mouse.up();
    expect(await position(page, 'a')).toEqual({ ...origin, x: origin.x + 100, y: origin.y + 60 });
    await keyMove(page, handle(page, 'a'), 'ArrowRight', 'Escape');
    expect((await position(page, 'a')).x).toBe(origin.x + 100);
    await keyMove(page, handle(page, 'a'), 'Shift+ArrowDown');
    expect((await position(page, 'a')).y).toBe(origin.y + 160);
    expect((await saved(page)).discussionTopics).toEqual(topics);
    const arranged = (await saved(page)).discussionCanvas;
    await page.locator('#topicPriorityFilter').selectOption('P1');
    await expect(page.locator('.canvas-card')).toHaveCount(1);
    expect((await saved(page)).discussionCanvas).toEqual(arranged);
    await page.locator('#topicListView').click();
    await page.locator('#topicPriorityFilter').selectOption('');
    expect(await topicIds(page)).toEqual(['b', 'a', 'c']);
    await topicRow(page, 'a').locator('[data-topic-field="remarks"]').fill('List editing still works');
    await topicRow(page, 'a').locator('[data-topic-field="remarks"]').blur();
    await page.locator('#topicCanvasView').click();
    await expect(card(page, 'a').locator('.canvas-remarks')).toHaveText('List editing still works');
    await card(page, 'a').getByRole('button', { name: 'Edit', exact: true }).click();
    await page.locator('#topicTitle').fill('Edited in modal');
    await page.locator('#saveTopic').click();
    await expect(card(page, 'a').locator('h3')).toHaveText('Edited in modal');
    expect((await saved(page)).discussionCanvas).toEqual(arranged);
    await page.waitForTimeout(300);
    await page.reload();
    await page.locator('#topicsTab').click();
    await expect(page.locator('#canvasViewport')).toBeVisible();
    expect((await saved(page)).discussionCanvas).toEqual(arranged);
    expect(errors).toEqual([]);
  });

  test('touch drag, pointer cancellation and keyboard coordinate bounds', async ({ browser }) => {
    const context = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
    try {
      const page = await context.newPage();
      await boot(page, [], { state: { discussionTopics: [topic('a')],
        discussionCanvas: { ...emptyCanvas(), positions: [{ topicId: 'a', x: 0, y: 0 }] } } });
      await canvas(page);
      await handle(page, 'a').scrollIntoViewIfNeeded();
      const box = await card(page, 'a').locator('h3').boundingBox();
      const client = await context.newCDPSession(page);
      await client.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: box.x + 100, y: box.y + 10 }] });
      await client.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: box.x + 140, y: box.y + 60 }] });
      await client.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
      expect(await position(page, 'a')).toMatchObject({ x: 40, y: 50 });
      const moved = await position(page, 'a');
      const nextBox = await card(page, 'a').locator('h3').boundingBox();
      await client.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: nextBox.x + 100, y: nextBox.y + 10 }] });
      await client.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: nextBox.x + 150, y: nextBox.y + 70 }] });
      await client.send('Input.dispatchTouchEvent', { type: 'touchCancel', touchPoints: [] });
      expect(await position(page, 'a')).toEqual(moved);
      await keyMove(page, handle(page, 'a'), 'Shift+ArrowLeft');
      await keyMove(page, handle(page, 'a'), 'Shift+ArrowUp');
      expect(await position(page, 'a')).toMatchObject({ x: 0, y: 0 });
      await expect(card(page, 'a').locator('.topic-color-trigger')).toBeVisible();
      expect(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth)).toBe(false);
    } finally { await context.close(); }
  });

  test('group movement includes filtered members, arrows follow, and membership/removal never deletes topics', async ({ page }) => {
    const topics = [topic('a'), topic('b', { priority: 'P1' }), topic('c')];
    const { errors } = await boot(page, [], { state: { discussionTopics: topics, discussionCanvas: layout() } });
    await canvas(page);
    const arrow = page.locator('#canvasArrows path[data-from]');
    const originalPath = await arrow.getAttribute('d');
    await keyMove(page, page.locator('[data-canvas-move="group"]'), 'ArrowDown');
    expect((await position(page, 'a')).y).toBe(100);
    expect((await position(page, 'b')).y).toBe(100);
    expect(await arrow.getAttribute('d')).not.toBe(originalPath);
    const after = (await saved(page)).discussionCanvas;
    await keyMove(page, page.locator('[data-canvas-move="group"]'), 'ArrowDown', 'Escape');
    expect((await saved(page)).discussionCanvas).toEqual(after);
    await page.locator('#topicPriorityFilter').selectOption('none');
    await keyMove(page, page.locator('[data-canvas-move="group"]'), 'ArrowDown');
    expect((await position(page, 'b')).y).toBe(120);
    let menu = await actions(page, 'a');
    await menu.getByLabel('Group for Topic a', { exact: true }).selectOption('');
    expect(await position(page, 'a')).not.toHaveProperty('groupId');
    menu = await actions(page, 'a');
    await menu.getByLabel('Group for Topic a', { exact: true }).selectOption('g');
    expect((await position(page, 'a')).groupId).toBe('g');
    await page.locator('.canvas-group input').fill('Delivery');
    await page.locator('.canvas-group input').press('Tab');
    expect((await saved(page)).discussionCanvas.groups[0].title).toBe('Delivery');
    await page.locator('.canvas-group').getByRole('button', { name: 'Remove group' }).click();
    expect((await saved(page)).discussionCanvas.groups).toEqual([]);
    expect((await saved(page)).discussionTopics).toEqual(topics);
    expect((await saved(page)).discussionCanvas.positions.every(p => !p.groupId)).toBe(true);
    expect(errors).toEqual([]);
  });

  test('new groups, dropping into/out of frames, arrow CRUD and deletion/conversion clean references', async ({ page }) => {
    await boot(page, [], { state: { discussionTopics: [topic('a', { color: 'pink' }), topic('b'), topic('c')] } });
    await canvas(page);
    await page.locator('#addCanvasGroup').click();
    await expect(page.locator('.canvas-group input')).toBeFocused();
    await page.locator('.canvas-group input').fill('Release');
    await page.locator('.canvas-group input').press('Tab');
    const group = (await saved(page)).discussionCanvas.groups[0];
    let menu = await actions(page, 'a');
    await menu.getByLabel('Group for Topic a').selectOption(group.id);
    const joined = await position(page, 'a');
    await handle(page, 'a').focus();
    await page.keyboard.press('Space');
    for (let i = 0; i < 5; i++) await page.keyboard.press('Shift+ArrowUp');
    await page.keyboard.press('Enter');
    expect(await position(page, 'a')).not.toHaveProperty('groupId');
    // Re-enter the frame using the same movement surface, without changing list data.
    await handle(page, 'a').focus();
    await page.keyboard.press('Space');
    for (let i = 0; i < Math.round(joined.y / 20); i++) await page.keyboard.press('ArrowDown');
    await page.keyboard.press('Enter');
    expect((await position(page, 'a')).groupId).toBe(group.id);
    await connectCards(page, 'a', 'b');
    expect((await saved(page)).discussionCanvas.arrows).toEqual([{ from: 'a', to: 'b' }]);
    menu = await actions(page, 'a');
    await menu.getByRole('button', { name: 'Remove arrow to Topic b' }).click();
    expect((await saved(page)).discussionCanvas.arrows).toEqual([]);
    await connectCards(page, 'a', 'b');
    menu = await actions(page, 'b');
    await menu.getByRole('button', { name: 'Delete', exact: true }).click();
    expect((await saved(page)).discussionCanvas.arrows).toEqual([]);
    expect((await saved(page)).discussionCanvas.positions.some(p => p.topicId === 'b')).toBe(false);
    menu = await actions(page, 'a');
    await menu.getByRole('button', { name: 'Convert to Jira' }).click();
    await page.locator('#convertId').fill('TEST-12');
    await page.locator('#confirmConvert').click();
    const final = await saved(page);
    expect(final.tickets[0].discussionTopic.color).toBe('pink');
    expect(final.discussionCanvas.positions.map(p => p.topicId)).toEqual(['c']);
  });

  test('new/removed topics and long text preserve positions and invalid list drafts stay recoverable', async ({ page }) => {
    await boot(page, [], { state: { discussionTopics: [topic('a', { title: 'Long '.repeat(300), remarks: 'Remark\n'.repeat(200) }), topic('b')] } });
    await canvas(page);
    const before = (await saved(page)).discussionCanvas.positions;
    expect(await card(page, 'a').evaluate(element => [...element.children].filter(child => !child.classList.contains('canvas-port'))
      .every(child => child.getBoundingClientRect().bottom <= element.getBoundingClientRect().bottom))).toBe(true);
    await page.setViewportSize({ width: 390, height: 844 });
    expect(await card(page, 'a').evaluate(element => {
      const meta = element.querySelector('.canvas-meta');
      return [...element.children].filter(child => !child.classList.contains('canvas-port'))
        .every(child => child.getBoundingClientRect().bottom <= element.getBoundingClientRect().bottom) &&
        meta.getBoundingClientRect().height >= 16;
    })).toBe(true);
    await page.locator('#addTopic').click();
    await page.locator('#topicTitle').fill('New topic');
    await page.locator('#saveTopic').click();
    expect((await saved(page)).discussionCanvas.positions.slice(0, 2)).toEqual(before);
    await page.locator('#topicListView').click();
    await topicRow(page, 'b').locator('.mobile-card-toggle').click();
    await topicRow(page, 'b').locator('[data-topic-field="title"]').fill('');
    await topicRow(page, 'b').locator('.mobile-card-toggle').click();
    await page.locator('#topicCanvasView').click();
    await card(page, 'b').getByRole('button', { name: 'Fix draft in List' }).click();
    await expect(topicRow(page, 'b').locator('[data-topic-field="title"]')).toBeVisible();
    await expect(topicRow(page, 'b').locator('[data-topic-field="title"]')).toHaveValue('');
    expect((await saved(page)).topicDrafts).toEqual([{ topicId: 'b', field: 'title', value: '' }]);
    await topicRow(page, 'b').locator('[data-topic-field="title"]').fill('Fixed');
    await page.locator('#topicCanvasView').click();
    expect((await saved(page)).discussionCanvas.positions.slice(0, 2)).toEqual(before);
  });

  test('shared positions/groups/arrows autosync, reload, backup/import and conflict recovery are lossless', async ({ page, browser }) => {
    const time = new Date('2026-06-01T12:00:00Z');
    await page.clock.install({ time }); await page.clock.pauseAt(time);
    const state = snapshot([], { discussionTopics: [topic('a'), topic('b'), topic('c')], discussionCanvas: layout() });
    const { remote, errors } = await boot(page, [], { state, github: true, remote: { state: structuredClone(state) } });
    await connect(page);
    await canvas(page);
    await keyMove(page, handle(page, 'c'), 'ArrowDown');
    await page.clock.runFor(45000);
    await expect(page.locator('#githubSyncState')).toHaveText('Synced');
    expect(remote.writes).toHaveLength(1);
    const shared = structuredClone(remote.state);
    expect(shared.version).toBe(7);
    const backup = await exportBackup(page);
    expect(backup.version).toBe(9);
    const context = await browser.newContext();
    try {
      const second = await context.newPage();
      await boot(second, [], { github: true, remote: { state: shared } });
      await connect(second);
      expect((await saved(second)).discussionCanvas).toEqual(shared.discussionCanvas);
      await second.reload();
      await canvas(second);
      expect((await saved(second)).discussionCanvas).toEqual(shared.discussionCanvas);
      const freshContext = await browser.newContext();
      try {
        const fresh = await freshContext.newPage();
        await boot(fresh, []);
        await importTickets(fresh, backup);
        expect((await saved(fresh)).discussionCanvas).toEqual(shared.discussionCanvas);
      } finally { await freshContext.close(); }
    } finally { await context.close(); }
    await keyMove(page, handle(page, 'c'), 'ArrowDown');
    const local = (await saved(page)).discussionCanvas;
    remote.state.discussionCanvas.groups[0].title = 'Other device';
    remote.sha = 'other-device-canvas';
    await page.clock.runFor(45000);
    await expect(page.locator('#githubSyncState')).toHaveText('Conflict');
    expect(remote.writes).toHaveLength(1);
    await page.locator('#loadGithubUpdates').click();
    await expect.poll(async () => (await saved(page)).discussionCanvas.groups[0].title).toBe('Other device');
    const recoveries = await page.evaluate(() => Object.keys(localStorage).filter(key => key.includes('_conflict_backup_'))
      .map(key => JSON.parse(localStorage.getItem(key))));
    expect(recoveries.at(-1).discussionCanvas).toEqual(local);
    await githubOptions(page);
    const download = page.waitForEvent('download');
    await page.locator('#exportConflictBackup').click();
    const recovery = JSON.parse(fs.readFileSync(await (await download).path(), 'utf8'));
    expect(recovery.discussionCanvas).toEqual(local);
    expect(recovery.version).toBe(9);
    expect(errors).toEqual([]);
  });

  test('malformed canvas data and import conflicts fail atomically without losing recovery', async ({ page, browser }) => {
    const topics = [topic('a'), topic('b'), topic('c')];
    await boot(page, [], { state: { discussionTopics: topics, discussionCanvas: layout() } });
    await canvas(page);
    await keyMove(page, handle(page, 'c'), 'ArrowDown');
    const before = await saved(page);
    const invalid = [null, {}, { ...emptyCanvas(), positions: [{ topicId: 'missing', x: 0, y: 0 }] },
      ...[-1, 8000, 1.5, '40', null].map(x => ({ ...layout(), positions: [{ topicId: 'a', x, y: 80 }] })),
      { ...layout(), positions: [{ topicId: 'a', x: 0, y: 0, groupId: 'g' }] },
      { ...layout(), groups: [...layout().groups, ...layout().groups] },
      { ...layout(), arrows: [{ from: 'a', to: 'a' }] },
      { ...layout(), arrows: [{ from: 'a', to: 'missing' }] },
      { ...layout(), arrows: [layout().arrows[0], layout().arrows[0]] }];
    for (const discussionCanvas of invalid) {
      await importTickets(page, { ...before, version: 8, discussionCanvas });
      await expect(page.locator('#toast')).toContainText(/Invalid (discussion canvas|canvas)/);
      expect(await saved(page)).toEqual(before);
      await page.locator('#cancelImport').click();
    }
    await importTickets(page, { ...before, version: 8, discussionCanvas: {
      ...layout(), positions: layout().positions.map(p => p.topicId === 'c' ? { ...p, x: 760 } : p)
    } });
    await expect(page.locator('#toast')).toContainText('conflict');
    expect(await saved(page)).toEqual(before);
    const context = await browser.newContext();
    try {
      const bad = await context.newPage();
      const corrupt = { ...before, discussionCanvas: null };
      await boot(bad, [], { state: corrupt });
      await expect(bad.locator('#htmlSaveStatus')).toContainText('Invalid discussion canvas');
      expect(await saved(bad)).toEqual(corrupt);
      await bad.evaluate(key => localStorage.removeItem(key), recoveryKey);
      const remotePage = await context.newPage();
      await boot(remotePage, [], { github: true, remote: { state: corrupt } });
      await remotePage.locator('#managementTools').evaluate(el => { el.open = true; });
      await remotePage.locator('#githubPanel').evaluate(el => { el.open = true; });
      await remotePage.locator('#githubToken').fill('fixture-token-not-real');
      await remotePage.locator('#connectGithub').click();
      await expect(remotePage.locator('#githubStatusDetail')).toContainText('Invalid discussion canvas');
    } finally { await context.close(); }
  });

  test('icons and whole-card dragging preserve text selection and child controls', async ({ page }) => {
    await page.clock.install();
    await boot(page, [], { state: { discussionTopics: [topic('a', { title: 'Select this readable title' }), topic('b')] } });
    await canvas(page);
    const trigger = card(page, 'a').locator('.topic-color-trigger');
    await expect(trigger).toHaveText('');
    await expect(trigger.locator('svg')).toHaveCount(1);
    expect((await trigger.locator('svg').boundingBox()).width).toBe(14);
    expect((await trigger.boundingBox()).width).toBe(44);
    await expect(card(page, 'a').getByRole('button', { name: /^Move/ })).toHaveCount(0);
    const start = await position(page, 'a'), title = card(page, 'a').locator('h3'), box = await title.boundingBox();
    await page.mouse.move(box.x + 10, box.y + 10);
    await page.mouse.down();
    await page.mouse.move(box.x + 80, box.y + 60, { steps: 5 });
    await page.clock.runFor(501);
    await page.mouse.up();
    expect(await position(page, 'a')).toEqual({ ...start, x: start.x + 70, y: start.y + 50 });
    const moved = await position(page, 'a');
    await title.dblclick();
    await expect(page.locator('#topicModal')).not.toHaveClass(/show/);
    await page.clock.runFor(501);
    await title.dblclick();
    await expect(page.locator('#topicModal')).toHaveClass(/show/);
    await expect(page.locator('#topicTitle')).toBeFocused();
    expect(await position(page, 'a')).toEqual(moved);
    await page.keyboard.press('Escape');
    const nextBox = await title.boundingBox();
    await page.keyboard.down('Shift');
    await page.mouse.move(nextBox.x + 3, nextBox.y + 10);
    await page.mouse.down();
    await page.mouse.move(nextBox.x + 120, nextBox.y + 10, { steps: 5 });
    await page.mouse.up();
    await page.keyboard.up('Shift');
    expect(await page.evaluate(() => window.getSelection().toString().length)).toBeGreaterThan(0);
    expect(await position(page, 'a')).toEqual(moved);
    await page.evaluate(() => window.getSelection().removeAllRanges());
    await trigger.click();
    await expect(page.locator('#topicColorPopup')).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(card(page, 'a').locator('.canvas-edit')).toHaveText('');
    expect((await card(page, 'a').locator('.canvas-edit svg').boundingBox()).width).toBe(14);
    await card(page, 'a').getByRole('button', { name: 'Edit', exact: true }).click();
    await page.locator('#topicTitle').fill('Edited without moving');
    await page.locator('#saveTopic').click();
    expect(await position(page, 'a')).toEqual(moved);
    await page.locator('#topicListView').click();
    await expect(topicRow(page, 'a').locator('.topic-color-trigger')).toHaveText('');
    expect((await topicRow(page, 'a').locator('.topic-color-trigger svg').boundingBox()).width).toBe(14);
    const paletteBox = await topicRow(page, 'a').locator('.topic-color-trigger').boundingBox();
    const orderBox = await topicRow(page, 'a').locator('.order-controls').boundingBox();
    expect(Math.abs(paletteBox.y + paletteBox.height / 2 - orderBox.y - orderBox.height / 2)).toBeLessThan(1);
    await topicRow(page, 'a').locator('.topic-actions > summary').click();
    expect((await topicRow(page, 'a').locator('.topic-color-menu > summary svg').boundingBox()).width).toBe(14);
  });

  test('Canvas shortcuts is on-demand, accessible and local in normal and expanded views', async ({ page }) => {
    const time = new Date('2026-06-01T12:00:00Z');
    await page.clock.install({ time }); await page.clock.pauseAt(time);
    const state = snapshot([], { discussionTopics: [topic('a'), topic('b'), topic('c')], discussionCanvas: layout() });
    const { remote, errors } = await boot(page, [], { github: true, state, remote: { state } });
    await connect(page); await canvas(page);
    const help = page.locator('#canvasShortcuts');
    const summary = help.locator('summary'), content = help.locator('.canvas-shortcuts-content');
    const before = await saved(page);
    await expect(page.locator('#canvasHelp')).toHaveCount(0);
    await expect(summary).toHaveAccessibleName('Canvas shortcuts');
    await expect(content).toBeHidden();
    const descriptions = await page.locator('#topicCanvasViewPanel [aria-describedby]').evaluateAll(nodes =>
      nodes.map(node => ({ ids: node.getAttribute('aria-describedby').split(' '),
        texts: node.getAttribute('aria-describedby').split(' ').map(id => document.getElementById(id)?.textContent) })));
    expect(descriptions.length).toBeGreaterThan(10);
    for (const description of descriptions) {
      expect(description.texts.every(text => typeof text === 'string' && text.length > 0 && text.length < 150)).toBe(true);
      expect(description.ids).not.toContain('canvasHelp');
    }
    await expect(page.locator('[data-canvas-move="resize"]')).toHaveAttribute('aria-describedby', 'canvasResizeHelp');
    await expect(arrowHit(page, 'a', 'c')).toHaveAttribute('aria-describedby', 'canvasArrowHelp');
    await summary.focus(); await page.keyboard.press('Enter');
    await expect(content).toBeVisible();
    const height = await page.locator('#canvasViewport').evaluate(el => el.offsetHeight);
    await page.keyboard.press('Escape');
    await expect(content).toBeHidden(); await expect(summary).toBeFocused();
    expect(await page.locator('#canvasViewport').evaluate(el => el.offsetHeight)).toBe(height);
    await summary.click(); await summary.click(); await expect(content).toBeHidden();
    await summary.click(); await card(page, 'a').getByRole('checkbox').check();
    await expect(content).toBeHidden(); await expect(card(page, 'a').getByRole('checkbox')).toBeChecked();
    await page.locator('#canvasExpand').click();
    await summary.focus(); await page.keyboard.press('Space'); await page.keyboard.press('Escape');
    await expect(content).toBeHidden(); await expect(summary).toBeFocused();
    await expect(page.locator('#canvasExpand')).toHaveAttribute('aria-pressed', 'true');
    await page.keyboard.press('Escape');
    await expect(page.locator('#canvasExpand')).toHaveAttribute('aria-pressed', 'false');
    await summary.click(); await page.keyboard.press('Tab'); await expect(content).toBeHidden();
    await page.clock.runFor(45000);
    expect(await saved(page)).toEqual(before); expect(remote.writes).toHaveLength(0);
    expect(errors).toEqual([]);
  });

  test('Canvas shortcuts is touch accessible without narrow-screen overflow', async ({ browser }) => {
    const context = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
    try {
      const page = await context.newPage();
      await boot(page, [], { state: { discussionTopics: [topic('a')] } }); await canvas(page);
      const summary = page.locator('#canvasShortcuts > summary'), content = page.locator('.canvas-shortcuts-content');
      for (const expanded of [false, true]) {
        if (expanded) await page.locator('#canvasExpand').tap();
        await summary.tap(); await expect(content).toBeVisible();
        const box = await content.boundingBox(), button = await summary.boundingBox();
        expect(button.width).toBeGreaterThanOrEqual(44); expect(button.height).toBeGreaterThanOrEqual(44);
        expect(box.x).toBeGreaterThanOrEqual(0); expect(box.x + box.width).toBeLessThanOrEqual(390);
        expect(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth)).toBe(false);
        await summary.tap(); await expect(content).toBeHidden();
      }
    } finally { await context.close(); }
  });

  test('canvas Actions stays anchored, dismisses without swallowing input, and hands off focus', async ({ page }) => {
    const { errors } = await boot(page, [], { state: { discussionTopics: [topic('a'), topic('b'), topic('c')], discussionCanvas: layout() } });
    await canvas(page);
    const menu = card(page, 'a').locator('.topic-actions'), trigger = menu.locator(':scope > summary');
    const before = await trigger.boundingBox();
    await trigger.click();
    await expect(menu).toHaveAttribute('open', '');
    expect(await trigger.boundingBox()).toEqual(before);
    await trigger.click();
    await expect(menu).not.toHaveAttribute('open');
    await trigger.click();
    await card(page, 'c').getByRole('checkbox').check();
    await expect(menu).not.toHaveAttribute('open');
    await expect(card(page, 'c').getByRole('checkbox')).toBeChecked();
    await trigger.click();
    const other = card(page, 'b').locator('.topic-actions');
    await other.locator(':scope > summary').click();
    await expect(menu).not.toHaveAttribute('open');
    await expect(other).toHaveAttribute('open', '');
    await page.keyboard.press('Escape');
    await expect(other).not.toHaveAttribute('open');
    await expect(other.locator(':scope > summary')).toBeFocused();
    await trigger.click();
    await page.keyboard.press('Tab');
    await expect(menu.getByRole('button', { name: 'Edit', exact: true })).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(page.locator('#topicTitle')).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(trigger).toBeFocused();
    await trigger.click();
    await menu.locator('.topic-color-menu > summary').click();
    await menu.getByRole('radio', { name: 'Blue', exact: true }).check();
    await expect(menu).not.toHaveAttribute('open');
    await expect(trigger).toBeFocused();
    await trigger.click();
    await card(page, 'c').locator('.topic-color-trigger').click();
    await expect(menu).not.toHaveAttribute('open');
    await expect(page.locator('#topicColorPopup input:checked')).toBeFocused();
    await page.keyboard.press('Escape');
    await trigger.click();
    const title = card(page, 'c').locator('h3'), box = await title.boundingBox(), start = await position(page, 'c');
    await page.mouse.move(box.x + 8, box.y + 8); await page.mouse.down();
    await page.mouse.move(box.x + 38, box.y + 28, { steps: 4 }); await page.mouse.up();
    expect(await position(page, 'c')).toMatchObject({ x: start.x + 30, y: start.y + 20 });
    await expect(page.locator('.canvas-card .topic-actions[open]')).toHaveCount(0);
    await page.locator('#canvasZoomOut').click(); await page.locator('#canvasExpand').click();
    await trigger.click();
    await page.keyboard.press('Escape');
    await expect(menu).not.toHaveAttribute('open');
    await expect(trigger).toBeFocused();
    await expect(page.locator('#canvasExpand')).toHaveAttribute('aria-pressed', 'true');
    await page.keyboard.press('Escape');
    await expect(page.locator('#canvasExpand')).toHaveAttribute('aria-pressed', 'false');
    expect(errors).toEqual([]);
  });

  test('double-click editing preserves selection and excludes child controls at zoom', async ({ page }) => {
    await boot(page, [], { state: { discussionTopics: [topic('a'), topic('b'), topic('c')], discussionCanvas: layout() } });
    await canvas(page);
    await page.locator('#canvasZoomOut').click(); await page.locator('#canvasExpand').click();
    for (const id of ['a', 'b']) await card(page, id).getByRole('checkbox').check();
    const before = await saved(page);
    await card(page, 'a').locator('h3').dblclick();
    await expect(page.locator('#topicTitle')).toHaveValue('Topic a');
    await page.keyboard.press('Escape');
    for (const id of ['a', 'b']) await expect(card(page, id).getByRole('checkbox')).toBeChecked();
    for (const selector of ['.canvas-select', '.topic-color-trigger', '.topic-actions > summary', '.canvas-port']) {
      await card(page, 'a').locator(selector).first().dispatchEvent('dblclick', { bubbles: true });
      await expect(page.locator('#topicModal')).not.toHaveClass(/show/);
    }
    expect(await saved(page)).toEqual(before);
    await card(page, 'a').locator('.canvas-edit').focus();
    await page.keyboard.press('Enter');
    await expect(page.locator('#topicTitle')).toBeFocused();
    await page.locator('#topicTitle').fill('Renamed through pencil');
    await page.locator('#saveTopic').click();
    expect((await saved(page)).discussionCanvas).toEqual(before.discussionCanvas);
  });

  test('touch pencil editing and Actions toggle use usable targets', async ({ browser }) => {
    const context = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
    try {
      const page = await context.newPage();
      await boot(page, [], { state: { discussionTopics: [topic('a')] } }); await canvas(page);
      await page.locator('#canvasExpand').tap();
      const edit = card(page, 'a').locator('.canvas-edit'), menu = card(page, 'a').locator('.topic-actions');
      const trigger = menu.locator(':scope > summary');
      expect((await edit.boundingBox()).height).toBeGreaterThanOrEqual(44);
      expect((await trigger.boundingBox()).height).toBeGreaterThanOrEqual(44);
      await edit.tap(); await expect(page.locator('#topicTitle')).toBeFocused();
      await page.keyboard.press('Escape');
      await trigger.tap(); await expect(menu).toHaveAttribute('open', '');
      await trigger.tap(); await expect(menu).not.toHaveAttribute('open');
      await trigger.tap();
      await page.locator('#canvasViewport').tap({ position: { x: 5, y: 5 } });
      await expect(menu).not.toHaveAttribute('open');
    } finally { await context.close(); }
  });

  test('selected arrows delete independently, protect text editing, and persist through batch sync and reload', async ({ page }) => {
    const time = new Date('2026-06-01T12:00:00Z');
    await page.clock.install({ time });
    await page.clock.pauseAt(time);
    const state = snapshot([], { discussionTopics: [topic('a'), topic('b'), topic('c')],
      discussionCanvas: { ...layout(), arrows: [{ from: 'a', to: 'c' }, { from: 'b', to: 'c' }] } });
    const { remote, errors } = await boot(page, [], { github: true, state, remote: { state } });
    await connect(page);
    await canvas(page);
    const initial = await saved(page), hit = arrowHit(page, 'a', 'c');
    const point = await arrowPoint(hit);
    await page.mouse.click(point.x, point.y);
    await expect(hit).toHaveAttribute('aria-pressed', 'true');
    await expect(page.locator('#removeCanvasArrow')).toHaveAccessibleName('Remove arrow from Topic a to Topic c');
    expect(await saved(page)).toEqual(initial);
    await expect(page.locator('#githubSyncState')).toHaveText('Synced');
    await page.keyboard.press('Escape');
    await expect(page.locator('#removeCanvasArrow')).toBeHidden();
    await page.keyboard.press('Backspace');
    expect((await saved(page)).discussionCanvas).toEqual(initial.discussionCanvas);
    await hit.focus();
    const name = page.getByRole('textbox', { name: 'Group name', exact: true });
    await name.focus();
    await name.press('End');
    await name.press('Delete');
    await name.press('Backspace');
    await name.fill('Planning');
    await expect(page.locator('#removeCanvasArrow')).toBeHidden();
    expect((await saved(page)).discussionCanvas.arrows).toEqual(initial.discussionCanvas.arrows);
    await hit.focus();
    await page.keyboard.press('Delete');
    const removed = await saved(page);
    expect(removed.discussionTopics).toEqual(initial.discussionTopics);
    expect(removed.discussionCanvas).toEqual({ ...initial.discussionCanvas, arrows: [{ from: 'b', to: 'c' }] });
    await expect(page.locator('#canvasViewport')).toBeFocused();
    expect(remote.writes).toHaveLength(0);
    await page.clock.runFor(45000);
    await expect(page.locator('#githubSyncState')).toHaveText('Synced');
    expect(remote.state.discussionCanvas).toEqual(removed.discussionCanvas);
    await page.reload();
    await page.locator('#topicsTab').click();
    await expect(page.locator('.canvas-arrow-hit')).toHaveCount(1);
    await arrowHit(page, 'b', 'c').focus();
    await page.keyboard.press('Backspace');
    expect((await saved(page)).discussionCanvas).toEqual({ ...initial.discussionCanvas, arrows: [] });
    expect(errors).toEqual([]);
  });

  test('arrow hit areas stay behind card dragging, ports and group controls', async ({ page }) => {
    const fixture = layout();
    fixture.positions[1].y = 230;
    fixture.groups[0].height = 520;
    fixture.groups.push({ id: 'h', title: 'Crossing', x: 200, y: 340, width: 480, height: 320 });
    await boot(page, [], { state: { discussionTopics: [topic('a'), topic('b'), topic('c')], discussionCanvas: fixture } });
    await canvas(page);
    const hit = arrowHit(page, 'a', 'c');
    await hit.scrollIntoViewIfNeeded();
    const name = page.locator('[data-group="h"] input');
    await name.click({ position: { x: 5, y: 16 } });
    await expect(name).toBeFocused();
    await name.fill('Still editable');
    await name.press('Tab');
    expect((await saved(page)).discussionCanvas.groups.find(group => group.id === 'h').title).toBe('Still editable');
    const box = await card(page, 'b').boundingBox();
    await page.mouse.move(box.x + 20, box.y + 130);
    await page.mouse.down();
    await page.mouse.move(box.x + 30, box.y + 140, { steps: 4 });
    await page.mouse.up();
    expect(await position(page, 'b')).toMatchObject({ x: 366, y: 240 });
    await card(page, 'b').locator('[data-side="left"]').click();
    await expect(card(page, 'b').locator('[data-side="left"]')).toHaveAttribute('aria-pressed', 'true');
    await page.keyboard.press('Escape');
    await hit.focus();
    await card(page, 'b').locator('.topic-color-trigger').click();
    await expect(page.locator('#topicColorPopup')).toBeVisible();
    await expect(page.locator('#removeCanvasArrow')).toBeHidden();
    expect((await saved(page)).discussionCanvas.arrows).toEqual(fixture.arrows);
  });

  test('touch selects and removes a zoomed arrow while palette and delete targets remain usable', async ({ browser }) => {
    const context = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
    try {
      const page = await context.newPage();
      await boot(page, [], { state: { discussionTopics: [topic('a'), topic('b'), topic('c')], discussionCanvas: layout() } });
      await canvas(page);
      const trigger = card(page, 'a').locator('.topic-color-trigger');
      expect((await trigger.boundingBox()).width).toBeGreaterThanOrEqual(44);
      expect((await trigger.locator('svg').boundingBox()).width).toBe(14);
      for (let i = 0; i < 10; i++) await page.locator('#canvasZoomOut').click();
      const before = await saved(page), hit = arrowHit(page, 'a', 'c'), point = await arrowPoint(hit);
      await page.touchscreen.tap(point.x, point.y);
      await expect(hit).toHaveAttribute('aria-pressed', 'true');
      await page.locator('#canvasViewport').dispatchEvent('wheel', {
        ctrlKey: true, deltaY: -100, clientX: point.x, clientY: point.y,
      });
      await expect(page.locator('#canvasZoomReset')).toHaveText('61%');
      await expect(hit).toHaveAttribute('aria-pressed', 'true');
      expect(await saved(page)).toEqual(before);
      const remove = page.getByRole('button', { name: 'Remove arrow from Topic a to Topic c', exact: true });
      expect((await remove.boundingBox()).height).toBeGreaterThanOrEqual(44);
      await remove.tap();
      expect((await saved(page)).discussionCanvas).toEqual({ ...before.discussionCanvas, arrows: [] });
      expect((await saved(page)).discussionTopics).toEqual(before.discussionTopics);
      await expect(page.locator('#removeCanvasArrow')).toBeHidden();
      await page.reload();
      await page.locator('#topicsTab').click();
      await expect(page.locator('.canvas-arrow-hit')).toHaveCount(0);
      await page.locator('#topicListView').click();
      await page.setViewportSize({ width: 320, height: 844 });
      expect(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth)).toBe(false);
    } finally { await context.close(); }
  });

  test('zoom buttons change exactly five percentage points, clamp wheel values and preserve local anchors without uploads', async ({ page }) => {
    await page.setViewportSize({ width: 900, height: 900 });
    const time = new Date('2026-06-01T12:00:00Z');
    await page.clock.install({ time }); await page.clock.pauseAt(time);
    const state = snapshot([], { discussionTopics: [topic('a'), topic('b'), topic('c')], discussionCanvas: layout() });
    const { remote } = await boot(page, [], { github: true, state, remote: { state } });
    await connect(page); await canvas(page);
    const before = await saved(page);
    const plus = page.getByRole('button', { name: 'Zoom in by 5%', exact: true });
    const minus = page.getByRole('button', { name: 'Zoom out by 5%', exact: true });
    const viewport = page.locator('#canvasViewport');
    const zoom = async () => {
      await page.clock.runFor(300);
      return page.evaluate(key => JSON.parse(localStorage.getItem(key)).canvasZoom, viewKey);
    };
    const center = () => viewport.evaluate(el => {
      const scale = new DOMMatrix(getComputedStyle(el.querySelector('#topicCanvas')).transform).a;
      return { x: (el.scrollLeft + el.clientWidth / 2) / scale, y: (el.scrollTop + el.clientHeight / 2) / scale };
    });
    await viewport.evaluate(el => { el.scrollLeft = 100; el.scrollTop = 100; });
    const anchor = await center();
    await plus.focus(); await page.keyboard.press('Enter');
    await expect(plus).toBeFocused();
    await expect(page.locator('#canvasZoomReset')).toHaveText('105%');
    expect(await zoom()).toBe(1.05);
    const moved = await center();
    expect(Math.abs(moved.x - anchor.x)).toBeLessThan(1);
    expect(Math.abs(moved.y - anchor.y)).toBeLessThan(1);
    await page.keyboard.press('Space');
    expect(await zoom()).toBe(1.1);
    await page.locator('#canvasZoomReset').click();
    await minus.click();
    expect(await zoom()).toBe(.95);
    await page.locator('#canvasZoomReset').click();
    await viewport.dispatchEvent('wheel', { ctrlKey: true, deltaY: -Math.log(.63) / .002 });
    expect(await zoom()).toBe(.63);
    await plus.click(); expect(await zoom()).toBe(.68);
    await minus.click(); expect(await zoom()).toBe(.63);
    for (let i = 0; i < 8; i++) await minus.click();
    expect(await zoom()).toBe(.25);
    await expect(minus).toBeDisabled();
    await page.locator('#canvasZoomReset').click();
    await viewport.dispatchEvent('wheel', { metaKey: true, deltaY: -Math.log(1.98) / .002 });
    expect(await zoom()).toBe(1.98);
    await plus.click();
    expect(await zoom()).toBe(2);
    await expect(plus).toBeDisabled();
    await minus.click();
    expect(await zoom()).toBe(1.95);
    await page.clock.runFor(45000);
    expect(remote.writes).toHaveLength(0);
    expect(await saved(page)).toEqual(before);
    await page.reload(); await page.locator('#topicsTab').click();
    await expect(page.locator('#canvasZoomReset')).toHaveText('195%');
    await page.locator('#canvasZoomReset').click();
    expect(await zoom()).toBe(1);
    expect(await saved(page)).toEqual(before);
  });

  test('zoom is browser-only and scaled card/group dragging uses shared coordinates', async ({ page }) => {
    const time = new Date('2026-06-01T12:00:00Z');
    await page.clock.install({ time });
    await page.clock.pauseAt(time);
    const state = snapshot([], { discussionTopics: [topic('a'), topic('b'), topic('c')], discussionCanvas: layout() });
    const { remote } = await boot(page, [], { github: true, state, remote: { state } });
    await connect(page);
    await canvas(page);
    const before = await saved(page);
    for (let i = 0; i < 10; i++) await page.locator('#canvasZoomOut').click();
    await expect(page.locator('#canvasZoomReset')).toHaveText('50%');
    expect(await saved(page)).toEqual(before);
    await page.clock.runFor(45000);
    expect(remote.writes).toHaveLength(0);
    await expect(page.locator('#githubSyncState')).toHaveText('Synced');
    expect(await page.evaluate(key => JSON.parse(localStorage.getItem(key)).canvasZoom, viewKey)).toBe(0.5);
    await page.locator('[data-canvas-move="group"]').scrollIntoViewIfNeeded();
    const box = await page.locator('[data-canvas-move="group"]').boundingBox();
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await page.mouse.down();
    await page.mouse.move(box.x + box.width / 2 + 40, box.y + box.height / 2 + 30, { steps: 5 });
    await page.mouse.up();
    expect(await position(page, 'a')).toMatchObject({ x: 120, y: 140 });
    expect(await position(page, 'b')).toMatchObject({ x: 436, y: 140 });
    await card(page, 'c').scrollIntoViewIfNeeded();
    const c = await card(page, 'c').locator('h3').boundingBox();
    await page.mouse.move(c.x + 15, c.y + 5);
    await page.mouse.down();
    await page.mouse.move(c.x + 45, c.y + 25, { steps: 4 });
    await page.mouse.up();
    expect(await position(page, 'c')).toMatchObject({ x: 800, y: 120 });
    const arranged = await saved(page), rect = await page.locator('#canvasViewport').boundingBox();
    await page.locator('#canvasViewport').dispatchEvent('wheel', {
      ctrlKey: true, deltaY: -100, clientX: rect.x + 250, clientY: rect.y + 150,
    });
    await expect(page.locator('#canvasZoomReset')).toHaveText('61%');
    expect(await saved(page)).toEqual(arranged);
    await page.locator('#canvasZoomReset').click();
    await expect(page.locator('#canvasZoomReset')).toHaveText('100%');
    for (let i = 0; i < 20; i++) await page.locator('#canvasZoomIn').click();
    await expect(page.locator('#canvasZoomIn')).toBeDisabled();
    for (let i = 0; i < 35; i++) await page.locator('#canvasZoomOut').click();
    await expect(page.locator('#canvasZoomOut')).toBeDisabled();
    expect(await saved(page)).toEqual(arranged);
    await page.clock.runFor(300);
    await page.reload();
    await page.locator('#topicsTab').click();
    await expect(page.locator('#canvasZoomReset')).toHaveText('25%');
  });

  test('edge-dot dragging at zoom creates arrows; invalid drops and Escape preserve data', async ({ page }) => {
    await boot(page, [], { state: { discussionTopics: [topic('a'), topic('b')] } });
    await canvas(page);
    for (let i = 0; i < 10; i++) await page.locator('#canvasZoomOut').click();
    await card(page, 'a').focus();
    const port = card(page, 'a').locator('[data-side="right"]');
    await port.dragTo(card(page, 'b'));
    expect((await saved(page)).discussionCanvas.arrows).toEqual([{ from: 'a', to: 'b' }]);
    const before = await saved(page);
    await port.dragTo(card(page, 'b'));
    expect(await saved(page)).toEqual(before);
    await port.dragTo(card(page, 'a'));
    expect(await saved(page)).toEqual(before);
    await card(page, 'b').focus();
    const source = await card(page, 'b').locator('[data-side="bottom"]').boundingBox();
    await page.mouse.move(source.x + source.width / 2, source.y + source.height / 2);
    await page.mouse.down();
    await page.mouse.move(source.x + 70, source.y + 100, { steps: 4 });
    await expect(page.locator('#canvasArrowPreview')).toHaveCount(1);
    await page.keyboard.press('Escape');
    await page.mouse.up();
    await expect(page.locator('#canvasArrowPreview')).toHaveCount(0);
    expect(await saved(page)).toEqual(before);
    await connectCards(page, 'b', 'a');
    expect((await saved(page)).discussionCanvas.arrows).toEqual([{ from: 'a', to: 'b' }, { from: 'b', to: 'a' }]);
    await expect(page.getByRole('button', { name: 'Add arrow', exact: true })).toHaveCount(0);
    await expect(page.getByLabel(/Arrow destination/)).toHaveCount(0);
  });

  test('touch can drag an edge dot or tap source and destination after zooming', async ({ browser }) => {
    const context = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
    try {
      const page = await context.newPage();
      await boot(page, [], { state: { discussionTopics: [topic('a'), topic('b')] } });
      await canvas(page);
      for (let i = 0; i < 10; i++) await page.locator('#canvasZoomOut').click();
      await card(page, 'a').locator('h3').tap();
      await card(page, 'a').locator('[data-side="right"]').scrollIntoViewIfNeeded();
      const from = await card(page, 'a').locator('[data-side="right"]').boundingBox(), to = await card(page, 'b').boundingBox();
      expect(from.width).toBeGreaterThanOrEqual(44);
      const client = await context.newCDPSession(page);
      await client.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: from.x + from.width / 2, y: from.y + from.height / 2 }] });
      await client.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: to.x + to.width / 2, y: to.y + to.height / 2 }] });
      await client.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
      expect((await saved(page)).discussionCanvas.arrows).toEqual([{ from: 'a', to: 'b' }]);
      await card(page, 'b').locator('h3').tap();
      await card(page, 'b').locator('[data-side="left"]').tap();
      await card(page, 'a').locator('h3').tap();
      expect((await saved(page)).discussionCanvas.arrows).toEqual([{ from: 'a', to: 'b' }, { from: 'b', to: 'a' }]);
      expect(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth)).toBe(false);
    } finally { await context.close(); }
  });

  test('maximum canvas coordinates clamp keyboard movement and remain importable', async ({ page, browser }) => {
    await boot(page, [], { state: { discussionTopics: [topic('a')],
      discussionCanvas: { ...emptyCanvas(), positions: [{ topicId: 'a', x: 7690, y: 7734 }] } } });
    await canvas(page);
    await keyMove(page, handle(page, 'a'), 'Shift+ArrowRight');
    await keyMove(page, handle(page, 'a'), 'Shift+ArrowDown');
    expect(await position(page, 'a')).toEqual({ topicId: 'a', x: 7700, y: 7744 });
    const backup = await exportBackup(page);
    const context = await browser.newContext();
    try {
      const fresh = await context.newPage();
      await boot(fresh, []);
      await importTickets(fresh, backup);
      expect(await position(fresh, 'a')).toEqual({ topicId: 'a', x: 7700, y: 7744 });
      await importTickets(fresh, { ...backup, discussionCanvas: {
        ...emptyCanvas(), positions: [{ topicId: 'a', x: 7701, y: 7744 }]
      } });
      await expect(fresh.locator('#toast')).toContainText('Invalid canvas position');
      expect(await position(fresh, 'a')).toEqual({ topicId: 'a', x: 7700, y: 7744 });
    } finally { await context.close(); }
  });

  test('default hand panning and in-page expansion preserve zoom, drafts and shared data', async ({ page }) => {
    await page.setViewportSize({ width: 900, height: 900 });
    const time = new Date('2026-06-01T12:00:00Z');
    await page.clock.install({ time });
    await page.clock.pauseAt(time);
    const fixture = layout();
    fixture.positions[2] = { topicId: 'c', x: 2000, y: 1400 };
    const state = snapshot([], { discussionTopics: [topic('a'), topic('b'), topic('c')], discussionCanvas: fixture });
    const { remote, errors } = await boot(page, [], { github: true, state, remote: { state } });
    await connect(page);
    await canvas(page);
    const before = await saved(page), viewport = page.locator('#canvasViewport');
    for (const zoom of [50, 150]) {
      await page.locator('#canvasZoomReset').click();
      for (let i = 0; i < 10; i++) await page.locator(zoom === 50 ? '#canvasZoomOut' : '#canvasZoomIn').click();
      await viewport.scrollIntoViewIfNeeded();
      await viewport.evaluate(el => { el.scrollLeft = 200; el.scrollTop = 100; });
      const rect = await viewport.boundingBox(), x = rect.x + 500, y = rect.y + 450;
      await expect(viewport).toHaveCSS('cursor', 'grab');
      await page.mouse.move(x, y);
      await page.mouse.down();
      await expect(viewport).toHaveCSS('cursor', 'grabbing');
      await page.mouse.move(x - 80, y - 50, { steps: 4 });
      await page.mouse.up();
      expect(await viewport.evaluate(el => [el.scrollLeft, el.scrollTop])).toEqual([280, 150]);
      await page.mouse.move(x, y);
      await page.mouse.down();
      await page.mouse.move(x + 20, y + 20, { steps: 3 });
      await page.keyboard.press('Escape');
      await page.mouse.up();
      expect(await viewport.evaluate(el => [el.scrollLeft, el.scrollTop])).toEqual([280, 150]);
      await expect(viewport).toHaveCSS('cursor', 'grab');
    }
    await page.locator('#canvasExpand').scrollIntoViewIfNeeded();
    const scroll = await page.evaluate(() => scrollY);
    await page.locator('#canvasExpand').click();
    const panel = page.getByRole('dialog', { name: 'Expanded discussion canvas' });
    const bounds = await panel.boundingBox();
    expect(bounds).toMatchObject({ x: 12, y: 12, width: 876, height: 876 });
    expect(await page.evaluate(() => document.fullscreenElement)).toBeNull();
    await expect(page.locator('#canvasZoomReset')).toHaveText('150%');
    expect(await viewport.evaluate(el => [el.scrollLeft, el.scrollTop])).toEqual([280, 150]);
    await card(page, 'a').getByRole('button', { name: 'Edit', exact: true }).click();
    await page.locator('#topicTitle').fill('Unsubmitted title');
    await page.keyboard.press('Escape');
    await expect(page.locator('#topicModal')).not.toHaveClass(/show/);
    await expect(panel).toBeVisible();
    await page.locator('#addCanvasGroup').focus();
    await page.keyboard.press('Shift+Tab');
    expect(await panel.evaluate(panel => panel.contains(document.activeElement))).toBe(true);
    const name = page.locator('[data-group="g"] input');
    await name.fill('');
    await page.locator('#canvasExpand').click();
    await expect(name).toHaveValue('');
    await expect(name).toHaveAttribute('aria-invalid', 'true');
    expect(await page.evaluate(() => scrollY)).toBe(scroll);
    await name.fill('Planning');
    await name.press('Tab');
    await page.locator('#canvasExpand').click();
    const resize = page.locator('[data-canvas-move="resize"]');
    await resize.focus();
    await page.keyboard.press('Space');
    await page.keyboard.press('ArrowRight');
    await page.keyboard.press('Escape');
    await expect(panel).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(page.locator('#canvasExpand')).toHaveAttribute('aria-pressed', 'false');
    expect(await saved(page)).toEqual(before);
    await page.clock.runFor(45000);
    expect(remote.writes).toHaveLength(0);
    expect(errors).toEqual([]);
  });

  test('native touch and keyboard scrolling coexist with touch multi-card movement', async ({ browser }) => {
    const context = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
    try {
      const page = await context.newPage(), fixture = layout();
      fixture.groups[0].width = 1000;
      fixture.positions[2] = { topicId: 'c', x: 2000, y: 1400 };
      await boot(page, [], { state: { discussionTopics: [topic('a'), topic('b'), topic('c')], discussionCanvas: fixture } });
      await canvas(page);
      const before = await saved(page), viewport = page.locator('#canvasViewport');
      await viewport.scrollIntoViewIfNeeded();
      await viewport.evaluate(el => { el.scrollLeft = 300; el.scrollTop = 500; });
      const rect = await viewport.boundingBox(), client = await context.newCDPSession(page);
      const x = rect.x + 280, y = rect.y + 250;
      await client.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y }] });
      for (let i = 1; i <= 5; i++) {
        await client.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: x - i * 20, y: y - i * 16 }] });
        await page.waitForTimeout(20);
      }
      await page.waitForTimeout(80);
      await client.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
      await expect.poll(() => viewport.evaluate(el => el.scrollTop)).toBeGreaterThan(540);
      await expect.poll(() => viewport.evaluate(el => el.scrollLeft)).toBeGreaterThan(340);
      await expect(viewport).not.toHaveClass(/canvas-panning/);
      expect(await saved(page)).toEqual(before);
      await viewport.focus();
      const top = await viewport.evaluate(el => el.scrollTop);
      await page.keyboard.press('ArrowDown');
      await expect.poll(() => viewport.evaluate(el => el.scrollTop)).toBeGreaterThan(top);
      for (let i = 0; i < 10; i++) await page.locator('#canvasZoomOut').click();
      await viewport.evaluate(el => { el.scrollLeft = 0; el.scrollTop = 0; });
      await card(page, 'a').getByRole('checkbox').tap();
      await card(page, 'b').getByRole('checkbox').tap();
      await card(page, 'a').scrollIntoViewIfNeeded();
      const box = await card(page, 'a').locator('h3').boundingBox();
      await client.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: box.x + 45, y: box.y + 5 }] });
      await client.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: box.x + 65, y: box.y + 15 }] });
      await client.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
      expect(await position(page, 'a')).toMatchObject({ x: 80, y: 100, groupId: 'g' });
      expect(await position(page, 'b')).toMatchObject({ x: 396, y: 100, groupId: 'g' });
      const resize = page.locator('[data-canvas-move="resize"]');
      await resize.scrollIntoViewIfNeeded();
      const grip = await resize.boundingBox(), rx = grip.x + grip.width / 2, ry = grip.y + grip.height / 2;
      await client.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: rx, y: ry }] });
      await client.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: rx + 20, y: ry + 20 }] });
      await client.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
      expect((await saved(page)).discussionCanvas.groups[0]).toMatchObject({ width: 1040, height: 400 });
      await page.locator('#canvasExpand').tap();
      await page.getByRole('button', { name: 'Color for group Planning: No color', exact: true }).tap();
      for (const name of ['Cyan', 'Lime', 'Magenta']) {
        await page.getByRole('dialog', { name: 'Group color', exact: true }).getByRole('radio', { name, exact: true }).tap();
        expect((await saved(page)).discussionCanvas.groups[0].color).toBe(name.toLowerCase());
      }
      expect((await saved(page)).discussionTopics).toEqual(before.discussionTopics);
      await page.keyboard.press('Escape');
      const grouped = await saved(page), toggle = page.locator('.canvas-group-toggle');
      await page.locator('#canvasZoomReset').tap();
      expect((await toggle.boundingBox()).height).toBeGreaterThanOrEqual(44);
      await toggle.tap();
      await expect(card(page, 'a')).toHaveCount(0);
      for (let i = 0; i < 10; i++) await page.locator('#canvasZoomOut').tap();
      await toggle.tap();
      await expect(card(page, 'a')).toBeVisible();
      expect(await saved(page)).toEqual(grouped);
      await page.locator('#canvasExpand').tap();
    } finally { await context.close(); }
  });

  test('collapsed group touch drag and cancellation retain toggle and topic palette access', async ({ browser }) => {
    const context = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
    try {
      const page = await context.newPage();
      await boot(page, [], { state: { discussionTopics: [topic('a'), topic('b'), topic('c')], discussionCanvas: layout() } });
      await canvas(page); await page.locator('#canvasExpand').tap();
      const toggle = page.locator('.canvas-group-toggle');
      await toggle.tap();
      for (let i = 0; i < 10; i++) await page.locator('#canvasZoomOut').tap();
      const grouped = await saved(page), client = await context.newCDPSession(page);
      for (const cancel of [true, false]) {
        const name = page.locator('.canvas-group-name');
        await name.scrollIntoViewIfNeeded();
        const box = await name.boundingBox(), x = box.x + 8, y = box.y + 4;
        await client.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y }] });
        await page.waitForTimeout(50);
        await client.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: x + 20, y: y + 10 }] });
        expect(await saved(page)).toEqual(grouped);
        await page.waitForTimeout(50);
        await client.send('Input.dispatchTouchEvent', { type: cancel ? 'touchCancel' : 'touchEnd', touchPoints: [] });
        if (cancel) expect(await saved(page)).toEqual(grouped);
      }
      const after = await saved(page);
      expect(after.discussionCanvas.groups[0]).toEqual({ ...grouped.discussionCanvas.groups[0], x: 64, y: 44 });
      expect(after.discussionCanvas.positions).toEqual(grouped.discussionCanvas.positions.map(p =>
        p.groupId === 'g' ? { ...p, x: p.x + 40, y: p.y + 20 } : p));
      await client.detach();
      await toggle.tap();
      await expect(card(page, 'a')).toBeVisible();
      expect(await saved(page)).toEqual(after);
      await card(page, 'a').locator('.topic-color-trigger').tap();
      await page.getByRole('dialog', { name: 'Topic color', exact: true }).getByRole('radio', { name: 'Cyan', exact: true }).tap();
      await page.keyboard.press('Escape');
      await expect(card(page, 'a')).toHaveAttribute('data-topic-color', 'cyan');
      expect((await saved(page)).discussionCanvas.groups[0].color).toBeUndefined();
      await page.locator('#canvasExpand').tap();
    } finally { await context.close(); }
  });

  test('multi-selection keeps offsets and membership, cancels safely, and drops filtered selections', async ({ page }) => {
    const fixture = layout();
    fixture.groups[0].width = 1000;
    fixture.groups[0].height = 800;
    await boot(page, [], { state: { discussionTopics: [topic('a'), topic('b'), topic('c')], discussionCanvas: fixture } });
    await canvas(page);
    const before = await saved(page);
    await card(page, 'a').locator('h3').click();
    await card(page, 'b').locator('h3').click({ modifiers: ['Shift'] });
    await expect(card(page, 'a').getByRole('checkbox')).toBeChecked();
    await expect(card(page, 'b').getByRole('checkbox')).toBeChecked();
    await card(page, 'b').locator('h3').click({ modifiers: ['Shift'] });
    await expect(card(page, 'b').getByRole('checkbox')).not.toBeChecked();
    await card(page, 'a').getByRole('checkbox').focus();
    for (let i = 0; i < 12 && !await card(page, 'b').evaluate(el => el === document.activeElement); i++) {
      await page.keyboard.press('Tab');
    }
    await expect(card(page, 'b')).toBeFocused();
    await page.keyboard.press('Shift+Space');
    await expect(card(page, 'a').getByRole('checkbox')).toBeChecked();
    await expect(card(page, 'b').getByRole('checkbox')).toBeChecked();
    await page.keyboard.press('Shift+Space');
    await card(page, 'c').getByRole('checkbox').check();
    await card(page, 'c').press('Shift+Space');
    await expect(card(page, 'c').getByRole('checkbox')).not.toBeChecked();
    await card(page, 'c').press('Shift+Space');
    expect(await saved(page)).toEqual(before);
    for (let i = 0; i < 10; i++) await page.locator('#canvasZoomOut').click();
    const box = await card(page, 'a').locator('h3').boundingBox();
    await page.mouse.move(box.x + 10, box.y + 5);
    await page.mouse.down();
    await page.mouse.move(box.x + 40, box.y + 25, { steps: 4 });
    await page.mouse.up();
    expect(await position(page, 'a')).toMatchObject({ x: 100, y: 120, groupId: 'g' });
    expect(await position(page, 'c')).toEqual({ topicId: 'c', x: 800, y: 120 });
    const moved = await saved(page);
    await keyMove(page, card(page, 'a'), 'ArrowRight', 'Escape');
    expect(await saved(page)).toEqual(moved);
    await page.locator('#topicSearch').fill('Topic a');
    await keyMove(page, card(page, 'a'), 'ArrowRight');
    expect(await position(page, 'a')).toMatchObject({ x: 120 });
    expect(await position(page, 'c')).toEqual({ topicId: 'c', x: 800, y: 120 });
    await page.locator('#topicSearch').fill('');
    await expect(card(page, 'c').getByRole('checkbox')).not.toBeChecked();
    await card(page, 'b').getByRole('checkbox').check();
    await keyMove(page, card(page, 'a'), 'Shift+ArrowLeft');
    expect(await position(page, 'a')).toMatchObject({ x: 24, groupId: 'g' });
    expect(await position(page, 'b')).toMatchObject({ x: 260, groupId: 'g' });
    expect((await saved(page)).discussionTopics).toEqual(before.discussionTopics);
    await page.locator('#canvasViewport').click({ position: { x: 5, y: 5 } });
    await expect(page.locator('.canvas-select input:checked')).toHaveCount(0);
  });

  test('group resizing and independent colors share safely with reload, backup and conflicts', async ({ page, browser }) => {
    const time = new Date('2026-06-01T12:00:00Z');
    await page.clock.install({ time });
    await page.clock.pauseAt(time);
    const topics = [topic('a', { color: 'blue' }), topic('b', { color: 'pink' }), topic('c')];
    const state = snapshot([], { discussionTopics: topics, discussionCanvas: layout() });
    const { remote } = await boot(page, [], { github: true, state, remote: { state } });
    await connect(page);
    await canvas(page);
    await page.locator('#topicSearch').fill('Topic a');
    for (let i = 0; i < 10; i++) await page.locator('#canvasZoomOut').click();
    await page.locator('#canvasExpand').click();
    const before = await saved(page), resize = page.locator('[data-canvas-move="resize"]');
    for (const cancel of [true, false]) {
      const box = await resize.boundingBox(), x = box.x + box.width / 2, y = box.y + box.height / 2;
      await page.mouse.move(x, y);
      await page.mouse.down();
      await page.mouse.move(x - 200, y - 120, { steps: 5 });
      expect(await saved(page)).toEqual(before);
      if (cancel) await page.keyboard.press('Escape');
      await page.mouse.up();
      if (cancel) expect(await saved(page)).toEqual(before);
    }
    expect((await saved(page)).discussionCanvas.groups[0]).toMatchObject({ width: 632, height: 320 });
    expect((await saved(page)).discussionCanvas.positions).toEqual(before.discussionCanvas.positions);
    await keyMove(page, resize, 'Shift+ArrowRight');
    expect((await saved(page)).discussionCanvas.groups[0].width).toBe(732);
    const trigger = page.locator('[data-color-group="g"]').filter({ has: page.locator('svg') });
    await trigger.click();
    const palette = page.getByRole('dialog', { name: 'Group color', exact: true });
    for (const name of ['Purple', 'No color', 'Green']) {
      await palette.getByRole('radio', { name, exact: true }).check();
      await expect(palette.getByRole('radio', { name, exact: true })).toBeChecked();
    }
    expect((await saved(page)).discussionTopics).toEqual(topics);
    expect((await saved(page)).discussionCanvas.groups[0].color).toBe('green');
    await page.keyboard.press('Escape');
    await expect(page.locator('#canvasExpand')).toHaveAttribute('aria-pressed', 'true');
    await page.locator('#canvasExpand').click();
    await page.clock.runFor(45000);
    await expect(page.locator('#githubSyncState')).toHaveText('Synced');
    expect(remote.writes).toHaveLength(1);
    expect(remote.state.discussionCanvas).toEqual((await saved(page)).discussionCanvas);
    await trigger.click();
    await palette.getByRole('radio', { name: 'Purple', exact: true }).check();
    await page.keyboard.press('Escape');
    const localCanvas = (await saved(page)).discussionCanvas;
    remote.state.discussionCanvas.groups[0].color = 'orange';
    remote.sha = 'fixture-group-conflict';
    await page.locator('#syncGithub').click();
    await expect(page.locator('#githubSyncState')).toHaveText('Conflict');
    await page.locator('#loadGithubUpdates').click();
    await expect(page.locator('#githubSyncState')).toHaveText('Synced');
    const recoveries = await page.evaluate(() => Object.keys(localStorage).filter(key => key.includes('_conflict_backup_'))
      .map(key => JSON.parse(localStorage.getItem(key))));
    expect(recoveries.at(-1).discussionCanvas).toEqual(localCanvas);
    await page.reload();
    await page.locator('#topicsTab').click();
    expect((await saved(page)).discussionCanvas.groups[0]).toMatchObject({ width: 732, height: 320, color: 'orange' });
    const backup = await exportBackup(page), context = await browser.newContext();
    try {
      const fresh = await context.newPage();
      await boot(fresh, []);
      await importTickets(fresh, backup);
      expect((await saved(fresh)).discussionCanvas).toEqual(backup.discussionCanvas);
      const invalid = structuredClone(backup);
      invalid.discussionCanvas.groups[0].color = 'invalid';
      await importTickets(fresh, invalid);
      await expect(fresh.locator('#toast')).toContainText('Invalid canvas group color');
      expect((await saved(fresh)).discussionCanvas).toEqual(backup.discussionCanvas);
    } finally { await context.close(); }
  });

  for (const expanded of [false, true]) {
    test('group selected encloses only visible selections and syncs ' + (expanded ? 'expanded at 50%' : 'normal'), async ({ page }) => {
      const time = new Date('2026-06-01T12:00:00Z');
      await page.clock.install({ time }); await page.clock.pauseAt(time);
      const fixture = layout();
      fixture.groups[0].color = 'purple';
      fixture.positions.push({ topicId: 'd', x: 500, y: 140 });
      const topics = [topic('a', { title: 'Pick a' }), topic('b'), topic('c', { title: 'Pick c' }), topic('d', { title: 'Pick d' })];
      const state = snapshot([], { discussionTopics: topics, discussionCanvas: fixture });
      const { remote } = await boot(page, [], { github: true, state, remote: { state } });
      await connect(page); await canvas(page);
      for (const id of ['a', 'b', 'c']) {
        await card(page, id).getByRole('checkbox').focus();
        await page.keyboard.press('Space');
      }
      await page.locator('#topicSearch').fill('Pick');
      if (expanded) {
        for (let i = 0; i < 10; i++) await page.locator('#canvasZoomOut').click();
        await page.locator('#canvasExpand').click();
      }
      await page.getByRole('button', { name: 'Group selected', exact: true }).click();
      const result = (await saved(page)).discussionCanvas, group = result.groups[1];
      expect(result.groups[0]).toEqual(fixture.groups[0]);
      expect(result.positions).toEqual(fixture.positions.map(p => ['a', 'c'].includes(p.topicId) ? { ...p, groupId: group.id } : p));
      expect(group).toMatchObject({ x: 24, y: 24, width: 1032, height: 328 });
      expect(result.arrows).toEqual(fixture.arrows);
      expect((await saved(page)).discussionTopics).toEqual(topics);
      const name = page.locator('.canvas-group[data-group="' + group.id + '"] input');
      await expect(name).toBeFocused();
      await name.fill('Selected work'); await name.press('Tab');
      expect(remote.writes).toHaveLength(0);
      await page.clock.runFor(45000);
      await expect(page.locator('#githubSyncState')).toHaveText('Synced');
      expect(remote.writes).toHaveLength(1);
      expect(remote.state.discussionCanvas).toEqual((await saved(page)).discussionCanvas);
      await page.reload(); await page.locator('#topicsTab').click();
      expect((await saved(page)).discussionCanvas.groups[1].title).toBe('Selected work');
    });
  }

  test('one visible selection still creates an empty group', async ({ page }) => {
    const fixture = layout();
    await boot(page, [], { state: { discussionTopics: [topic('a'), topic('b'), topic('c')], discussionCanvas: fixture } });
    await canvas(page);
    for (const id of ['a', 'b']) await card(page, id).getByRole('checkbox').check();
    await page.locator('#topicSearch').fill('Topic a');
    await expect(page.locator('#addCanvasGroup')).toHaveText('+ Group');
    await page.locator('#addCanvasGroup').click();
    const result = (await saved(page)).discussionCanvas;
    expect(result.groups).toHaveLength(2);
    expect(result.positions).toEqual(fixture.positions);
    await expect(page.locator('.canvas-group[data-group="' + result.groups[1].id + '"] input')).toBeFocused();
  });

  for (const fits of [false, true]) {
    test('group selected at world edges ' + (fits ? 'shifts only enough for its title' : 'fails atomically'), async ({ page }) => {
      const fixture = { ...emptyCanvas(), positions: [{ topicId: 'a', x: 0, y: 0 },
        { topicId: 'b', x: 7700, y: fits ? 7696 : 7744 }], arrows: [{ from: 'a', to: 'b' }] };
      await boot(page, [], { state: { discussionTopics: [topic('a'), topic('b')], discussionCanvas: fixture } });
      await canvas(page);
      for (const id of ['a', 'b']) await card(page, id).getByRole('checkbox').check();
      const before = await saved(page);
      await page.locator('#addCanvasGroup').click();
      if (!fits) {
        await expect(page.locator('#toast')).toContainText('no room for the group title');
        expect(await saved(page)).toEqual(before);
      } else {
        const result = (await saved(page)).discussionCanvas, group = result.groups[0];
        expect(group).toMatchObject({ x: 0, y: 0, width: 8000, height: 8000 });
        expect(result.positions).toEqual(fixture.positions.map(p => ({ ...p, y: p.y + 48, groupId: group.id })));
        expect(result.arrows).toEqual(fixture.arrows);
        await page.reload(); await page.locator('#topicsTab').click();
        expect((await saved(page)).discussionCanvas).toEqual(result);
      }
    });
  }

  test('collapsed groups are local, filter-aware, independently keyed and cannot absorb drops', async ({ page }) => {
    const time = new Date('2026-06-01T12:00:00Z');
    await page.clock.install({ time }); await page.clock.pauseAt(time);
    const fixture = layout();
    fixture.groups.push({ ...fixture.groups[0], id: 'h', x: 1200, color: 'yellow' });
    fixture.positions.find(p => p.topicId === 'c').x = 1216;
    fixture.positions.find(p => p.topicId === 'c').groupId = 'h';
    fixture.positions.push({ topicId: 'd', x: 740, y: 80 });
    fixture.arrows.push({ from: 'c', to: 'd' });
    const state = snapshot([], { discussionTopics: ['a', 'b', 'c', 'd'].map(id => topic(id)), discussionCanvas: fixture });
    const { remote, errors } = await boot(page, [], { github: true, state, remote: { state } });
    await connect(page); await canvas(page);
    const before = await saved(page);
    const frame = page.locator('.canvas-group[data-group="g"]'), other = page.locator('.canvas-group[data-group="h"]');
    for (const id of ['a', 'c', 'd']) await card(page, id).getByRole('checkbox').check();
    await frame.getByRole('button', { name: 'Collapse group Planning', exact: true }).click();
    await expect(card(page, 'a')).toHaveCount(0); await expect(card(page, 'b')).toHaveCount(0);
    for (const id of ['c', 'd']) await expect(card(page, id).getByRole('checkbox')).toBeChecked();
    await expect(frame.locator('[data-canvas-move="group"]')).toHaveCount(1);
    await expect(frame.locator('[data-canvas-move="resize"]')).toHaveCount(0);
    await expect(other.locator('.canvas-group-toggle')).toHaveAttribute('aria-expanded', 'true');
    await expect(arrowHit(page, 'a', 'c')).toHaveCount(0);
    await expect(arrowHit(page, 'c', 'd')).toHaveCount(1);
    expect(await frame.evaluate(el => [el.offsetWidth, el.offsetHeight])).toEqual([300, 48]);
    const viewport = page.locator('#canvasViewport');
    await viewport.evaluate(el => { el.scrollLeft = 200; });
    const box = await viewport.boundingBox();
    await page.mouse.move(box.x + 100, box.y + 200); await page.mouse.down();
    await page.mouse.move(box.x + 50, box.y + 200); await page.mouse.up();
    expect(await viewport.evaluate(el => el.scrollLeft)).toBe(250);
    await page.locator('#canvasZoomOut').click(); await page.locator('#canvasExpand').click();
    await expect(frame.locator('.canvas-group-toggle')).toHaveAttribute('aria-expanded', 'false');
    await page.locator('#canvasExpand').click();
    await page.locator('#topicSearch').fill('Topic a');
    await expect(page.locator('.canvas-card, .canvas-empty')).toHaveCount(0);
    await page.clock.runFor(45000);
    expect(remote.writes).toHaveLength(0);
    expect(await saved(page)).toEqual(before);
    await page.reload(); await page.locator('#topicsTab').click();
    await expect(frame.locator('.canvas-group-toggle')).toHaveAttribute('aria-expanded', 'false');
    await frame.locator('.canvas-group-toggle').press('Enter');
    await expect(card(page, 'a')).toHaveCount(1); await expect(card(page, 'b')).toHaveCount(0);
    await page.locator('#topicSearch').fill('');
    expect(await saved(page)).toEqual(before);
    await card(page, 'a').locator('[data-side="right"]').focus(); await page.keyboard.press('Enter');
    await frame.locator('.canvas-group-toggle').click();
    await expect(frame.locator('.canvas-group-toggle')).toBeFocused();
    await keyMove(page, card(page, 'd'), 'Shift+ArrowLeft');
    for (let i = 0; i < 5; i++) await keyMove(page, card(page, 'd'), 'Shift+ArrowLeft');
    expect(await position(page, 'd')).toEqual({ topicId: 'd', x: 140, y: 80 });
    await card(page, 'c').getByRole('checkbox').check();
    await page.getByRole('button', { name: 'Group selected', exact: true }).click();
    const result = (await saved(page)).discussionCanvas, group = result.groups.at(-1);
    expect(result.positions.filter(p => p.groupId === group.id).map(p => p.topicId)).toEqual(['c', 'd']);
    expect(result.positions.filter(p => p.groupId === 'g')).toEqual(fixture.positions.filter(p => p.groupId === 'g'));
    expect(result.arrows).toEqual(fixture.arrows);
    expect(errors).toEqual([]);
  });

  for (const expanded of [false, true]) {
    test('collapsed group moves all members and saves only on completion ' + (expanded ? 'expanded' : 'normal'), async ({ page }) => {
      const time = new Date('2026-06-01T12:00:00Z');
      await page.clock.install({ time }); await page.clock.pauseAt(time);
      const state = snapshot([], { discussionTopics: [topic('a'), topic('b'), topic('c')], discussionCanvas: layout() });
      const { remote, errors } = await boot(page, [], { github: true, state, remote: { state } });
      await connect(page); await canvas(page);
      await page.locator('#topicSearch').fill('Topic a');
      for (let i = 0; i < 10; i++) await page.locator('#canvasZoomOut').click();
      if (expanded) await page.locator('#canvasExpand').click();
      const frame = page.locator('.canvas-group[data-group="g"]');
      await frame.locator('.canvas-group-toggle').click();
      const strip = frame.locator('[data-canvas-move="group"]'), before = await saved(page);
      await expect(card(page, 'a')).toHaveCount(0);
      for (const cancel of [true, false]) {
        const box = await frame.locator('.canvas-group-name').boundingBox();
        await page.mouse.move(box.x + 10, box.y + 5); await page.mouse.down();
        await page.mouse.move(box.x + 40, box.y + 25, { steps: 4 });
        expect(await saved(page)).toEqual(before);
        if (cancel) await page.keyboard.press('Escape');
        await page.mouse.up();
        if (cancel) expect(await saved(page)).toEqual(before);
      }
      const moved = (await saved(page)).discussionCanvas;
      expect(moved.groups[0]).toEqual({ ...state.discussionCanvas.groups[0], x: 84, y: 64 });
      expect(moved.positions).toEqual(state.discussionCanvas.positions.map(p => p.groupId === 'g' ? { ...p, x: p.x + 60, y: p.y + 40 } : p));
      expect(moved.arrows).toEqual(state.discussionCanvas.arrows);
      await keyMove(page, strip, 'ArrowRight', 'Escape');
      expect((await saved(page)).discussionCanvas).toEqual(moved);
      await keyMove(page, strip, 'ArrowRight');
      expect((await saved(page)).discussionCanvas.groups[0].x).toBe(104);
      expect(remote.writes).toHaveLength(0);
      await page.clock.runFor(45000);
      await expect(page.locator('#githubSyncState')).toHaveText('Synced');
      expect(remote.writes).toHaveLength(1);
      expect(remote.state.discussionCanvas).toEqual((await saved(page)).discussionCanvas);
      await page.reload(); await page.locator('#topicsTab').click();
      await expect(frame.locator('.canvas-group-toggle')).toHaveAttribute('aria-expanded', 'false');
      await frame.locator('.canvas-group-toggle').click();
      await expect(card(page, 'a')).toHaveCount(1); await expect(card(page, 'b')).toHaveCount(0);
      await page.locator('#topicSearch').fill('');
      await expect(card(page, 'b')).toHaveCount(1);
      await expect(arrowHit(page, 'a', 'c')).toHaveCount(1);
      expect((await saved(page)).discussionCanvas).toEqual(remote.state.discussionCanvas);
      expect(errors).toEqual([]);
    });
  }

  test('collapsed group keyboard bounds use full frame rather than compact size', async ({ page }) => {
    await boot(page, [], { state: { discussionCanvas: { positions: [], arrows: [],
      groups: [{ id: 'g', title: 'Edge', x: 7352, y: 7640, width: 648, height: 360 }] } } });
    await canvas(page);
    await page.locator('.canvas-group-toggle').click();
    const strip = page.locator('.canvas-collapsed [data-canvas-move="group"]'), before = await saved(page);
    await keyMove(page, strip, 'Shift+ArrowRight'); await keyMove(page, strip, 'Shift+ArrowDown');
    expect(await saved(page)).toEqual(before);
    await keyMove(page, strip, 'ArrowLeft');
    expect((await saved(page)).discussionCanvas.groups[0]).toMatchObject({ x: 7332, y: 7640, width: 648, height: 360 });
  });

  test('new topic colors are shared by List and Canvas but independent of group color', async ({ page }) => {
    const fixture = layout();
    fixture.groups[0].color = 'purple';
    await boot(page, [], { state: { discussionTopics: [topic('a'), topic('b'), topic('c')], discussionCanvas: fixture } });
    await canvas(page);
    for (const name of ['Slate', 'Yellow', 'Red', 'Cyan', 'Lime', 'Magenta']) {
      await card(page, 'a').locator('.topic-color-trigger').click();
      await page.getByRole('dialog', { name: 'Topic color', exact: true }).getByRole('radio', { name, exact: true }).check();
      await page.keyboard.press('Escape');
      await expect(card(page, 'a')).toHaveAttribute('data-topic-color', name.toLowerCase());
      await page.locator('#topicListView').click();
      await expect(topicRow(page, 'a').locator('[data-topic-field="title"]')).toHaveAttribute('aria-description', 'Topic color: ' + name);
      await topicRow(page, 'a').locator('.topic-color-trigger').click();
      await expect(page.getByRole('dialog', { name: 'Topic color', exact: true }).getByRole('radio', { name, exact: true })).toBeChecked();
      await page.keyboard.press('Escape'); await page.locator('#topicCanvasView').click();
    }
    expect((await saved(page)).discussionCanvas).toEqual(fixture);
    await page.locator('.canvas-group .topic-color-trigger').click();
    await page.getByRole('dialog', { name: 'Group color', exact: true }).getByRole('radio', { name: 'Lime', exact: true }).check();
    await page.keyboard.press('Escape');
    await expect(card(page, 'a')).toHaveAttribute('data-topic-color', 'magenta');
    await page.reload(); await canvas(page);
    await expect(card(page, 'a')).toHaveAttribute('data-topic-color', 'magenta');
  });

  test('shared twelve-color palette preserves independent group and topic colors', async ({ page, browser }, testInfo) => {
    const time = new Date('2026-06-01T12:00:00Z');
    await page.clock.install({ time }); await page.clock.pauseAt(time);
    const fixture = layout();
    fixture.groups[0].color = 'purple';
    const colors = ['Blue', 'Purple', 'Teal', 'Green', 'Orange', 'Pink', 'Slate', 'Yellow', 'Red', 'Cyan', 'Lime', 'Magenta'];
    fixture.groups.push(...colors.map((name, index) => ({ ...fixture.groups[0],
      id: name.toLowerCase(), x: 1200 + index * 400, y: 600, color: name.toLowerCase() })));
    const topics = [topic('a', { color: 'pink' }), topic('b'), topic('c')];
    const state = snapshot([], { discussionTopics: topics, discussionCanvas: fixture });
    const { remote } = await boot(page, [], { github: true, state, remote: { state } });
    await connect(page); await canvas(page);
    await page.locator('.canvas-group[data-group="g"] .topic-color-trigger').click();
    const palette = page.getByRole('dialog', { name: 'Group color', exact: true });
    for (const name of [...colors, 'No color', 'Cyan']) {
      await palette.getByRole('radio', { name, exact: true }).check();
      expect((await saved(page)).discussionCanvas.groups[0].color).toBe(name === 'No color' ? undefined : name.toLowerCase());
    }
    await page.keyboard.press('Escape');
    await page.locator('#canvasExpand').click();
    for (const { scheme, width } of ['light', 'dark'].flatMap(scheme => [1400, 390].map(width => ({ scheme, width })))) {
      await page.emulateMedia({ colorScheme: scheme });
      await page.setViewportSize({ width, height: 844 });
      await page.locator('.canvas-group[data-group="g"] .topic-color-trigger').click();
      await expect(palette.getByRole('radio')).toHaveCount(13);
      const ratios = await palette.locator('.topic-color-swatch[data-topic-color]').evaluateAll(swatches => {
        const context = document.createElement('canvas').getContext('2d');
        const lum = color => {
          context.fillStyle = color; context.fillRect(0, 0, 1, 1);
          return [...context.getImageData(0, 0, 1, 1).data].slice(0, 3).map(v => {
            const s = v / 255; return s <= .04045 ? s / 12.92 : ((s + .055) / 1.055) ** 2.4;
          }).reduce((sum, v, i) => sum + v * [.2126, .7152, .0722][i], 0);
        };
        const background = lum(getComputedStyle(document.getElementById('topicColorPopup')).backgroundColor);
        return swatches.map(swatch => {
          const color = lum(getComputedStyle(swatch).backgroundColor);
          return (Math.max(color, background) + .05) / (Math.min(color, background) + .05);
        });
      });
      ratios.forEach(ratio => expect(ratio).toBeGreaterThanOrEqual(3));
      await palette.getByRole('radio', { name: 'Cyan', exact: true }).focus();
      await page.keyboard.press('ArrowDown');
      await expect(palette.getByRole('radio', { name: 'Lime', exact: true })).toBeChecked();
      await page.keyboard.press('ArrowDown');
      await expect(palette.getByRole('radio', { name: 'Magenta', exact: true })).toBeChecked();
      for (const name of ['Cyan', 'Lime', 'Magenta']) {
        expect((await palette.getByRole('radio', { name, exact: true }).locator('..').boundingBox()).height)
          .toBeGreaterThanOrEqual(width === 390 ? 44 : 40);
      }
      await expect(palette).toBeVisible();
      await page.screenshot({ path: testInfo.outputPath('group-palette-' + width + '-' + scheme + '.png') });
      await page.keyboard.press('Escape');
    }
    await page.locator('#canvasExpand').click();
    await card(page, 'a').locator('.topic-color-trigger').click();
    const topicPalette = page.getByRole('dialog', { name: 'Topic color', exact: true });
    await expect(topicPalette.getByRole('radio')).toHaveCount(13);
    for (const name of colors) await expect(topicPalette.getByRole('radio', { name, exact: true })).toHaveCount(1);
    await page.keyboard.press('Escape');
    expect((await saved(page)).discussionTopics).toEqual(topics);
    await page.clock.runFor(45000);
    await expect(page.locator('#githubSyncState')).toHaveText('Synced');
    expect(remote.writes).toHaveLength(1);
    const expected = (await saved(page)).discussionCanvas;
    expect(remote.state.discussionCanvas).toEqual(expected);
    const backup = await exportBackup(page), context = await browser.newContext();
    try {
      const fresh = await context.newPage(); await boot(fresh, []); await importTickets(fresh, backup);
      expect((await saved(fresh)).discussionCanvas).toEqual(expected);
      await fresh.reload();
      expect((await saved(fresh)).discussionCanvas).toEqual(expected);
      const invalid = structuredClone(backup);
      invalid.discussionCanvas.groups[0].color = 'unknown';
      await importTickets(fresh, invalid);
      await expect(fresh.locator('#toast')).toContainText('Invalid canvas group color');
      expect((await saved(fresh)).discussionCanvas).toEqual(expected);
    } finally { await context.close(); }
  });

  test('empty group resize respects minimum dimensions and canvas edges', async ({ page }) => {
    await boot(page, [], { state: { discussionCanvas: { positions: [], arrows: [],
      groups: [{ id: 'g', title: 'Edge', x: 7600, y: 7600, width: 400, height: 400 }] } } });
    await canvas(page);
    const resize = page.locator('[data-canvas-move="resize"]');
    await keyMove(page, resize, 'Shift+ArrowRight');
    await keyMove(page, resize, 'Shift+ArrowDown');
    expect((await saved(page)).discussionCanvas.groups[0]).toMatchObject({ width: 400, height: 400 });
    await keyMove(page, resize, 'Shift+ArrowLeft');
    await keyMove(page, resize, 'Shift+ArrowUp');
    expect((await saved(page)).discussionCanvas.groups[0]).toMatchObject({ width: 340, height: 320 });
  });

  for (const scheme of ['light', 'dark']) {
    for (const width of [1400, 390]) {
      test('visual canvas ' + width + ' ' + scheme, async ({ page }, testInfo) => {
        await page.setViewportSize({ width, height: 1000 });
        await page.emulateMedia({ colorScheme: scheme });
        const topics = [
          topic('a', { title: 'Review onboarding flow', color: 'cyan', remarks: 'Confirm copy and validation with the team.' }),
          topic('b', { title: 'Resolve access requirements', color: 'magenta', priority: 'P1', remarks: 'Capture the decision before implementation.' }),
          topic('c', { title: 'Prepare release checklist', color: 'lime', remarks: 'Depends on the agreed onboarding approach.' }),
        ];
        const fixture = layout();
        fixture.groups[0].color = 'purple';
        const { errors } = await boot(page, [], { state: { discussionTopics: topics, discussionCanvas: fixture } });
        await canvas(page);
        await expect(page.locator('.canvas-card')).toHaveCount(3);
        if (width < 600) {
          for (let i = 0; i < 10; i++) await page.locator('#canvasZoomOut').click();
        }
        await card(page, 'a').focus();
        const metrics = await page.evaluate(() => ({
          overflow: document.documentElement.scrollWidth > innerWidth,
          cards: [...document.querySelectorAll('.canvas-card')].map(el => ({
            height: el.getBoundingClientRect().height,
            content: Math.max(...[...el.children].filter(child => !child.classList.contains('canvas-port'))
              .map(child => child.getBoundingClientRect().bottom - el.getBoundingClientRect().top))
          })),
          scroll: getComputedStyle(document.getElementById('canvasViewport')).overflowX,
        }));
        expect(metrics.overflow).toBe(false);
        expect(metrics.scroll).toBe('auto');
        metrics.cards.forEach(value => expect(value.content).toBeLessThanOrEqual(value.height));
        await page.mouse.move(0, 0);
        await arrowHit(page, 'a', 'c').evaluate(hit => hit.focus({ preventScroll: true }));
        await expect(page.locator('#removeCanvasArrow')).toBeVisible();
        await page.screenshot({ path: testInfo.outputPath('canvas-' + width + '-' + scheme + '.png'), fullPage: true });
        await page.locator('#topicListView').click();
        await expect(page.locator('#removeCanvasArrow')).toBeHidden();
        await page.screenshot({ path: testInfo.outputPath('palette-list-' + width + '-' + scheme + '.png'), fullPage: true });
        if (width < 600) await topicRow(page, 'a').locator('.mobile-card-toggle').click();
        await topicRow(page, 'a').locator('.topic-color-trigger').click();
        await expect(page.getByRole('dialog', { name: 'Topic color', exact: true })).toBeVisible();
        await page.screenshot({ path: testInfo.outputPath('topic-palette-' + width + '-' + scheme + '.png') });
        await page.keyboard.press('Escape');
        await page.locator('#topicCanvasView').click();
        await card(page, 'a').getByRole('checkbox').check();
        await card(page, 'b').getByRole('checkbox').check();
        await page.locator('#canvasExpand').click();
        await page.screenshot({ path: testInfo.outputPath('expanded-canvas-' + width + '-' + scheme + '.png'), fullPage: true });
        await page.locator('#canvasShortcuts > summary').click();
        await page.screenshot({ path: testInfo.outputPath('canvas-shortcuts-' + width + '-' + scheme + '.png') });
        await page.keyboard.press('Escape');
        await card(page, 'a').locator('.topic-actions > summary').click();
        await page.screenshot({ path: testInfo.outputPath('canvas-actions-' + width + '-' + scheme + '.png') });
        await page.keyboard.press('Escape');
        await page.locator('.canvas-group-toggle').click();
        await keyMove(page, page.locator('.canvas-collapsed [data-canvas-move="group"]'), 'ArrowRight');
        await page.screenshot({ path: testInfo.outputPath('collapsed-canvas-' + width + '-' + scheme + '.png'), fullPage: true });
        expect(errors).toEqual([]);
      });
    }
  }
});

test.describe('Heptabase card reference', () => {
  const reference = 'Roadmap card / HB-42 <img src=x onerror=alert(1)> & notes';
  const input = (page, id = 'a') => topicRow(page, id).locator('[data-topic-field="heptabaseCard"]');
  async function exportBackup(page) {
    await page.locator('#managementTools').evaluate(element => { element.open = true; });
    const download = page.waitForEvent('download');
    await page.locator('#exportJsonBtn').click();
    return JSON.parse(fs.readFileSync(await (await download).path(), 'utf8'));
  }
  async function editDialog(page, id = 'a') {
    await topicRow(page, id).locator('.topic-actions > summary').click();
    await topicRow(page, id).getByRole('button', { name: 'Edit', exact: true }).click();
  }

  test('free text, empty and legacy references edit/reload without changing dates, filters, sort or drafts', async ({ page }) => {
    const topics = [topic('a', { priority: 'P1', lastReview: '2026-01-15' }),
      topic('b', { heptabaseCard: '' }), topic('c', { heptabaseCard: 'HB-7' })];
    const { errors } = await boot(page, [], { state: { discussionTopics: topics } });
    await page.locator('#topicsTab').click();
    await expect(input(page)).toHaveValue('');
    await expect(input(page, 'b')).toHaveValue('');
    await page.locator('#topicPriorityFilter').selectOption('P1');
    await page.locator('[data-topic-sort="title"]').click();
    await topicRow(page, 'a').locator('[data-topic-field="title"]').fill('');
    await input(page).fill(reference);
    await input(page).blur();
    let state = await saved(page);
    expect(state.discussionTopics).toEqual([{ ...topics[0], heptabaseCard: reference }, ...topics.slice(1)]);
    expect(state.topicDrafts).toEqual([{ topicId: 'a', field: 'title', value: '' }]);
    expect(await topicIds(page)).toEqual(['a']);
    await expect.poll(() => page.evaluate(key => JSON.parse(localStorage.getItem(key)).topicSort?.field, viewKey)).toBe('title');
    await page.reload();
    await page.locator('#topicsTab').click();
    await expect(input(page)).toHaveValue(reference);
    await expect(page.locator('[data-topic-sort="title"]').locator('..')).toHaveAttribute('aria-sort', 'ascending');
    await expect(topicRow(page, 'a').locator('[data-topic-field="title"]')).toHaveAttribute('aria-invalid', 'true');
    await input(page).fill('');
    expect((await saved(page)).discussionTopics[0].heptabaseCard).toBe('');
    await expect(page.locator('#topicsBody img')).toHaveCount(0);
    expect(errors).toEqual([]);
  });

  test('new/edit and Canvas editor preserve reference; conversion and JSON round-trip retain nested history', async ({ page, browser }) => {
    await boot(page, [], { state: { discussionTopics: [topic('a', { heptabaseCard: reference })] } });
    await page.locator('#topicsTab').click();
    await page.locator('#addTopic').click();
    await page.locator('#topicTitle').fill('New topic');
    await page.locator('#topicHeptabaseCard').fill('A card name, not a URL');
    await page.locator('#saveTopic').click();
    await editDialog(page);
    await expect(page.locator('#topicHeptabaseCard')).toHaveValue(reference);
    await page.locator('#topicTitle').fill('Edited title');
    await page.locator('#saveTopic').click();
    await page.locator('#topicCanvasView').click();
    await page.locator('.canvas-card[data-topic="a"] h3').dblclick();
    await expect(page.locator('#topicHeptabaseCard')).toHaveValue(reference);
    await page.locator('#topicHeptabaseCard').fill(reference + ' revised');
    await page.locator('#saveTopic').click();
    await page.locator('#topicListView').click();
    await topicRow(page, 'a').locator('.topic-actions > summary').click();
    await topicRow(page, 'a').getByRole('button', { name: 'Convert to Jira', exact: true }).click();
    await page.locator('#convertId').fill('TEST-8');
    await page.locator('#confirmConvert').click();
    const backup = await exportBackup(page);
    expect(backup.tickets[0].discussionTopic.heptabaseCard).toBe(reference + ' revised');
    expect(backup.discussionTopics[0].heptabaseCard).toBe('A card name, not a URL');
    const context = await browser.newContext();
    try {
      const fresh = await context.newPage();
      await boot(fresh, []);
      await importTickets(fresh, backup);
      await fresh.reload();
      expect((await saved(fresh)).tickets).toEqual(backup.tickets);
      expect((await saved(fresh)).discussionTopics).toEqual(backup.discussionTopics);
      await importTickets(fresh, { version: 6, tickets: [ticket(8, { discussionTopic: topic('a') })] });
      await expect(fresh.locator('#toast')).toContainText('Converted topic Heptabase card conflicts');
      expect((await saved(fresh)).tickets).toEqual(backup.tickets);
    } finally { await context.close(); }
  });

  test('GitHub upload/download and conflict recovery retain live and converted references', async ({ page, browser }) => {
    const time = new Date('2026-06-01T12:00:00Z');
    await page.clock.install({ time }); await page.clock.pauseAt(time);
    const state = snapshot([ticket(1, { discussionTopic: topic('converted', { heptabaseCard: 'Archived card' }) })],
      { discussionTopics: [topic('a')] });
    const { remote } = await boot(page, state.tickets, { github: true, state, remote: { state: structuredClone(state) } });
    await connect(page);
    await page.locator('#topicsTab').click();
    await input(page).fill(reference);
    await page.clock.runFor(45000);
    await expect(page.locator('#githubSyncState')).toHaveText('Synced');
    expect(remote.state.discussionTopics[0].heptabaseCard).toBe(reference);
    expect(remote.state.tickets[0].discussionTopic.heptabaseCard).toBe('Archived card');
    expect(remote.state.version).toBe(7);
    const context = await browser.newContext();
    try {
      const fresh = await context.newPage();
      await boot(fresh, [], { github: true, remote: { state: structuredClone(remote.state) } });
      await connect(fresh);
      await fresh.reload();
      await fresh.locator('#topicsTab').click();
      await expect(input(fresh)).toHaveValue(reference);
      expect((await saved(fresh)).tickets[0].discussionTopic.heptabaseCard).toBe('Archived card');
    } finally { await context.close(); }
    await input(page).fill('Local card');
    remote.state.discussionTopics[0].heptabaseCard = 'Remote card';
    remote.sha = 'conflicting-card';
    await page.locator('#syncGithub').click();
    await expect(page.locator('#githubSyncState')).toHaveText('Conflict');
    expect(remote.writes).toHaveLength(1);
    await page.locator('#loadGithubUpdates').click();
    await expect(input(page)).toHaveValue('Remote card');
    await githubOptions(page);
    const download = page.waitForEvent('download');
    await page.locator('#exportConflictBackup').click();
    const backup = JSON.parse(fs.readFileSync(await (await download).path(), 'utf8'));
    expect(backup.discussionTopics[0].heptabaseCard).toBe('Local card');
    expect(backup.tickets[0].discussionTopic.heptabaseCard).toBe('Archived card');
    expect(backup.version).toBe(9);
  });

  test('reference drafts recover/import and block sync until resolved using inline editor', async ({ page, browser }) => {
    const state = snapshot([], { discussionTopics: [topic('a', { heptabaseCard: 'Saved card' })],
      topicDrafts: [{ topicId: 'a', field: 'heptabaseCard', value: reference }] });
    await boot(page, [], { state });
    await page.locator('#topicsTab').click();
    await expect(input(page)).toHaveValue(reference);
    await expect(input(page)).toHaveAttribute('aria-invalid', 'true');
    const backup = await exportBackup(page);
    const context = await browser.newContext();
    try {
      const fresh = await context.newPage();
      await boot(fresh, [], { github: true, remote: { state: snapshot([], { discussionTopics: state.discussionTopics }) } });
      await importTickets(fresh, backup);
      await fresh.reload();
      await fresh.locator('#topicsTab').click();
      await expect(input(fresh)).toHaveValue(reference);
      await fresh.locator('#managementTools').evaluate(element => { element.open = true; });
      await fresh.locator('#githubPanel').evaluate(element => { element.open = true; });
      await fresh.locator('#githubToken').fill('fixture-token-not-real');
      await fresh.locator('#connectGithub').click();
      await expect(fresh.locator('#githubStatusMessage')).toContainText('Fix invalid discussion fields');
      await expect(fresh.locator('#syncGithub')).toBeDisabled();
      await input(fresh).fill('Resolved card');
      expect((await saved(fresh)).topicDrafts).toEqual([]);
      expect((await saved(fresh)).discussionTopics[0].heptabaseCard).toBe('Resolved card');
    } finally { await context.close(); }
  });

  test('malformed live/history values and future versions fail atomically; old backups cannot overwrite live references', async ({ page }) => {
    const topics = [topic('a', { heptabaseCard: reference })];
    const { remote } = await boot(page, [], { github: true, state: { discussionTopics: topics },
      remote: { state: snapshot([], { discussionTopics: topics }) } });
    await connect(page);
    const before = await saved(page);
    for (const value of [null, 42, true, {}, []]) {
      for (const data of [
        { tickets: [], discussionTopics: [topic('b', { heptabaseCard: value })] },
        { tickets: [ticket(2, { discussionTopic: topic('c', { heptabaseCard: value }) })] },
      ]) {
        await importTickets(page, data);
        await expect(page.locator('#toast')).toContainText('Invalid Heptabase card');
        expect(await saved(page)).toEqual(before);
        await page.locator('#cancelImport').click();
      }
    }
    await importTickets(page, { tickets: [], discussionTopics: [topic('a')] });
    await expect(page.locator('#toast')).toContainText('already exists with different content');
    expect(await saved(page)).toEqual(before);
    await page.locator('#cancelImport').click();
    await importTickets(page, { version: 10, tickets: [] });
    await expect(page.locator('#toast')).toContainText('Unsupported JSON backup version');
    await page.locator('#cancelImport').click();
    remote.state.discussionTopics[0].heptabaseCard = null;
    remote.sha = 'malformed-reference';
    await checkGithub(page);
    await expect(page.locator('#githubStatusMessage')).toContainText('Invalid Heptabase card');
    expect(await saved(page)).toEqual(before);
    expect(remote.writes).toHaveLength(0);
  });

  test('preceding tracker rejects new snapshot and backup without overwriting recovery or remote data', async ({ page, browser }) => {
    const previousHtml = require('node:child_process').execFileSync('git', ['show', 'fab8df5:index.html'], { encoding: 'utf8' });
    await boot(page, [], { state: { discussionTopics: [topic('a', { heptabaseCard: reference })] } });
    await page.locator('#topicsTab').click();
    await input(page).fill(reference + ' saved');
    const state = await saved(page), backup = await exportBackup(page);
    const old = await page.context().newPage();
    try {
      const { remote } = await boot(old, [], { html: previousHtml, github: true, remote: { state } });
      await expect(old.locator('#htmlSaveStatus')).toContainText('Browser recovery data could not be read');
      expect(await saved(old)).toEqual(state);
      await importTickets(old, backup);
      await expect(old.locator('#toast')).toContainText('Unsupported JSON backup version');
      await old.locator('#cancelImport').click();
      await old.locator('#managementTools').evaluate(element => { element.open = true; });
      await old.locator('#githubPanel').evaluate(element => { element.open = true; });
      await old.locator('#githubToken').fill('fixture-token-not-real');
      await old.locator('#connectGithub').click();
      await expect(old.locator('#githubStatusMessage')).toContainText('browser recovery data could not be validated');
      expect(remote.writes).toHaveLength(0);
      expect(await saved(old)).toEqual(state);
    } finally { await old.close(); }
    const context = await browser.newContext();
    try {
      const fresh = await context.newPage();
      const { remote } = await boot(fresh, [], { html: previousHtml, github: true, remote: { state } });
      await fresh.locator('#managementTools').evaluate(element => { element.open = true; });
      await fresh.locator('#githubPanel').evaluate(element => { element.open = true; });
      await fresh.locator('#githubToken').fill('fixture-token-not-real');
      await fresh.locator('#connectGithub').click();
      await expect(fresh.locator('#githubStatusMessage')).toContainText('Invalid saved tracker state');
      expect(remote.writes).toHaveLength(0);
      expect(remote.state).toEqual(state);
    } finally { await context.close(); }
  });

  for (const width of [1400, 390, 320]) {
    test('desktop/mobile free-text rendering at ' + width + 'px', async ({ page }, testInfo) => {
      await page.setViewportSize({ width, height: 1000 });
      const { errors } = await boot(page, [], { state: { discussionTopics: [
        topic('a', { title: 'Release planning', priority: 'P1', heptabaseCard: 'Release roadmap / HB-42' }),
        topic('b', { title: 'Research notes', heptabaseCard: 'LongCardName'.repeat(80) }),
      ] } });
      const baselineWidth = await page.evaluate(() => document.documentElement.scrollWidth);
      await page.locator('#topicsTab').click();
      if (width <= 700) {
        await expect(input(page)).toBeHidden();
        await topicRow(page, 'a').locator('.mobile-card-toggle').click();
        await topicRow(page, 'b').locator('.mobile-card-toggle').click();
      } else await expect(page.locator('#topicsTable th').filter({ hasText: 'Heptabase card' })).toHaveCount(1);
      await expect(input(page)).toBeVisible();
      await input(page).fill('Release roadmap / HB-99');
      await input(page).focus();
      const box = await input(page).boundingBox();
      expect(box.width).toBeGreaterThan(70);
      if (width <= 700) {
        expect(box.x + box.width).toBeLessThanOrEqual(width);
        expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(baselineWidth);
        const cardBox = await topicRow(page, 'a').boundingBox();
        expect(cardBox.x + cardBox.width).toBeLessThanOrEqual(width);
      }
      await page.screenshot({ path: testInfo.outputPath('heptabase-' + width + '.png'), fullPage: true });
      await editDialog(page);
      await expect(page.locator('#topicHeptabaseCard')).toHaveValue('Release roadmap / HB-99');
      await page.screenshot({ path: testInfo.outputPath('heptabase-editor-' + width + '.png'), fullPage: true });
      expect(errors).toEqual([]);
    });
  }
});

test.describe('discussion topic color', () => {
  const colors = ['blue', 'purple', 'teal', 'green', 'orange', 'pink', 'slate', 'yellow', 'red', 'cyan', 'lime', 'magenta'];
  const names = ['Blue', 'Purple', 'Teal', 'Green', 'Orange', 'Pink', 'Slate', 'Yellow', 'Red', 'Cyan', 'Lime', 'Magenta'];
  async function openPalette(page, id) {
    const target = topicRow(page, id);
    await target.locator('.topic-actions > summary').click();
    await target.locator('.topic-color-menu > summary').click();
    return target.getByRole('radiogroup', { name: 'Topic color' });
  }
  async function exportBackup(page) {
    await page.locator('#managementTools').evaluate(element => { element.open = true; });
    const download = page.waitForEvent('download');
    await page.locator('#exportJsonBtn').click();
    return JSON.parse(fs.readFileSync(await (await download).path(), 'utf8'));
  }

  test('keyboard assignment and reset change only color, retain drafts and filters, and survive reload', async ({ page }) => {
    const topics = [topic('a', { priority: 'P1', lastReview: '2026-01-15' }), topic('b')];
    const { errors } = await boot(page, [], { state: { discussionTopics: topics } });
    await page.locator('#topicsTab').click();
    await expect(topicRow(page, 'a').locator('.topic-color-menu')).not.toBeVisible();
    await page.locator('#topicPriorityFilter').selectOption('P1');
    const title = topicRow(page, 'a').locator('[data-topic-field="title"]');
    await title.fill('');
    const palette = await openPalette(page, 'a');
    const none = palette.getByRole('radio', { name: 'No color', exact: true });
    await none.focus();
    await page.keyboard.press('Space');
    for (let index = 0; index < colors.length; index++) {
      await page.keyboard.press('ArrowDown');
      await expect(palette.getByRole('radio', { name: names[index], exact: true })).toBeChecked();
      await expect(title).toHaveAttribute('aria-description', 'Topic color: ' + names[index]);
      const state = await saved(page);
      expect(state.discussionTopics).toEqual([{ ...topics[0], color: colors[index] }, topics[1]]);
      expect(state.topicDrafts).toEqual([{ topicId: 'a', field: 'title', value: '' }]);
      expect(await topicIds(page)).toEqual(['a']);
    }
    await page.keyboard.press('Escape');
    await expect(topicRow(page, 'a').locator('.topic-color-menu > summary')).toBeFocused();
    await expect(palette).not.toBeVisible();
    await title.fill(topics[0].title);
    await title.blur();
    await page.reload();
    await page.locator('#topicsTab').click();
    await expect(title).toHaveAttribute('aria-description', 'Topic color: Magenta');
    const reopened = await openPalette(page, 'a');
    await reopened.getByRole('radio', { name: 'No color', exact: true }).check();
    expect((await saved(page)).discussionTopics).toEqual(topics);
    await expect(topicRow(page, 'a').locator('.topic-title [data-topic-color]')).toHaveCount(0);
    await page.reload();
    expect((await saved(page)).discussionTopics).toEqual(topics);
    expect(errors).toEqual([]);
  });

  test('editing, conversion, backup and import preserve live colors and original topic history', async ({ page, browser }) => {
    const topics = [topic('a', { color: 'magenta', priority: 'P1' }),
      topic('b', { color: 'lime', title: Array(8).fill('Long topic title').join('\n') }), topic('c')];
    await boot(page, [], { state: { discussionTopics: topics } });
    await page.locator('#topicsTab').click();
    await topicRow(page, 'a').locator('.topic-actions > summary').click();
    await topicRow(page, 'a').getByRole('button', { name: 'Edit', exact: true }).click();
    await page.locator('#topicTitle').fill('Edited title');
    await page.locator('#saveTopic').click();
    expect((await saved(page)).discussionTopics[0]).toEqual({ ...topics[0], title: 'Edited title' });
    await topicRow(page, 'a').locator('.topic-actions > summary').click();
    await topicRow(page, 'a').getByRole('button', { name: 'Convert to Jira', exact: true }).click();
    await page.locator('#convertId').fill('TEST-8');
    await page.locator('#confirmConvert').click();
    const longTitle = topicRow(page, 'b').locator('.topic-title .long-text-toggle');
    await longTitle.click();
    const palette = await openPalette(page, 'b');
    for (const name of ['Cyan', 'No color', 'Lime']) {
      await palette.getByRole('radio', { name, exact: true }).check();
      await expect(longTitle).toHaveText('Collapse');
      await expect(longTitle).toHaveAttribute('aria-expanded', 'true');
    }
    const backup = await exportBackup(page);
    expect(backup.version).toBe(9);
    expect((await saved(page)).version).toBe(7);
    expect(backup.discussionTopics).toEqual(topics.slice(1));
    expect(backup.tickets[0].discussionTopic).toEqual({ ...topics[0], title: 'Edited title' });
    expect(backup.tickets[0]).not.toHaveProperty('color');
    const context = await browser.newContext();
    try {
      const fresh = await context.newPage();
      await boot(fresh, []);
      await importTickets(fresh, backup);
      await fresh.reload();
      await fresh.locator('#topicsTab').click();
      expect((await saved(fresh)).tickets).toEqual(backup.tickets);
      expect((await saved(fresh)).discussionTopics).toEqual(backup.discussionTopics);
      await expect(topicRow(fresh, 'b').locator('[data-topic-field="title"]'))
        .toHaveAttribute('aria-description', 'Topic color: Lime');
    } finally { await context.close(); }
  });

  test('color-only edits autosync, load on another device, and survive conflict recovery and reset sync', async ({ page, browser }) => {
    const time = new Date('2026-06-01T12:00:00Z');
    await page.clock.install({ time });
    await page.clock.pauseAt(time);
    const topics = [topic('a'), topic('b', { priority: 'P2' })];
    const { remote } = await boot(page, [], { github: true, state: { discussionTopics: topics },
      remote: { state: snapshot([], { discussionTopics: topics }) } });
    await connect(page);
    await page.locator('#topicsTab').click();
    const palette = await openPalette(page, 'a');
    await palette.getByRole('radio', { name: 'Cyan', exact: true }).check();
    await expect(page.locator('#githubSyncState')).toHaveText('Unsynced');
    await page.clock.runFor(45000);
    await expect(page.locator('#githubSyncState')).toHaveText('Synced');
    expect(remote.writes).toHaveLength(1);
    expect(remote.state.discussionTopics).toEqual([{ ...topics[0], color: 'cyan' }, topics[1]]);
    const context = await browser.newContext();
    try {
      const second = await context.newPage();
      await boot(second, [], { github: true, remote: { state: remote.state } });
      await connect(second);
      await second.locator('#topicsTab').click();
      await expect(topicRow(second, 'a').locator('[data-topic-field="title"]'))
        .toHaveAttribute('aria-description', 'Topic color: Cyan');
    } finally { await context.close(); }
    await palette.getByRole('radio', { name: 'Magenta', exact: true }).check();
    remote.state.discussionTopics[0].color = 'lime';
    remote.sha = 'fixture-other-device';
    await page.clock.runFor(45000);
    await expect(page.locator('#githubSyncState')).toHaveText('Conflict');
    expect(remote.writes).toHaveLength(1);
    await page.locator('#loadGithubUpdates').click();
    await expect(page.locator('#githubSyncState')).toHaveText('Synced');
    expect((await saved(page)).discussionTopics).toEqual([{ ...topics[0], color: 'lime' }, topics[1]]);
    await githubOptions(page);
    const download = page.waitForEvent('download');
    await page.locator('#exportConflictBackup').click();
    const recovery = JSON.parse(fs.readFileSync(await (await download).path(), 'utf8'));
    expect(recovery.discussionTopics).toEqual([{ ...topics[0], color: 'magenta' }, topics[1]]);
    const reset = await openPalette(page, 'a');
    await reset.getByRole('radio', { name: 'No color', exact: true }).check();
    await page.clock.runFor(30000);
    await expect(page.locator('#checkGithubUpdates')).toBeEnabled();
    await page.clock.runFor(15000);
    await expect(page.locator('#githubSyncState')).toHaveText('Synced');
    expect(remote.state.discussionTopics).toEqual(topics);
  });

  test('malformed live/history colors and color-only import conflicts are rejected atomically', async ({ page }) => {
    const topics = [topic('a', { color: 'blue' }), topic('b')];
    await boot(page, [ticket(1)], { state: { discussionTopics: topics } });
    const before = await saved(page);
    for (const color of ['', null, 2, {}, ['blue'], 'Blue', 'unknown', 'constructor', '#ffffff']) {
      for (const history of [false, true]) {
        const invalid = topic('invalid', { color });
        await importTickets(page, { tickets: history ? [ticket(2, { discussionTopic: invalid })] : [],
          discussionTopics: history ? [] : [invalid] });
        await expect(page.locator('#toast')).toContainText('Invalid topic color');
        expect(await saved(page)).toEqual(before);
        await page.locator('#cancelImport').click();
      }
    }
    await importTickets(page, { tickets: [], discussionTopics: [topic('a', { color: 'pink' })] });
    await expect(page.locator('#toast')).toContainText('already exists with different content');
    expect(await saved(page)).toEqual(before);
  });

  test('invalid recovery and remote colors are surfaced without overwriting browser data', async ({ page, browser }) => {
    const invalid = topic('invalid', { color: 'unknown' });
    await boot(page, [], { state: { discussionTopics: [invalid] } });
    await expect(page.locator('#htmlSaveStatus')).toContainText('Invalid topic color');
    expect((await saved(page)).discussionTopics).toEqual([invalid]);
    const context = await browser.newContext();
    try {
      const fresh = await context.newPage();
      await boot(fresh, [], { github: true, state: { discussionTopics: [topic('a')] },
        remote: { state: snapshot([], { discussionTopics: [invalid] }) } });
      const before = await saved(fresh);
      await fresh.locator('#managementTools').evaluate(element => { element.open = true; });
      await fresh.locator('#githubPanel').evaluate(element => { element.open = true; });
      await fresh.locator('#githubToken').fill('fixture-token-not-real');
      await fresh.locator('#connectGithub').click();
      await expect(fresh.locator('#githubStatusDetail')).toContainText('Invalid topic color');
      expect(await saved(fresh)).toEqual(before);
    } finally { await context.close(); }
  });

  for (const width of [1400, 390]) {
    test('title-only color contrast, focus and layout at ' + width + 'px in both themes', async ({ page }, testInfo) => {
      await page.setViewportSize({ width, height: 1000 });
      const topics = colors.map((color, index) => topic(color, { color, title: names[index] + ' planning topic',
        priority: 'P2', remarks: 'Keep the marker separate from status and priority.' })).concat(topic('neutral'));
      await boot(page, [], { state: { discussionTopics: topics } });
      await page.locator('#topicsTab').click();
      if (width === 390) {
        for (const toggle of await page.locator('#topicsBody .mobile-card-toggle').all()) await toggle.click();
      }
      const palette = await openPalette(page, 'blue');
      for (const scheme of ['light', 'dark']) {
        await page.emulateMedia({ colorScheme: scheme });
        await palette.getByRole('radio', { name: 'Blue', exact: true }).focus();
        await page.keyboard.press('ArrowDown');
        await page.keyboard.press('ArrowUp');
        await page.mouse.move(0, 0);
        const metrics = await page.evaluate(() => {
          const context = document.createElement('canvas').getContext('2d');
          const luminance = value => {
            context.clearRect(0, 0, 1, 1);
            context.fillStyle = value;
            context.fillRect(0, 0, 1, 1);
            return Array.from(context.getImageData(0, 0, 1, 1).data).slice(0, 3).map(channel => {
              const s = channel / 255;
              return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
            }).reduce((sum, channel, index) => sum + channel * [0.2126, 0.7152, 0.0722][index], 0);
          };
          const contrast = (a, b) => {
            const x = luminance(a), y = luminance(b);
            return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
          };
          const background = getComputedStyle(document.body).backgroundColor;
          const titleColors = Array.from(document.querySelectorAll('.topic-title .long-text[data-topic-color]'), element => {
            const style = getComputedStyle(element);
            const text = getComputedStyle(element.querySelector('textarea'));
            return { color: element.dataset.topicColor, text: contrast(text.color, style.backgroundColor),
              marker: contrast(style.borderInlineStartColor, style.backgroundColor),
              parentBackground: getComputedStyle(element.closest('td')).backgroundColor };
          });
          const labels = Array.from(document.querySelectorAll('.topic-color-menu label'), label => ({
            text: contrast(getComputedStyle(label).color, background), height: label.getBoundingClientRect().height,
          })).filter(label => label.height > 0);
          const focus = getComputedStyle(document.activeElement);
          return { titleColors, labels, focus: contrast(focus.outlineColor, background), outline: focus.outlineStyle,
            overflow: document.documentElement.scrollWidth > innerWidth };
        });
        expect(metrics.overflow).toBe(false);
        expect(metrics.titleColors).toHaveLength(12);
        for (const result of metrics.titleColors) {
          expect(result.text, scheme + ' ' + result.color + ' text').toBeGreaterThanOrEqual(4.5);
          expect(result.marker, scheme + ' ' + result.color + ' marker').toBeGreaterThanOrEqual(3);
          expect(result.parentBackground).toBe('rgba(0, 0, 0, 0)');
        }
        for (const label of metrics.labels) {
          expect(label.text).toBeGreaterThanOrEqual(4.5);
          if (width === 390) expect(label.height).toBeGreaterThanOrEqual(44);
        }
        expect(metrics.outline).toBe('solid');
        expect(metrics.focus).toBeGreaterThanOrEqual(3);
        await expect(topicRow(page, 'neutral').locator('.topic-title [data-topic-color]')).toHaveCount(0);
        await page.mouse.move(0, 0);
        await page.screenshot({ path: testInfo.outputPath('topic-colors-' + width + '-' + scheme + '.png'), fullPage: true });
      }
    });
  }
});

test.describe('discussion local column sorting', () => {
  const sort = (page, field) => page.locator('[data-topic-sort="' + field + '"]');
  const topics = () => [
    topic('a', { title: 'Zebra', priority: 'P1', status: 'Ready for Jira', actionOwner: 'Zed',
      lastReview: '2026-10-03', edd: '2027-01-01', remarks: 'Zebra' }),
    topic('b', { title: 'alpha', priority: 'P2', actionOwner: 'Alice',
      lastReview: '2026-02-10', edd: '2026-12-02', remarks: 'alpha' }),
    topic('c', { title: 'ALPHA', priority: 'P2 Inno', actionOwner: 'Alice',
      lastReview: '2026-02-10', edd: '2026-12-02', remarks: 'ALPHA' }),
    topic('d', { title: 'middle', status: 'Closed', remarks: '  ' }),
    topic('e', { title: 'Beta', priority: 'P1', status: 'Closed' }),
  ];

  test('all columns toggle with ranked priorities, chronological dates, empty values last and stable ties', async ({ page }, testInfo) => {
    await boot(page, [], { state: { discussionTopics: topics() } });
    await configPage(page, 'priorities');
    await configRow(page, 'P1').getByLabel('Sort rank', { exact: true }).fill('20');
    await configRow(page, 'P1').getByRole('button', { name: 'Save', exact: true }).click();
    const before = await saved(page);
    await page.locator('#topicsTab').click();
    for (const [field, ascending, descending] of [
      ['priority', ['b', 'c', 'a', 'e', 'd'], ['a', 'e', 'b', 'c', 'd']],
      ['lastReview', ['b', 'c', 'a', 'd', 'e'], ['a', 'b', 'c', 'd', 'e']],
      ['edd', ['b', 'c', 'a', 'd', 'e'], ['a', 'b', 'c', 'd', 'e']],
      ['title', ['b', 'c', 'e', 'd', 'a'], ['a', 'd', 'e', 'b', 'c']],
      ['remarks', ['b', 'c', 'a', 'd', 'e'], ['a', 'b', 'c', 'd', 'e']],
      ['actionOwner', ['b', 'c', 'a', 'd', 'e'], ['a', 'b', 'c', 'd', 'e']],
      ['status', ['d', 'e', 'a', 'b', 'c'], ['b', 'c', 'a', 'd', 'e']],
    ]) {
      await sort(page, field).focus();
      await page.keyboard.press('Enter');
      expect(await topicIds(page)).toEqual(ascending);
      await expect(sort(page, field).locator('..')).toHaveAttribute('aria-sort', 'ascending');
      await expect(sort(page, field)).toBeFocused();
      await page.keyboard.press('Space');
      expect(await topicIds(page)).toEqual(descending);
      await expect(sort(page, field).locator('..')).toHaveAttribute('aria-sort', 'descending');
      expect(await saved(page)).toEqual(before);
    }
    await sort(page, 'priority').click();
    await page.screenshot({ path: testInfo.outputPath('desktop-topic-sort.png'), fullPage: true });
    await page.locator('#topicManualOrder').click();
    expect(await topicIds(page)).toEqual(['a', 'b', 'c', 'd', 'e']);
    await expect(topicMove(page, 'b', 'up')).toBeEnabled();
  });

  test('sort and reload never write shared state or GitHub, and leave canvas positions and rendering order intact', async ({ page }) => {
    const time = new Date('2026-06-01T12:00:00Z');
    await page.clock.install({ time });
    await page.clock.pauseAt(time);
    const state = { discussionTopics: topics(), discussionCanvas: {
      positions: topics().map((item, index) => ({ topicId: item.id, x: index * 340, y: 40 })),
      groups: [], arrows: [],
    } };
    const { remote, errors } = await boot(page, [ticket(1)], { github: true, state,
      remote: { state: snapshot([ticket(1)], state) } });
    await connect(page);
    const before = await saved(page);
    await page.locator('#topicsTab').click();
    await sort(page, 'title').click();
    await sort(page, 'title').click();
    await page.clock.runFor(250);
    await page.reload();
    await page.locator('#topicsTab').click();
    expect(await topicIds(page)).toEqual(['a', 'd', 'e', 'b', 'c']);
    await expect(sort(page, 'title').locator('..')).toHaveAttribute('aria-sort', 'descending');
    await connect(page);
    await page.locator('#topicCanvasView').click();
    expect(await page.locator('.canvas-card').evaluateAll(cards => cards.map(card => card.dataset.topic)))
      .toEqual(['a', 'b', 'c', 'd', 'e']);
    await expect(page.locator('#topicManualOrder')).not.toBeVisible();
    await page.locator('#topicListView').click();
    expect(await topicIds(page)).toEqual(['a', 'd', 'e', 'b', 'c']);
    await page.locator('#topicManualOrder').click();
    expect(await topicIds(page)).toEqual(['a', 'b', 'c', 'd', 'e']);
    await page.clock.runFor(120000);
    expect(await saved(page)).toEqual(before);
    expect(remote.writes).toEqual([]);
    await expect(page.locator('#githubSyncState')).toHaveText('Synced');
    expect(errors).toEqual([]);
  });

  test('sorting retains frozen filter membership and invalid drafts without jumping during inline edits', async ({ page }) => {
    await boot(page, [], { state: { discussionTopics: [
      topic('a', { title: 'Match z', priority: 'P2' }),
      topic('b', { title: 'Hidden', priority: 'P1' }),
      topic('c', { title: 'Match a', priority: 'P1' }),
    ] } });
    await page.locator('#topicsTab').click();
    await page.locator('#topicSearch').fill('Match');
    await sort(page, 'priority').click();
    expect(await topicIds(page)).toEqual(['c', 'a']);
    const title = topicRow(page, 'c').locator('[data-topic-field="title"]');
    await title.fill('No longer matching');
    await topicRow(page, 'c').locator('[data-topic-field="priority"]').selectOption('P4');
    expect(await topicIds(page)).toEqual(['c', 'a']);
    await title.fill('');
    const before = await saved(page);
    await sort(page, 'title').click();
    expect(await topicIds(page)).toEqual(['a', 'c']);
    await expect(topicRow(page, 'c').locator('[data-topic-field="title"]')).toHaveValue('');
    await expect(topicRow(page, 'c').locator('[data-topic-field="title"]')).toHaveAttribute('aria-invalid', 'true');
    expect(await saved(page)).toEqual(before);
    await page.locator('#topicManualOrder').click();
    expect(await topicIds(page)).toEqual(['a', 'c']);
    await page.locator('#reapplyFiltersBtn').click();
    expect(await topicIds(page)).toEqual(['a', 'c']);
    await topicRow(page, 'c').locator('[data-topic-field="title"]').fill('Fixed');
    await page.locator('#reapplyFiltersBtn').click();
    expect(await topicIds(page)).toEqual(['a']);
    await page.locator('#resetFiltersBtn').click();
    expect(await topicIds(page)).toEqual(['a', 'b', 'c']);
  });

  test('sorted rows disable all reorder controls and reject stale drag or keyboard events', async ({ page }) => {
    await boot(page, [], { state: { discussionTopics: topics() } });
    await page.locator('#topicsTab').click();
    const before = await saved(page);
    await sort(page, 'title').click();
    const buttons = page.locator('#topicsBody [data-order-action], #topicsBody .mobile-order-handle');
    expect(await buttons.evaluateAll(items => items.every(item => item.disabled))).toBe(true);
    await expect(topicMove(page, 'a', 'drag')).toHaveAttribute('draggable', 'false');
    await topicMove(page, 'a', 'drag').dispatchEvent('keydown', { key: 'ArrowDown' });
    const transfer = await page.evaluateHandle(() => new DataTransfer());
    await topicMove(page, 'a', 'drag').dispatchEvent('dragstart', { dataTransfer: transfer });
    await topicRow(page, 'b').dispatchEvent('drop', { dataTransfer: transfer });
    await expect(page.locator('#toast')).toHaveText('Choose Manual order before reordering topics.');
    expect(await topicIds(page)).toEqual(['b', 'c', 'e', 'd', 'a']);
    expect(await saved(page)).toEqual(before);
    await page.locator('#topicManualOrder').click();
    await topicMove(page, 'b', 'up').click();
    expect((await saved(page)).discussionTopics.map(item => item.id)).toEqual(['b', 'a', 'c', 'd', 'e']);
  });

  test('mobile sort controls support touch and restore Manual order without overflow', async ({ browser }, testInfo) => {
    const context = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
    try {
      const page = await context.newPage();
      await boot(page, [], { state: { discussionTopics: topics() } });
      await page.locator('#topicsTab').tap();
      const before = await saved(page);
      await page.getByLabel('Sort topics', { exact: true }).selectOption('edd');
      expect(await topicIds(page)).toEqual(['b', 'c', 'a', 'd', 'e']);
      await page.getByRole('button', { name: 'Sort descending', exact: true }).tap();
      expect(await topicIds(page)).toEqual(['a', 'b', 'c', 'd', 'e']);
      await expect(topicRow(page, 'a').locator('.mobile-order-handle')).toBeDisabled();
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
      await page.screenshot({ path: testInfo.outputPath('mobile-topic-sort.png'), fullPage: true });
      await page.getByLabel('Sort topics', { exact: true }).selectOption('');
      expect(await saved(page)).toEqual(before);
      await expect(topicRow(page, 'a').locator('.mobile-order-handle')).toBeEnabled();
    } finally { await context.close(); }
  });
});

test.describe('discussion topic Project removal', () => {
  for (const version of [2, 3, 4]) {
    test('version ' + version + ' retains recovery order while dropping retired fields', async ({ page }) => {
      const topics = [topic('a', { project: 'BETA' }), topic('b', { project: 'ALPHA' }),
        topic('c', { project: '' })];
      const records = [ticket(1, { discussionTopic: topic('history', { project: 'OLD', color: 'teal' }) })];
      const titleDraft = { topicId: 'a', field: 'title', value: '' };
      const { errors } = await boot(page, records, { state: { version,
        discussionTopics: topics, baseSavedAt: '1970-01-01T00:00:00.000Z',
        topicDrafts: [{ topicId: 'b', field: 'project', value: 'invalid project' }, titleDraft],
      } });
      await page.locator('#topicsTab').click();
      expect(await topicIds(page)).toEqual(['a', 'b', 'c']);
      await expect(topicRow(page, 'a').locator('[data-topic-field="title"]')).toHaveAttribute('aria-invalid', 'true');
      await expect(topicRow(page, 'b').locator('[aria-invalid="true"]')).toHaveCount(0);
      const state = await saved(page);
      expect(state).toMatchObject({ version, savedAt: '2026-01-01T00:00:00.000Z', baseSavedAt: '1970-01-01T00:00:00.000Z' });
      expect(state.discussionTopics).toEqual(['a', 'b', 'c'].map(id => topic(id)));
      expect(state.topicDrafts).toEqual([titleDraft]);
      expect(state.tickets).toEqual([ticket(1, { discussionTopic: topic('history', { color: 'teal' }) })]);
      expect(errors).toEqual([]);
    });
  }

  test('restores remaining filters and ignores the obsolete Project in the list, search and canvas', async ({ page }, testInfo) => {
    const topics = [topic('a', { priority: 'P1', project: 'LEGACYKEY' }), topic('b'),
      topic('c', { priority: 'P1', project: '' })];
    await boot(page, [], { state: { discussionTopics: topics },
      view: { topicFilters: { priority: 'P1', project: 'project:LEGACYKEY' } } });
    await page.locator('#topicsTab').click();
    await expect(page.locator('#topicPriorityFilter')).toHaveValue('P1');
    await expect(page.locator('#topicsView, #topicModal').getByLabel(/Jira Project/)).toHaveCount(0);
    await expect(page.locator('#topicsTable th')).toHaveText(['Topic', 'Priority', 'Status', 'Action owner', 'Last review', 'EDD', 'Remarks', 'Heptabase card', 'Actions']);
    expect(await topicIds(page)).toEqual(['a', 'c']);
    await expect.poll(() => page.evaluate(key => JSON.parse(localStorage.getItem(key)).topicFilters, viewKey))
      .toEqual({ search: '', status: '', priority: 'P1', owner: '' });
    await topicMove(page, 'c', 'up').click();
    await page.locator('#resetFiltersBtn').click();
    expect(await topicIds(page)).toEqual(['c', 'b', 'a']);
    await page.locator('#topicSearch').fill('LEGACYKEY');
    await expect(page.locator('#topicsEmpty')).toBeVisible();
    await page.locator('#topicSearch').fill('');
    await page.screenshot({ path: testInfo.outputPath('desktop-topics.png'), fullPage: true });
    await page.locator('#topicCanvasView').click();
    await expect(page.locator('.canvas-card[data-topic="a"] .canvas-meta')).toHaveText('Under discussion · P1');
  });

  test('loads an older embedded snapshot and exports an old conflict backup without the retired fields', async ({ page }) => {
    const active = topic('a', { actionOwner: 'Fixture Team', color: 'pink' });
    const archived = topic('history', { status: 'Ready for Jira', color: 'teal' });
    const records = [ticket(1, { discussionTopic: { ...archived, project: 'HISTORYKEY' } })];
    const legacy = snapshot(records, {
      savedAt: '2026-03-01T00:00:00Z', discussionTopics: [{ ...active, project: 'OLDKEY' }],
      topicDrafts: [{ topicId: 'a', field: 'project', value: 'invalid old project' }],
      discussionCanvas: { positions: [{ topicId: 'a', x: 400, y: 200 }], groups: [], arrows: [] },
    });
    const embedded = html.replace(/(<script type="application\/json" id="trackerState">).*?(<\/script>)/,
      (_, open, close) => open + JSON.stringify(legacy) + close);
    await boot(page, [], { html: embedded });
    await page.locator('#topicsTab').click();
    expect(await topicIds(page)).toEqual(['a']);
    await page.locator('#ticketsTab').click();
    await expect(row(page, 'TEST-1').locator('[title^="Converted from discussion:"]'))
      .toHaveAttribute('title', 'Converted from discussion: Ready for Jira');
    await page.evaluate(({ key, legacy }) => {
      localStorage.setItem(key + '_conflict_backup_fixture', JSON.stringify(legacy));
    }, { key: syncKey, legacy });
    await page.reload();
    await page.locator('#managementTools').evaluate(element => { element.open = true; });
    await page.locator('#githubPanel').evaluate(element => { element.open = true; });
    await githubOptions(page);
    const exported = page.waitForEvent('download');
    await page.locator('#exportConflictBackup').click();
    const backup = JSON.parse(fs.readFileSync(await (await exported).path(), 'utf8'));
    expect(backup.discussionTopics).toEqual([active]);
    expect(backup.tickets).toEqual([ticket(1, { discussionTopic: archived })]);
    expect(backup.topicDrafts).toEqual([]);
    expect(backup.discussionCanvas).toEqual(legacy.discussionCanvas);

    await page.context().setOffline(true);
    await importTickets(page, { ...backup, discussionTopics: legacy.discussionTopics, tickets: records, topicDrafts: legacy.topicDrafts });
    const recovered = await saved(page);
    expect(recovered.discussionTopics).toEqual([active]);
    expect(recovered.tickets).toEqual(backup.tickets);
    expect(recovered.topicDrafts).toEqual([]);
    expect(recovered.discussionCanvas).toEqual(legacy.discussionCanvas);
  });

  test('old GitHub snapshots and sync baselines ignore only retired fields and use the latest SHA', async ({ page }) => {
    const active = topic('a');
    const archived = topic('history', { color: 'blue' });
    const records = [ticket(1, { discussionTopic: archived })];
    const { remote } = await boot(page, records, { github: true, state: { discussionTopics: [active] },
      remote: { state: snapshot([ticket(1, { discussionTopic: { ...archived, project: 'OLDKEY' } })], {
        discussionTopics: [{ ...active, project: 'OLDKEY' }],
        topicDrafts: [{ topicId: 'a', field: 'project', value: 'bad draft' }],
      }) } });
    await connect(page);
    await expect(page.locator('#githubSyncState')).toHaveText('Synced');
    expect((await saved(page)).tickets).toEqual(records);
    expect(remote.writes).toHaveLength(0);
    remote.state.tickets[0].discussionTopic.project = 'ANOTHERKEY';
    remote.state.discussionTopics[0].project = 'ANOTHERKEY';
    remote.sha = 'changed-project-only';
    await checkGithub(page);
    await expect(page.locator('#githubSyncState')).toHaveText('Synced');
    await expect(page.locator('#syncGithub')).toBeDisabled();

    await page.evaluate(key => {
      const stored = JSON.parse(localStorage.getItem(key));
      const baseline = JSON.parse(stored.tickets);
      baseline.tickets[0].discussionTopic.project = 'OLDKEY';
      baseline.discussionTopics[0].project = 'OLDKEY';
      localStorage.setItem(key, JSON.stringify({ ...stored, tickets: JSON.stringify(baseline) }));
    }, syncKey);
    remote.state.discussionTopics[0].remarks = 'Remote topic edit';
    remote.sha = 'changed-topic-remarks';
    await page.reload();
    await connect(page);
    expect((await saved(page)).discussionTopics).toEqual([{ ...active, remarks: 'Remote topic edit' }]);
    expect(await page.evaluate(() => Object.keys(localStorage).some(key => key.includes('_conflict_backup_')))).toBe(false);
    expect(remote.writes).toHaveLength(0);
    await page.locator('#topicsTab').click();
    await topicRow(page, 'a').locator('[data-topic-field="remarks"]').fill('Next edit');
    await page.locator('#syncGithub').click();
    await expect(page.locator('#githubSyncState')).toHaveText('Synced');
    expect(remote.writes[0].sha).toBe('changed-topic-remarks');
    expect(remote.state.discussionTopics).toEqual([{ ...active, remarks: 'Next edit' }]);
    expect(remote.state.tickets).toEqual(records);
    expect(remote.state.topicDrafts).toEqual([]);
  });
});

test.describe('discussion topic order', () => {
  test('drags topics before and after one another', async ({ page }) => {
    const topics = ['a', 'b', 'c'].map(id => topic(id));
    await boot(page, [], { state: { discussionTopics: topics } });
    await page.locator('#topicsTab').click();
    await topicMove(page, 'c', 'drag').dragTo(topicRow(page, 'a'), { targetPosition: { x: 10, y: 4 } });
    expect(await topicIds(page)).toEqual(['c', 'a', 'b']);
    const rect = await topicRow(page, 'b').boundingBox();
    await topicMove(page, 'c', 'drag').dragTo(topicRow(page, 'b'),
      { targetPosition: { x: 10, y: rect.height - 4 } });
    expect(await topicIds(page)).toEqual(['a', 'b', 'c']);
    expect((await saved(page)).discussionTopics).toEqual(topics);
    await expect(topicMove(page, 'a', 'up')).toBeDisabled();
    await expect(topicMove(page, 'c', 'down')).toBeDisabled();
    await expect(page.locator('.drop-before, .drop-after, .order-dragging')).toHaveCount(0);
  });

  test('Escape cancels a drag and a drop outside topics reports an error', async ({ page }) => {
    await boot(page, [], { state: { discussionTopics: [topic('a'), topic('b')] } });
    await page.locator('#topicsTab').click();
    const transfer = await page.evaluateHandle(() => new DataTransfer());
    await topicMove(page, 'a', 'drag').dispatchEvent('dragstart', { dataTransfer: transfer });
    await page.keyboard.press('Escape');
    await topicRow(page, 'b').dispatchEvent('drop', { dataTransfer: transfer });
    expect((await saved(page)).discussionTopics.map(item => item.id)).toEqual(['a', 'b']);
    await topicMove(page, 'a', 'drag').dispatchEvent('dragstart', { dataTransfer: transfer });
    await page.locator('#topicsBody').dispatchEvent('drop', { dataTransfer: transfer });
    await expect(page.locator('#toast')).toContainText('Drop on a visible discussion topic');
    await expect(page.locator('.order-dragging')).toHaveCount(0);
    expect((await saved(page)).discussionTopics.map(item => item.id)).toEqual(['a', 'b']);
  });

  test('keyboard reorder keeps filtered slots and frozen membership after editing a title', async ({ page }) => {
    const topics = [topic('a', { title: 'Match alpha' }), topic('b', { title: 'Hidden beta' }),
      topic('c', { title: 'Match gamma' }), topic('d', { title: 'Hidden delta' }),
      topic('e', { title: 'Match epsilon' })];
    await boot(page, [], { state: { discussionTopics: topics } });
    await page.locator('#topicsTab').click();
    await page.locator('#topicSearch').fill('Match');
    expect(await topicIds(page)).toEqual(['a', 'c', 'e']);
    await topicRow(page, 'a').locator('[data-topic-field="title"]').fill('Changed alpha');
    await expect(topicMove(page, 'a', 'up')).toHaveAccessibleName('Move topic Changed alpha up');
    await topicMove(page, 'e', 'drag').focus();
    await page.keyboard.press('ArrowUp');
    await page.keyboard.press('ArrowUp');
    expect(await topicIds(page)).toEqual(['e', 'a', 'c']);
    await expect(topicMove(page, 'e', 'drag')).toBeFocused();
    await expect(page.locator('#toast')).toContainText('position 1 of 3 visible topics');
    expect((await saved(page)).discussionTopics.map(item => item.id)).toEqual(['e', 'b', 'a', 'd', 'c']);
    await page.locator('#topicSearch').fill('');
    expect(await topicIds(page)).toEqual(['e', 'b', 'a', 'd', 'c']);
    await expect.poll(() => page.evaluate(key => JSON.parse(localStorage.getItem(key)).topicFilters?.search, viewKey))
      .toBe('');
    await page.reload();
    await page.locator('#topicsTab').click();
    expect(await topicIds(page)).toEqual(['e', 'b', 'a', 'd', 'c']);
  });

  test('new, edited, deleted and converted topics preserve the remaining order', async ({ page }) => {
    await boot(page, [ticket(1)], { state: { discussionTopics: [topic('a'), topic('b', { project: 'LEGACYKEY' }), topic('c')] } });
    await page.locator('#topicsTab').click();
    await topicMove(page, 'c', 'up').click();
    await topicRow(page, 'a').locator('.topic-actions > summary').click();
    await topicRow(page, 'a').getByRole('button', { name: 'Edit', exact: true }).click();
    await page.locator('#topicRemarks').fill('Edited remarks');
    await page.locator('#saveTopic').click();
    expect(await topicIds(page)).toEqual(['a', 'c', 'b']);
    expect((await saved(page)).discussionTopics[0]).toEqual(topic('a', { remarks: 'Edited remarks' }));
    await page.locator('#addTopic').click();
    await page.locator('#saveTopic').click();
    await expect(page.locator('#toast')).toHaveText('Enter a topic title');
    await page.locator('#topicTitle').fill('New topic');
    await page.locator('#saveTopic').click();
    const newId = (await topicIds(page))[3];
    expect(await topicIds(page)).toEqual(['a', 'c', 'b', newId]);
    await topicRow(page, 'c').locator('.topic-actions > summary').click();
    await topicRow(page, 'c').getByRole('button', { name: 'Delete', exact: true }).click();
    await topicRow(page, 'b').locator('.topic-actions > summary').click();
    await topicRow(page, 'b').getByRole('button', { name: 'Convert to Jira', exact: true }).click();
    await page.locator('#convertId').fill('ALPHA-10');
    await page.locator('#confirmConvert').click();
    expect(await topicIds(page)).toEqual(['a', newId]);
    const state = await saved(page);
    expect(state.discussionTopics.map(item => item.id)).toEqual(['a', newId]);
    expect(state.discussionTopics[1]).not.toHaveProperty('project');
    expect(state.tickets[1]).toMatchObject({ prefix: 'ALPHA', num: '10' });
    expect(state.tickets[1].discussionTopic).toEqual(topic('b'));
    await page.locator('#ticketsTab').click();
    await page.locator('#prefixFilter summary').click();
    await page.locator('#prefixFilter').getByRole('checkbox', { name: 'ALPHA' }).check();
    expect(await ids(page)).toEqual(['ALPHA-10']);
  });

  test('JSON backup import restores saved topic order and keeps local-only slots', async ({ page, browser }) => {
    const a = topic('a'), b = topic('b'), c = topic('c');
    const localTopics = [a, topic('x'), b, topic('y')];
    await boot(page, [], { state: { discussionTopics: localTopics } });
    await page.locator('#topicsTab').click();
    await importTickets(page, { version: 6, tickets: [], discussionTopics: [b, c, a] });
    expect(await topicIds(page)).toEqual(['b', 'x', 'c', 'y', 'a']);
    expect((await saved(page)).discussionTopics.map(item => item.id)).toEqual(['b', 'x', 'c', 'y', 'a']);
    await page.locator('#managementTools').evaluate(element => { element.open = true; });
    const downloadPromise = page.waitForEvent('download');
    await page.locator('#exportJsonBtn').click();
    const download = await downloadPromise;
    const data = JSON.parse(fs.readFileSync(await download.path(), 'utf8'));
    expect(data.discussionTopics.map(item => item.id)).toEqual(['b', 'x', 'c', 'y', 'a']);
    const freshDevice = await browser.newContext();
    try {
      const fresh = await freshDevice.newPage();
      await boot(fresh, []);
      await importTickets(fresh, data);
      await fresh.locator('#topicsTab').click();
      expect(await topicIds(fresh)).toEqual(['b', 'x', 'c', 'y', 'a']);
    } finally {
      await freshDevice.close();
    }
  });

  test('JSON import reports conflicting topics without changing their order', async ({ page }) => {
    await boot(page, [], { state: { discussionTopics: [topic('a'), topic('b')] } });
    await page.locator('#topicsTab').click();
    await importTickets(page, { tickets: [], discussionTopics: [topic('b'), topic('a', { title: 'Different' })] });
    await expect(page.locator('#toast')).toContainText('Discussion topic already exists with different content');
    expect((await saved(page)).discussionTopics.map(item => item.id)).toEqual(['a', 'b']);
    await page.locator('#cancelImport').click();
    expect(await topicIds(page)).toEqual(['a', 'b']);
  });

  test('GitHub sync shares ordered topics with another device', async ({ page, browser }) => {
    const time = new Date('2026-06-01T12:00:00Z');
    await page.clock.install({ time });
    await page.clock.pauseAt(time);
    const topics = [topic('a'), topic('b'), topic('c')];
    const remoteState = snapshot([], { version: 4, discussionTopics: topics });
    const { remote, errors } = await boot(page, [], { github: true,
      state: { version: 4, discussionTopics: topics }, remote: { state: remoteState } });
    await connect(page);
    await page.locator('#topicsTab').click();
    await topicMove(page, 'c', 'up').click();
    await expect(page.locator('#githubSyncState')).toHaveText('Unsynced');
    await page.clock.runFor(45000);
    await expect.poll(() => remote.writes.length).toBe(1);
    await expect(page.locator('#githubSyncState')).toHaveText('Synced');
    expect(remote.writes[0].sha).toBe('fixture-sha');
    expect(remote.state.version).toBe(7);
    expect(remote.state.discussionTopics).toEqual([topics[0], topics[2], topics[1]]);
    const secondDevice = await browser.newContext();
    try {
      const second = await secondDevice.newPage();
      await boot(second, [], { github: true, state: { discussionTopics: topics },
        remote: { state: remote.state, sha: remote.sha } });
      await connect(second);
      await second.locator('#topicsTab').click();
      expect(await topicIds(second)).toEqual(['a', 'c', 'b']);
    } finally {
      await secondDevice.close();
    }
    expect(errors).toEqual([]);
  });

  test('conflict recovery can import and resync a local topic order', async ({ page }) => {
    const topics = [topic('a'), topic('b')];
    const { remote } = await boot(page, [], { github: true, state: { discussionTopics: topics },
      remote: { state: snapshot([], { version: 4, discussionTopics: topics }) } });
    await connect(page);
    await page.locator('#topicsTab').click();
    await topicMove(page, 'b', 'up').click();
    remote.state.tickets = [ticket(1)];
    remote.sha = 'updated-on-another-device';
    await page.locator('#syncGithub').click();
    await expect(page.locator('#githubStatusDetail')).toContainText('Nothing was overwritten');
    expect(remote.writes).toHaveLength(0);
    await page.locator('#loadGithubUpdates').click();
    await expect(page.locator('#githubSyncState')).toHaveText('Synced');
    expect(await topicIds(page)).toEqual(['a', 'b']);
    await githubOptions(page);
    const downloadPromise = page.waitForEvent('download');
    await page.locator('#exportConflictBackup').click();
    const download = await downloadPromise;
    const recovery = JSON.parse(fs.readFileSync(await download.path(), 'utf8'));
    expect(recovery.discussionTopics.map(item => item.id)).toEqual(['b', 'a']);
    await importTickets(page, recovery);
    expect(await topicIds(page)).toEqual(['b', 'a']);
    await expect(page.locator('#githubSyncState')).toHaveText('Unsynced');
    await page.locator('#syncGithub').click();
    await expect(page.locator('#githubSyncState')).toHaveText('Synced');
    expect(remote.state.discussionTopics.map(item => item.id)).toEqual(['b', 'a']);
  });

  test('reordering keeps invalid drafts and blocks GitHub sync until fixed', async ({ page }) => {
    const topics = [topic('a'), topic('b')];
    const { remote } = await boot(page, [], { github: true, state: { discussionTopics: topics },
      remote: { state: snapshot([], { version: 4, discussionTopics: topics }) } });
    await connect(page);
    await page.locator('#topicsTab').click();
    await topicRow(page, 'a').locator('[data-topic-field="title"]').fill('');
    await topicMove(page, 'b', 'up').click();
    expect(await topicIds(page)).toEqual(['b', 'a']);
    await expect(topicRow(page, 'a').locator('[data-topic-field="title"]')).toHaveAttribute('aria-invalid', 'true');
    expect((await saved(page)).topicDrafts).toEqual([{ topicId: 'a', field: 'title', value: '' }]);
    await expect(page.locator('#githubStatusDetail')).toContainText('Fix invalid discussion fields before syncing');
    await expect(page.locator('#syncGithub')).toBeDisabled();
    expect(remote.writes).toHaveLength(0);
    await topicRow(page, 'a').locator('[data-topic-field="title"]').fill('Fixed title');
    await page.locator('#syncGithub').click();
    await expect(page.locator('#githubSyncState')).toHaveText('Synced');
    expect(remote.state.discussionTopics.map(item => item.id)).toEqual(['b', 'a']);
    expect(remote.state.discussionTopics.find(item => item.id === 'a').title).toBe('Fixed title');
  });

  test('browser backup failures are shown after reordering', async ({ page }) => {
    await boot(page, [], { state: { discussionTopics: [topic('a'), topic('b')] } });
    await page.locator('#topicsTab').click();
    await page.evaluate(() => {
      const original = Storage.prototype.setItem;
      Storage.prototype.setItem = function(key, value) {
        if (key.includes('_recovery_')) throw new Error('Fixture storage quota exceeded');
        return original.call(this, key, value);
      };
    });
    await topicMove(page, 'b', 'up').click();
    expect(await topicIds(page)).toEqual(['b', 'a']);
    await expect(page.locator('#htmlSaveStatus')).toContainText('Browser backup failed: Fixture storage quota exceeded');
  });
});

test.describe('bounded long text', () => {
  const longText = Array.from({ length: 120 }, (_, i) =>
    `Line ${i + 1}: Debit Note discussion details with editable content.`).join('\n');

  async function checkHeight(control, expanded = false) {
    const size = await control.evaluate(element => {
      const style = getComputedStyle(element);
      return {
        height: element.offsetHeight, line: parseFloat(style.lineHeight),
        inset: parseFloat(style.paddingTop) + parseFloat(style.paddingBottom) +
          parseFloat(style.borderTopWidth) + parseFloat(style.borderBottomWidth),
        scroll: element.scrollHeight, client: element.clientHeight, viewport: innerHeight,
      };
    });
    const collapsed = size.line * 4 + size.inset;
    const limit = expanded ? Math.max(collapsed, Math.min(size.line * 12 + size.inset, size.viewport * .45)) : collapsed;
    expect(size.height).toBeLessThanOrEqual(Math.ceil(limit));
    expect(size.height).toBeGreaterThanOrEqual(Math.floor(limit));
    expect(size.scroll).toBeGreaterThan(size.client);
  }

  for (const width of [1400, 390]) {
    test(`five fields expand, edit, reorder and persist without growing the page at ${width}px`, async ({ page }, testInfo) => {
      await page.setViewportSize({ width, height: 844 });
      const tickets = [ticket(1, { desc: longText, remarks: longText }), ticket(2)];
      const topics = [topic('a', { title: longText, remarks: longText, heptabaseCard: longText }), topic('b')];
      const { remote, errors } = await boot(page, tickets, {
        github: true, state: { discussionTopics: topics },
        remote: { state: snapshot(tickets, { discussionTopics: topics }) },
      });
      await connect(page);
      await page.locator('#managementTools').evaluate(element => { element.open = false; });
      for (const discussion of [false, true]) {
        await page.locator(discussion ? '#topicsTab' : '#ticketsTab').click();
        const targetRow = discussion ? topicRow(page, 'a') : row(page, 'TEST-1');
        const shortRow = discussion ? topicRow(page, 'b') : row(page, 'TEST-2');
        if (width === 390) await targetRow.locator('.mobile-card-toggle').click();
        await expect(shortRow.locator('.long-text-toggle:visible')).toHaveCount(0);
        for (const field of discussion ? ['title', 'remarks', 'heptabaseCard'] : ['desc', 'remarks']) {
          const control = targetRow.locator(`[data-${discussion ? 'topic-field' : 'field'}="${field}"]`);
          const toggle = control.locator('..').getByRole('button');
          await expect(control).toHaveValue(longText);
          await expect(control).toHaveAccessibleName(/.+ for .+/);
          await expect(toggle).toHaveAttribute('aria-controls', await control.getAttribute('id'));
          await expect(toggle).toHaveAttribute('aria-expanded', 'false');
          await checkHeight(control);
          const beforeHeight = await page.evaluate(() => document.documentElement.scrollHeight);
          await toggle.focus();
          await page.keyboard.press('Enter');
          await expect(toggle).toHaveAttribute('aria-expanded', 'true');
          await checkHeight(control, true);
          const afterHeight = await page.evaluate(() => document.documentElement.scrollHeight);
          expect(afterHeight - beforeHeight).toBeLessThan(400);
          await control.fill(longText + '\nSaved tail for ' + field);
          await toggle.focus();
          await page.keyboard.press('Space');
          await expect(toggle).toHaveAttribute('aria-expanded', 'false');
          await checkHeight(control);
          expect(await control.evaluate(element => element.scrollTop)).toBe(0);
          await toggle.click();
          await control.evaluate(element => { element.scrollTop = element.scrollHeight; });
          expect(await control.evaluate(element => element.scrollTop)).toBeGreaterThan(0);
        }
        await (discussion ? topicMove(page, 'a', 'down') : move(page, 'TEST-1', 'down')).click();
        expect(await (discussion ? topicIds(page) : ids(page))).toEqual(discussion ? ['b', 'a'] : ['TEST-2', 'TEST-1']);
        await expect(targetRow.locator('.long-text-toggle[aria-expanded="true"]')).toHaveCount(discussion ? 3 : 2);
        if (discussion) {
          await expect(page.locator('#toast')).toHaveText('Topic moved to position 2 of 2 visible topics.');
          expect((await page.locator('#toast').boundingBox()).height).toBeLessThan(100);
        }
        await page.screenshot({ path: testInfo.outputPath(`${discussion ? 'topics' : 'tickets'}-${width}.png`), fullPage: true });
        for (const control of await targetRow.locator('textarea').all()) await checkHeight(control, true);
        expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
        expect(await page.evaluate(() => document.documentElement.scrollHeight)).toBeLessThan(3500);
      }
      const state = await saved(page);
      expect(state.tickets.find(item => item.num === '1')).toMatchObject({
        desc: longText + '\nSaved tail for desc', remarks: longText + '\nSaved tail for remarks',
      });
      expect(state.discussionTopics.find(item => item.id === 'a')).toMatchObject({
        title: longText + '\nSaved tail for title', remarks: longText + '\nSaved tail for remarks',
        heptabaseCard: longText + '\nSaved tail for heptabaseCard',
      });
      await page.locator('#managementTools').evaluate(element => { element.open = true; });
      await page.locator('#syncGithub').click();
      await expect(page.locator('#githubSyncState')).toHaveText('Synced');
      expect(remote.state.tickets).toEqual(state.tickets);
      expect(remote.state.discussionTopics).toEqual(state.discussionTopics);
      await page.reload();
      for (const discussion of [false, true]) {
        await page.locator(discussion ? '#topicsTab' : '#ticketsTab').click();
        const targetRow = discussion ? topicRow(page, 'a') : row(page, 'TEST-1');
        if (width === 390) await targetRow.locator('.mobile-card-toggle').click();
        await expect(targetRow.locator('.long-text-toggle[aria-expanded="false"]')).toHaveCount(discussion ? 3 : 2);
        for (const field of discussion ? ['title', 'remarks', 'heptabaseCard'] : ['desc', 'remarks']) {
          const control = targetRow.locator(`[data-${discussion ? 'topic-field' : 'field'}="${field}"]`);
          await expect(control).toHaveValue(longText + '\nSaved tail for ' + field);
          await checkHeight(control);
        }
      }
      expect(errors).toEqual([]);
    });
  }

  test('overflow follows edits and resizing, and invalid long drafts survive rendering', async ({ page }) => {
    await boot(page, [ticket(1, { desc: 'a\nb\nc\nd' })], { state: { discussionTopics: [topic('a'), topic('b')] } });
    const description = row(page, 'TEST-1').locator('[data-field="desc"]');
    const toggle = description.locator('..').getByRole('button', { includeHidden: true });
    await expect(toggle).toBeHidden();
    await description.fill('a\nb\nc\nd\ne');
    await expect(toggle).toBeVisible();
    await description.fill('unbroken'.repeat(500));
    await toggle.click();
    await checkHeight(description, true);
    await page.setViewportSize({ width: 320, height: 568 });
    await row(page, 'TEST-1').locator('.mobile-card-toggle').click();
    await checkHeight(description, true);
    const expandedPageWidth = await page.evaluate(() => document.documentElement.scrollWidth);
    expect(await description.evaluate(element => element.getBoundingClientRect().right <= innerWidth)).toBe(true);
    await description.fill('Short again');
    await expect(toggle).toBeHidden();
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(expandedPageWidth);
    await description.fill(longText);
    await expect(toggle).toHaveAttribute('aria-expanded', 'false');
    await page.locator('#topicsTab').click();
    const title = topicRow(page, 'a').locator('[data-topic-field="title"]');
    await topicRow(page, 'a').locator('.mobile-card-toggle').click();
    const draft = '\n'.repeat(120);
    await title.fill(draft);
    await topicMove(page, 'a', 'down').click();
    await expect(title).toHaveAttribute('aria-invalid', 'true');
    await expect(title).toHaveValue(draft);
    await checkHeight(title);
    expect((await saved(page)).topicDrafts).toEqual([{ topicId: 'a', field: 'title', value: draft }]);
    await page.reload();
    await page.locator('#topicsTab').click();
    await topicRow(page, 'a').locator('.mobile-card-toggle').click();
    await expect(title).toHaveValue(draft);
    await checkHeight(title);
  });

  test('bulk sizing uses bounded layout passes when switching views', async ({ page }) => {
    const { errors } = await boot(page, Array.from({ length: 100 }, (_, i) =>
      ticket(i + 1, { desc: longText, remarks: i % 2 ? longText : 'Short' })));
    const before = await saved(page);
    const cdp = await page.context().newCDPSession(page);
    await cdp.send('Performance.enable');
    for (const previousTab of ['#topicsTab', '#configTab']) {
      await page.locator(previousTab).click();
      const sample = await measureJiraSwitch(page, cdp);
      expect(sample.sizedControls).toBe(200);
      // Detect per-field forced reflows without a machine-dependent time budget.
      expect(sample.LayoutCount).toBeLessThan(20);
      await checkHeight(row(page, 'TEST-1').locator('[data-field="desc"]'));
      await expect(row(page, 'TEST-1').locator('[data-field="remarks"]').locator('..').getByRole('button')).toBeHidden();
    }
    expect(await saved(page)).toEqual(before);
    expect(errors).toEqual([]);
  });

  test('hidden views remeasure at the new viewport and resizing preserves the active editor', async ({ page }) => {
    const { errors } = await boot(page, [ticket(1, { desc: longText }), ticket(2, { desc: 'a\nb\nc\nd' })], {
      state: { discussionTopics: [topic('a', { title: longText, remarks: longText })] },
    });
    const description = row(page, 'TEST-1').locator('[data-field="desc"]');
    const toggle = description.locator('..').getByRole('button');
    await toggle.click();
    await description.fill(longText + '\nUncommitted tail');
    const before = await saved(page);
    await description.evaluate(control => {
      control.focus();
      control.setSelectionRange(10, 30, 'backward');
      control.scrollTop = 100;
      window.dispatchEvent(new Event('resize'));
    });
    await expect(description).toBeFocused();
    expect(await description.evaluate(control => ({
      start: control.selectionStart, end: control.selectionEnd, direction: control.selectionDirection, scroll: control.scrollTop,
    }))).toEqual({ start: 10, end: 30, direction: 'backward', scroll: 100 });
    expect(await saved(page)).toEqual(before);
    await expect(description).toHaveValue(longText + '\nUncommitted tail');
    await page.locator('#configTab').click();
    await page.setViewportSize({ width: 390, height: 568 });
    await page.locator('#ticketsTab').click();
    await row(page, 'TEST-1').locator('.mobile-card-toggle').click();
    await checkHeight(description, true);
    await expect(toggle).toHaveAttribute('aria-expanded', 'true');
    await expect(row(page, 'TEST-2').locator('.long-text-toggle:visible')).toHaveCount(0);
    expect(await description.evaluate(control => control.getBoundingClientRect().right <= innerWidth)).toBe(true);
    await page.locator('#topicsTab').click();
    const title = topicRow(page, 'a').locator('[data-topic-field="title"]');
    await topicRow(page, 'a').locator('.mobile-card-toggle').click();
    await checkHeight(title);
    await title.locator('..').getByRole('button').click();
    await page.locator('#configTab').click();
    await page.setViewportSize({ width: 1400, height: 1000 });
    await page.locator('#topicsTab').click();
    await checkHeight(title, true);
    await page.locator('#ticketsTab').click();
    await checkHeight(description, true);
    expect((await saved(page)).tickets[0].desc).toBe(longText + '\nUncommitted tail');
    expect(errors).toEqual([]);
  });
});

// Wait past paint and a subsequent task, not just the synchronous click handler.
async function measureJiraSwitch(page, cdp) {
  await page.evaluate(() => {
    window.jiraSwitchFinished = new Promise(resolve => {
      document.getElementById('ticketsTab').addEventListener('click', () => {
        const start = performance.now();
        requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(() => {
          const controls = [...document.querySelectorAll('#tbody textarea')];
          const sizedControls = controls.filter(control => control.offsetWidth && control.style.height.endsWith('px')).length;
          resolve({
            milliseconds: performance.now() - start,
            sizedControls,
          });
        }, 0)));
      }, { capture: true, once: true });
    });
  });
  const before = await cdp.send('Performance.getMetrics');
  await page.locator('#ticketsTab').click();
  const result = await page.evaluate(() => window.jiraSwitchFinished);
  const after = await cdp.send('Performance.getMetrics');
  for (const name of ['LayoutCount', 'LayoutDuration', 'RecalcStyleCount', 'TaskDuration']) {
    result[name] = after.metrics.find(metric => metric.name === name).value -
      before.metrics.find(metric => metric.name === name).value;
  }
  return result;
}

test.describe('Jira switch benchmark', () => {
  test.skip(!process.env.TRACKER_BENCHMARK, 'Opt-in synthetic performance measurement');
  for (const width of [1400, 390]) {
    for (const count of [50, 100, 200]) {
      test(`${count} tickets at ${width}px`, async ({ page }) => {
        test.setTimeout(180000);
        await page.setViewportSize({ width, height: 844 });
        const cdp = await page.context().newCDPSession(page);
        await cdp.send('Performance.enable');
        const cpuRate = Number(process.env.TRACKER_CPU_RATE || 1);
        await cdp.send('Emulation.setCPUThrottlingRate', { rate: cpuRate });
        const longText = ('Synthetic long text with wrapping and editable details. '.repeat(2) + '\n').repeat(20);
        const tickets = Array.from({ length: count }, (_, i) => ticket(i + 1, {
          prefix: ['ALPHA', 'BETA', 'GAMMA', 'DELTA', 'EPSILON'][i % 5],
          desc: i % 5 ? longText : 'Short description',
          remarks: i % 5 ? longText : 'Short remarks',
        }));
        const { errors } = await boot(page, tickets, {
          html: process.env.TRACKER_BENCHMARK_HTML
            ? fs.readFileSync(process.env.TRACKER_BENCHMARK_HTML, 'utf8') : html,
          state: { discussionTopics: Array.from({ length: 20 }, (_, i) => topic('fixture-' + i, { remarks: longText })) },
        });
        const samples = [];
        for (let run = 0; run < 6; run++) {
          await page.locator('#topicsTab').click();
          const sample = await measureJiraSwitch(page, cdp);
          expect(sample.sizedControls).toBe(count * 2);
          if (run) samples.push(sample);
        }
        console.log('JIRA_BENCHMARK ' + JSON.stringify({
          count, width, cpuRate, samples,
          medianMs: samples.map(sample => sample.milliseconds).sort((a, b) => a - b)[2],
        }));
        expect(errors).toEqual([]);
      });
    }
  }
});

test.describe('touch', () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
  test('compact grips reorder by touch and keyboard without expanding cards', async ({ page }) => {
    const { errors } = await boot(page, [ticket(1), ticket(2), ticket(3), ticket(1, { prefix: 'OTHER' })], {
      state: { discussionTopics: [topic('a'), topic('b'), topic('c')] },
    });
    const cdp = await page.context().newCDPSession(page);
    async function drag(from, to, end = 'touchEnd') {
      await from.scrollIntoViewIfNeeded();
      await to.scrollIntoViewIfNeeded();
      const start = await from.boundingBox(), target = await to.boundingBox();
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: start.x + start.width / 2, y: start.y + start.height / 2 }] });
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: target.x + target.width / 2, y: target.y + target.height - 4 }] });
      await cdp.send('Input.dispatchTouchEvent', { type: end, touchPoints: [] });
    }
    const grip = target => target.locator('.mobile-order-handle');
    await drag(grip(row(page, 'TEST-1')), row(page, 'TEST-3'));
    expect(await ids(page)).toEqual(['OTHER-1', 'TEST-2', 'TEST-3', 'TEST-1']);
    await expect(grip(row(page, 'TEST-1'))).toBeFocused();
    await expect(row(page, 'TEST-1').locator('.mobile-card-toggle')).toHaveAttribute('aria-expanded', 'false');
    await grip(row(page, 'TEST-1')).press('ArrowUp');
    expect(await ids(page)).toEqual(['OTHER-1', 'TEST-2', 'TEST-1', 'TEST-3']);
    await expect(grip(row(page, 'TEST-1'))).toBeFocused();
    await drag(grip(row(page, 'TEST-1')), row(page, 'OTHER-1'));
    expect(await ids(page)).toEqual(['OTHER-1', 'TEST-2', 'TEST-1', 'TEST-3']);
    await expect(page.locator('#toast')).toContainText('same Jira Project');
    await drag(grip(row(page, 'TEST-1')), row(page, 'TEST-3'), 'touchCancel');
    expect(await ids(page)).toEqual(['OTHER-1', 'TEST-2', 'TEST-1', 'TEST-3']);
    await expect(page.locator('.order-dragging, .drop-before, .drop-after')).toHaveCount(0);
    await page.locator('#topicsTab').tap();
    await drag(grip(topicRow(page, 'a')), topicRow(page, 'c'));
    expect(await topicIds(page)).toEqual(['b', 'c', 'a']);
    await expect(topicRow(page, 'a').locator('.mobile-card-toggle')).toHaveAttribute('aria-expanded', 'false');
    await page.reload();
    await page.locator('#topicsTab').tap();
    expect(await topicIds(page)).toEqual(['b', 'c', 'a']);
    await page.locator('#ticketsTab').tap();
    expect(await ids(page)).toEqual(['OTHER-1', 'TEST-2', 'TEST-1', 'TEST-3']);
    expect(errors).toEqual([]);
  });

  test('compact grip scrolling and cancellation keep filtered positions intact', async ({ page }) => {
    const tickets = Array.from({ length: 30 }, (_, index) =>
      ticket(index + 1, { desc: index % 2 ? 'hidden' : 'visible' }));
    await boot(page, tickets);
    await page.locator('#search').fill('visible');
    const first = row(page, 'TEST-1'), grip = first.locator('.mobile-order-handle');
    await grip.scrollIntoViewIfNeeded();
    const box = await grip.boundingBox();
    const cdp = await page.context().newCDPSession(page);
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: box.x + 22, y: box.y + 24 }] });
    const before = await page.evaluate(() => window.scrollY);
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: box.x + 22, y: 830 }] });
    await expect.poll(() => page.evaluate(() => window.scrollY)).toBeGreaterThan(before + 50);
    await page.keyboard.press('Escape');
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    await expect(page.locator('.order-dragging, .drop-before, .drop-after')).toHaveCount(0);
    expect(await ids(page)).toEqual(tickets.filter((_, index) => index % 2 === 0).map(item => 'TEST-' + item.num));
    await grip.focus();
    await page.keyboard.press('ArrowDown');
    await page.locator('#search').fill('');
    expect(await ids(page)).toEqual(['TEST-3', 'TEST-2', 'TEST-1', ...tickets.slice(3).map(item => 'TEST-' + item.num)]);
  });

  test('mobile cards start compact and expand independently without changing desktop', async ({ page }) => {
    await boot(page, [ticket(1), ticket(2)], { state: { discussionTopics: [topic('a', { color: 'blue' }), topic('b')] } });
    const first = row(page, 'TEST-1'), second = row(page, 'TEST-2');
    const toggle = first.locator('.mobile-card-toggle');
    await expect(toggle).toHaveAttribute('aria-expanded', 'false');
    await expect(toggle).toContainText('TEST-1');
    await expect(toggle).toContainText('Fixture ticket 1');
    await expect(first.locator('[data-field="desc"]')).toBeHidden();
    await toggle.tap();
    await expect(toggle).toHaveAttribute('aria-expanded', 'true');
    await first.locator('[data-field="desc"]').fill('Updated description');
    await expect(toggle).toContainText('Updated description');
    await expect(second.locator('[data-field="desc"]')).toBeHidden();
    await page.locator('#topicsTab').tap();
    const topicToggle = topicRow(page, 'a').locator('.mobile-card-toggle');
    await expect(topicToggle).toContainText('Topic a');
    await expect(topicToggle).toHaveAttribute('data-topic-color', 'blue');
    await expect(topicRow(page, 'a').locator('[data-topic-field="title"]')).toBeHidden();
    await topicToggle.tap();
    await expect(topicRow(page, 'a').locator('[data-topic-field="title"]')).toBeVisible();
    await page.locator('#ticketsTab').tap();
    await expect(first.locator('[data-field="desc"]')).toBeVisible();
    await toggle.tap();
    await expect(first.locator('[data-field="desc"]')).toBeHidden();
    await page.setViewportSize({ width: 1400, height: 1000 });
    await expect(first.locator('[data-field="desc"]')).toBeVisible();
    await expect(toggle).toBeHidden();
    await page.setViewportSize({ width: 390, height: 844 });
    await expect(first.locator('[data-field="desc"]')).toBeHidden();
    await page.reload();
    await expect(row(page, 'TEST-1').locator('.mobile-card-toggle')).toHaveAttribute('aria-expanded', 'false');
  });

  test('long-text disclosure controls are touch-sized and toggle all five fields', async ({ page }) => {
    const text = 'Editable long text\n'.repeat(100);
    await boot(page, [ticket(1, { desc: text, remarks: text })], {
      state: { discussionTopics: [topic('a', { title: text, remarks: text, heptabaseCard: text })] },
    });
    for (const discussion of [false, true]) {
      await page.locator(discussion ? '#topicsTab' : '#ticketsTab').tap();
      const target = discussion ? topicRow(page, 'a') : row(page, 'TEST-1');
      await target.locator('.mobile-card-toggle').tap();
      for (const toggle of await target.locator('.long-text-toggle').all()) {
        const box = await toggle.boundingBox();
        expect(box.width).toBeGreaterThanOrEqual(44);
        expect(box.height).toBeGreaterThanOrEqual(44);
        await toggle.tap();
        await expect(toggle).toHaveAttribute('aria-expanded', 'true');
        await toggle.tap();
        await expect(toggle).toHaveAttribute('aria-expanded', 'false');
      }
    }
  });

  test('touch buttons move tickets with adequate targets and without horizontal overflow', async ({ page }, testInfo) => {
    const { errors } = await boot(page, [ticket(1), ticket(2)]);
    await row(page, 'TEST-1').locator('.mobile-card-toggle').tap();
    const button = move(page, 'TEST-1', 'down');
    const box = await button.boundingBox();
    expect(box.width).toBeGreaterThanOrEqual(44);
    expect(box.height).toBeGreaterThanOrEqual(44);
    await button.tap();
    expect(await ids(page)).toEqual(['TEST-2', 'TEST-1']);
    await expect(move(page, 'TEST-1', 'drag')).toBeFocused();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    expect(errors).toEqual([]);
    await page.screenshot({ path: testInfo.outputPath('mobile.png'), fullPage: true });
  });

  test('topic buttons work on touch without horizontal overflow', async ({ page }, testInfo) => {
    const { errors } = await boot(page, [], { state: { discussionTopics: [topic('a'), topic('b')] } });
    await page.locator('#topicsTab').click();
    await topicRow(page, 'a').locator('.mobile-card-toggle').tap();
    await expect(topicRow(page, 'a').getByLabel(/Jira Project/)).toHaveCount(0);
    const button = topicMove(page, 'a', 'down');
    const box = await button.boundingBox();
    expect(box.width).toBeGreaterThanOrEqual(44);
    expect(box.height).toBeGreaterThanOrEqual(44);
    await button.tap();
    expect(await topicIds(page)).toEqual(['b', 'a']);
    await expect(topicMove(page, 'a', 'drag')).toBeFocused();
    await page.setViewportSize({ width: 320, height: 844 });
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    expect(errors).toEqual([]);
    await page.screenshot({ path: testInfo.outputPath('mobile-topics.png'), fullPage: true });
  });
});
