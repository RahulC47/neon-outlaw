// Packs dist/ into release/neon-outlaw-web.zip for itch.io (HTML5 upload).
// itch.io needs index.html at the root of the zip, which this guarantees.
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, rmSync } from 'node:fs';

if (!existsSync('dist/index.html')) {
  console.error('dist/ is missing - run "npm run build" first.');
  process.exit(1);
}
mkdirSync('release', { recursive: true });
const out = 'release/neon-outlaw-web.zip';
rmSync(out, { force: true });

if (process.platform === 'win32') {
  // Windows 10+ ships bsdtar, which writes zip files with -a. Call it by full
  // path: Git for Windows puts GNU tar (which cannot write zip) earlier on PATH.
  const tar = `${process.env.SystemRoot || 'C:\\Windows'}\\System32\\tar.exe`;
  execFileSync(tar, ['-a', '-c', '-f', out, '-C', 'dist', '.'], { stdio: 'inherit' });
} else {
  execFileSync('zip', ['-r', `../${out}`, '.'], { cwd: 'dist', stdio: 'inherit' });
}
console.log(`Wrote ${out}`);
