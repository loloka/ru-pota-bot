import assert from 'assert';
import vm from 'vm';
import { startAdminServer } from './src/web/admin.js';

console.log('=== RUNNING WEB ADMIN DASHBOARD HTML & JS SYNTAX TEST ===\n');

process.env.ADMIN_PASSWORD = 'test_password_123';
process.env.SESSION_SECRET = 'test_secret_123';
process.env.PORT = '9995';

const mockTelegram = { getChat: async () => ({}) };
startAdminServer(mockTelegram);

// Wait for server to start
await new Promise(r => setTimeout(r, 600));

try {
  // 1. Authenticate to get session cookie
  const loginRes = await fetch('http://127.0.0.1:9995/login', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: 'password=test_password_123',
    redirect: 'manual'
  });
  assert.strictEqual(loginRes.status, 302, 'Login must redirect (302)');
  const setCookies = loginRes.headers.getSetCookie();
  assert.ok(setCookies.length > 0, 'Must receive session cookies');
  const cookieHeader = setCookies.map(c => c.split(';')[0]).join('; ');

  // 2. Fetch Hub Portal (Root /)
  const hubRes = await fetch('http://127.0.0.1:9995/');
  assert.strictEqual(hubRes.status, 200, 'Hub root must return 200 OK');
  const hubHtml = await hubRes.text();
  assert.ok(hubHtml.includes('RU-POTA'), 'Hub page must contain RU-POTA brand');
  assert.ok(hubHtml.includes('Портал-хаб') || hubHtml.includes('Хаб'), 'Hub page must contain Hub title');

  // 2b. Fetch Dedicated Public Map (/map)
  const mapRes = await fetch('http://127.0.0.1:9995/map');
  assert.strictEqual(mapRes.status, 200, 'Map page must return 200 OK');
  const mapHtml = await mapRes.text();
  assert.ok(mapHtml.includes('leaflet') || mapHtml.includes('map-container'), 'Map page must contain map container');
  assert.ok(mapHtml.includes('id="live-qth-bar"') && !mapHtml.includes('id="live-qth-zoom"'), 'Map page #live-qth-bar must not contain removed #live-qth-zoom');
  assert.ok(mapHtml.includes('⌖'), 'Map page #live-qth-bar must include crosshair icon');

  // 2c. Backward compatibility query redirect to /map
  const mapRedirectRes = await fetch('http://127.0.0.1:9995/?ref=RU-0001', { redirect: 'manual' });
  assert.strictEqual(mapRedirectRes.status, 302, 'Map params on root must redirect (302)');
  assert.ok(mapRedirectRes.headers.get('location').includes('/map?ref=RU-0001'), 'Must redirect to /map with query');

  // 2d. Fetch Sections: Spots, Schedule, Parks, Chat, Me, Guide
  const spotsRes = await fetch('http://127.0.0.1:9995/spots');
  assert.strictEqual(spotsRes.status, 200, 'Spots page must return 200 OK');
  const scheduleRes = await fetch('http://127.0.0.1:9995/schedule');
  assert.strictEqual(scheduleRes.status, 200, 'Schedule page must return 200 OK');
  const parksRes = await fetch('http://127.0.0.1:9995/parks');
  assert.strictEqual(parksRes.status, 200, 'Parks page must return 200 OK');
  const meRes = await fetch('http://127.0.0.1:9995/me');
  assert.strictEqual(meRes.status, 200, 'Me page must return 200 OK');
  const meHtml = await meRes.text();
  const emailTabIdx = meHtml.indexOf('id="meAuth-email-tab"');
  const tgTabIdx = meHtml.indexOf('id="meAuth-widget-tab"');
  assert.ok(emailTabIdx !== -1 && tgTabIdx !== -1 && emailTabIdx < tgTabIdx, 'Email tab must appear before Telegram tab on /me');
  assert.ok(meHtml.includes('id="meAuth-email-tab"') && meHtml.includes('nav-link active" id="meAuth-email-tab"'), 'Email tab must be active by default');
  assert.ok(meHtml.includes('id="meAuth-tab-email"') && meHtml.includes('tab-pane fade show active'), 'Email tab pane must be active by default');
  assert.ok(meHtml.includes('id="meAuthTgWidgetFallback"'), 'Telegram widget fallback must be rendered');
  for (const m of meHtml.matchAll(/<script>([\s\S]*?)<\/script>/g)) {
    new vm.Script(m[1], { filename: 'me_inline_script.js' });
  }
  const chatRes = await fetch('http://127.0.0.1:9995/chat', { redirect: 'manual' });
  assert.strictEqual(chatRes.status, 302, 'Chat route must redirect (302)');

  // 2e. Fetch Donate & Contacts pages
  const donateRes = await fetch('http://127.0.0.1:9995/donate');
  assert.strictEqual(donateRes.status, 200, 'Donate page must return 200 OK');
  const contactsRes = await fetch('http://127.0.0.1:9995/contacts');
  assert.strictEqual(contactsRes.status, 200, 'Contacts page must return 200 OK');

  // 2c. Fetch Dashboard HTML (/admin)
  const dashRes = await fetch('http://127.0.0.1:9995/admin', {
    headers: { 'Cookie': cookieHeader }
  });
  assert.strictEqual(dashRes.status, 200, 'Dashboard must return 200 OK');
  const html = await dashRes.text();
  assert.ok(html.includes('RU-POTA Web Admin 2.0'), 'HTML must contain title');

  // 3. Extract and syntax-check all inline <script> blocks + external /static/*.js assets
  const scriptRegex = /<script>([\s\S]*?)<\/script>/g;
  let match;
  let scriptCount = 0;
  while ((match = scriptRegex.exec(html)) !== null) {
    const code = match[1];
    scriptCount++;
    try {
      new vm.Script(code, { filename: `dashboard_script_${scriptCount}.js` });
      console.log(`✅ PASS: Inline script #${scriptCount} (${code.length} chars) parsed cleanly without SyntaxError`);
    } catch (syntaxErr) {
      console.error(`❌ SYNTAX ERROR in inline script #${scriptCount}:`, syntaxErr.message);
      throw syntaxErr;
    }
  }

  assert.ok(scriptCount > 0, 'Must have found at least 1 inline <script> block');

  // Verify Leaflet is lazy-loaded (not eagerly included in /admin initial HTML)
  assert.ok(!html.includes('unpkg.com/leaflet@1.9.4/dist/leaflet.js'), '/admin must not eagerly load leaflet.js');

  const staticJsMatches = [...html.matchAll(/<script\s+src="(\/static\/[^"]+)"/g)];
  assert.ok(staticJsMatches.length > 0, 'Dashboard HTML must reference at least 1 /static/*.js file');
  const versionMatch = staticJsMatches[0][1].match(/\?v=([^&"]+)/);
  assert.ok(versionMatch, 'Static JS path must include cache-busting ?v= query');
  const assetVersion = versionMatch[1];

  const allStaticJsFiles = [
    ...staticJsMatches.map(m => m[1]),
    `/static/admin-oopt.js?v=${assetVersion}`,
    `/static/admin-map.js?v=${assetVersion}`,
    `/static/admin-analytics.js?v=${assetVersion}`,
    `/static/public-map.js?v=${assetVersion}`,
  ];
  for (const jsPath of new Set(allStaticJsFiles)) {
    const jsRes = await fetch(`http://127.0.0.1:9995${jsPath}`);
    assert.strictEqual(jsRes.status, 200, `Static JS ${jsPath} must return 200 OK`);
    const cc = jsRes.headers.get('cache-control') || '';
    assert.ok(cc.includes('immutable'), `Versioned static asset ${jsPath} must be served with immutable Cache-Control`);
    const jsCode = await jsRes.text();
    new vm.Script(jsCode, { filename: jsPath });
    if (jsPath.includes('/static/public-map.js')) {
      assert.ok(jsCode.includes('map-zoom-indicator'), 'public-map.js must create #map-zoom-indicator');
      assert.ok(!jsCode.includes("map.on('mousemove'"), 'public-map.js must not bind mousemove to QTH bar');
    }
    console.log(`✅ PASS: Static JS ${jsPath} (${jsCode.length} chars) parsed cleanly without SyntaxError`);
  }

  for (const cssPath of [`/static/admin.css?v=${assetVersion}`, `/static/public-map.css?v=${assetVersion}`]) {
    const cssRes = await fetch(`http://127.0.0.1:9995${cssPath}`);
    assert.strictEqual(cssRes.status, 200, `Static CSS ${cssPath} must return 200 OK`);
    const cc = cssRes.headers.get('cache-control') || '';
    assert.ok(cc.includes('immutable'), `Versioned static CSS ${cssPath} must have immutable Cache-Control`);
    console.log(`✅ PASS: Static CSS ${cssPath} served cleanly (200 OK, immutable)`);
  }

  // 3b. Verify lazy-loaded heavy tab partials & auth guard
  for (const tabName of ['oopt', 'park-community', 'map-oopt', 'regions', 'links', 'services']) {
    const tabRes = await fetch(`http://127.0.0.1:9995/api/admin/tab/${tabName}`, {
      headers: { 'Cookie': cookieHeader }
    });
    assert.strictEqual(tabRes.status, 200, `Lazy tab ${tabName} must return 200 OK`);
    const tabHtml = await tabRes.text();
    assert.ok(tabHtml.includes(`id="list-${tabName}"`), `Lazy tab ${tabName} must contain #list-${tabName}`);
  }
  const missingTabRes = await fetch('http://127.0.0.1:9995/api/admin/tab/nonexistent', {
    headers: { 'Cookie': cookieHeader }
  });
  assert.strictEqual(missingTabRes.status, 404, 'Unknown lazy tab must return 404');
  console.log('✅ PASS: All 6 lazy-loaded heavy tabs verified');

  // 3c. Verify auth guard, CSRF same-origin check & modular admin API routes
  const unauthRes = await fetch('http://127.0.0.1:9995/api/logs');
  assert.strictEqual(unauthRes.status, 401, 'Unauthenticated /api/logs must return 401');
  const csrfRes = await fetch('http://127.0.0.1:9995/api/shield/read-all', {
    method: 'POST',
    headers: { 'Cookie': cookieHeader, 'Origin': 'https://evil.example' }
  });
  assert.strictEqual(csrfRes.status, 403, 'Cross-origin POST to admin endpoint must return 403');
  for (const apiPath of ['/api/logs', '/api/spots', '/api/shield/blocked', '/api/admin/oopt/stats', '/api/admin/park-community/queue', '/api/admin/summary']) {
    const apiRes = await fetch(`http://127.0.0.1:9995${apiPath}`, {
      headers: { 'Cookie': cookieHeader }
    });
    assert.strictEqual(apiRes.status, 200, `Authenticated ${apiPath} must return 200 OK`);
  }
  console.log('✅ PASS: Modular admin API routes, /api/admin/summary, auth guard & CSRF check verified');

  // 4. Test Donation & Wall of Appreciation workflow
  console.log('\n--- TESTING DONATION SUBMISSION & ADMIN MODERATION ---');
  const postRes = await fetch('http://127.0.0.1:9995/api/donate/submit', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      name: 'R9OGL / Александр',
      role: 'activator',
      tier_title: 'Месяц жизни VPS-сервера',
      amount: 450,
      message: 'Тестовое пожелание чистого эфира и 73!',
      is_anonymous: 0
    })
  });
  assert.strictEqual(postRes.status, 200, 'POST /api/donate/submit must return 200 OK');
  const postData = await postRes.json();
  assert.strictEqual(postData.ok, true, 'Submission ok flag must be true');
  console.log('✅ PASS: Donation submitted successfully');

  // Admin query donations
  const adminDonationsRes = await fetch('http://127.0.0.1:9995/api/admin/donations', {
    headers: { 'Cookie': cookieHeader }
  });
  assert.strictEqual(adminDonationsRes.status, 200, 'Admin donations list must return 200 OK');
  const donationsList = await adminDonationsRes.json();
  const testItem = donationsList.find(d => d.message === 'Тестовое пожелание чистого эфира и 73!');
  assert.ok(testItem, 'Test donation must be in admin list');
  assert.strictEqual(testItem.status, 'pending', 'Status must be pending');
  console.log(`✅ PASS: Found pending donation in admin list (id=${testItem.id})`);

  // Admin approve donation
  const approveRes = await fetch(`http://127.0.0.1:9995/api/admin/donations/${testItem.id}/approve`, {
    method: 'POST',
    headers: { 'Cookie': cookieHeader }
  });
  assert.strictEqual(approveRes.status, 200, 'Admin approve must return 200 OK');
  console.log('✅ PASS: Donation approved by admin');

  // Check /donate page contains approved donor info
  const updatedDonateRes = await fetch('http://127.0.0.1:9995/donate');
  const updatedDonateHtml = await updatedDonateRes.text();
  assert.ok(updatedDonateHtml.includes('Тестовое пожелание чистого эфира и 73!'), 'Approved donation must appear on /donate wall');
  assert.ok(updatedDonateHtml.includes('R9OGL / Александр'), 'Donor name must appear on /donate');
  assert.ok(updatedDonateHtml.includes('450 ₽'), 'Amount must appear on /donate');
  console.log('✅ PASS: Approved donation successfully rendered on Wall of Appreciation');

  // Admin delete test donation
  const deleteRes = await fetch(`http://127.0.0.1:9995/api/admin/donations/${testItem.id}/delete`, {
    method: 'POST',
    headers: { 'Cookie': cookieHeader }
  });
  assert.strictEqual(deleteRes.status, 200, 'Admin delete must return 200 OK');
  console.log('✅ PASS: Test donation cleaned up from database');

  // 5. Test OOPT boundary harvester status endpoint
  const bndStatusRes = await fetch('http://127.0.0.1:9995/api/admin/oopt/boundaries/status', {
    headers: { 'Cookie': cookieHeader }
  });
  assert.strictEqual(bndStatusRes.status, 200, 'Boundary status endpoint must return 200 OK');
  const bndStatus = await bndStatusRes.json();
  assert.strictEqual(typeof bndStatus.totalCached, 'number', 'totalCached must be numeric');
  assert.strictEqual(typeof bndStatus.needsRefresh, 'number', 'needsRefresh must be numeric');
  assert.strictEqual(typeof bndStatus.staleCount, 'number', 'staleCount must be numeric');
  assert.strictEqual(typeof bndStatus.isRunning, 'boolean', 'isRunning must be boolean');
  console.log('✅ PASS: Admin boundary harvester status API verified');

  console.log('\n--- ALL WEB ADMIN & DONATION TESTS PASSED! ---');
  process.exit(0);
} catch (err) {
  console.error('Test failed:', err);
  process.exit(1);
}
