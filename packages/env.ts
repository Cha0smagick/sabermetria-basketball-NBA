import { existsSync } from 'node:fs';
import { resolve } from 'node:path';

const file = resolve(process.cwd(), '.env');
if (existsSync(file)) process.loadEnvFile(file);
