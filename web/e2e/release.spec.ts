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
