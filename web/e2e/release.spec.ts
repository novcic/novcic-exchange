import {test,expect} from '@playwright/test';
for(const width of [390,1440])test('public prediction screen '+width,async({page})=>{
  await page.setViewportSize({width,height:860});
  if(!process.env.BASE_URL)await page.route('**/api/**',route=>route.request().url().endsWith('/refresh')?route.fulfill({status:401}):route.fulfill({json:{serverTime:new Date(),points:[{price:'50000',time:new Date()}]}}));
  await page.goto('/up-down');
  await expect(page.getByRole('heading',{name:'Up or down?'})).toBeVisible();
  await expect(page.getByRole('img',{name:/Bybit/})).toBeVisible({timeout:15000});
  await page.getByLabel('Stake in USDT').fill('100');
  await expect(page.getByText('190.000',{exact:true})).toBeVisible();
  expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
});
test('a selected prediction changes color, ties and locks on stale prices',async({page})=>{
  let price='50010',age=0;
  const openedAt=new Date(Date.now()-10000),expiresAt=new Date(+openedAt+300000);
  const tickets=['Up','Down'].map(direction=>({id:direction,direction,stake:'10',entry:'50000',openedAt,expiresAt}));
  await page.route('**/api/**',route=>{
    const path=new URL(route.request().url()).pathname;
    const routes:Record<string,unknown>={
      '/api/auth/refresh':{accessToken:'fixture',user:{id:'fixture-user',email:'test@example.com',country:'RS'}},
      '/api/binary/market':{serverTime:new Date(),points:[{time:openedAt,price:'50000'},{time:new Date(Date.now()-age),price}]},
      '/api/binary':{active:tickets,history:[],next:null},
      '/api/balances':[{asset:'USDT',kind:'Unified Trading',available:'25'}]
    };
    return route.fulfill({json:routes[path]??{}});
  });
  await page.goto('/up-down');
  const chart=page.getByRole('img',{name:/Bybit/});
  await expect(chart).toHaveCSS('color','rgb(23, 105, 64)');
  await expect(page.getByText('Winning',{exact:true})).toBeVisible();
  await page.locator('.pick').filter({hasText:'Down'}).click();
  await expect(chart).toHaveCSS('color','rgb(168, 62, 66)');
  await expect(page.getByText('Losing',{exact:true})).toBeVisible();
  price='50000';
  await expect(page.getByText('Tied',{exact:true})).toBeVisible();
  const up=page.getByRole('button',{name:'↑ Up'});
  for(const stake of ['0.99','1.001','1001','26']){
    await page.getByLabel('Stake in USDT').fill(stake);
    await expect(up).toBeDisabled();
  }
  await page.getByLabel('Stake in USDT').fill('10.01');
  await expect(page.getByText('19.019',{exact:true})).toBeVisible();
  await expect(up).toBeEnabled();
  age=7000;
  await expect(page.getByText('Waiting for fresh prices')).toBeVisible();
  await expect(up).toBeDisabled();
});

for (const width of [320, 390, 840, 1024, 1440]) {
  test('homepage links and layout at ' + width, async ({ page }) => {
    await page.setViewportSize({ width, height: 760 });
    if (!process.env.BASE_URL) {
      await page.route('**/api/auth/refresh', route => route.fulfill({ status: 401 }));
      await page.route('**/hubs/market/**', route => route.fulfill({ status: 503 }));
      await page.route('**/api/products', route => route.fulfill({ json: { pools: [] } }));
      await page.route('**/api/config', route => route.fulfill({ json: { amm: { lpShare: '0.9' } } }));
    }
    await page.goto('/');
    const main = page.getByRole('main');
    await expect(main.getByRole('heading', { level: 1 })).toHaveAccessibleName('Trade Bitcoin at your pace.');
    await expect(main).not.toContainText(/demo|simulator/i);
    for (const [name, href] of [
      ['Create account', '/register'], ['Explore the market', '/trade'],
      ['Up/Down', '/up-down'], ['Recurring buys', '/invest?tab=Recurring%20buys'], ['Earn', '/invest'],
    ]) {
      const link = main.getByRole('link', { name, exact: true });
      await expect(link).toBeVisible();
      await expect(link).toHaveAttribute('href', href);
    }
    await expect(page.getByRole('link', { name: 'Trading rules' })).toHaveAttribute('href', '/trading-rules');
    await expect(page.getByRole('link', { name: 'Guides' })).toHaveAttribute('href', 'https://novcic.nk.ax/docs/');
    await page.evaluate(() => document.fonts.ready);
    const art = main.locator('img');
    await expect(art).toHaveCount(2);
    await art.evaluateAll(images => Promise.all(images.map(image => (image as HTMLImageElement).decode())));
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
    await main.getByRole('link', { name: 'Recurring buys' }).click();
    await expect(page.getByRole('tab', { name: 'Recurring buys', selected: true })).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Earn & invest' })).toBeInViewport();
    await expect(page.getByRole('heading', { name: 'Build a position over time' })).toBeVisible();
  });
}

test('signed-in homepage goes directly to trading and analytics', async ({ page }) => {
  await page.route('**/api/auth/refresh', route => route.fulfill({
    json: { accessToken: 'fixture', user: { id: 'fixture-user', email: 'test@example.com', country: 'RS' } },
  }));
  await page.goto('/');
  const main = page.getByRole('main');
  await expect(main.getByRole('link', { name: 'Start trading' })).toHaveAttribute('href', '/trade');
  await expect(main.getByRole('link', { name: 'View analytics' })).toHaveAttribute('href', '/analytics');
  await expect(page.getByRole('link', { name: 'Create account' })).toHaveCount(0);
});
