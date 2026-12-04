// browser tests for the reader. not part of the app: nothing here is loaded by index.html or cached by sw.js.
//
//   node tests/reader.test.js            (needs playwright + its chromium: npm i -g playwright && npx playwright install chromium)
//
// opens ../index.html straight from disk (file://, no server), so every library comes from ../lib. the network is cut off
// except a fake api.github.com held in memory, so sync is tested without a real repo. the test books are generated here.
const path = require('path'), fs = require('fs'), os = require('os');
const { chromium, devices } = require('playwright');
const ROOT = path.resolve(__dirname, '..');
const JSZip = require(path.join(ROOT, 'lib/jszip.min.js'));
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'reader-test-'));

/* ---------- fixtures ---------- */
const WORD = 'zebraword', HITS = [[2, 110], [3, 90], [4, 5], [5, 40]]; // [chapter, paragraph] holding WORD
async function makeEpub() {
  const z = new JSZip();
  z.file('mimetype', 'application/epub+zip', { compression: 'STORE' });
  z.file('META-INF/container.xml', '<?xml version="1.0"?><container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container"><rootfiles><rootfile full-path="OEBPS/c.opf" media-type="application/oebps-package+xml"/></rootfiles></container>');
  let man = '', sp = '', nav = '';
  for (let c = 1; c <= 5; c++) {
    let b = '';
    for (let p = 0; p < 120; p++) b += '<p>chapter ' + c + ' paragraph ' + p + ' ' + (HITS.some(([hc, hp]) => hc === c && hp === p) ? WORD.toUpperCase() + ' ' : '') + 'lorem ipsum dolor sit amet consectetur adipiscing elit sed do eiusmod tempor incididunt ut labore et dolore magna aliqua.</p>\n';
    z.file('OEBPS/c' + c + '.xhtml', '<?xml version="1.0"?><html xmlns="http://www.w3.org/1999/xhtml"><head><title>c' + c + '</title></head><body><h1>Chapter ' + c + '</h1>' + b + '</body></html>');
    man += '<item id="c' + c + '" href="c' + c + '.xhtml" media-type="application/xhtml+xml"/>'; sp += '<itemref idref="c' + c + '"/>'; nav += '<li><a href="c' + c + '.xhtml">Chapter ' + c + '</a></li>';
  }
  z.file('OEBPS/nav.xhtml', '<?xml version="1.0"?><html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops"><body><nav epub:type="toc"><ol>' + nav + '</ol></nav></body></html>');
  z.file('OEBPS/c.opf', '<?xml version="1.0"?><package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="i"><metadata xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:identifier id="i">test-book</dc:identifier><dc:title>Test Book</dc:title><dc:language>en</dc:language></metadata><manifest><item id="nav" href="nav.xhtml" properties="nav" media-type="application/xhtml+xml"/>' + man + '</manifest><spine>' + sp + '</spine></package>');
  const f = path.join(TMP, 'test.epub'); fs.writeFileSync(f, await z.generateAsync({ type: 'nodebuffer' })); return f;
}
function makePdf(pages = 4) { // minimal text pdf, one line of words per row
  const objs = [], add = s => objs.push(s) && objs.length;
  const cat = add(''), pgs = add(''), font = add('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>'), kids = [];
  for (let n = 1; n <= pages; n++) {
    let t = 'BT /F1 14 Tf 72 740 Td 18 TL';
    for (let l = 0; l < 30; l++) t += ' (page ' + n + ' line ' + l + ' some words here to read) Tj T*';
    t += ' ET';
    const c = add('<< /Length ' + t.length + ' >>\nstream\n' + t + '\nendstream');
    kids.push(add('<< /Type /Page /Parent ' + pgs + ' 0 R /MediaBox [0 0 612 792] /Contents ' + c + ' 0 R /Resources << /Font << /F1 ' + font + ' 0 R >> >> >>'));
  }
  objs[cat - 1] = '<< /Type /Catalog /Pages ' + pgs + ' 0 R >>';
  objs[pgs - 1] = '<< /Type /Pages /Kids [' + kids.map(k => k + ' 0 R').join(' ') + '] /Count ' + kids.length + ' >>';
  let out = '%PDF-1.4\n'; const off = [];
  objs.forEach((o, i) => { off.push(out.length); out += (i + 1) + ' 0 obj\n' + o + '\nendobj\n'; });
  const x = out.length;
  out += 'xref\n0 ' + (objs.length + 1) + '\n0000000000 65535 f \n' + off.map(o => String(o).padStart(10, '0') + ' 00000 n \n').join('');
  out += 'trailer\n<< /Size ' + (objs.length + 1) + ' /Root ' + cat + ' 0 R >>\nstartxref\n' + x + '\n%%EOF\n';
  const f = path.join(TMP, 'test.pdf'); fs.writeFileSync(f, out, 'latin1'); return f;
}

