// Read Dear ImGui draw data (ImDrawData) out of a wasm32 module's memory.
// Layouts are ImGui's public structs on a 32-bit target:
//   ImDrawData: bool Valid; int CmdListsCount, TotalIdxCount, TotalVtxCount;
//     ImVector<ImDrawList*> CmdLists {Size, Capacity, Data}; ImVec2 DisplayPos,
//     DisplaySize, FramebufferScale; ...
//   ImDrawList: ImVector<ImDrawCmd> CmdBuffer; ImVector<ImDrawIdx> IdxBuffer;
//     ImVector<ImDrawVert> VtxBuffer; ...
//   ImDrawCmd: ImVec4 ClipRect; ImTextureID TextureId; uint VtxOffset,
//     IdxOffset, ElemCount; callback ptr, callback data ptr (40 bytes)
//   ImDrawVert: ImVec2 pos, uv; u32 col (20 bytes). ImDrawIdx: u16.

export const CMD_SIZE = 40;
export const VERT_SIZE = 20;

const vector = (dv, at) => ({ size: dv.getInt32(at, true), data: dv.getUint32(at + 8, true) });

export function readDrawData(memory, ptr) {
  const dv = new DataView(memory);
  const d = {
    valid: dv.getUint8(ptr) !== 0,
    totalIdx: dv.getInt32(ptr + 8, true),
    totalVtx: dv.getInt32(ptr + 12, true),
    displayPos: [dv.getFloat32(ptr + 28, true), dv.getFloat32(ptr + 32, true)],
    displaySize: [dv.getFloat32(ptr + 36, true), dv.getFloat32(ptr + 40, true)],
    lists: [],
  };
  const lists = vector(dv, ptr + 16);
  for (let l = 0; l < lists.size; l++) {
    const list = dv.getUint32(lists.data + 4 * l, true);
    const cmds = vector(dv, list), idx = vector(dv, list + 12), vtx = vector(dv, list + 24);
    d.lists.push({
      cmds: [...Array(cmds.size)].map((_, c) => {
        const at = cmds.data + c * CMD_SIZE;
        return {
          clip: [0, 4, 8, 12].map(o => dv.getFloat32(at + o, true)),
          texture: dv.getUint32(at + 16, true),
          vtxOffset: dv.getUint32(at + 20, true),
          idxOffset: dv.getUint32(at + 24, true),
          elemCount: dv.getUint32(at + 28, true),
          callback: dv.getUint32(at + 32, true),
        };
      }),
      // Copies, so they stay valid after the guest reuses its buffers.
      idx: new Uint16Array(memory.slice(idx.data, idx.data + idx.size * 2)),
      vtx: memory.slice(vtx.data, vtx.data + vtx.size * VERT_SIZE),
    });
  }
  return d;
}
