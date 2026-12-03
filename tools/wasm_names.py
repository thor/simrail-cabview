import re, sys

def leb(b, i):
    r = s = 0
    while True:
        x = b[i]; i += 1
        r |= (x & 0x7f) << s; s += 7
        if not x & 0x80:
            return r, i

b = open(sys.argv[1], 'rb').read()
pat = re.compile(sys.argv[2], re.I)
i = 8
while i < len(b):
    sid = b[i]; i += 1
    size, i = leb(b, i)
    end = i + size
    if sid == 0:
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
                        name = b[k:k+ln].decode('utf-8', 'replace'); k += ln
                        if pat.search(name) and 'std::' not in name[:12]:
                            print(idx, name[:160])
                j += ssz
    i = end
