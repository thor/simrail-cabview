// Reads instrumented ring blocks (see instrument.mjs) out of the running
// SimRail process with read-only access. Loaded by memtap.ps1.
using System;
using System.Collections.Generic;
using System.IO;
using System.Runtime.InteropServices;
using System.Text;

public static class MemTap
{
    const uint PROCESS_QUERY_INFORMATION = 0x0400, PROCESS_VM_READ = 0x0010;
    const uint MEM_COMMIT = 0x1000, PAGE_GUARD = 0x100, PAGE_NOACCESS = 0x01;
    const uint READABLE = 0x02 | 0x04 | 0x08 | 0x20 | 0x40 | 0x80;
    // Block layout: see instrument.mjs.
    const int HEADER = 40, PROLOGUE = 192, RING_SIZE = 0x100000;
    static readonly byte[] Marker = Encoding.ASCII.GetBytes("SIMRAIL-CABVIEW1");

    [StructLayout(LayoutKind.Sequential)]
    struct MEMORY_BASIC_INFORMATION
    {
        public IntPtr BaseAddress, AllocationBase;
        public uint AllocationProtect;
        public ushort PartitionId;
        public IntPtr RegionSize;
        public uint State, Protect, Type;
    }

    [DllImport("kernel32.dll", SetLastError = true)]
    static extern IntPtr OpenProcess(uint access, bool inherit, int pid);
    [DllImport("kernel32.dll", SetLastError = true)]
    static extern bool CloseHandle(IntPtr h);
    [DllImport("kernel32.dll", SetLastError = true)]
    static extern IntPtr VirtualQueryEx(IntPtr h, IntPtr addr, out MEMORY_BASIC_INFORMATION info, IntPtr len);
    [DllImport("kernel32.dll", SetLastError = true)]
    static extern bool ReadProcessMemory(IntPtr h, IntPtr addr, byte[] buf, IntPtr size, out IntPtr read);

    public static IntPtr Open(int pid)
    {
        var h = OpenProcess(PROCESS_QUERY_INFORMATION | PROCESS_VM_READ, false, pid);
        if (h == IntPtr.Zero) throw new InvalidOperationException("OpenProcess failed: " + Marshal.GetLastWin32Error());
        return h;
    }

    public static void Close(IntPtr h) { CloseHandle(h); }

    static bool Read(IntPtr h, long addr, byte[] buf, int len)
    {
        IntPtr got;
        return ReadProcessMemory(h, new IntPtr(addr), buf, new IntPtr(len), out got) && got.ToInt64() == len;
    }

    // Returns the addresses of all ring blocks with a valid header.
    public static long[] Scan(IntPtr h)
    {
        var found = new List<long>();
        var chunk = new byte[16 << 20];
        var hdr = new byte[HEADER];
        long addr = 0;
        MEMORY_BASIC_INFORMATION mbi;
        while (VirtualQueryEx(h, new IntPtr(addr), out mbi, new IntPtr(Marshal.SizeOf<MEMORY_BASIC_INFORMATION>())) != IntPtr.Zero)
        {
            long start = mbi.BaseAddress.ToInt64(), size = mbi.RegionSize.ToInt64();
            if (size <= 0) break;
            bool readable = mbi.State == MEM_COMMIT && (mbi.Protect & READABLE) != 0
                && (mbi.Protect & (PAGE_GUARD | PAGE_NOACCESS)) == 0;
            for (long off = 0; readable && off < size; off += chunk.Length - Marker.Length)
            {
                int len = (int)Math.Min(chunk.Length, size - off);
                if (len < Marker.Length || !Read(h, start + off, chunk, len)) break;
                var span = new ReadOnlySpan<byte>(chunk, 0, len);
                for (int i = span.IndexOf(Marker); i >= 0;)
                {
                    long at = start + off + i;
                    if (Read(h, at, hdr, HEADER) && BitConverter.ToUInt32(hdr, 16) == RING_SIZE && !found.Contains(at))
                        found.Add(at);
                    int next = span.Slice(i + 1).IndexOf(Marker);
                    i = next < 0 ? -1 : i + 1 + next;
                }
                if (len < chunk.Length) break;
            }
            addr = start + size;
        }
        return found.ToArray();
    }

    // Reads a block header: returns false if the marker is gone.
    public static bool Header(IntPtr h, long block, out long pos, out uint count)
    {
        var hdr = new byte[HEADER];
        pos = 0; count = 0;
        if (!Read(h, block, hdr, HEADER)) return false;
        for (int i = 0; i < Marker.Length; i++) if (hdr[i] != Marker[i]) return false;
        count = BitConverter.ToUInt32(hdr, 20);
        pos = BitConverter.ToInt64(hdr, 24);
        return true;
    }

    // Bytes in use in the prologue (it fills up after the block is found), or -1.
    public static int PrologueUsed(IntPtr h, long block)
    {
        var hdr = new byte[HEADER];
        return Read(h, block, hdr, HEADER) ? (int)BitConverter.ToUInt32(hdr, 36) : -1;
    }

