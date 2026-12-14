import {defineConfig} from '@playwright/test';
export default defineConfig({
  testDir:'./e2e', testMatch:'release.spec.ts',
  use:{baseURL:process.env.BASE_URL||'http://127.0.0.1:4173',channel:process.env.CI?'chromium':'msedge'},
  webServer:process.env.BASE_URL?undefined:{command:'npm run preview',url:'http://127.0.0.1:4173'}
});
