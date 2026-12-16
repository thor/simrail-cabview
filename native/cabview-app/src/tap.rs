// Tap records (src/tap.mjs): u32 'SRTP', u8 socket, u8 kind, u16 0, i64
// timer, u64 peer, u32 len, data. The hook DLL streams them, the browser
// reads them; peer = tag (low u32, big-endian chars) | index << 32.

pub const HEADER: usize = 28;
const MAGIC: &[u8; 4] = b"SRTP";
const MAX_RECORD: u32 = 1 << 20; // larger lengths mean a false magic match

pub const JOIN: u8 = 1;
pub const LEAVE: u8 = 2;
pub const MSG: u8 = 3;
pub const SEND_TO: u8 = 5;
pub const BROADCAST: u8 = 6;
pub const BROADCAST_TID: u8 = 7;
pub const OPEN: u8 = 8;
pub const LIVE_EDGE: u8 = 9;
pub const JOINED: u8 = 10;
pub const LEFT: u8 = 11;

#[derive(Clone, Debug, PartialEq)]
pub struct Record {
    pub sock: u8,
    pub kind: u8,
    pub timer: i64,
    pub peer: u64,
    pub data: Vec<u8>,
}

impl Record {
    pub fn is_send(&self) -> bool {
        matches!(self.kind, SEND_TO | BROADCAST | BROADCAST_TID)
    }

    pub fn encode(&self, out: &mut Vec<u8>) {
        out.extend_from_slice(MAGIC);
        out.extend_from_slice(&[self.sock, self.kind, 0, 0]);
        out.extend_from_slice(&self.timer.to_le_bytes());
        out.extend_from_slice(&self.peer.to_le_bytes());
        out.extend_from_slice(&(self.data.len() as u32).to_le_bytes());
        out.extend_from_slice(&self.data);
    }
}

pub fn tag(s: &str) -> u32 {
    u32::from_be_bytes(s.as_bytes()[..4].try_into().unwrap())
}

pub fn tag_of(peer: u64) -> u32 {
    peer as u32
}

pub fn index_of(peer: u64) -> u32 {
    (peer >> 32) as u32
}

#[cfg(test)]
pub fn peer(tag: u32, index: u32) -> u64 {
    tag as u64 | (index as u64) << 32
}

pub fn u32_at(data: &[u8], at: usize) -> u32 {
    u32::from_le_bytes(data[at..at + 4].try_into().unwrap())
}

// Incremental parser (TapStreamParser): push() returns the records a chunk
// completes; bytes that aren't a record are skipped up to the next magic and
// counted in `skipped`.
#[derive(Default)]
pub struct Parser {
    buf: Vec<u8>,
    pub skipped: usize,
}

fn valid_header(h: &[u8]) -> bool {
    &h[..4] == MAGIC && h[6] == 0 && h[7] == 0 && (1..=11).contains(&h[5]) && u32_at(h, 24) <= MAX_RECORD
}

impl Parser {
    pub fn push(&mut self, chunk: &[u8]) -> Vec<Record> {
        self.buf.extend_from_slice(chunk);
        let buf = &self.buf;
        let mut out = Vec::new();
        let mut o = 0;
        while o + 4 <= buf.len() {
            let bad = &buf[o..o + 4] != MAGIC || (o + HEADER <= buf.len() && !valid_header(&buf[o..]));
            if bad {
                match buf[o + 1..].windows(4).position(|w| w == MAGIC) {
                    Some(i) => {
                        self.skipped += i + 1;
                        o += i + 1;
                        continue;
                    }
                    None => {
                        let skip = buf.len() - 3 - o;
                        self.skipped += skip;
                        o += skip;
                        break;
                    }
                }
            }
            if o + HEADER > buf.len() {
                break;
            }
            let len = u32_at(buf, o + 24) as usize;
            if o + HEADER + len > buf.len() {
                break;
            }
            out.push(Record {
                sock: buf[o + 4],
                kind: buf[o + 5],
                timer: i64::from_le_bytes(buf[o + 8..o + 16].try_into().unwrap()),
                peer: u64::from_le_bytes(buf[o + 16..o + 24].try_into().unwrap()),
                data: buf[o + HEADER..o + HEADER + len].to_vec(),
            });
            o += HEADER + len;
        }
        self.buf.drain(..o);
        out
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn round_trip_in_pieces_with_junk() {
        let r = Record { sock: 3, kind: BROADCAST_TID, timer: -5, peer: peer(tag("DMI_"), 7), data: b"hello".to_vec() };
        let mut bytes = b"junk".to_vec();
        r.encode(&mut bytes);
        r.encode(&mut bytes);
        let mut p = Parser::default();
        let mut got = Vec::new();
        for chunk in bytes.chunks(5) {
            got.extend(p.push(chunk));
        }
        assert_eq!(got, [r.clone(), r]);
        assert_eq!(p.skipped, 4);
        assert_eq!((tag_of(got[0].peer), index_of(got[0].peer)), (tag("DMI_"), 7));
    }
}