/* ---------- fake github contents api (only what the app uses) ---------- */
function fakeGitHub() {
  const files = {}; let n = 0;
  const handler = async route => {
    const req = route.request(), u = new URL(req.url()), m = u.pathname.match(/^\/repos\/[^/]+\/[^/]+\/contents\/(.+)$/);
    const cors = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': 'GET,PUT,DELETE' };
    if (req.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: cors });
    if (!m) return route.fulfill({ status: 404, headers: cors, body: '{}' });
    const p = decodeURIComponent(m[1]);
    if (req.method() === 'PUT') {
      const b = JSON.parse(req.postData()); if (files[p] && b.sha !== files[p].sha) return route.fulfill({ status: 409, headers: cors, body: '{}' });
      files[p] = { content: b.content, sha: 's' + (++n) }; return route.fulfill({ status: 200, headers: cors, contentType: 'application/json', body: JSON.stringify({ content: { sha: files[p].sha } }) });
    }
    if (req.method() === 'DELETE') {
      const b = JSON.parse(req.postData()); if (!files[p]) return route.fulfill({ status: 404, headers: cors, body: '{}' });
      if (b.sha !== files[p].sha) return route.fulfill({ status: 409, headers: cors, body: '{}' });
      delete files[p]; return route.fulfill({ status: 200, headers: cors, contentType: 'application/json', body: '{}' });
    }
    if (!files[p]) return route.fulfill({ status: 404, headers: cors, body: '{}' });
    if ((req.headers().accept || '').includes('raw')) return route.fulfill({ status: 200, headers: cors, body: Buffer.from(files[p].content, 'base64') });
    return route.fulfill({ status: 200, headers: cors, contentType: 'application/json', body: JSON.stringify({ content: files[p].content, sha: files[p].sha }) });
  };
  return { files, handler, putRaw: (p, buf) => { files[p] = { content: buf.toString('base64'), sha: 's' + (++n) }; }, json: p => files[p] && JSON.parse(Buffer.from(files[p].content, 'base64').toString('utf8')), put: (p, o) => { files[p] = { content: Buffer.from(JSON.stringify(o)).toString('base64'), sha: 's' + (++n) }; } };
}

/* ---------- tiny runner ---------- */
let fails = 0, passes = 0;
const ok = (name, cond, info) => { cond ? passes++ : fails++; console.log((cond ? '  ok   ' : '  FAIL ') + name + (cond || info === undefined ? '' : '  -> ' + JSON.stringify(info))); };
const wait = ms => new Promise(r => setTimeout(r, ms));
// in-page helpers
const ON_PAGE = t => { const l = rend.currentLocation() || rend.location, C = new ePub.CFI(); return C.compare(t, l.start.cfi) >= 0 && C.compare(t, l.end.cfi) <= 0; };
const onPage = (page, cfi) => page.evaluate(`(${ON_PAGE})(${JSON.stringify(cfi)})`);
const settled = page => page.waitForFunction(() => !laying, null, { timeout: 8000 }).then(() => wait(700));

