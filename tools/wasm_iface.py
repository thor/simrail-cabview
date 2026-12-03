import sys

def leb(b, i):
    r = s = 0
    while True:
        x = b[i]; i += 1
        r |= (x & 0x7f) << s; s += 7
        if not x & 0x80:
            return r, i

def name(b, i):
    n, i = leb(b, i)
    return b[i:i+n].decode('utf-8', 'replace'), i + n

KIND = {0: 'func', 1: 'table', 2: 'memory', 3: 'global'}

for path in sys.argv[1:]:
    b = open(path, 'rb').read()
    i = 8
    imports, exports, customs, types = [], [], [], []
    VT = {0x7f: 'i32', 0x7e: 'i64', 0x7d: 'f32', 0x7c: 'f64'}
    while i < len(b):
        sid = b[i]; i += 1
        size, i = leb(b, i)
        end = i + size
        if sid == 0:
            n, _ = name(b, i); customs.append(n)
        elif sid == 1:
            cnt, j = leb(b, i)
            for _ in range(cnt):
                j += 1
                n, j = leb(b, j); p = [VT.get(x, hex(x)) for x in b[j:j+n]]; j += n
                n, j = leb(b, j); r = [VT.get(x, hex(x)) for x in b[j:j+n]]; j += n
                types.append(f'({",".join(p)})->({",".join(r)})')
        elif sid == 2:
            cnt, j = leb(b, i)
            for _ in range(cnt):
                m, j = name(b, j); f, j = name(b, j)
                k = b[j]; j += 1
                imports.append(f'{m}.{f} ({KIND[k]})')
                if k == 0: t, j = leb(b, j); imports[-1] += ' ' + types[t]
                elif k == 1: j += 1; fl = b[j]; j += 1; _, j = leb(b, j); j = leb(b, j)[1] if fl & 1 else j
                elif k == 2: fl = b[j]; j += 1; _, j = leb(b, j); j = leb(b, j)[1] if fl & 1 else j
                elif k == 3: j += 2
        elif sid == 7:
            cnt, j = leb(b, i)
            for _ in range(cnt):
                f, j = name(b, j); k = b[j]; j += 1; _, j = leb(b, j)
                exports.append(f'{f} ({KIND[k]})')
        i = end
    print(f'=== {path.split(chr(92))[-1]}')
    print('  custom:', customs)
    print('  imports:', [x for x in imports if not x.startswith('wasi')][:60], f'(+wasi: {sum(x.startswith("wasi") for x in imports)})')
    print('  exports:', exports[:60])
