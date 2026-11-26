// Runs the real app with an in-process database and the fake catalogue, for browser checks.
import { startServer } from './helpers.js';
const s = await startServer({ allowedEmails: '' });
console.log(s.base);
