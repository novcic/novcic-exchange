import {test,expect} from '@playwright/test';
import {readFileSync} from 'node:fs';
import Decimal from 'decimal.js';

test('funded Up/Down, live chart, history and CSV', async ({page})=>{
  test.setTimeout(390000);
  const user=JSON.parse(readFileSync('../artifacts/platform-actors.json','utf8'))[1];
  await page.goto('/login');
  await page.getByLabel('Email address').fill(user.email);
  await page.getByLabel('Password',{exact:true}).fill(user.password);
  await page.getByRole('button',{name:/^Sign in/}).click();
  await expect(page.getByRole('heading',{name:'Your assets'})).toBeVisible();
  page.setDefaultTimeout(12000);
  await page.getByRole('link',{name:'Up/Down',exact:true}).click();
  await expect(page.getByRole('img',{name:/Bybit/})).toBeVisible({timeout:30000});
  await expect(page.getByText('Available').locator('..').locator('strong')).not.toHaveText('0.00');
  await page.screenshot({path:'../artifacts/finale/before.png',fullPage:true});

  const positions:{id:string;entry:string;direction:string;reference:string}[]=[];
  for(const name of ['↑ Up','↓ Down']){
    await page.getByLabel('Stake in USDT').fill('10');
    for(let attempt=0;attempt<6;attempt++){
    await page.getByRole('button',{name}).click({timeout:30000});
    const request=page.waitForResponse(r=>r.url().endsWith('/api/binary')&&r.request().method()==='POST');
    await page.getByText('Confirm position',{exact:true}).click();
    const response=await request;
    if(response.status()===400&&(await response.text()).includes('fresh Bybit'))continue;
    expect(response.ok()).toBeTruthy();
    positions.push(await response.json());break;
    }
  }
  await expect(page.locator('.pick').nth(1)).toBeVisible();
  await page.locator('.pick').first().click();
  await page.screenshot({path:'../artifacts/finale/up-down.png',fullPage:true});
  await page.setViewportSize({width:390,height:844});
  await page.reload();
  await expect(page.locator('.pick').nth(1)).toBeVisible();
  expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  await page.screenshot({path:'../artifacts/finale/mobile.png',fullPage:true});
  expect(positions).toHaveLength(2);
  const settledTickets=async()=>{
    const response=await page.waitForResponse(r=>r.url().endsWith('/api/binary')&&r.request().method()==='GET'&&r.ok(),{timeout:15000});
    return (await response.json()).history;
  };
  await expect.poll(async()=>{
    const history=await settledTickets();
    return positions.every(p=>history.some((r:any)=>r.id===p.id));
  },{timeout:340000,intervals:[5000]}).toBeTruthy();
  const results={history:await settledTickets()};
  for(const t of positions){
    const settled=results.history.find((r:any)=>r.id===t.id);
    expect(settled.exit).toBeTruthy();
    const cmp=new Decimal(settled.exit).cmp(t.entry);
    expect(Number(settled.payout)).toBe(cmp===0?10:(cmp>0)===(t.direction==='Up')?19:0);
  }
  await page.goto('/analytics');
  await expect(page.getByText('Current equity')).toBeVisible();
  await page.getByLabel('Product',{exact:true}).selectOption('Binary');
  await page.getByLabel('Search transactions').fill('Binary');
  const download=page.waitForEvent('download');
  await page.getByText('Export CSV').click();
  const csv=readFileSync(await (await download).path(),'utf8');
  for(const p of positions)expect(csv).toContain(p.reference);
  expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
});
