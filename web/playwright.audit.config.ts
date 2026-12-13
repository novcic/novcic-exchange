import {defineConfig} from '@playwright/test';
export default defineConfig({
 testDir:'./e2e',testIgnore:['exchange.spec.ts','release.spec.ts'],workers:1,timeout:120000,
 expect:{timeout:9000},use:{actionTimeout:12000,baseURL:process.env.BASE_URL??'http://127.0.0.1:8081',channel:'msedge',screenshot:'only-on-failure'}
});
