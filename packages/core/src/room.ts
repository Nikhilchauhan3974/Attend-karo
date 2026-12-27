// Room-code Block / Floor parser for KL University.
//
// KL ERP room codes look like: "B-204", "B204", "B-2F-104", "LH-301",
// "LIB", "CL-1". This parser extracts the Block letter(s), Floor number,
// and Room number so the UI can group by block and sort by floor.

export interface RoomCode {
  raw: string;
  block: string;   // e.g. "B", "LH", "LIB"
  floor: number | null; // e.g. 2
  room: string;    // e.g. "204"
  label: string;   // "Block B · Floor 2 · Room 204"
}

export function parseRoom(raw: string): RoomCode {
  const cleaned = (raw || '').trim().toUpperCase().replace(/\s+/g, '');
  let block = '';
  let floor: number | null = null;
  let room = '';

  if (cleaned) {
    // 1) "B-2F-104" / "B2F104" — explicit floor marker.
    let m = cleaned.match(/^([A-Z]{1,4})[-]?(\d{1,2})F[-]?(\d{1,4})$/);
    if (m) {
      block = m[1];
      floor = parseInt(m[2], 10);
      room = m[3];
    } else if ((m = cleaned.match(/^([A-Z]{1,4})-(\d{1,2})-(\d{1,4})$/))) {
      // 2) "B-2-104" — block-floor-room triple.
      block = m[1];
      floor = parseInt(m[2], 10);
      room = m[3];
    } else if ((m = cleaned.match(/^([A-Z]{1,4})[-]?(\d{1,4})$/))) {
      // 3) "B-204", "LH-301", "CL-1", "B204" — block + room only.
      block = m[1];
      room = m[2];
    } else {
      // 4) Bare block ("LIB") or unparseable — keep it verbatim.
      block = cleaned;
    }
  }

  const label =
    `Block ${block}` +
    (floor != null ? ` · Floor ${floor}` : '') +
    (room ? ` · Room ${room}` : '');

  return { raw: cleaned, block, floor, room, label };
}

/** Group parsed rooms by block, sorted by floor then room number. */
export function groupByBlock(rooms: string[]): Map<string, RoomCode[]> {
  const map = new Map<string, RoomCode[]>();
  for (const r of rooms) {
    const p = parseRoom(r);
    const key = p.block;
    const arr = map.get(key) ?? [];
    arr.push(p);
    map.set(key, arr);
  }
  for (const arr of map.values()) {
    arr.sort((a, b) => {
      if ((a.floor ?? -1) !== (b.floor ?? -1))
        return (a.floor ?? -1) - (b.floor ?? -1);
      return (a.room || '999').localeCompare(b.room || '999', undefined, { numeric: true });
    });
  }
  return map;
}
