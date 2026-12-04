// browser tests for the reader. not part of the app: nothing here is loaded by index.html or cached by sw.js.
//
//   node tests/reader.test.js            (needs playwright + its chromium: npm i -g playwright && npx playwright install chromium)
//
// opens ../index.html straight from disk (file://, no server), so every library comes from ../lib. the network is cut off
// except a fake api.github.com held in memory, so sync is tested without a real repo. the test books are generated here.
const path = require('path'), fs = require('fs'), os = require('os');
const { chromium } = require('playwright');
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
    const cors = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': 'GET,PUT' };
    if (req.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: cors });
    if (!m) return route.fulfill({ status: 404, headers: cors, body: '{}' });
    const p = decodeURIComponent(m[1]);
    if (req.method() === 'PUT') {
      const b = JSON.parse(req.postData()); if (files[p] && b.sha !== files[p].sha) return route.fulfill({ status: 409, headers: cors, body: '{}' });
      files[p] = { content: b.content, sha: 's' + (++n) }; return route.fulfill({ status: 200, headers: cors, contentType: 'application/json', body: JSON.stringify({ content: { sha: files[p].sha } }) });
    }
    if (!files[p]) return route.fulfill({ status: 404, headers: cors, body: '{}' });
    if ((req.headers().accept || '').includes('raw')) return route.fulfill({ status: 200, headers: cors, body: Buffer.from(files[p].content, 'base64') });
    return route.fulfill({ status: 200, headers: cors, contentType: 'application/json', body: JSON.stringify({ content: files[p].content, sha: files[p].sha }) });
  };
  return { files, handler, json: p => files[p] && JSON.parse(Buffer.from(files[p].content, 'base64').toString('utf8')), put: (p, o) => { files[p] = { content: Buffer.from(JSON.stringify(o)).toString('base64'), sha: 's' + (++n) }; } };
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
