import crypto from 'node:crypto';
import process from 'node:process';

if (!process.stdin.isTTY || typeof process.stdin.setRawMode !== 'function') {
  console.error('Run `npm run auth:hash` in an interactive terminal so the password can be entered without echo.');
  process.exit(2);
}

process.stdout.write('Enter an ASCII app password (12+ characters, input hidden): ');
process.stdin.setRawMode(true);
process.stdin.resume();
let password = '';
let finished = false;

function finish(code) {
  if (finished) return;
  finished = true;
  process.stdin.setRawMode(false);
  process.stdin.pause();
  process.stdin.removeAllListeners('data');
  if (code !== 0) {
    password = '';
    process.stdout.write('\n');
    process.exit(code);
  }
  if (password.length < 12) {
    password = '';
    console.error('\nUse at least 12 characters.');
    process.exit(2);
  }
  const salt = crypto.randomBytes(16);
  const hash = crypto.scryptSync(password, salt, 64, { N: 32768, r: 8, p: 1, maxmem: 64 * 1024 * 1024 });
  password = '';
  process.stdout.write('\nAUTH_PASSWORD_HASH=scrypt:' + salt.toString('hex') + ':' + hash.toString('hex') + '\n');
}

process.stdin.on('data', (chunk) => {
  for (const byte of chunk) {
    if (byte === 3) return finish(130);
    if (byte === 10 || byte === 13) return finish(0);
    if (byte === 8 || byte === 127) {
      password = password.slice(0, -1);
      continue;
    }
    if (byte >= 32 && byte <= 126) password += String.fromCharCode(byte);
  }
  process.stdout.write('*'.repeat(chunk.length));
});
