import type {
  FloorplanRuler,
  Point2D,
  RulerAnchor,
  RulerElementSide,
  SolvedElementPlacement,
  SolvedFloorplan,
  SolvedRulerMeasurement,
} from '../types/floorplan';

export interface Segment2D {
  a: Point2D;
  b: Point2D;
}

export interface ElementSideSegment extends Segment2D {
  side: RulerElementSide;
  sideLabel: string;
}

export interface PickedRulerTarget {
  anchor: RulerAnchor;
  label: string;
  segments: Segment2D[];
  distanceCm: number;
}

export const RULER_SIDE_LABELS: Record<RulerElementSide, string> = {
  left: '左側',
  right: '右側',
  back: '後側',
  front: '前側',
};

export function getRulerSideLabel(side: RulerElementSide): string {
  return RULER_SIDE_LABELS[side];
}

export function getElementAllSideSegments(
  placement: SolvedElementPlacement,
  wallThicknessCm = 12
): ElementSideSegment[] {
  const halfW = placement.clampedWidthCm * 0.5;
  const isOpening =
    placement.element.kind === 'door' || placement.element.kind === 'window';
  const halfD = isOpening
    ? Math.max(4, wallThicknessCm * 0.5)
    : placement.element.depthCm * 0.5;

  const cx = placement.boxCenter.x;
  const cy = placement.boxCenter.y;
  const tx = placement.tangent.x;
  const ty = placement.tangent.y;
  const nx = placement.facingNormal.x;
  const ny = placement.facingNormal.y;

  const c0: Point2D = {
    x: cx - tx * halfW - nx * halfD,
    y: cy - ty * halfW - ny * halfD,
  };
  const c1: Point2D = {
    x: cx + tx * halfW - nx * halfD,
    y: cy + ty * halfW - ny * halfD,
  };
  const c2: Point2D = {
    x: cx + tx * halfW + nx * halfD,
    y: cy + ty * halfW + ny * halfD,
  };
  const c3: Point2D = {
    x: cx - tx * halfW + nx * halfD,
    y: cy - ty * halfW + ny * halfD,
  };

  return [
    { side: 'left', sideLabel: RULER_SIDE_LABELS.left, a: c0, b: c3 },
    { side: 'right', sideLabel: RULER_SIDE_LABELS.right, a: c1, b: c2 },
    { side: 'back', sideLabel: RULER_SIDE_LABELS.back, a: c0, b: c1 },
    { side: 'front', sideLabel: RULER_SIDE_LABELS.front, a: c3, b: c2 },
  ];
}

export function getElementSideSegment(
  placement: SolvedElementPlacement,
  side: RulerElementSide,
  wallThicknessCm = 12
): ElementSideSegment {
  const sides = getElementAllSideSegments(placement, wallThicknessCm);
  return sides.find((s) => s.side === side) ?? sides[0];
}

export function closestPointOnSegment(
  p: Point2D,
  a: Point2D,
  b: Point2D
): { point: Point2D; distanceCm: number } {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const lenSq = dx * dx + dy * dy;
  if (lenSq <= 1e-9) {
    return {
      point: { x: a.x, y: a.y },
      distanceCm: Math.hypot(p.x - a.x, p.y - a.y),
    };
  }
  const t = Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / lenSq));
  const proj = { x: a.x + dx * t, y: a.y + dy * t };
  return {
    point: proj,
    distanceCm: Math.hypot(p.x - proj.x, p.y - proj.y),
  };
}

function segmentIntersectionPoint(
  a1: Point2D,
  a2: Point2D,
  b1: Point2D,
  b2: Point2D
): Point2D | null {
  const rX = a2.x - a1.x;
  const rY = a2.y - a1.y;
  const sX = b2.x - b1.x;
  const sY = b2.y - b1.y;
  const denom = rX * sY - rY * sX;
  if (Math.abs(denom) <= 1e-8) return null;

  const qpx = b1.x - a1.x;
  const qpy = b1.y - a1.y;
  const t = (qpx * sY - qpy * sX) / denom;
  const u = (qpx * rY - qpy * rX) / denom;
  if (t >= -1e-6 && t <= 1 + 1e-6 && u >= -1e-6 && u <= 1 + 1e-6) {
    const tc = Math.max(0, Math.min(1, t));
    return {
      x: a1.x + rX * tc,
      y: a1.y + rY * tc,
    };
  }
  return null;
}

