import {test,expect} from '@playwright/test';
import {readFileSync} from 'node:fs';
import Decimal from 'decimal.js';

test('withdrawal is confirmed and credited to the second funded demo account',async({page,request})=>{
  const users=JSON.parse(readFileSync('../artifacts/platform-actors.json','utf8'));
  const token=async(i:number)=>(await (await request.post('/api/auth/login',{data:users[i]})).json()).accessToken;
  const recipient={Authorization:'Bearer '+await token(0)};
  const sender={Authorization:'Bearer '+await token(1)};
  const destination=await (await request.post('/api/custody/address',{headers:recipient,data:{}})).json();
  async function balance(headers:{Authorization:string}){
    const wallets=await (await request.get('/api/balances',{headers})).json();
    return new Decimal(wallets.find((w:any)=>w.kind==='Funding'&&w.asset==='USDT').available);
  }
  const before=await balance(recipient), initial=await balance(sender);
  await page.goto('/login');
  await page.getByLabel('Email address').fill(users[1].email);
  await page.getByLabel('Password',{exact:true}).fill(users[1].password);
  await page.getByRole('button',{name:/^Sign in/}).click();
  await page.locator('.asset-table tr').filter({hasText:'USDT'}).getByRole('button',{name:'Withdraw'}).click();
  const dialog=page.getByRole('dialog');
  await dialog.locator('input[pattern*="a-f"]').fill(destination.address);
  await dialog.getByLabel('Transfer amount').fill('7.123456');
  await dialog.getByText('Review withdrawal').click();
  await dialog.getByText('Edit withdrawal').click();
  await dialog.getByText('Review withdrawal').click();
  await dialog.getByText('Confirm withdrawal').click();
  await expect(dialog).toHaveCount(0);
  await expect.poll(async()=> (await balance(recipient)).minus(before).toString(),{timeout:60000}).toBe('7.123456');
  expect(initial.minus(await balance(sender)).toString()).toBe('7.123456');
  await page.goto('/analytics');
  await page.getByLabel('History series').selectOption('allocation');
  await expect(page.locator('.insight-card').filter({hasText:'Account history'}).getByRole('img')).toBeVisible();
  await page.getByLabel('Search transactions').fill('On-chain withdrawal');
  await expect(page.locator('tbody tr').first()).toContainText('7.123456');
  await page.screenshot({path:'../artifacts/finale/analytics.png',fullPage:true});
});
