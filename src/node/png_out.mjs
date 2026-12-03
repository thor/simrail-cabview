// Node output: rasterize draw data or textures to PNG files.
import { writeFileSync, mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { render } from '../raster.mjs';
import { encodePng } from '../png.mjs';

const write = (file, bytes) => {
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, bytes);
};

export function writeFramePng(file, draw, textures, scale = 1) {
  const img = render(draw, textures, scale);
  write(file, encodePng(img.width, img.height, img.pixels));
  return img;
}

export function writeTexturePngs(file, textures) {
  const out = [];
  for (const [id, t] of textures) {
    const name = file.replace(/\.png$/, `.tex${id}.png`);
    write(name, encodePng(t.w, t.h, t.pixels));
    out.push(name);
  }
  return out;
}
