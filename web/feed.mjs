// Feed sources: async iterables of tap records (src/tap.mjs). The page only
// depends on that shape, so a live relay can replace the capture stream.
import { TapStreamParser } from '../src/tap.mjs';

// Records from a chunked HTTP response in tap format (server/capture-stream.mjs).
export async function* httpTapStream(url, { signal } = {}) {
  const res = await fetch(url, { signal, cache: 'no-store' });
  if (!res.ok) throw new Error(`${url}: HTTP ${res.status} ${await res.text()}`);
  const reader = res.body.getReader();
  const parser = new TapStreamParser();
  for (;;) {
    const { value, done } = await reader.read();
    if (done) return;
    yield* parser.push(value);
  }
}
