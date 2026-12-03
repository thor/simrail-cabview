"""Print the wasm type signature of functions whose debug name matches a regex.

usage: python -I tools/wasm_functype.py <module.wasm> "<regex>"
"""
import re, sys

def leb(b, i):
    r = s = 0
    while True:
        x = b[i]; i += 1
        r |= (x & 0x7f) << s; s += 7
        if not x & 0x80:
            return r, i

VT = {0x7f: 'i32', 0x7e: 'i64', 0x7d: 'f32', 0x7c: 'f64'}
b = open(sys.argv[1], 'rb').read()
pat = re.compile(sys.argv[2])
types, func_types, names = [], [], {}
i = 8
while i < len(b):
    sid = b[i]; i += 1
    size, i = leb(b, i)
    end = i + size
    if sid == 1:
        cnt, j = leb(b, i)
        for _ in range(cnt):
            j += 1
            n, j = leb(b, j); p = [VT.get(x, hex(x)) for x in b[j:j+n]]; j += n
            n, j = leb(b, j); r = [VT.get(x, hex(x)) for x in b[j:j+n]]; j += n
            types.append(f'({", ".join(p)}) -> ({", ".join(r)})')
    elif sid == 2:
        cnt, j = leb(b, i)
        for _ in range(cnt):
            n, j = leb(b, j); j += n
            n, j = leb(b, j); j += n
            k = b[j]; j += 1
            if k == 0: t, j = leb(b, j); func_types.append(t)
            elif k in (1, 2):
                if k == 1: j += 1
                fl = b[j]; j += 1; _, j = leb(b, j)
                if fl & 1: _, j = leb(b, j)
            elif k == 3: j += 2
    elif sid == 3:
        cnt, j = leb(b, i)
        for _ in range(cnt):
            t, j = leb(b, j); func_types.append(t)
    elif sid == 0:
        n, j = leb(b, i)
        if b[j:j+n] == b'name':
            j += n
            while j < end:
                sub = b[j]; j += 1
                ssz, j = leb(b, j)
                if sub == 1:
                    cnt, k = leb(b, j)
                    for _ in range(cnt):
                        idx, k = leb(b, k); ln, k = leb(b, k)
                        names[idx] = b[k:k+ln].decode('utf-8', 'replace'); k += ln
                j += ssz
    i = end

for idx, name in sorted(names.items()):
    if pat.search(name):
        print(f'{idx}: {types[func_types[idx]]}  {name[:140]}')