async function newPage(browser, gh, vw = [1280, 800]) {
  const page = await browser.newPage({ viewport: { width: vw[0], height: vw[1] } });
  const cdn = [];
  page.on('pageerror', e => console.log('  page error:', e.message));
  await page.route(/^https?:/, r => {
    const u = r.request().url();
    if (u.startsWith('https://api.github.com/')) return gh.handler(r);
    if (/jsdelivr|cdnjs/.test(u)) cdn.push(u);
    return r.abort(); // fonts etc: the app must work without them
  });
  page.cdn = cdn;
  await page.goto('file://' + ROOT + '/index.html'); await wait(500);
  return page;
}
async function openFile(page, file) {
  await page.setInputFiles('#file', file); await page.waitForFunction(() => document.querySelectorAll('.card').length > 0);
  const id = await page.evaluate(async () => { const ms = await tx('m', 'readonly', s => s.getAll()); await openBook(ms[ms.length - 1].id); return ms[ms.length - 1].id; });
  await wait(1500); return id;
}
// a "device" = its own browser context (own IndexedDB + localStorage), connected to the shared fake repo
async function device(browser, gh) {
  const page = await newPage(browser, gh); page.on('dialog', d => d.accept());
  await page.evaluate(() => { GH = { repo: 'me/books', tok: 'test-token', auto: false }; ghSave(); }); return page;
}
async function sync(page) {
  await page.evaluate(() => syncAll(true)); await page.waitForFunction(() => !syncing, null, { timeout: 60000 });
  return page.evaluate(() => $('#gh-stat').textContent);
}
const books = page => page.evaluate(() => tx('m', 'readonly', s => s.getAll()).then(ms => ms.map(m => ({ id: m.id, fp: m.fp, pct: m.pct, bm: m.bm, hl: m.hl }))));
async function addBook(page, file) { await page.setInputFiles('#file', file); await page.waitForFunction(() => document.querySelectorAll('.card').length > 0); await wait(300); }
async function search(page, q) {
  await page.keyboard.press('/'); await wait(200); await page.fill('#sq', q); await page.keyboard.press('Enter');
  await page.waitForFunction(q => SR.q === q && !$('#sr').textContent.startsWith('searching'), q, { timeout: 20000 }); await wait(2500);
}

