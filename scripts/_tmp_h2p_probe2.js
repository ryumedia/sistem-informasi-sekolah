a/* Probe sementara #2: jumlah halaman html2pdf 0.14 utk beberapa opsi pagebreak. */
const path = require('path');
const fs = require('fs');
const { createRequire } = require('module');

(async () => {
  const root = 'c:\\Users\\Main Riang Arcamanik\\.vscode\\extensions\\danielsanmedium.dscodegpt-3.24.91\\standalone\\';
  const { chromium } = createRequire(root)('patchright');
  const browser = await chromium.launch({
    headless: true,
    executablePath: 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
    args: ['--no-sandbox', '--disable-dev-shm-usage'],
  });
  const ctx = await browser.newContext();
  const page = await ctx.newPage();
  // arg ke-4 = isolatedContext; false -> main world (global script halaman terlihat)
  const mw = (fn, arg) => page.evaluate(fn, arg, undefined, false);
  page.on('console', m => { const t = m.text(); if (!t.includes('willReadFrequently')) console.log('[page]', t.slice(0, 300)); });
  const html2pdfPath = path.resolve('node_modules/html2pdf.js/dist/html2pdf.bundle.min.js');
  const tmp = path.join(__dirname, '_tmp_h2p_probe2.html');
  const html = `<!doctype html><html><head><meta charset="utf-8">
  <script src="file:///${html2pdfPath.replace(/\\/g, '/')}"></script>
  <style>
    body{margin:0;font-family:sans-serif}
    .box{box-sizing:border-box;border:1px solid #333;font-size:14px}
    .section{margin-bottom:24px;background:#fde68a}
    .break-before{break-before:page;page-break-before:always}
    .page-break{page-break-after:always;height:0}
  </style></head><body><div id="root"></div>
  <script>
    window.build = function(kind, sections){
      var root = document.getElementById('root');
      sections = sections || [['A',300],['B',120],['C',150],['D',400]];
      var html = '';
      if (kind === 'avoid-all') {
        sections.forEach(function(s){ html += '<div class="box section break-inside-avoid" style="height:'+s[1]+'px">'+s[0]+'</div>'; });
      } else if (kind === 'after-div') {
        sections.forEach(function(s,i){ html += '<div class="box section" style="height:'+s[1]+'px">'+s[0]+'</div>' + (i<sections.length-1?'<div class="page-break"></div>':''); });
      } else if (kind === 'before-css') {
        sections.forEach(function(s,i){ html += '<div class="box section '+(i>0?'break-before':'')+'" style="height:'+s[1]+'px">'+s[0]+'</div>'; });
      }
      root.innerHTML = html;
      return root;
    };
    window.runKind = async function(kind, sections, opt){
      var root = window.build(kind, sections);
      var canvas = await html2pdf().from(root).set(opt).toCanvas().get('canvas');
      return { canvasW: canvas.width, canvasH: canvas.height };
    };
  </script></body></html>`;
  fs.writeFileSync(tmp, html);
  await page.goto('file:///' + tmp.replace(/\\/g, '/'));
  await page.waitForFunction(() => typeof window.runKind === 'function');
  const base = { margin: 10, image: { type: 'jpeg', quality: 0.98 }, html2canvas: { scale: 1, useCORS: true, backgroundColor: '#fff' }, jsPDF: { unit: 'mm', format: 'a4', orientation: 'portrait' } };
  const cases = [
    ['avoid-all', null, { pagebreak: { mode: ['avoid-all', 'css', 'legacy'] } }],
    ['after-div', null, { pagebreak: { mode: ['css', 'legacy'] } }],
    ['before-css', null, { pagebreak: { mode: ['css', 'legacy'], before: '.break-before' } }],
    ['after-div', [['A', 300], ['B', 20], ['C', 20], ['D', 20]], { pagebreak: { mode: ['css', 'legacy'] } }],
    ['tall-first', [['A', 1500], ['B', 100]], { pagebreak: { mode: ['css', 'legacy'] } }],
  ];
  for (const [k, secs, pb] of cases) {
    const r = await mw(([kind, sections, opt]) => window.runKind(kind, sections, opt), [k, secs, Object.assign({}, base, pb)]);
    console.log(k, secs ? JSON.stringify(secs) : '', JSON.stringify(pb), '=>', JSON.stringify(r));
  }
  await browser.close();
  fs.unlinkSync(tmp);
})();