export function computeClosestPointsBetweenSegments(
  segA: Segment2D,
  segB: Segment2D
): { start: Point2D; end: Point2D; distanceCm: number } {
  const lenA = Math.hypot(segA.b.x - segA.a.x, segA.b.y - segA.a.y);
  const lenB = Math.hypot(segB.b.x - segB.a.x, segB.b.y - segB.a.y);

  if (lenA <= 1e-6 && lenB <= 1e-6) {
    return {
      start: { ...segA.a },
      end: { ...segB.a },
      distanceCm: Math.hypot(segB.a.x - segA.a.x, segB.a.y - segA.a.y),
    };
  }
  if (lenA <= 1e-6) {
    const hit = closestPointOnSegment(segA.a, segB.a, segB.b);
    return { start: { ...segA.a }, end: hit.point, distanceCm: hit.distanceCm };
  }
  if (lenB <= 1e-6) {
    const hit = closestPointOnSegment(segB.a, segA.a, segA.b);
    return { start: hit.point, end: { ...segB.a }, distanceCm: hit.distanceCm };
  }

  const inter = segmentIntersectionPoint(segA.a, segA.b, segB.a, segB.b);
  if (inter) {
    return { start: inter, end: inter, distanceCm: 0 };
  }

  const uAx = (segA.b.x - segA.a.x) / lenA;
  const uAy = (segA.b.y - segA.a.y) / lenA;
  const uBx = (segB.b.x - segB.a.x) / lenB;
  const uBy = (segB.b.y - segB.a.y) / lenB;
  const cross = Math.abs(uAx * uBy - uAy * uBx);

  // If parallel and projections overlap along segA, anchor cleanly at the overlap midpoint
  if (cross <= 1e-3) {
    const tB0 = (segB.a.x - segA.a.x) * uAx + (segB.a.y - segA.a.y) * uAy;
    const tB1 = (segB.b.x - segA.a.x) * uAx + (segB.b.y - segA.a.y) * uAy;
    const tMin = Math.max(0, Math.min(tB0, tB1));
    const tMax = Math.min(lenA, Math.max(tB0, tB1));
    if (tMax - tMin >= 1e-3) {
      const tMid = (tMin + tMax) * 0.5;
      const pA: Point2D = {
        x: segA.a.x + uAx * tMid,
        y: segA.a.y + uAy * tMid,
      };
      const projB = closestPointOnSegment(pA, segB.a, segB.b);
      return {
        start: pA,
        end: projB.point,
        distanceCm: projB.distanceCm,
      };
    }
  }

  const candidates: Array<{ start: Point2D; end: Point2D; distanceCm: number }> = [];
  const c1 = closestPointOnSegment(segA.a, segB.a, segB.b);
  candidates.push({ start: { ...segA.a }, end: c1.point, distanceCm: c1.distanceCm });
  const c2 = closestPointOnSegment(segA.b, segB.a, segB.b);
  candidates.push({ start: { ...segA.b }, end: c2.point, distanceCm: c2.distanceCm });
  const c3 = closestPointOnSegment(segB.a, segA.a, segA.b);
  candidates.push({ start: c3.point, end: { ...segB.a }, distanceCm: c3.distanceCm });
  const c4 = closestPointOnSegment(segB.b, segA.a, segA.b);
  candidates.push({ start: c4.point, end: { ...segB.b }, distanceCm: c4.distanceCm });

  let best = candidates[0];
  for (let i = 1; i < candidates.length; i++) {
    if (candidates[i].distanceCm < best.distanceCm) {
      best = candidates[i];
    }
  }
  return best;
}

