import struct, sys

b = open(sys.argv[1], 'rb').read()
pe = struct.unpack_from('<I', b, 0x3c)[0]
nsec = struct.unpack_from('<H', b, pe + 6)[0]
optsz = struct.unpack_from('<H', b, pe + 20)[0]
opt = pe + 24
exp_rva = struct.unpack_from('<I', b, opt + 112)[0]
secs = [struct.unpack_from('<8sIIII', b, opt + optsz + i * 40) for i in range(nsec)]

def off(rva):
    for _, vsz, va, rsz, ptr in secs:
        if va <= rva < va + max(vsz, rsz):
            return rva - va + ptr

e = off(exp_rva)
n, names = struct.unpack_from('<I', b, e + 24)[0], struct.unpack_from('<I', b, e + 32)[0]
for i in range(n):
    p = off(struct.unpack_from('<I', b, off(names) + 4 * i)[0])
    print(b[p:b.index(b'\0', p)].decode())
