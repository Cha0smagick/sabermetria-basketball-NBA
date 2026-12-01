import './env.js';
import postgres from 'postgres';

const url = process.env.DATABASE_URL;
if (!url) throw new Error('DATABASE_URL no está definida. Copia .env.example a .env.');

export const sql = postgres(url, { max: 10, idle_timeout: 20, onnotice: () => {} });

export async function closeDb() {
  await sql.end({ timeout: 5 });
}
