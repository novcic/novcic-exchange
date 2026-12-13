import tseslint from 'typescript-eslint';
export default [{
  files: ['src/**/*.{ts,tsx}'],
  languageOptions: {parser: tseslint.parser},
  rules: {'no-debugger':'error','no-constant-condition':'error','no-dupe-else-if':'error','no-self-assign':'error','no-unreachable':'error','no-unsafe-finally':'error','no-dupe-keys':'error'}
}];
