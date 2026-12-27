// Publishes dist/ to the gh-pages branch (GitHub Pages "deploy from branch").
// Used instead of the Actions workflow in ci/pages.yml, which needs a token
// with the `workflow` scope to push. Run: npm run build && npm run deploy
import { execFileSync } from 'node:child_process';
import { existsSync, rmSync, writeFileSync } from 'node:fs';

if (!existsSync('dist/index.html')) {
  console.error('dist/ is missing - run "npm run build" first.');
  process.exit(1);
}
const remote = execFileSync('git', ['remote', 'get-url', 'origin']).toString().trim();
const git = (...args) => execFileSync('git', args, { cwd: 'dist', stdio: 'inherit' });
rmSync('dist/.git', { recursive: true, force: true }); // always start from a fresh history
writeFileSync('dist/.nojekyll', '');
git('init', '-q', '-b', 'gh-pages');
git('add', '-A');
git('commit', '-q', '-m', 'Deploy to GitHub Pages');
git('push', '-f', remote, 'gh-pages');
console.log('Deployed dist/ to gh-pages');
