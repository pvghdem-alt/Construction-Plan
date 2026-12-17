import type {
  FloorplanRuler,
  InteriorWall,
  RulerAnchor,
  RulerElementSide,
} from '../types/floorplan';

function clampString(val: unknown, fallback: string, maxLen: number): string {
  const str = typeof val === 'string' ? val.trim() : '';
  if (!str) return fallback.slice(0, maxLen);
  return str.slice(0, maxLen);
}

function finiteOr(val: unknown, fallback: number): number {
  return typeof val === 'number' && Number.isFinite(val) ? val : fallback;
}

const VALID_RULER_SIDES = new Set<RulerElementSide>(['left', 'right', 'back', 'front']);

export function parseRulerAnchor(raw: unknown): RulerAnchor | null {
  if (!raw || typeof raw !== 'object') return null;
  const rec = raw as Record<string, unknown>;
  if (rec.kind === 'element-side') {
    const elementId = typeof rec.elementId === 'string' ? rec.elementId.trim().slice(0, 64) : '';
    const side = String(rec.side || '') as RulerElementSide;
    if (!elementId || !VALID_RULER_SIDES.has(side)) return null;
    return { kind: 'element-side', elementId, side };
  }
  if (rec.kind === 'element') {
    const elementId = typeof rec.elementId === 'string' ? rec.elementId.trim().slice(0, 64) : '';
    if (!elementId) return null;
    return { kind: 'element', elementId };
  }
  if (rec.kind === 'wall') {
    const wallId = typeof rec.wallId === 'string' ? rec.wallId.trim().slice(0, 64) : '';
    if (!wallId) return null;
    return { kind: 'wall', wallId };
  }
  return null;
}

export function sanitizeRulerForCloud(
  ruler: FloorplanRuler,
  idx: number
): Record<string, unknown> | null {
  const from = parseRulerAnchor(ruler?.from);
  const to = parseRulerAnchor(ruler?.to);
  if (!from || !to) return null;
  const out: Record<string, unknown> = {
    id: clampString(ruler.id, `ruler-${idx + 1}`, 64),
    from,
    to,
  };
  if (typeof ruler.label === 'string' && ruler.label.trim()) {
    out.label = ruler.label.trim().slice(0, 60);
  }
  return out;
}

export function parseRulersFromCloud(raw: unknown): FloorplanRuler[] {
  if (!Array.isArray(raw)) return [];
  const results: FloorplanRuler[] = [];
  for (let idx = 0; idx < Math.min(raw.length, 40); idx++) {
    const item = raw[idx];
    if (!item || typeof item !== 'object') continue;
    const rec = item as Record<string, unknown>;
    const from = parseRulerAnchor(rec.from);
    const to = parseRulerAnchor(rec.to);
    if (!from || !to) continue;
    results.push({
      id: clampString(rec.id, `ruler-${idx + 1}`, 64),
      from,
      to,
      ...(typeof rec.label === 'string' && rec.label.trim()
        ? { label: rec.label.trim().slice(0, 60) }
        : {}),
    });
  }
  return results;
}

/**
 * Serializes an InteriorWall for Firestore persistence, preserving custom dwarf-wall
 * height (`heightCm`), bottom elevation (`elevationCm`), and optional note.
 */
export function sanitizeInteriorWallForCloud(
  wall: InteriorWall,
  idx: number
): Record<string, unknown> {
  const out: Record<string, unknown> = {
    id: clampString(wall.id, `iw-${idx + 1}`, 64),
    label: clampString(wall.label, `I${idx + 1}`, 80),
    startXCm: Math.round(finiteOr(wall.startXCm, 0) * 10) / 10,
    startYCm: Math.round(finiteOr(wall.startYCm, 0) * 10) / 10,
    lengthCm: Math.max(1, finiteOr(wall.lengthCm, 100)),
    angleDeg: ((finiteOr(wall.angleDeg, 0) % 360) + 360) % 360,
    hasWall: wall.hasWall !== false,
  };
  if (typeof wall.heightCm === 'number' && Number.isFinite(wall.heightCm)) {
    out.heightCm = Math.max(10, Math.min(1000, Math.round(wall.heightCm * 10) / 10));
  }
  if (typeof wall.elevationCm === 'number' && Number.isFinite(wall.elevationCm) && wall.elevationCm > 0) {
    out.elevationCm = Math.max(0, Math.min(1000, Math.round(wall.elevationCm * 10) / 10));
  }
  if (typeof wall.note === 'string' && wall.note.trim()) {
    out.note = wall.note.trim().slice(0, 200);
  }
  return out;
}

/**
 * Parses and normalizes InteriorWall entries loaded from Firestore documents,
 * preserving custom `heightCm` (e.g. 120cm dwarf walls) and `elevationCm`.
 */
export function parseInteriorWallsFromCloud(raw: unknown): InteriorWall[] {
  if (!Array.isArray(raw)) return [];
  return raw
    .slice(0, 40)
    .filter((w): w is Record<string, unknown> => Boolean(w) && typeof w === 'object')
    .map((w, idx) => {
      const rawH =
        typeof w.heightCm === 'number' && Number.isFinite(w.heightCm)
          ? Math.max(10, Math.min(1000, Math.round(w.heightCm * 10) / 10))
          : undefined;
      const rawElev =
        typeof w.elevationCm === 'number' && Number.isFinite(w.elevationCm) && w.elevationCm > 0
          ? Math.max(0, Math.min(1000, Math.round(w.elevationCm * 10) / 10))
          : undefined;
      return {
        id: clampString(w.id, `iw-${idx + 1}`, 64),
        label: clampString(w.label, `I${idx + 1}`, 80),
        startXCm: Math.round(finiteOr(w.startXCm, 0) * 10) / 10,
        startYCm: Math.round(finiteOr(w.startYCm, 0) * 10) / 10,
        lengthCm: Math.max(1, finiteOr(w.lengthCm, 100)),
        angleDeg: ((finiteOr(w.angleDeg, 0) % 360) + 360) % 360,
        hasWall: w.hasWall !== false,
        ...(rawH !== undefined ? { heightCm: rawH } : {}),
        ...(rawElev !== undefined ? { elevationCm: rawElev } : {}),
        ...(typeof w.note === 'string' && w.note.trim()
          ? { note: w.note.trim().slice(0, 200) }
          : {}),
      };
    });
}