export function resolveRulerAnchorSegments(
  anchor: RulerAnchor,
  solved: SolvedFloorplan,
  placements: SolvedElementPlacement[],
  wallThicknessCm = 12
): {
  label: string;
  segments: Array<Segment2D & { side?: RulerElementSide }>;
} | null {
  if (anchor.kind === 'element-side') {
    const pl = placements.find((p) => p.element.id === anchor.elementId);
    if (!pl) return null;
    const seg = getElementSideSegment(pl, anchor.side, wallThicknessCm);
    return {
      label: `${pl.element.name}（${getRulerSideLabel(anchor.side)}）`,
      segments: [{ a: seg.a, b: seg.b, side: anchor.side }],
    };
  }

  if (anchor.kind === 'element') {
    const pl = placements.find((p) => p.element.id === anchor.elementId);
    if (!pl) return null;
    const allSides = getElementAllSideSegments(pl, wallThicknessCm);
    return {
      label: pl.element.name,
      segments: allSides.map((s) => ({ a: s.a, b: s.b, side: s.side })),
    };
  }

  const wall = [...solved.solvedEdges, ...solved.solvedInteriorWalls].find(
    (w) => w.id === anchor.wallId && w.hasWall
  );
  if (!wall) return null;
  return {
    label: wall.label,
    segments: [{ a: wall.start, b: wall.end }],
  };
}

export function resolveRulerMeasurement(
  ruler: FloorplanRuler,
  solved: SolvedFloorplan,
  placements: SolvedElementPlacement[],
  wallThicknessCm = 12
): SolvedRulerMeasurement | null {
  const fromRes = resolveRulerAnchorSegments(ruler.from, solved, placements, wallThicknessCm);
  const toRes = resolveRulerAnchorSegments(ruler.to, solved, placements, wallThicknessCm);
  if (!fromRes || !toRes) return null;

  let best: {
    start: Point2D;
    end: Point2D;
    distanceCm: number;
    fromSeg: Segment2D & { side?: RulerElementSide };
    toSeg: Segment2D & { side?: RulerElementSide };
  } | null = null;

  for (const sA of fromRes.segments) {
    for (const sB of toRes.segments) {
      const pair = computeClosestPointsBetweenSegments(sA, sB);
      if (!best || pair.distanceCm < best.distanceCm - 1e-4) {
        best = {
          ...pair,
          fromSeg: sA,
          toSeg: sB,
        };
      }
    }
  }

  if (!best) return null;

  return {
    id: ruler.id,
    ruler,
    start: best.start,
    end: best.end,
    distanceCm: Math.round(best.distanceCm * 10) / 10,
    fromLabel: fromRes.label,
    toLabel: toRes.label,
    fromSegments: [best.fromSeg],
    toSegments: [best.toSeg],
    ...(best.fromSeg.side ? { resolvedFromSide: best.fromSeg.side } : {}),
    ...(best.toSeg.side ? { resolvedToSide: best.toSeg.side } : {}),
  };
}

export function resolveFloorplanRulers(
  rulers: FloorplanRuler[] | undefined,
  solved: SolvedFloorplan,
  placements: SolvedElementPlacement[],
  wallThicknessCm = 12
): SolvedRulerMeasurement[] {
  if (!rulers || rulers.length === 0) return [];
  const results: SolvedRulerMeasurement[] = [];
  for (const ruler of rulers) {
    const resolved = resolveRulerMeasurement(ruler, solved, placements, wallThicknessCm);
    if (resolved) {
      results.push(resolved);
    }
  }
  return results;
}

export function areRulerAnchorsSameTarget(a: RulerAnchor, b: RulerAnchor): boolean {
  if (a.kind === 'wall' && b.kind === 'wall') {
    return a.wallId === b.wallId;
  }
  if (a.kind !== 'wall' && b.kind !== 'wall') {
    if (a.elementId !== b.elementId) return false;
    if (a.kind === 'element' || b.kind === 'element') return true;
    return a.side === b.side;
  }
  return false;
}

export function isRulerReferencingElement(ruler: FloorplanRuler, elementId: string): boolean {
  const matchFrom =
    ruler.from.kind !== 'wall' && ruler.from.elementId === elementId;
  const matchTo =
    ruler.to.kind !== 'wall' && ruler.to.elementId === elementId;
  return matchFrom || matchTo;
}

export function isRulerReferencingWall(ruler: FloorplanRuler, wallId: string): boolean {
  const matchFrom = ruler.from.kind === 'wall' && ruler.from.wallId === wallId;
  const matchTo = ruler.to.kind === 'wall' && ruler.to.wallId === wallId;
  return matchFrom || matchTo;
}

