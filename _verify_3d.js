const { chromium } = require('playwright');
const CHROME = '/Users/elex-mb182/Library/Application Support/office-raccoon/agent/browsers/chromium_headless_shell-1226/chrome-headless-shell-mac-arm64/chrome-headless-shell';

(async () => {
  let browser;
  try {
    browser = await chromium.launch({ executablePath: CHROME, headless: true, args: ['--no-sandbox'] });
    const ctx = await browser.newContext({ extraHTTPHeaders: { 'Cache-Control': 'no-cache' } });
    const page = await ctx.newPage();
    await page.goto('http://127.0.0.1:8899/index.html', { waitUntil: 'load', timeout: 30000 });
    // 轮询等待 __ROK__
    let hasROK = false, wait = 0;
    while (wait < 25000) {
      hasROK = await page.evaluate(() => !!window.__ROK__).catch(() => false);
      if (hasROK) break;
      await page.waitForTimeout(500); wait += 500;
    }
    const info = await page.evaluate(() => {
      const r = window.__ROK__;
      if (!r || !r.rok3d) return { hasROK: !!r, hasRok3d: !!(r && r.rok3d), err: 'no rok3d' };
      const r3 = r.rok3d;
      const castle = r3.root3d && r3.root3d.children[0];
      const prim = castle && castle.children[0];
      const mc = prim && prim.getComponent(cc.ModelComponent);
      const model = mc && mc.model;
      const mesh = mc && mc.mesh;
      const out = { hasROK: true, hasRok3d: true, modelCount: r3.root3d.children.length };
      if (model) {
        const wb = model.worldBounds;
        out.worldBounds = wb ? { rx: wb.halfExtents.x, ry: wb.halfExtents.y, rz: wb.halfExtents.z, cx: wb.center.x, cy: wb.center.y, cz: wb.center.z } : null;
        const sm = model.subModels && model.subModels[0];
        const ia = sm && sm._inputAssembler;
        out.iaVc = ia ? ia.vertexCount : null;
        out.iaIc = ia ? ia.indexCount : null;
        const pass = sm && sm.passes && sm.passes[0];
        out.passHasProgram = pass ? !!pass._program : null;
        out.passHasDescriptor = pass ? !!pass._descriptorSet : null;
      }
      if (mesh) {
        const rs = mesh._renderingSubMeshes && mesh._renderingSubMeshes[0];
        const vb = rs && rs.vertexBuffers && rs.vertexBuffers[0];
        out.gpuVbHasBuffer = vb && vb._buffer ? true : false;
        out.gpuVbCount = vb ? vb._count : null;
        out.meshMin = mesh._struct.minPosition;
        out.meshMax = mesh._struct.maxPosition;
      }
      return out;
    });
    // 截图
    try { await page.screenshot({ path: '/tmp/cocos_verify_fixed.png' }); info.screenshot = '/tmp/cocos_verify_fixed.png'; } catch(e) { info.screenshotErr = e.message; }
    console.log(JSON.stringify(info));
  } catch (e) {
    console.log('ERROR: ' + e.message);
  } finally {
    if (browser) await browser.close();
  }
})();
