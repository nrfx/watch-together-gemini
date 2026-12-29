import fs from 'node:fs';
import { spawn } from 'node:child_process';

if (fs.existsSync('.env')) {
  process.loadEnvFile('.env');
}

const children = [
  spawn('pnpm', ['--filter', '@watch-together/server', 'dev'], {
    stdio: 'inherit',
    env: process.env,
    shell: true,
  }),
  spawn('pnpm', ['--filter', '@watch-together/web', 'dev'], {
    stdio: 'inherit',
    env: process.env,
    shell: true,
  }),
];

let exiting = false;

function shutdown(signal) {
  if (exiting) return;
  exiting = true;
  for (const child of children) {
    if (!child.killed) {
      child.kill(signal);
    }
  }
}

process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));

for (const child of children) {
  child.on('exit', (code) => {
    if (!exiting && code !== 0 && code !== null) {
      shutdown('SIGTERM');
      process.exitCode = code;
    }
  });
}
