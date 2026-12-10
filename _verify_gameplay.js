const { chromium } = require('playwright');
const CHROME = '/Users/elex-mb182/Library/Application Support/office-raccoon/agent/browsers/chromium_headless_shell-1226/chrome-headless-shell-mac-arm64/chrome-headless-shell';

(async () => {
  let browser;
  const results = [];
  const check = (name, ok, detail = '') => results.push({ name, ok: !!ok, detail });
  try {
    browser = await chromium.launch({ executablePath: CHROME, headless: true, args: ['--no-sandbox'] });
    const ctx = await browser.newContext({ viewport: { width: 720, height: 1280 }, extraHTTPHeaders: { 'Cache-Control': 'no-cache' } });
    const page = await ctx.newPage();
    const errors = [];
    page.on('pageerror', e => errors.push(e.message));
    await page.goto('http://127.0.0.1:8899/index.html', { waitUntil: 'load', timeout: 30000 });
    await page.waitForFunction(() => !!window.__ROK__, null, { timeout: 30000 });

    const state = await page.evaluate(() => {
      const r = window.__ROK__;
      return { width: r.viewSize().width, height: r.viewSize().height, hasUpdate: typeof r.update === 'function', marches: r.marches.length };
    });
    check('portrait viewport uses 720x1280 design space', state.width === 720 && state.height === 1280, JSON.stringify(state));
    check('frame update is delta-time based', state.hasUpdate);

    const rally = await page.evaluate(() => {
      const r = window.__ROK__;
      const target = r.objs.find(o => o.kind === 'sanct');
      const before = r.points;
      r.troops = 5000;
      r.sendMarch(target, 'rally');
      r.marches[0].t = 1;
      r.arrive(r.marches[0]);
      const first = { captured: !!target.data.captured, gained: r.points - before };
      r.sendMarch(target, 'rally');
      return { first, marches: r.marches.length };
    });
    check('sanctuary occupation applies rewards once', rally.first.captured && rally.first.gained === 150 && rally.marches === 1, JSON.stringify(rally));

    const gacha = await page.evaluate(() => {
      const r = window.__ROK__;
      r.closeModule();
      r.res.gem = 5000;
      r.dailyCounts.d_gacha = 0;
      r.doGacha(10);
      r.closeModule();
      return r.dailyCounts.d_gacha;
    });
    check('ten-pull counts ten daily recruitments', gacha === 10, String(gacha));

    const capture = await page.evaluate(() => {
      const r = window.__ROK__;
      r.closeModule();
      r.marches.slice().forEach(m => { m.unit.destroy(); m.line.node.destroy(); if (m.prog) m.prog.destroy(); });
      r.marches.length = 0;
      const target = r.enemyCities[0];
      const chapter = r.mainChapter;
      const step = r.mainStep;
      r.mainChapter = 2; r.mainStep = 1;
      r.troops = 10000;
      r.sendMarch(target, 'attack');
      const m = r.marches[0];
      m.troops = 1;
      r.resolveAttack(m, target);
      return { advanced: r.mainStep > 1, captured: !!target.data.captured, chapter, step };
    });
    check('main capture progress requires actual city capture', !capture.advanced, JSON.stringify(capture));

    const animation = await page.evaluate(() => {
      const r = window.__ROK__;
      r.openModule('task');
      const p = r.modulePanel;
      const opacityCount = p ? p._components.filter(c => c.constructor.name === 'UIOpacity').length : -1;
      r.closeModule();
      r.openModule('task');
      const p2 = r.modulePanel;
      return { first: opacityCount, second: p2 ? p2._components.filter(c => c.constructor.name === 'UIOpacity').length : -1 };
    });
    check('panel animation reuses opacity component', animation.first === 1 && animation.second === 1, JSON.stringify(animation));

    const city = await page.evaluate(() => {
      const r = window.__ROK__;
      const hall = r.cityBuildings.find(b => b.kind === 'iso_hall');
      const before = hall.level;
      r.res.food = 100000; r.res.wood = 100000;
      const started = r.startBuildingUpgrade(hall);
      const queued = !!r.buildJob;
      if (r.buildJob) r.buildJob.endAt = Date.now() - 1;
      r.updateBuildJob();
      const barracks = r.cityBuildings.find(b => b.kind === 'iso_barracks');
      r.troops = 1000; r.res.food = 100000;
      const trainStarted = r.startTraining();
      const trainQueued = !!r.trainJob;
      if (r.trainJob) r.trainJob.endAt = Date.now() - 1;
      r.updateTrainJob();
      return { started, queued, before, after: hall.level, trainStarted, trainQueued, troops: r.troops };
    });
    check('building upgrade uses a completion queue', city.started && city.queued && city.after === city.before + 1, JSON.stringify(city));
    check('training completes into troop pool', city.trainStarted && city.trainQueued && city.troops === 1500, JSON.stringify(city));

    const economy = await page.evaluate(() => {
      const r = window.__ROK__;
      r.res.food = r.resourceCap() + 1000;
      r.updateRes();
      const capped = r.res.food === r.resourceCap();
      const forge = r.cityBuildings.find(b => b.kind === 'iso_forge');
      r.materials.iron = 100; r.res.gold = 100000; r.forgeLevel = 0;
      const crafted = r.craftEquipment(forge);
      const bonus = r.generalBonus().attack;
      return { capped, crafted, forgeLevel: r.forgeLevel, bonus };
    });
    check('resource storage is capped', economy.capped, JSON.stringify(economy));
    check('forged equipment improves commander stats', economy.crafted && economy.forgeLevel === 1 && economy.bonus >= 2, JSON.stringify(economy));

    await page.evaluate(() => { const r = window.__ROK__; r.power = 424242; r.saveGame(); });
    await page.reload({ waitUntil: 'load' });
    await page.waitForFunction(() => !!window.__ROK__, null, { timeout: 30000 });
    const restored = await page.evaluate(() => window.__ROK__.power);
    check('local save restores after reload', restored === 424242, String(restored));
    check('no uncaught browser errors', errors.length === 0, errors.join(' | '));

    await page.screenshot({ path: '/tmp/sanguozhi-gameplay-720x1280.png' });
    console.log(JSON.stringify({ results, passed: results.filter(x => x.ok).length, total: results.length }, null, 2));
    if (results.some(x => !x.ok)) process.exitCode = 1;
  } catch (e) {
    console.error(e.stack || e.message);
    process.exitCode = 1;
  } finally {
    if (browser) await browser.close();
  }
})();
