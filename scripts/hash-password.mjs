// Usage: npm run hash-password
// Prompts for a password (not echoed to history) and prints the hash to paste
// into Vercel as PASSWORD_HASH_JOEL or PASSWORD_HASH_RASHMI.

import readline from 'node:readline';
import { hashPassword } from '../api/_lib/auth.js';

const rl = readline.createInterface({ input: process.stdin, output: process.stdout, terminal: true });
rl._writeToOutput = (s) => { if (s.includes('Password')) process.stdout.write(s); };
rl.question('Password (min 10 characters): ', (pw) => {
  rl.close();
  process.stdout.write('\n');
  if (pw.length < 10) {
    console.error('Too short — use at least 10 characters.');
    process.exit(1);
  }
  console.log('\nPaste this value into Vercel:\n');
  console.log(hashPassword(pw));
});
