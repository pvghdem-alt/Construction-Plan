import type { Point2D, SectionLine, SolvedFloorplan } from '../types/floorplan';
import { getSectionBasis } from './floorplanGeometry';

export type MultiAngle3DPreset = 'se' | 'ne' | 'nw' | 'sw' | 'top';

export interface CameraPose3D {
  position: { x: number; y: number; z: number };
  target: { x: number; y: number; z: number };
  fov: number;
}

export interface SectionClipPlaneData {
  normal: { x: number; y: number; z: number };
  point: { x: number; y: number; z: number };
  constant: number;
}

export interface PdfSheetPlanItem {
  kind: '2d' | '3d-hero' | '3d-multi' | 'elevation' | '3d-section';
  pageNumber: number;
  title: string;
  sectionId?: string;
  sectionLabel?: string;
}

export const MULTI_ANGLE_3D_VIEWS: ReadonlyArray<{
  preset: MultiAngle3DPreset;
  title: string;
  shortTag: string;
}> = [
  { preset: 'ne', title: '東北角鳥瞰透視', shortTag: 'NE' },
  { preset: 'nw', title: '西北角鳥瞰透視', shortTag: 'NW' },
  { preset: 'sw', title: '西南角鳥瞰透視', shortTag: 'SW' },
  { preset: 'top', title: '垂直俯視全景', shortTag: 'TOP' },
];

const CM_TO_M = 0.01;

export function computePreset3DCameraPose(
  preset: MultiAngle3DPreset,
  solved: SolvedFloorplan,
  ceilingHeightCm: number,
  aspect = 1600 / 1080
): CameraPose3D {
  const cx = solved.bounds.centerX * CM_TO_M;
  const cz = solved.bounds.centerY * CM_TO_M;
  const maxSpan =
    Math.max(solved.bounds.widthCm, solved.bounds.heightCm, 250) * CM_TO_M;
  const ceilingM = Math.max(1.5, ceilingHeightCm * CM_TO_M);
  const aspectScale = aspect < 1.1 ? 1.15 / Math.max(0.65, aspect) : 1.0;

  if (preset === 'top') {
    const fov = 45;
    const halfTanV = Math.tan((fov * 0.5 * Math.PI) / 180);
    const halfTanH = Math.max(0.35, halfTanV * aspect);
    const spanXM = Math.max(2.5, solved.bounds.widthCm * CM_TO_M) + 0.6;
    const spanZM = Math.max(2.5, solved.bounds.heightCm * CM_TO_M) + 0.6;
    const clearanceAboveCeiling = Math.max(
      (spanZM * 0.62) / halfTanV,
      (spanXM * 0.62) / halfTanH,
      3.5
    );
    return {
      position: {
        x: cx,
        y: ceilingM + clearanceAboveCeiling,
        z: cz + 0.08,
      },
      target: { x: cx, y: 0, z: cz },
      fov,
    };
  }

  const elevY = Math.max(5.8, maxSpan * 0.88 * aspectScale);
  const targetY = ceilingM * 0.3;

  switch (preset) {
    case 'ne':
      return {
        position: {
          x: cx + maxSpan * 0.94 * aspectScale,
          y: elevY,
          z: cz - maxSpan * 1.02 * aspectScale,
        },
        target: { x: cx, y: targetY, z: cz },
        fov: 45,
      };
    case 'nw':
      return {
        position: {
          x: cx - maxSpan * 0.96 * aspectScale,
          y: elevY,
          z: cz - maxSpan * 0.98 * aspectScale,
        },
        target: { x: cx, y: targetY, z: cz },
        fov: 45,
      };
    case 'sw':
      return {
        position: {
          x: cx - maxSpan * 0.96 * aspectScale,
          y: elevY,
          z: cz + maxSpan * 1.02 * aspectScale,
        },
        target: { x: cx, y: targetY, z: cz },
        fov: 45,
      };
    case 'se':
    default:
      return {
        position: {
          x: cx + maxSpan * 0.96 * aspectScale,
          y: Math.max(6.2, maxSpan * 0.9 * aspectScale),
          z: cz + maxSpan * 1.06 * aspectScale,
        },
        target: { x: cx, y: targetY, z: cz },
        fov: 45,
      };
  }
}

export function computeSectionClipPlaneData(section: SectionLine): SectionClipPlaneData {
  const basis = getSectionBasis(section);
  const nx = basis.lookDir.x;
  const nz = basis.lookDir.y;
  const len = Math.hypot(nx, nz) || 1;
  const unitNx = nx / len;
  const unitNz = nz / len;
  const px = basis.origin.x * CM_TO_M;
  const pz = basis.origin.y * CM_TO_M;
  return {
    normal: { x: unitNx, y: 0, z: unitNz },
    point: { x: px, y: 0, z: pz },
    constant: -(unitNx * px + unitNz * pz),
  };
}

/**
 * Sutherland-Hodgman polygon clip against the visible half-plane `(p - origin) · lookDir >= 0`.
 */