export function pickRulerAnchorAtPoint(
  point: Point2D,
  solved: SolvedFloorplan,
  placements: SolvedElementPlacement[],
  wallThicknessCm = 12,
  options?: {
    draftFrom?: RulerAnchor | null;
    maxPickDistanceCm?: number;
  }
): PickedRulerTarget | null {
  const maxDist = Math.max(8, options?.maxPickDistanceCm ?? 22);
  const draftFrom = options?.draftFrom ?? null;

  let bestElement: PickedRulerTarget | null = null;
  for (const pl of placements) {
    if (draftFrom && draftFrom.kind !== 'wall' && draftFrom.elementId === pl.element.id) {
      continue;
    }

    const halfW = pl.clampedWidthCm * 0.5;
    const isOpening = pl.element.kind === 'door' || pl.element.kind === 'window';
    const halfD = isOpening
      ? Math.max(4, wallThicknessCm * 0.5)
      : pl.element.depthCm * 0.5;

    const dx = point.x - pl.boxCenter.x;
    const dy = point.y - pl.boxCenter.y;
    const lx = dx * pl.tangent.x + dy * pl.tangent.y;
    const ly = dx * pl.facingNormal.x + dy * pl.facingNormal.y;
    const isInside = Math.abs(lx) <= halfW && Math.abs(ly) <= halfD;

    const sideSegs = getElementAllSideSegments(pl, wallThicknessCm);
    let nearestSide = sideSegs[0];
    let nearestDist = Infinity;
    for (const sideSeg of sideSegs) {
      const hit = closestPointOnSegment(point, sideSeg.a, sideSeg.b);
      if (hit.distanceCm < nearestDist) {
        nearestDist = hit.distanceCm;
        nearestSide = sideSeg;
      }
    }

    if (!isInside && nearestDist > maxDist) continue;

    // On step 2 (draftFrom exists), clicking deep inside another element chooses the whole object
    // (auto-selecting nearest edge live), whereas clicking near a perimeter edge chooses that side.
    const edgeZoneThreshold = Math.min(maxDist * 0.65, Math.min(halfW, halfD) * 0.45);
    const pickWholeElement =
      Boolean(draftFrom) && isInside && nearestDist > edgeZoneThreshold;

    const effectiveDist = isInside ? Math.min(nearestDist, 2) : nearestDist;
    const candidate: PickedRulerTarget = pickWholeElement
      ? {
          anchor: { kind: 'element', elementId: pl.element.id },
          label: `${pl.element.name}（最近邊自動對齊）`,
          segments: sideSegs.map((s) => ({ a: s.a, b: s.b })),
          distanceCm: effectiveDist,
        }
      : {
          anchor: {
            kind: 'element-side',
            elementId: pl.element.id,
            side: nearestSide.side,
          },
          label: `${pl.element.name}（${nearestSide.sideLabel}）`,
          segments: [{ a: nearestSide.a, b: nearestSide.b }],
          distanceCm: effectiveDist,
        };

    if (!bestElement || candidate.distanceCm < bestElement.distanceCm) {
      bestElement = candidate;
    }
  }

  let bestWall: PickedRulerTarget | null = null;
  const activeWalls = [...solved.solvedEdges, ...solved.solvedInteriorWalls].filter(
    (w) => w.hasWall
  );
  const wallMaxDist = Math.max(maxDist, wallThicknessCm * 0.75 + 8);
  for (const wall of activeWalls) {
    if (draftFrom?.kind === 'wall' && draftFrom.wallId === wall.id) {
      continue;
    }
    const hit = closestPointOnSegment(point, wall.start, wall.end);
    if (hit.distanceCm > wallMaxDist) continue;
    if (!bestWall || hit.distanceCm < bestWall.distanceCm) {
      bestWall = {
        anchor: { kind: 'wall', wallId: wall.id },
        label: wall.label,
        segments: [{ a: wall.start, b: wall.end }],
        distanceCm: hit.distanceCm,
      };
    }
  }

  if (bestElement && bestWall) {
    // Prefer element slightly when furniture sits flush against a wall
    return bestElement.distanceCm <= bestWall.distanceCm + 4 ? bestElement : bestWall;
  }
  return bestElement ?? bestWall;
}
