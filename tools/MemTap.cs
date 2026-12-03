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

    // Copies ring bytes [from, to) to the stream. Returns the number of bytes
    // lost to overrun (writer lapped the reader), 0 normally.
    public static long Drain(IntPtr h, long block, long from, long to, Stream output)
    {
        long lost = 0;
        if (to - from > RING_SIZE) { lost = to - from - RING_SIZE; from = to - RING_SIZE; }
        var buf = new byte[RING_SIZE];
        long ring = RingBase(h, block);
        while (from < to)
        {
            int off = (int)(from % RING_SIZE);
            int len = (int)Math.Min(to - from, RING_SIZE - off);
            if (!Read(h, ring + off, buf, len)) throw new IOException("read failed at ring offset " + off);
            output.Write(buf, 0, len);
            from += len;
        }
        output.Flush();
        return lost;
    }
}
