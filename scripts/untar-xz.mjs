// Descomprime un .tar.xz a .tar usando el paquete xz-decompress del proyecto.
// Uso: node scripts/untar-xz.mjs <entrada.tar.xz> <salida.tar>
import { createReadStream, createWriteStream } from 'node:fs';
import { Readable } from 'node:stream';
import xzd from 'xz-decompress';
import { pipeline } from 'node:stream/promises';
const { XzReadableStream } = xzd;

const [, , input, output] = process.argv;
if (!input || !output) {
  console.error('Uso: node scripts/untar-xz.mjs <entrada.tar.xz> <salida.tar>');
  process.exit(1);
}
const source = Readable.toWeb(createReadStream(input));
const xz = new XzReadableStream(source);
await pipeline(Readable.fromWeb(xz), createWriteStream(output));
console.log(`ok: ${output}`);
