import { configDefaults, defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    // Agent worktrees under .claude/ hold full copies of the repo, tests included.
    exclude: [...configDefaults.exclude, '.claude/**'],
  },
});
