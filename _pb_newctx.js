async (page) => {
  const ctx = page.context();
  const browser = ctx.browser();
  const newCtx = await browser.newContext();
  const newPage = await newCtx.newPage();
  await newCtx.route('**/*', async (route) => {
    const req = route.request();
    const resp = await route.fetch();
    await route.fulfill({ response: resp, headers: { ...resp.headers(), 'Cache-Control': 'no-store' } });
  });
  await newPage.goto('http://127.0.0.1:8899/index.html?fresh=1');
  await newPage.waitForTimeout(8000);
  return 'new context loaded, title=' + await newPage.title();
}
