import {test,expect,type Page} from '@playwright/test';
import {readFileSync} from 'node:fs';
import Decimal from 'decimal.js';
const actors=JSON.parse(readFileSync('../artifacts/platform-actors.json','utf8'));
async function signin(page:Page){
  await page.goto('/login');
  await page.getByLabel('Email address').fill(actors[1].email);
  await page.getByLabel('Password',{exact:true}).fill(actors[1].password);
  await page.getByRole('button',{name:/^Sign in/}).click();
  await expect(page.getByRole('heading',{name:'Your assets'})).toBeVisible();
}
test('live loan from supply to repayment',async({page})=>{
  await signin(page);
  await page.goto('/invest');
  const action=async(name:string,amount:string,second?:string)=>{
    await page.getByRole('button',{name,exact:true}).first().click();
    const dialog=page.getByRole('dialog');
    await dialog.getByLabel('Amount',{exact:true}).fill(amount);
    if(second)await dialog.getByLabel('Secondary amount').fill(second);
    await dialog.getByText('Confirm '+name.toLowerCase(),{exact:true}).click();
    await expect(dialog).toHaveCount(0);
  };
  await action('Supply','40');
  await page.getByRole('tab',{name:'Loans'}).click();
  await action('Borrow','20','0.002');
  await action('Add collateral','0.001');
  await expect(page.locator('tr').filter({hasText:'Active'})).toContainText('0.00300000 BTC');
  await action('Repay','21');
  await expect(page.getByRole('button',{name:'Repay',exact:true})).toHaveCount(0);
  await page.getByRole('tab',{name:'Earn',exact:true}).click();
  await action('Redeem','39');
});
test('live buys, position protection and market close across derivatives',async({page,request})=>{
  test.setTimeout(240000);
  await signin(page);
  const products=await(await request.get('/api/products')).json();
  const order=async(button:()=>Promise<void>)=>{
    for(let attempt=1;attempt<=4;attempt++){
      const response=page.waitForResponse(r=>r.url().endsWith('/api/orders')&&r.request().method()==='POST');
      await button();
      const r=await response;
      const data=await r.json();
      expect(r.status(),data.error).toBe(200);
      if(data.status==='Cancelled'&&data.cancelReason==='Unfilled market remainder'&&new Decimal(data.remaining).eq(data.quantity)){
        console.log('Expired liquidity on attempt',attempt);
        continue;
      }
      expect(data.status).toBe('Filled');
      return data;
    }
    throw new Error('No executable quote in four attempts');
  };
  // Only resume a previous run on these disposable verification accounts.
  await page.goto('/trade?product=Perpetual');
  await page.locator('.history-tabs').getByText('Positions',{exact:true}).click();
  await expect(page.locator('.order-panel .badge').first()).toContainText('PERPETUAL');
  const unfinished=page.locator('.positions-table tbody tr').filter({hasText:'Long 0.000001 BTC'});
  if(await unfinished.count()===1){
    await order(()=>unfinished.getByRole('button',{name:'Market Close'}).click());
    await expect(unfinished).toHaveCount(0);
  }
  for(const kind of ['Perpetual','Future','Option']){
    const instrument=products.instruments.find((i:any)=>i.kind===kind&&i.status==='Trading');
    await page.goto('/trade?instrument='+instrument.id);
    await expect(page.locator('.order-panel .badge').first()).toContainText(kind.toUpperCase());
    await page.locator('.side-switch').getByText('Buy / Long').click();
    await page.locator('.order-types').getByText('Market',{exact:true}).click();
    await page.getByLabel('Order quantity').fill('0.000001');
    const buy=await order(()=>page.getByRole('button',{name:'Buy BTC',exact:true}).click());
    await page.locator('.history-tabs').getByText('Positions',{exact:true}).click();
    const row=page.locator('.positions-table tbody tr').filter({hasText:'Long 0.000001 BTC'}).first();
    await expect(row).toBeVisible();
    if(kind==='Perpetual'){
      await row.getByRole('button',{name:'Set TP/SL'}).click();
      await page.getByLabel('Take profit · USDT').fill('90000');
      await page.getByLabel('Stop loss · USDT').fill('26000');
      await page.getByRole('button',{name:'Confirm TP/SL',exact:true}).click();
      await expect(row).toContainText('90,000.00');
    }
    const sell=await order(()=>row.getByRole('button',{name:'Market Close'}).click());
    expect(buy.instrumentId).toEqual(instrument.id);
    expect(sell.instrumentId).toEqual(buy.instrumentId);
    await expect(row).toHaveCount(0);
    console.log(kind,'round trip filled');
  }
  const analytics=page.waitForResponse(r=>r.url().includes('/api/analytics?'));
  await page.goto('/analytics');
  const data=await(await analytics).json();
  for(const product of ['Perpetual','Future','Option','Binary','Spot']){
    await page.getByLabel('Product',{exact:true}).selectOption(product);
    const rows=data.outcomes.filter((o:any)=>o.product===product&&o.net!=null);
    const total=rows.reduce((x:Decimal,o:any)=>x.add(o.net),new Decimal(0));
    const value=await page.locator('.insight-card').filter({hasText:'Realized results'}).locator('strong').first().innerText();
    expect(value.replaceAll(',','')).toEqual(total.toFixed(4)+' net');
  }
});