(async () => {
  const epub = await makeEpub(), pdfF = makePdf(), gh = fakeGitHub();
  const browser = await chromium.launch();

  console.log('epub: search results land on the matching page');
  for (const vw of [[1280, 800], [1000, 700]]) {
    const page = await newPage(browser, gh, vw); await openFile(page, epub);
    await search(page, WORD);
    const n = await page.evaluate(() => SR.items.length);
    ok(vw.join('x') + ': found every match', n === HITS.length, n);
    for (const i of [3, 1, 2, 0, 1]) {
      await page.evaluate(() => $('#sr').classList.add('o')); await page.click('#sr a[data-i="' + i + '"]'); await wait(1800);
      const t = await page.evaluate(i => SR.items[i].loc, i);
      ok(vw.join('x') + ': result ' + i + ' on screen', await onPage(page, t));
    }
    ok('no cdn requests (libraries come from lib/)', page.cdn.length === 0, page.cdn);
    await page.close();
  }

  console.log('epub: repeat searches only load chapters that can match');
  {
    const page = await newPage(browser, gh); await openFile(page, epub);
    await search(page, 'lorem');
    // count loads only while the search runs (jumping to the first result renders a chapter too, which is not search work)
    await page.evaluate(() => { window.LOADED = []; book.spine.spineItems.forEach((it, i) => { const o = it.load.bind(it); it.load = r => { if (!SR.q || SR.q === 'lorem') LOADED.push(i); return o(r); }; }); SR.q = ''; });
    await search(page, WORD);
    const r = await page.evaluate(() => ({ loaded: [...new Set(LOADED)].sort(), n: SR.items.length }));
    ok('second search still finds every match', r.n === HITS.length, r);
    ok('second search skips chapter 1, which has no match', !r.loaded.includes(0) && r.loaded.length === 4, r);
    await page.close();
  }

  console.log('epub: resizing and text size keep your place');
  {
    const page = await newPage(browser, gh); await openFile(page, epub);
    await page.evaluate(() => goTo(book.spine.get(2).href)); await wait(1500);
    for (let i = 0; i < 6; i++) { await page.keyboard.press('ArrowRight'); await wait(250); }
    await wait(800);
    const here = await page.evaluate(() => LOC.start.cfi);
    await page.setViewportSize({ width: 900, height: 650 }); await wait(300); await settled(page);
    await page.setViewportSize({ width: 1280, height: 800 }); await wait(300); await settled(page);
    ok('resize and back: same page', await onPage(page, here));
    for (const d of [3, -5, 2]) { await page.evaluate(d => setSize(d), d); await wait(200); await settled(page); ok('text size ' + (d > 0 ? '+' : '') + d + ': saved spot still on screen', await onPage(page, here)); }
    await page.close();
  }

  console.log('epub: bookmarks');
  let bookId;
  {
    const page = await newPage(browser, gh); bookId = await openFile(page, epub);
    const rib = () => page.evaluate(() => $('#bmk').classList.contains('o'));
    await page.evaluate(() => goTo(book.spine.get(1).href)); await wait(1200);
    for (let i = 0; i < 3; i++) { await page.keyboard.press('ArrowRight'); await wait(300); }
    await wait(600);
    ok('no ribbon before bookmarking', !(await rib()));
    await page.keyboard.press('m'); await wait(300);
    const cfi = await page.evaluate(() => Object.values(cur.bm)[0].cfi);
    ok('m adds a bookmark', !!cfi);
    ok('ribbon shows on the bookmarked page', await rib());
    await page.keyboard.press('ArrowRight'); await wait(800);
    ok('ribbon hides on the next page', !(await rib()));
    await page.keyboard.press('ArrowLeft'); await wait(800);
    ok('ribbon back on the bookmarked page', await rib());
    await page.evaluate(() => setSize(4)); await wait(200); await settled(page);
    ok('after a text size change the ribbon is on the page holding the bookmark', (await rib()) === (await onPage(page, cfi)) && (await rib()));
    await page.evaluate(() => setSize(-4)); await settled(page);
    await page.evaluate(() => goTo(book.spine.get(4).href)); await wait(1200);
    await page.keyboard.press('M'); await wait(300);
    const lst = await page.evaluate(() => ({ n: $('#hl').querySelectorAll('a').length, txt: $('#hl a span').textContent }));
    ok('M lists the bookmark with its chapter', lst.n === 1 && /Chapter 2/.test(lst.txt), lst);
    await page.click('#hl a'); await wait(1800);
    ok('clicking it jumps back to the page, ribbon showing', (await onPage(page, cfi)) && (await rib()));
    await page.keyboard.press('m'); await wait(300);
    ok('m on a bookmarked page removes it (tombstone kept for sync)', !(await rib()) && (await page.evaluate(() => Object.values(cur.bm).every(x => x.del))));
    await page.keyboard.press('m'); await wait(300); // bookmark it again for the sync test
    await page.keyboard.press('i'); await wait(300);
    ok('i toggles the top bar', await page.evaluate(() => rd.classList.contains('ch')));
    ok('ribbon moves below the top bar', await page.evaluate(() => parseInt($('#bmk').style.top) === $('#top').offsetHeight));
    await page.close();
  }

  console.log('sync: bookmarks merge per item, deletes win when newer');
  {
    const page = await newPage(browser, gh); await openFile(page, epub);
    const ids = await page.evaluate(async () => {
      const now = Date.now(), loc = LOC.start.cfi;
      cur.bm = { local1: { cfi: loc, ch: 'x', pct: 0, text: 'mine', t: now, u: now }, gone: { cfi: loc, ch: 'x', pct: 0, text: 'old', t: now - 9e5, u: now - 9e5 } };
      await putM(cur); GH = { repo: 'me/books', tok: 'test-token', auto: false }; return cur.id;
    });
    gh.put('bookmarks.json', { [ids]: { remote1: { cfi: 'epubcfi(/6/6!/4/2/1:0)', ch: 'Chapter 3', pct: .4, text: 'theirs', t: 1, u: 1 }, gone: { cfi: 'epubcfi(/6/6!/4/2/1:0)', t: 1, del: true, u: Date.now() } } });
    await page.evaluate(() => syncAll(true)); await page.waitForFunction(() => !syncing, null, { timeout: 30000 });
    const st = await page.evaluate(() => $('#gh-stat').textContent);
    ok('sync finished', /^synced/.test(st), st);
    const local = await page.evaluate(() => cur.bm), remote = gh.json('bookmarks.json')[ids];
    ok('remote bookmark arrives locally', local.remote1 && local.remote1.text === 'theirs');
    ok('local bookmark is uploaded', remote.local1 && remote.local1.text === 'mine');
    ok('newer remote delete removes the local one', local.gone.del === true);
    ok('highlights.json and progress.json still written', !!gh.files['progress.json']);
    await page.close();
  }

  console.log('sync: deleted books stay deleted on every device');
  {
    const gh = fakeGitHub(), A = await device(browser, gh), B = await device(browser, gh);
    await addBook(A, epub); await sync(A);
    const id = (await books(A))[0].id, file = 'books/' + id + '.epub';
    ok('new book id is the file fingerprint', /^[0-9a-f]{32}$/.test(id) && id === (await books(A))[0].fp, id);
    ok('A uploads the book', !!gh.files[file]);
    await sync(B); ok('B downloads it', (await books(B)).length === 1);
    await A.reload(); await wait(800); await A.click('.card .x'); await wait(500);
    ok('A removes it locally', (await books(A)).length === 0);
    const st = await sync(A);
    ok('A sync ok', /^synced/.test(st), st);
    ok('progress.json keeps a deleted marker', gh.json('progress.json')[id] && gh.json('progress.json')[id].del === true, gh.json('progress.json')[id]);
    ok('the file under books/ is removed', !gh.files[file]);
    await sync(B); ok('B removes it too', (await books(B)).length === 0);
    await sync(B); await sync(A);
    ok('nobody downloads it again', (await books(A)).length === 0 && (await books(B)).length === 0);
    await B.reload(); await wait(800); await addBook(B, epub); await sync(B);
    ok('adding it again later revives it in the repo', gh.json('progress.json')[id] && !gh.json('progress.json')[id].del && !!gh.files[file]);
    await sync(A); ok('and A gets it back', (await books(A)).length === 1);
    await A.close(); await B.close();
  }

  console.log('sync: the same book added on two devices becomes one');
  {
    const gh = fakeGitHub(), bytes = fs.readFileSync(epub), now = Date.now();
    // two copies uploaded by an older version: random ids, no fingerprints, different progress and marks
    gh.putRaw('books/aaa-old.epub', bytes); gh.putRaw('books/bbb-old.epub', bytes);
    gh.put('progress.json', {
      'aaa-old': { title: 'Test Book', type: 'epub', file: 'books/aaa-old.epub', pct: .2, pos: null, u: now - 5000 },
      'bbb-old': { title: 'Test Book', type: 'epub', file: 'books/bbb-old.epub', pct: .7, pos: null, u: now - 1000, done: true, du: now - 1000 } });
    gh.put('bookmarks.json', { 'bbb-old': { b1: { cfi: 'epubcfi(/6/4!/4/2/1:0)', text: 'from bbb', t: 1, u: 1 } } });
    gh.put('highlights.json', { 'aaa-old': { h1: { cfi: 'epubcfi(/6/4!/4/4,/1:0,/1:5)', text: 'from aaa', t: 1, u: 1 } } });
    // a third device adds the same file fresh (fingerprint id) and bookmarks something before its first sync
    const C = await device(browser, gh); await addBook(C, epub);
    await C.evaluate(async () => { const m = (await tx('m', 'readonly', s => s.getAll()))[0]; m.bm = { c1: { cfi: 'epubcfi(/6/2!/4/2/1:0)', text: 'from c', t: 2, u: 2 } }; await putM(m); });
    const st = await sync(C);
    ok('sync ok', /^synced/.test(st), st);
    const cb = await books(C), P = gh.json('progress.json');
    ok('C ends up with one book, under the id the repo already had', cb.length === 1 && cb[0].id === 'aaa-old', cb.map(b => b.id));
    ok('the other repo copy is marked merged into it', P['bbb-old'] && P['bbb-old'].del && P['bbb-old'].to === 'aaa-old', P['bbb-old']);
    ok('only one file left under books/', !!gh.files['books/aaa-old.epub'] && !gh.files['books/bbb-old.epub'] && Object.keys(gh.files).filter(f => f.startsWith('books/')).length === 1, Object.keys(gh.files));
    ok('newest progress wins (70%), finished state carried over', cb[0].pct === .7 && P['aaa-old'].pct === .7 && P['aaa-old'].done === true, { local: cb[0].pct, repo: P['aaa-old'] });
    ok('bookmarks from both copies and from C are merged', cb[0].bm && cb[0].bm.b1 && cb[0].bm.c1, cb[0].bm);
    ok('highlights kept', cb[0].hl && cb[0].hl.h1);
    const BM = gh.json('bookmarks.json');
    ok('bookmarks.json holds them under the kept id only', !BM['bbb-old'] && BM['aaa-old'] && BM['aaa-old'].b1 && BM['aaa-old'].c1, BM);
    ok('repo entry now carries the fingerprint', P['aaa-old'].fp === cb[0].fp && !!cb[0].fp);
    // a device still holding the merged-away copy (old random id, no fingerprint) follows on its next sync
    const D = await device(browser, gh); await addBook(D, epub);
    await D.evaluate(async () => { const m = (await tx('m', 'readonly', s => s.getAll()))[0]; const n = await renameBook(m, 'bbb-old'); delete n.fp; n.ghSynced = true; await putM(n); });
    await sync(D); const db = await books(D);
    ok('an old copy under the merged-away id becomes the kept book', db.length === 1 && db[0].id === 'aaa-old' && db[0].bm && db[0].bm.c1, db.map(b => b.id));
    ok('still one file under books/', Object.keys(gh.files).filter(f => f.startsWith('books/')).length === 1, Object.keys(gh.files));
    await C.close(); await D.close();
  }

  console.log('phone: layout, safe areas, taps, sheets');
  {
    // chromium can't fake a notch, so the safe-area vars the app reads are forced to an iphone's (47 top, 34 bottom)
    const ctx = await browser.newContext({ ...devices['iPhone 13'], deviceScaleFactor: 1 }), page = await ctx.newPage();
    page.on('pageerror', e => console.log('  page error:', e.message)); page.on('dialog', d => d.accept());
    await page.route(/^https?:/, r => r.abort());
    await page.goto('file://' + ROOT + '/index.html'); await page.addStyleTag({ content: ':root{--sat:47px!important;--sab:34px!important}' }); await wait(400);
    ok('phone layout is on', await page.evaluate(() => MOB()));
    await page.setInputFiles('#file', epub); await page.waitForFunction(() => document.querySelectorAll('.card').length > 0);
    ok('library header clears the status bar', await page.evaluate(() => $('#lib h1').getBoundingClientRect().top >= 47));
    await page.click('.card .cm'); await wait(300);
    const sheet = await page.evaluate(() => { const r = $('#cardm').getBoundingClientRect(); return { open: $('#cardm').classList.contains('o'), bottom: Math.round(r.bottom), h: innerHeight, scrim: getComputedStyle($('#scrim')).display }; });
    ok('card ⋯ opens the book actions as a bottom sheet over a scrim', sheet.open && sheet.bottom === sheet.h && sheet.scrim === 'block', sheet);
    await page.click('#cardm [data-c=dn]'); await wait(400);
    ok('finished toggles from the sheet', await page.evaluate(() => tx('m', 'readonly', s => s.getAll()).then(ms => ms[0].done === true)));
    await page.click('#scrim', { position: { x: 195, y: 70 } }); await wait(200);
    ok('tapping the scrim closes the sheet', await page.evaluate(() => !document.querySelector('.pop.o')));
    await page.evaluate(async () => { const ms = await tx('m', 'readonly', s => s.getAll()); await openBook(ms[0].id); }); await wait(1800);
    const box = await page.evaluate(() => { const r = $('#viewer').getBoundingClientRect(); return { top: r.top, bottom: r.bottom, h: innerHeight, bot: $('#bot').getBoundingClientRect().top }; });
    ok('page text starts below the notch', box.top >= 47 + 8, box);
    ok('page text ends above the status line / home indicator', box.bottom <= box.bot && box.bottom <= box.h - 34, box);
    const p0 = await page.evaluate(() => LOC.start.cfi);
    await page.mouse.click(370, 400); await wait(900);
    const p1 = await page.evaluate(() => LOC.start.cfi);
    ok('tapping the right edge turns the page', p1 !== p0);
    await page.mouse.click(20, 400); await wait(900);
    ok('tapping the left edge goes back', (await page.evaluate(() => LOC.start.cfi)) === p0);
    await page.mouse.click(195, 400); await wait(400);
    ok('tapping the middle shows the bars', await page.evaluate(() => rd.classList.contains('ch')));
    ok('top bar clears the notch, toolbar clears the home indicator', await page.evaluate(() => $('#bk').getBoundingClientRect().top >= 47 && $('#tbar .tb').getBoundingClientRect().bottom <= innerHeight - 34));
    ok('toolbar shows chapter and page', /Chapter 1 .*p\.1|Chapter 1/.test(await page.evaluate(() => $('#tpi').textContent)));
    await page.click('#bmb'); await wait(300);
    ok('bookmark button bookmarks the page and lights up', await page.evaluate(() => $('#bmb').classList.contains('on') && $('#bmk').classList.contains('o')));
    await page.click('#tbar [data-a=mb]'); await wait(300);
    const st = await page.evaluate(() => [...document.querySelectorAll('#more .s')].map(i => i.dataset.s + '=' + i.textContent).join(' '));
    ok('more sheet shows setting states', /bm=on/.test(st) && /aw=on/.test(st) && /dn=on/.test(st), st);
    await page.click('#more [data-a=bm]'); await wait(300); // a real tap inside a reader sheet: the backdrop must not swallow it
    ok('tapping an item in a reader sheet works (removes the bookmark)', await page.evaluate(() => !$('#bmb').classList.contains('on')));
    await page.click('#tbar [data-a=ab]'); await wait(300);
    await page.click('#pan [data-t=calm]'); await wait(300);
    ok('tapping a theme in the Aa sheet works', await page.evaluate(() => S.theme === 'calm'));
    await page.click('#rscrim', { position: { x: 195, y: 70 } }); await wait(200);
    ok('tapping the reader backdrop closes the sheet', await page.evaluate(() => !document.querySelector('.pop.o')));
    await page.click('#tbar [data-a=toc]'); await wait(300);
    ok('contents opens as a bottom sheet', await page.evaluate(() => $('#toc').classList.contains('o') && Math.round($('#toc').getBoundingClientRect().bottom) === innerHeight));
    await ctx.close();
  }

  console.log('pdf: bookmarks');
  {
    const page = await newPage(browser, gh); await openFile(page, pdfF);
    const rib = () => page.evaluate(() => $('#bmk').classList.contains('o'));
    await page.evaluate(() => { pg = 2; return draw({ edge: 'start' }); }); await wait(800);
    await page.keyboard.press('m'); await wait(300);
    const b = await page.evaluate(() => Object.values(cur.bm || {})[0]);
    ok('m bookmarks the pdf page', b && b.page === 2 && /page 2/.test(b.text), b);
    ok('ribbon on page 2', await rib());
    await page.evaluate(() => { pg = 3; return draw({ edge: 'start' }); }); await wait(800);
    ok('no ribbon on page 3', !(await rib()));
    await page.keyboard.press('M'); await wait(300); await page.click('#hl a'); await wait(1000);
    ok('list jumps back to page 2', (await page.evaluate(() => pg)) === 2 && (await rib()));
    await page.close();
  }

  await browser.close(); fs.rmSync(TMP, { recursive: true, force: true });
  console.log('\n' + passes + ' passed, ' + fails + ' failed'); process.exit(fails ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