    // Writes the prologue (first records, never overwritten) to the stream.
    public static int SavePrologue(IntPtr h, long block, Stream output)
    {
        var hdr = new byte[HEADER];
        if (!Read(h, block, hdr, HEADER)) throw new IOException("header read failed");
        int used = (int)BitConverter.ToUInt32(hdr, 36);
        var buf = new byte[used];
        if (used > 0 && !Read(h, block + PROLOGUE, buf, used)) throw new IOException("prologue read failed");
        output.Write(buf, 0, used);
        output.Flush();
        return used;
    }

    static long RingBase(IntPtr h, long block)
    {
        var hdr = new byte[HEADER];
        if (!Read(h, block, hdr, HEADER)) throw new IOException("header read failed");
        return block + PROLOGUE + BitConverter.ToUInt32(hdr, 32);
    }

    // Scan on a worker thread, so the caller keeps draining rings meanwhile (a
    // scan of SimRail takes seconds; a fast ring holds about one).
    public static System.Threading.Tasks.Task<long[]> ScanAsync(IntPtr h)
    {
        return System.Threading.Tasks.Task.Run(() => Scan(h));
    }

    // Tap record header (src/tap.mjs): u32 'SRTP', u8 socket, u8 kind (1..8),
    // u16 0, i64 timer, u64 peer, u32 len (the writer caps it at RING_SIZE / 2).
    const int REC_HEADER = 28;
    const uint REC_MAGIC = 0x50545253;
    static bool ValidHeader(byte[] b, int o, int end)
    {
        return o + REC_HEADER <= end && BitConverter.ToUInt32(b, o) == REC_MAGIC && BitConverter.ToUInt16(b, o + 6) == 0
            && b[o + 5] >= 1 && b[o + 5] <= 8 && BitConverter.ToUInt32(b, o + 24) <= RING_SIZE / 2;
    }

    // First offset in b[from, end) where a chain of valid records ends exactly
    // at end (end is a record boundary: the published write position), or end.
    static int Align(byte[] b, int from, int end)
    {
        var magic = BitConverter.GetBytes(REC_MAGIC);
        for (int i = from; i + REC_HEADER <= end; i++)
        {
            int next = new ReadOnlySpan<byte>(b, i, end - i).IndexOf(magic);
            if (next < 0) break;
            i += next;
            long p = i;
            while (p < end && ValidHeader(b, (int)p, end)) p += REC_HEADER + BitConverter.ToUInt32(b, (int)p + 24);
            if (p == end) return i;
        }
        return end;
    }

    // Reads ring bytes [from, to) into b (to - from <= RING_SIZE).
    static void ReadRing(IntPtr h, long ring, long from, long to, byte[] b)
    {
        for (int at = 0; from < to;)
        {
            int off = (int)(from % RING_SIZE);
            int len = (int)Math.Min(to - from, RING_SIZE - off);
            var tmp = at == 0 ? b : new byte[len];
            if (!Read(h, ring + off, tmp, len)) throw new IOException("read failed at ring offset " + off);
            if (at != 0) Buffer.BlockCopy(tmp, 0, b, at, len);
            at += len; from += len;
        }
    }

    // Copies the records in ring bytes [from, to) to the stream, where `to` is
    // the published write position read just before. Returns the number of
    // bytes not copied (lost), 0 normally.
    //
    // The game keeps writing while this reads. Only bytes it cannot have
    // overwritten during the copy are kept: positions at or after
    // pos + inflight - RING_SIZE, where pos is the write position re-read after
    // the copy and inflight the record it may be writing past pos (the writer
    // puts a record's header, then its data, then publishes the position). If
    // that cuts into [from, to), or `from` isn't a record boundary (the first
    // drain of a block, or after an overrun), the copy starts at the first
    // record whose chain ends exactly at `to`. Without this a fast ring
    // (36wed: ~1.3 s per lap) got torn, stale or reordered records.
    public static long Drain(IntPtr h, long block, long from, long to, Stream output)
    {
        long start = from;
        if (to - start > RING_SIZE) start = to - RING_SIZE;
        // `from` is a record boundary unless memtap guessed it (pos - RING_SIZE
        // on the first drain) or the writer lapped the reader.
        bool aligned = start == from && (to - from < RING_SIZE || from == 0);
        long ring = RingBase(h, block);
        int n = (int)(to - start);
        var buf = new byte[n];
        ReadRing(h, ring, start, to, buf);

        long now; uint count;
        if (!Header(h, block, out now, out count)) throw new IOException("header read failed");
        long inflight = REC_HEADER;
        var rec = new byte[REC_HEADER];
        ReadRing(h, ring, now, now + REC_HEADER, rec);
        if (ValidHeader(rec, 0, REC_HEADER)) inflight += BitConverter.ToUInt32(rec, 24);
        long safe = now + inflight - RING_SIZE;
        if (safe > start) { start = safe; aligned = false; }

        int first = 0;
        if (start >= to) first = n;
        else if (!aligned) first = Align(buf, (int)(start - (to - n)), n);
        else first = (int)(start - (to - n));
        output.Write(buf, first, n - first);
        output.Flush();
        return (to - from) - (n - first);
    }
}