export function clipPolygonHalfPlane2D(
  polygon: Point2D[],
  origin: Point2D,
  lookDir: Point2D
): Point2D[] {
  if (polygon.length === 0) return [];
  const signedDist = (p: Point2D) =>
    (p.x - origin.x) * lookDir.x + (p.y - origin.y) * lookDir.y;

  const out: Point2D[] = [];
  for (let i = 0; i < polygon.length; i++) {
    const curr = polygon[i];
    const prev = polygon[(i + polygon.length - 1) % polygon.length];
    const dCurr = signedDist(curr);
    const dPrev = signedDist(prev);
    const inCurr = dCurr >= -1e-4;
    const inPrev = dPrev >= -1e-4;

    if (inCurr !== inPrev) {
      const denom = dPrev - dCurr;
      const t = Math.abs(denom) > 1e-8 ? dPrev / denom : 0.5;
      out.push({
        x: prev.x + t * (curr.x - prev.x),
        y: prev.y + t * (curr.y - prev.y),
      });
    }
    if (inCurr) {
      out.push(curr);
    }
  }
  return out;
}

/**
 * Compute an unobstructed 3D cutaway camera pose for a drawn SectionLine.
 * Camera is always placed on the clipped (`-lookDir`) side looking toward the viewed interior.
 */
export function computeSection3DCameraPose(
  section: SectionLine,
  solved: SolvedFloorplan,
  ceilingHeightCm: number,
  aspect = 1600 / 1080
): CameraPose3D {
  const basis = getSectionBasis(section);
  const clipped = clipPolygonHalfPlane2D(
    solved.polygonPoints,
    basis.origin,
    basis.lookDir
  );
  const refPts = clipped.length >= 2 ? clipped : solved.polygonPoints;

  let sMin = Infinity;
  let sMax = -Infinity;
  let dMin = Infinity;
  let dMax = -Infinity;

  for (const pt of refPts) {
    const dx = pt.x - basis.origin.x;
    const dy = pt.y - basis.origin.y;
    const s = (dx * basis.rightAxis.x + dy * basis.rightAxis.y) * CM_TO_M;
    const d = (dx * basis.lookDir.x + dy * basis.lookDir.y) * CM_TO_M;
    if (s < sMin) sMin = s;
    if (s > sMax) sMax = s;
    if (d < dMin) dMin = d;
    if (d > dMax) dMax = d;
  }

  if (!Number.isFinite(sMin) || !Number.isFinite(dMin)) {
    sMin = -2;
    sMax = 2;
    dMin = 0;
    dMax = 4;
  }

  const sMid = (sMin + sMax) * 0.5;
  const sSpan = Math.max(1.8, sMax - sMin);
  const dMinM = Math.max(0, dMin);
  const dMaxM = Math.max(dMinM + 1.2, dMax);
  const dSpan = Math.max(1.2, dMaxM - dMinM);
  const ceilingM = Math.max(1.5, ceilingHeightCm * CM_TO_M);

  const targetD = dMinM + dSpan * 0.45;
  const targetX =
    basis.origin.x * CM_TO_M +
    basis.rightAxis.x * sMid +
    basis.lookDir.x * targetD;
  const targetZ =
    basis.origin.y * CM_TO_M +
    basis.rightAxis.y * sMid +
    basis.lookDir.y * targetD;
  const targetY = ceilingM * 0.42;

  const fov = 42;
  const halfTanV = Math.tan((fov * 0.5 * Math.PI) / 180);
  const halfTanH = Math.max(0.35, halfTanV * aspect);

  const distForWidth = (sSpan * 0.68) / halfTanH;
  const distForHeight = (ceilingM * 0.92) / halfTanV;
  const dist = Math.max(distForWidth, distForHeight, dSpan * 1.15, 3.4);

  // Lateral 3/4 offset gives clear depth on sliced side walls while staying safely behind the cut plane
  const lateralShift = sSpan * 0.14;
  const camX = targetX - basis.lookDir.x * dist + basis.rightAxis.x * lateralShift;
  const camZ = targetZ - basis.lookDir.y * dist + basis.rightAxis.y * lateralShift;
  const camY = Math.max(ceilingM * 1.14, ceilingM * 0.52 + dist * 0.34);

  return {
    position: { x: camX, y: camY, z: camZ },
    target: { x: targetX, y: targetY, z: targetZ },
    fov,
  };
}

export function buildPdfSheetPlan(sectionLines: SectionLine[] = []): PdfSheetPlanItem[] {
  const plan: PdfSheetPlanItem[] = [
    { kind: '2d', pageNumber: 1, title: '2D 等比例空間平面圖' },
    { kind: '3d-hero', pageNumber: 2, title: '3D 立體空間主透視圖' },
    { kind: '3d-multi', pageNumber: 3, title: '3D 多角度空間視角總覽' },
  ];

  let nextPage = 4;
  for (const sec of sectionLines) {
    plan.push({
      kind: 'elevation',
      pageNumber: nextPage++,
      title: `空間剖面立面圖 (${sec.label})`,
      sectionId: sec.id,
      sectionLabel: sec.label,
    });
    plan.push({
      kind: '3d-section',
      pageNumber: nextPage++,
      title: `3D 空間剖面透視圖 (${sec.label})`,
      sectionId: sec.id,
      sectionLabel: sec.label,
    });
  }

  return plan;
}
