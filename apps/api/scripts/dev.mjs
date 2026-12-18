// Dev runner: Nest DI needs decorator metadata, which tsc emits (esbuild/tsx does not).
import { spawn } from 'child_process';
import { existsSync } from 'fs';
const opts = { stdio: 'inherit', shell: false };
const tsc = spawn('npx', ['tsc', '-p', 'tsconfig.build.json', '--watch', '--preserveWatchOutput'], opts);
const wait = setInterval(() => {
  if (!existsSync('dist/main.js')) return;
  clearInterval(wait);
  const node = spawn(process.execPath, ['--watch-path=dist', '--enable-source-maps', 'dist/main.js'], opts);
  const stop = () => { tsc.kill(); node.kill(); process.exit(0); };
  process.on('SIGINT', stop);
  process.on('SIGTERM', stop);
}, 500);
