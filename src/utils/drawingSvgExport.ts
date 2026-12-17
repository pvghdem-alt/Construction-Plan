import type {
  FloorplanProject,
  Point2D,
  SectionLine,
  SolvedElementPlacement,
  SolvedElevation,
  SolvedFloorplan,
} from '../types/floorplan';
import {
  buildElevationRenderItems,
  computeElementWallClearances,
  computeSectionElevation,
  darkenHexColor,
  DEFAULT_FLOOR_2D_COLOR,
  DEFAULT_INTERIOR_WALL_CORE_2D_COLOR,
  DEFAULT_WALL_CORE_2D_COLOR,
  formatDimension,
  getContrastTextColor,
  getSectionBasis,
  parseDoorSwing,
  sanitizeHexColor,
} from './floorplanGeometry';
import {
  computeKitchenModularLayout,
  isCabinetElementKind,
  resolveCabinetSpecForElement,
} from './cabinetDesigner';
import {
  projectCustomComponentElevation2D,
  projectCustomComponentTopDown2D,
  sanitizeCustomComponentSpec,
} from './customComponentDesigner';
import { computeWindowSplitHeightsCm, getWindowStyleLabel, sanitizeWindowSpec } from './windowSpec';

function escXml(str: string): string {
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

/**
 * Generate a standalone architectural SVG string for the 2D floorplan
 * (including walls, interior partitions, doors, windows, furniture, optional 4-side wall clearances, and section lines).
 */
export function buildFloorplan2DSvgString(
  project: FloorplanProject,
  solved: SolvedFloorplan,
  placements: SolvedElementPlacement[]
): string {
  const { minX, minY, widthCm, heightCm, centerX, centerY } = solved.bounds;
  const maxDim = Math.max(widthCm, heightCm, 200);
  const margin = Math.max(115, maxDim * 0.25);
  const vbX = minX - margin;
  const vbY = minY - margin;
  const vbW = widthCm + margin * 2;
  const vbH = heightCm + margin * 2;
  const s = maxDim / 750;
  const wallStroke = Math.max(6, project.wallThicknessCm);

  const parts: string[] = [];
  parts.push(
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${vbX} ${vbY} ${vbW} ${vbH}" width="1800" height="1280" style="font-family:'Noto Sans TC','PingFang TC','Microsoft JhengHei',sans-serif;">`
  );
  parts.push(`<rect x="${vbX}" y="${vbY}" width="${vbW}" height="${vbH}" fill="#ffffff" />`);

  const floorFill2D = sanitizeHexColor(project.floorColor) || DEFAULT_FLOOR_2D_COLOR;
  const customWallHex = sanitizeHexColor(project.wallColor);
  const outerWallCore = customWallHex || DEFAULT_WALL_CORE_2D_COLOR;
  const interiorWallCore = customWallHex || DEFAULT_INTERIOR_WALL_CORE_2D_COLOR;

  // Room fill
  if (solved.polygonPoints.length >= 3) {
    const pts = solved.polygonPoints.map((p) => `${p.x},${p.y}`).join(' ');
    parts.push(`<polygon points="${pts}" fill="${floorFill2D}" stroke="none" />`);
  }

  // Outer walls
  for (const se of solved.solvedEdges) {
    if (se.hasWall) {
      parts.push(
        `<line x1="${se.start.x}" y1="${se.start.y}" x2="${se.end.x}" y2="${se.end.y}" stroke="#1e293b" stroke-width="${wallStroke}" stroke-linecap="square" />`
      );
      parts.push(
        `<line x1="${se.start.x}" y1="${se.start.y}" x2="${se.end.x}" y2="${se.end.y}" stroke="${outerWallCore}" stroke-width="${Math.max(2, wallStroke - 4)}" stroke-linecap="square" />`
      );
    } else {
      parts.push(
        `<line x1="${se.start.x}" y1="${se.start.y}" x2="${se.end.x}" y2="${se.end.y}" stroke="#94a3b8" stroke-width="${2 * s}" stroke-dasharray="${8 * s} ${6 * s}" />`
      );
    }
  }

  // Interior walls
  const innerStroke = Math.max(5, wallStroke * 0.85);
  for (const iw of solved.solvedInteriorWalls) {
    if (iw.hasWall) {
      parts.push(
        `<line x1="${iw.start.x}" y1="${iw.start.y}" x2="${iw.end.x}" y2="${iw.end.y}" stroke="#334155" stroke-width="${innerStroke}" stroke-linecap="square" />`
      );
      parts.push(
        `<line x1="${iw.start.x}" y1="${iw.start.y}" x2="${iw.end.x}" y2="${iw.end.y}" stroke="${interiorWallCore}" stroke-width="${Math.max(2, innerStroke - 4)}" stroke-linecap="square" />`
      );
    } else {
      parts.push(
        `<line x1="${iw.start.x}" y1="${iw.start.y}" x2="${iw.end.x}" y2="${iw.end.y}" stroke="#94a3b8" stroke-width="${2 * s}" stroke-dasharray="${6 * s} ${4 * s}" />`
      );
    }
  }

  // Elements
  for (const pl of placements) {
    const { element, startPoint, endPoint, center, boxCenter, tangent, facingNormal } = pl;
    const rectPts = (cx: number, cy: number, halfW: number, halfD: number) =>
      [
        { x: cx - tangent.x * halfW - facingNormal.x * halfD, y: cy - tangent.y * halfW - facingNormal.y * halfD },
        { x: cx + tangent.x * halfW - facingNormal.x * halfD, y: cy + tangent.y * halfW - facingNormal.y * halfD },
        { x: cx + tangent.x * halfW + facingNormal.x * halfD, y: cy + tangent.y * halfW + facingNormal.y * halfD },
        { x: cx - tangent.x * halfW + facingNormal.x * halfD, y: cy - tangent.y * halfW + facingNormal.y * halfD },
      ]
        .map((p) => `${p.x},${p.y}`)
        .join(' ');

    if (element.kind === 'bed_curtain') {
      const halfW = pl.clampedWidthCm * 0.5;
      const halfD = element.depthCm * 0.5;
      const p1 = {
        x: boxCenter.x - tangent.x * halfW - facingNormal.x * halfD,
        y: boxCenter.y - tangent.y * halfW - facingNormal.y * halfD,
      };
      const corner = {
        x: boxCenter.x - tangent.x * halfW + facingNormal.x * halfD,
        y: boxCenter.y - tangent.y * halfW + facingNormal.y * halfD,
      };
      const p2 = {
        x: boxCenter.x + tangent.x * halfW + facingNormal.x * halfD,
        y: boxCenter.y + tangent.y * halfW + facingNormal.y * halfD,
      };
      const curtainStroke = sanitizeHexColor(element.color) || '#059669';
      parts.push(
        `<polyline points="${p1.x},${p1.y} ${corner.x},${corner.y} ${p2.x},${p2.y}" fill="none" stroke="${curtainStroke}" stroke-width="${3.2 * s}" stroke-dasharray="${7 * s} ${4 * s}" stroke-linecap="round" stroke-linejoin="round" />`
      );
      parts.push(
        `<text x="${corner.x + tangent.x * 24 * s - facingNormal.x * 12 * s}" y="${corner.y + tangent.y * 24 * s - facingNormal.y * 12 * s}" text-anchor="middle" dominant-baseline="central" fill="${darkenHexColor(curtainStroke, 0.72)}" font-size="${8.5 * s}" font-weight="600">${escXml(element.name)}</text>`
      );
    } else if (element.kind === 'round_table') {
      const rx = pl.clampedWidthCm * 0.5;
      const ry = element.depthCm * 0.5;
      const customFill = sanitizeHexColor(element.color);
      const fillHex = customFill || '#fef3c7';
      const strokeHex = customFill ? darkenHexColor(customFill, 0.58) : '#92400e';
      const textHex = customFill ? getContrastTextColor(customFill) : '#0f172a';
      const deg = (Math.atan2(tangent.y, tangent.x) * 180) / Math.PI;
      parts.push(
        `<g transform="translate(${boxCenter.x},${boxCenter.y}) rotate(${deg})"><ellipse cx="0" cy="0" rx="${rx}" ry="${ry}" fill="${fillHex}" stroke="${strokeHex}" stroke-width="${1.8 * s}" /></g>`
      );
      parts.push(
        `<text x="${boxCenter.x}" y="${boxCenter.y}" text-anchor="middle" dominant-baseline="central" fill="${textHex}" font-size="${9 * s}" font-weight="600">${escXml(element.name)}</text>`
      );
    } else if (
      element.kind === 'cabinet' ||
      element.kind === 'wall_cabinet' ||
      element.kind === 'kitchen_counter' ||
      element.kind === 'table' ||
      element.kind === 'chair' ||
      element.kind === 'sofa' ||
      element.kind === 'bedside_table' ||
      element.kind === 'bed' ||
      element.kind === 'toilet' ||
      element.kind === 'accessible_toilet' ||
      element.kind === 'urinal' ||
      element.kind === 'shower' ||
      element.kind === 'sink' ||
      element.kind === 'accessible_sink' ||
      element.kind === 'bathroom_mirror' ||
      element.kind === 'grab_bar_vertical' ||
      element.kind === 'grab_bar_l' ||
      element.kind === 'grab_bar_horizontal' ||
      element.kind === 'panel_light' ||
      element.kind === 'track_light' ||
      element.kind === 'recessed_light' ||
      element.kind === 'wall_sconce' ||
      element.kind === 'custom_component'
    ) {
      const halfW = pl.clampedWidthCm * 0.5;
      const halfD = element.depthCm * 0.5;
      const fillMap: Record<string, string> = {
        cabinet: '#fef3c7',
        wall_cabinet: '#ffedd5',
        kitchen_counter: '#ffedd5',
        table: '#fef9c3',
        chair: '#f1f5f9',
        sofa: '#ede9fe',
        bedside_table: '#fef3c7',
        bed: '#ffffff',
        toilet: '#f0f9ff',
        accessible_toilet: '#f0f9ff',
        urinal: '#f0f9ff',
        shower: '#eef2ff',
        sink: '#ecfeff',
        accessible_sink: '#ecfeff',
        bathroom_mirror: '#e0f2fe',
        grab_bar_vertical: '#e2e8f0',
        grab_bar_l: '#e2e8f0',
        grab_bar_horizontal: '#e2e8f0',
        panel_light: element.lightOn !== false ? '#fef9c3' : '#f1f5f9',
        track_light: element.lightOn !== false ? '#fef3c7' : '#e2e8f0',
        recessed_light: element.lightOn !== false ? '#fef08a' : '#f1f5f9',
        wall_sconce: element.lightOn !== false ? '#ffedd5' : '#f1f5f9',
        custom_component: '#eef2ff',
      };
      const strokeMap: Record<string, string> = {
        cabinet: '#b45309',
        wall_cabinet: '#c2410c',
        kitchen_counter: '#9a3412',
        table: '#a16207',
        chair: '#475569',
        sofa: '#6d28d9',
        bedside_table: '#b45309',
        bed: '#0f766e',
        toilet: '#0284c7',
        accessible_toilet: '#0369a1',
        urinal: '#0369a1',
        shower: '#4f46e5',
        sink: '#0891b2',
        accessible_sink: '#0e7490',
        bathroom_mirror: '#0284c7',
        grab_bar_vertical: '#475569',
        grab_bar_l: '#475569',
        grab_bar_horizontal: '#475569',
        panel_light: element.lightOn !== false ? '#d97706' : '#64748b',
        track_light: element.lightOn !== false ? '#b45309' : '#475569',
        recessed_light: element.lightOn !== false ? '#ca8a04' : '#64748b',
        wall_sconce: element.lightOn !== false ? '#ea580c' : '#64748b',
        custom_component: '#4338ca',
      };
      const customFill = sanitizeHexColor(element.color);
      const fillHex = customFill || fillMap[element.kind];
      const strokeHex = customFill ? darkenHexColor(customFill, 0.58) : strokeMap[element.kind];
      const textHex = customFill ? getContrastTextColor(customFill) : '#0f172a';
      const dashAttr = element.kind === 'wall_cabinet' ? ` stroke-dasharray="${5 * s} ${3 * s}"` : '';
      const fillOpacityAttr =
        element.kind === 'wall_cabinet'
          ? ' fill-opacity="0.55"'
          : element.kind === 'custom_component'
            ? ' fill-opacity="0.3"'
            : '';
      parts.push(
        `<polygon points="${rectPts(boxCenter.x, boxCenter.y, halfW, halfD)}" fill="${fillHex}"${fillOpacityAttr} stroke="${strokeHex}" stroke-width="${1.8 * s}"${dashAttr} />`
      );
      if (element.kind === 'custom_component') {
        const compSpec = sanitizeCustomComponentSpec(
          element.customComponentSpec,
          { widthCm: pl.clampedWidthCm, depthCm: element.depthCm, heightCm: element.heightCm },
          customFill
        );
        const topParts = projectCustomComponentTopDown2D(compSpec, pl.clampedWidthCm, element.depthCm);
        const innerParts: string[] = [];
        for (const tp of topParts) {
          const pFill = customFill || tp.color;
          const pStroke = customFill ? strokeHex : darkenHexColor(pFill, 0.58);
          const rot = tp.rotDeg ? ` transform="rotate(${tp.rotDeg} ${tp.cx} ${tp.cy})"` : '';
          if (tp.kind === 'circle') {
            innerParts.push(
              `<ellipse cx="${tp.cx}" cy="${tp.cy}" rx="${tp.w * 0.5}" ry="${tp.d * 0.5}"${rot} fill="${pFill}" fill-opacity="${tp.opacity}" stroke="${pStroke}" stroke-width="${1 * s}" />`
            );
          } else {
            innerParts.push(
              `<rect x="${tp.cx - tp.w * 0.5}" y="${tp.cy - tp.d * 0.5}" width="${tp.w}" height="${tp.d}"${rot} fill="${pFill}" fill-opacity="${tp.opacity}" stroke="${pStroke}" stroke-width="${1 * s}" />`
            );
          }
        }
        parts.push(
          `<g transform="matrix(${tangent.x} ${tangent.y} ${facingNormal.x} ${facingNormal.y} ${boxCenter.x} ${boxCenter.y})">${innerParts.join('')}</g>`
        );
      }
      if (element.kind === 'sofa') {
        const backDepth = Math.min(element.depthCm * 0.28, halfD * 0.8);
        parts.push(
          `<polygon points="${rectPts(
            boxCenter.x - facingNormal.x * (halfD - backDepth * 0.5),
            boxCenter.y - facingNormal.y * (halfD - backDepth * 0.5),
            halfW,
            backDepth * 0.5
          )}" fill="${darkenHexColor(fillHex, 0.86)}" stroke="${strokeHex}" stroke-width="${1.1 * s}" />`
        );
      }
      if (element.kind === 'accessible_toilet' || element.kind === 'accessible_sink') {
        const railOffset = Math.max(8, halfW - 3);
        for (const sx of [-1, 1]) {
          parts.push(
            `<line x1="${boxCenter.x + tangent.x * sx * railOffset - facingNormal.x * (halfD - 2)}" y1="${boxCenter.y + tangent.y * sx * railOffset - facingNormal.y * (halfD - 2)}" x2="${boxCenter.x + tangent.x * sx * railOffset + facingNormal.x * (halfD - 2)}" y2="${boxCenter.y + tangent.y * sx * railOffset + facingNormal.y * (halfD - 2)}" stroke="#475569" stroke-width="${3 * s}" stroke-linecap="round" />`
          );
        }
      }
      if (isCabinetElementKind(element.kind)) {
        const cabSpec = resolveCabinetSpecForElement(element);
        const modPlan = computeKitchenModularLayout({
          widthCm: pl.clampedWidthCm,
          depthCm: element.depthCm,
          heightCm: element.heightCm,
          baseKind: element.kind,
          spec: cabSpec,
          includeCooktopIfKitchenDefault: element.kind === 'kitchen_counter' && !element.cabinetSpec,
        });
        for (const bay of modPlan.bays) {
          if (bay.moduleKind !== 'knee-space') continue;
          const bw = bay.widthM * 100;
          parts.push(
            `<polygon points="${rectPts(
              boxCenter.x + tangent.x * (bay.centerXM * 100),
              boxCenter.y + tangent.y * (bay.centerXM * 100),
              Math.max(4, bw * 0.5 - 2),
              Math.max(4, halfD - 3)
            )}" fill="#ffffff" fill-opacity="0.45" stroke="#0284c7" stroke-width="${1.1 * s}" stroke-dasharray="${4 * s} ${2.5 * s}" />`
          );
        }
        if (cabSpec.hasSink && modPlan.sinkPosition !== 'none') {
          const sinkW = Math.min(modPlan.sinkWidthM * 100, 52);
          const sinkD = Math.min(element.depthCm * 0.56, 34);
          const shiftX = modPlan.sinkXM * 100;
          parts.push(
            `<polygon points="${rectPts(
              boxCenter.x + tangent.x * shiftX,
              boxCenter.y + tangent.y * shiftX,
              sinkW * 0.5,
              sinkD * 0.5
            )}" fill="#e2e8f0" stroke="#475569" stroke-width="${1.1 * s}" />`
          );
        }
        if (cabSpec.hasUpperCabinets) {
          const uDepthHalf = Math.min(element.depthCm, cabSpec.upperDepthCm ?? 35) * 0.5;
          const uCenterOffset = -(halfD - uDepthHalf);
          parts.push(
            `<polygon points="${rectPts(
              boxCenter.x + facingNormal.x * uCenterOffset,
              boxCenter.y + facingNormal.y * uCenterOffset,
              halfW,
              uDepthHalf
            )}" fill="#ffedd5" fill-opacity="0.22" stroke="#c2410c" stroke-width="${1.2 * s}" stroke-dasharray="${5 * s} ${3 * s}" />`
          );
        }
        if (cabSpec.doorMode === 'double' && !cabSpec.kitchenModules?.length) {
          parts.push(
            `<line x1="${boxCenter.x + facingNormal.x * (halfD - 4 * s)}" y1="${boxCenter.y + facingNormal.y * (halfD - 4 * s)}" x2="${boxCenter.x + facingNormal.x * (halfD + 3 * s)}" y2="${boxCenter.y + facingNormal.y * (halfD + 3 * s)}" stroke="${strokeHex}" stroke-width="${1.3 * s}" />`
          );
        }
      }
      parts.push(
        `<text x="${boxCenter.x}" y="${boxCenter.y}" text-anchor="middle" dominant-baseline="central" fill="${textHex}" font-size="${9 * s}" font-weight="600">${escXml(element.name)}</text>`
      );
    } else if (element.kind === 'window' && pl.edge) {
      const offsetSide = wallStroke * 0.3;
      const customWin = sanitizeHexColor(element.color);
      const winFrameStroke = customWin ? darkenHexColor(customWin, 0.72) : '#0284c7';
      const winGlassStroke = customWin ?? '#38bdf8';
      const winTextFill = customWin ? darkenHexColor(customWin, 0.56) : '#0369a1';
      const winSpec = sanitizeWindowSpec(element.windowSpec, element.heightCm);
      const winStyleLabel = getWindowStyleLabel(winSpec, {
        short: true,
        totalHeightCm: element.heightCm,
      });
      const sashShift = wallStroke * 0.12;
      const lapHalf = Math.min(4 * s, pl.clampedWidthCm * 0.05);
      const midPt: Point2D = {
        x: (startPoint.x + endPoint.x) * 0.5,
        y: (startPoint.y + endPoint.y) * 0.5,
      };
      const leftEnd: Point2D = {
        x: midPt.x + pl.edge.tangent.x * lapHalf,
        y: midPt.y + pl.edge.tangent.y * lapHalf,
      };
      const rightStart: Point2D = {
        x: midPt.x - pl.edge.tangent.x * lapHalf,
        y: midPt.y - pl.edge.tangent.y * lapHalf,
      };
      const awningProjDist = Math.min(26 * s, Math.max(11 * s, pl.clampedWidthCm * 0.15));
      const awningTip: Point2D = {
        x: center.x + pl.edge.outwardNormal.x * awningProjDist,
        y: center.y + pl.edge.outwardNormal.y * awningProjDist,
      };

      parts.push(
        `<line x1="${startPoint.x}" y1="${startPoint.y}" x2="${endPoint.x}" y2="${endPoint.y}" stroke="#ffffff" stroke-width="${wallStroke + 2}" />`
      );
      parts.push(
        `<line x1="${startPoint.x + pl.edge.outwardNormal.x * offsetSide}" y1="${startPoint.y + pl.edge.outwardNormal.y * offsetSide}" x2="${endPoint.x + pl.edge.outwardNormal.x * offsetSide}" y2="${endPoint.y + pl.edge.outwardNormal.y * offsetSide}" stroke="${winFrameStroke}" stroke-width="${2 * s}" />`
      );
      parts.push(
        `<line x1="${startPoint.x - pl.edge.outwardNormal.x * offsetSide}" y1="${startPoint.y - pl.edge.outwardNormal.y * offsetSide}" x2="${endPoint.x - pl.edge.outwardNormal.x * offsetSide}" y2="${endPoint.y - pl.edge.outwardNormal.y * offsetSide}" stroke="${winFrameStroke}" stroke-width="${2 * s}" />`
      );
      if (winSpec.style === 'sliding' || winSpec.style === 'split_fixed_top_sliding') {
        parts.push(
          `<line x1="${startPoint.x + pl.edge.outwardNormal.x * sashShift}" y1="${startPoint.y + pl.edge.outwardNormal.y * sashShift}" x2="${leftEnd.x + pl.edge.outwardNormal.x * sashShift}" y2="${leftEnd.y + pl.edge.outwardNormal.y * sashShift}" stroke="${winGlassStroke}" stroke-width="${2.6 * s}" />`
        );
        parts.push(
          `<line x1="${rightStart.x - pl.edge.outwardNormal.x * sashShift}" y1="${rightStart.y - pl.edge.outwardNormal.y * sashShift}" x2="${endPoint.x - pl.edge.outwardNormal.x * sashShift}" y2="${endPoint.y - pl.edge.outwardNormal.y * sashShift}" stroke="${winFrameStroke}" stroke-width="${2.4 * s}" />`
        );
        if (winSpec.style === 'split_fixed_top_sliding') {
          parts.push(
            `<line x1="${startPoint.x}" y1="${startPoint.y}" x2="${endPoint.x}" y2="${endPoint.y}" stroke="${winFrameStroke}" stroke-width="${1.1 * s}" stroke-dasharray="${3 * s} ${2 * s}" />`
          );
        }
      } else {
        parts.push(
          `<line x1="${startPoint.x}" y1="${startPoint.y}" x2="${endPoint.x}" y2="${endPoint.y}" stroke="${winGlassStroke}" stroke-width="${3.2 * s}" />`
        );
        if (winSpec.style === 'awning') {
          parts.push(
            `<polyline points="${startPoint.x},${startPoint.y} ${awningTip.x},${awningTip.y} ${endPoint.x},${endPoint.y}" fill="none" stroke="${winFrameStroke}" stroke-width="${1.4 * s}" stroke-dasharray="${4 * s} ${3 * s}" />`
          );
        }
      }
      parts.push(
        `<text x="${center.x + pl.edge.inwardNormal.x * 18 * s}" y="${center.y + pl.edge.inwardNormal.y * 18 * s}" text-anchor="middle" dominant-baseline="central" fill="${winTextFill}" font-size="${9 * s}" font-weight="600">${escXml(element.name)} · ${escXml(winStyleLabel)} (${formatDimension(pl.clampedWidthCm, project.unit, false)})</text>`
      );
    } else if (element.kind === 'door' && pl.edge) {
      const { mode: doorMode, side: doorSide, dir: doorDir } = parseDoorSwing(
        element.swingDirection
      );
      const swingNormal = doorSide === 'outward' ? pl.outwardNormal : pl.inwardNormal;
      const customDoor = sanitizeHexColor(element.color);
      const doorLeafStroke = customDoor ? darkenHexColor(customDoor, 0.78) : '#0f172a';
      const doorAccentStroke = customDoor ? darkenHexColor(customDoor, 0.65) : '#2563eb';
      const doorTextFill = customDoor ? darkenHexColor(customDoor, 0.56) : '#1e40af';

      parts.push(
        `<line x1="${startPoint.x}" y1="${startPoint.y}" x2="${endPoint.x}" y2="${endPoint.y}" stroke="#f8fafc" stroke-width="${wallStroke + 2}" />`
      );

      if (doorMode === 'sliding') {
        const slideDirVec: Point2D =
          doorDir === 'right' ? tangent : { x: -tangent.x, y: -tangent.y };
        const trackOff = wallStroke * 0.65 + 4 * s;
        const railStartAnchor = doorDir === 'right' ? startPoint : endPoint;
        const railOpenEnd = doorDir === 'right' ? endPoint : startPoint;
        const railStart: Point2D = {
          x: railStartAnchor.x + swingNormal.x * trackOff,
          y: railStartAnchor.y + swingNormal.y * trackOff,
        };
        const railEnd: Point2D = {
          x: railOpenEnd.x + slideDirVec.x * (pl.clampedWidthCm * 0.72) + swingNormal.x * trackOff,
          y: railOpenEnd.y + slideDirVec.y * (pl.clampedWidthCm * 0.72) + swingNormal.y * trackOff,
        };
        const shiftDist = pl.clampedWidthCm * 0.55;
        const leafStart: Point2D = {
          x: startPoint.x + slideDirVec.x * shiftDist + swingNormal.x * trackOff,
          y: startPoint.y + slideDirVec.y * shiftDist + swingNormal.y * trackOff,
        };
        const leafEnd: Point2D = {
          x: endPoint.x + slideDirVec.x * shiftDist + swingNormal.x * trackOff,
          y: endPoint.y + slideDirVec.y * shiftDist + swingNormal.y * trackOff,
        };
        const arrowOff = trackOff + 10 * s;
        const arrA: Point2D = {
          x: center.x - slideDirVec.x * (pl.clampedWidthCm * 0.25) + swingNormal.x * arrowOff,
          y: center.y - slideDirVec.y * (pl.clampedWidthCm * 0.25) + swingNormal.y * arrowOff,
        };
        const arrB: Point2D = {
          x: center.x + slideDirVec.x * (pl.clampedWidthCm * 0.25) + swingNormal.x * arrowOff,
          y: center.y + slideDirVec.y * (pl.clampedWidthCm * 0.25) + swingNormal.y * arrowOff,
        };
        const headL: Point2D = {
          x: arrB.x - slideDirVec.x * 7 * s + swingNormal.x * 4 * s,
          y: arrB.y - slideDirVec.y * 7 * s + swingNormal.y * 4 * s,
        };
        const headR: Point2D = {
          x: arrB.x - slideDirVec.x * 7 * s - swingNormal.x * 4 * s,
          y: arrB.y - slideDirVec.y * 7 * s - swingNormal.y * 4 * s,
        };

        parts.push(
          `<line x1="${railStart.x}" y1="${railStart.y}" x2="${railEnd.x}" y2="${railEnd.y}" stroke="#64748b" stroke-width="${1.5 * s}" stroke-dasharray="${4 * s} ${3 * s}" />`
        );
        parts.push(
          `<line x1="${leafStart.x}" y1="${leafStart.y}" x2="${leafEnd.x}" y2="${leafEnd.y}" stroke="${doorLeafStroke}" stroke-width="${4.2 * s}" stroke-linecap="square" />`
        );
        parts.push(
          `<line x1="${arrA.x}" y1="${arrA.y}" x2="${arrB.x}" y2="${arrB.y}" stroke="${doorAccentStroke}" stroke-width="${1.5 * s}" />`
        );
        parts.push(
          `<polygon points="${arrB.x},${arrB.y} ${headL.x},${headL.y} ${headR.x},${headR.y}" fill="${doorAccentStroke}" />`
        );
        parts.push(
          `<text x="${center.x + swingNormal.x * (arrowOff + 13 * s)}" y="${center.y + swingNormal.y * (arrowOff + 13 * s)}" text-anchor="middle" dominant-baseline="central" fill="${doorTextFill}" font-size="${9.5 * s}" font-weight="600">${escXml(element.name)} (${doorSide === 'inward' ? '內橫拉' : '外橫拉'})</text>`
        );
      } else if (doorMode === 'double') {
        const halfDoorW = pl.clampedWidthCm * 0.5;
        const leftTip: Point2D = {
          x: startPoint.x + swingNormal.x * halfDoorW,
          y: startPoint.y + swingNormal.y * halfDoorW,
        };
        const rightTip: Point2D = {
          x: endPoint.x + swingNormal.x * halfDoorW,
          y: endPoint.y + swingNormal.y * halfDoorW,
        };
        const crossL =
          (center.x - startPoint.x) * (leftTip.y - startPoint.y) -
          (center.y - startPoint.y) * (leftTip.x - startPoint.x);
        const sweepL = crossL >= 0 ? 1 : 0;
        const crossR =
          (center.x - endPoint.x) * (rightTip.y - endPoint.y) -
          (center.y - endPoint.y) * (rightTip.x - endPoint.x);
        const sweepR = crossR >= 0 ? 1 : 0;

        parts.push(
          `<path d="M ${center.x} ${center.y} A ${halfDoorW} ${halfDoorW} 0 0 ${sweepL} ${leftTip.x} ${leftTip.y} L ${startPoint.x} ${startPoint.y} Z" fill="rgba(37,99,235,0.06)" stroke="none" />`
        );
        parts.push(
          `<path d="M ${center.x} ${center.y} A ${halfDoorW} ${halfDoorW} 0 0 ${sweepR} ${rightTip.x} ${rightTip.y} L ${endPoint.x} ${endPoint.y} Z" fill="rgba(37,99,235,0.06)" stroke="none" />`
        );
        parts.push(
          `<line x1="${startPoint.x}" y1="${startPoint.y}" x2="${leftTip.x}" y2="${leftTip.y}" stroke="${doorLeafStroke}" stroke-width="${3.2 * s}" stroke-linecap="round" />`
        );
        parts.push(
          `<line x1="${endPoint.x}" y1="${endPoint.y}" x2="${rightTip.x}" y2="${rightTip.y}" stroke="${doorLeafStroke}" stroke-width="${3.2 * s}" stroke-linecap="round" />`
        );
        parts.push(
          `<path d="M ${center.x} ${center.y} A ${halfDoorW} ${halfDoorW} 0 0 ${sweepL} ${leftTip.x} ${leftTip.y}" fill="none" stroke="${doorAccentStroke}" stroke-width="${1.4 * s}" stroke-dasharray="${5 * s} ${4 * s}" />`
        );
        parts.push(
          `<path d="M ${center.x} ${center.y} A ${halfDoorW} ${halfDoorW} 0 0 ${sweepR} ${rightTip.x} ${rightTip.y}" fill="none" stroke="${doorAccentStroke}" stroke-width="${1.4 * s}" stroke-dasharray="${5 * s} ${4 * s}" />`
        );
        parts.push(
          `<text x="${center.x + swingNormal.x * Math.min(44 * s, halfDoorW * 0.65)}" y="${center.y + swingNormal.y * Math.min(44 * s, halfDoorW * 0.65)}" text-anchor="middle" dominant-baseline="central" fill="${doorTextFill}" font-size="${9.5 * s}" font-weight="600">${escXml(element.name)}</text>`
        );
      } else {
        const isHingeEnd = doorDir === 'right';
        const hinge = isHingeEnd ? endPoint : startPoint;
        const latch = isHingeEnd ? startPoint : endPoint;
        const leafTip: Point2D = {
          x: hinge.x + swingNormal.x * pl.clampedWidthCm,
          y: hinge.y + swingNormal.y * pl.clampedWidthCm,
        };
        const cross =
          (latch.x - hinge.x) * (leafTip.y - hinge.y) -
          (latch.y - hinge.y) * (leafTip.x - hinge.x);
        const sweepFlag = cross >= 0 ? 1 : 0;

        parts.push(
          `<line x1="${hinge.x}" y1="${hinge.y}" x2="${leafTip.x}" y2="${leafTip.y}" stroke="${doorLeafStroke}" stroke-width="${3.2 * s}" stroke-linecap="round" />`
        );
        parts.push(
          `<path d="M ${latch.x} ${latch.y} A ${pl.clampedWidthCm} ${pl.clampedWidthCm} 0 0 ${sweepFlag} ${leafTip.x} ${leafTip.y}" fill="rgba(37,99,235,0.06)" stroke="${doorAccentStroke}" stroke-width="${1.4 * s}" stroke-dasharray="${5 * s} ${4 * s}" />`
        );
        parts.push(
          `<text x="${center.x + swingNormal.x * Math.min(44 * s, pl.clampedWidthCm * 0.45)}" y="${center.y + swingNormal.y * Math.min(44 * s, pl.clampedWidthCm * 0.45)}" text-anchor="middle" dominant-baseline="central" fill="${doorTextFill}" font-size="${9.5 * s}" font-weight="600">${escXml(element.name)}</text>`
        );
      }
    }

    // 4-side neighbor clearance rays + crosshair if enabled on element
    if (element.showWallDistances) {
      const clearances = computeElementWallClearances(
        pl,
        solved,
        project.wallThicknessCm,
        placements
      );
      const leftRay = clearances.rays.find((r) => r.side === 'left');
      const rightRay = clearances.rays.find((r) => r.side === 'right');
      const backRay = clearances.rays.find((r) => r.side === 'back');
      const frontRay = clearances.rays.find((r) => r.side === 'front');
      if (leftRay && rightRay) {
        parts.push(
          `<line x1="${leftRay.start.x}" y1="${leftRay.start.y}" x2="${rightRay.start.x}" y2="${rightRay.start.y}" stroke="#0f766e" stroke-opacity="0.55" stroke-width="${1.1 * s}" stroke-dasharray="${3 * s} ${2.5 * s}" />`
        );
      }
      if (backRay && frontRay) {
        parts.push(
          `<line x1="${backRay.start.x}" y1="${backRay.start.y}" x2="${frontRay.start.x}" y2="${frontRay.start.y}" stroke="#0f766e" stroke-opacity="0.55" stroke-width="${1.1 * s}" stroke-dasharray="${3 * s} ${2.5 * s}" />`
        );
      }
      for (const ray of clearances.rays) {
        if (ray.distanceCm < 1) continue;
        parts.push(
          `<line x1="${ray.start.x}" y1="${ray.start.y}" x2="${ray.end.x}" y2="${ray.end.y}" stroke="#0d9488" stroke-width="${1.5 * s}" stroke-dasharray="${5 * s} ${3 * s}" />`
        );
        const mx = (ray.start.x + ray.end.x) * 0.5;
        const my = (ray.start.y + ray.end.y) * 0.5;
        const distTxt = formatDimension(ray.distanceCm, project.unit);
        const boxW = Math.max(46, distTxt.length * 6.8 + 10) * s;
        parts.push(
          `<rect x="${mx - boxW * 0.5}" y="${my - 7.5 * s}" width="${boxW}" height="${15 * s}" rx="${3 * s}" fill="#f0fdfa" stroke="#0d9488" stroke-width="${1 * s}" />`
        );
        parts.push(
          `<text x="${mx}" y="${my}" text-anchor="middle" dominant-baseline="central" fill="#0f766e" font-size="${9 * s}" font-weight="700">${escXml(distTxt)}</text>`
        );
      }
    }
  }

  // Wall length dimension labels
  for (const se of [...solved.solvedEdges, ...solved.solvedInteriorWalls]) {
    const offset = se.isInterior ? 22 * s : 36 * s;
    const dimOff = offset - 9 * s;
    const ds = { x: se.start.x + se.outwardNormal.x * dimOff, y: se.start.y + se.outwardNormal.y * dimOff };
    const de = { x: se.end.x + se.outwardNormal.x * dimOff, y: se.end.y + se.outwardNormal.y * dimOff };
    const tp = { x: se.midpoint.x + se.outwardNormal.x * offset, y: se.midpoint.y + se.outwardNormal.y * offset };
    let ang = se.effectiveAngleDeg;
    if (ang > 90 && ang < 270) ang -= 180;
    const text = `${se.label.split(' ')[0]} · ${formatDimension(se.lengthCm, project.unit)}`;
    parts.push(
      `<line x1="${ds.x}" y1="${ds.y}" x2="${de.x}" y2="${de.y}" stroke="#64748b" stroke-width="${1.1 * s}" />`
    );
    parts.push(
      `<g transform="translate(${tp.x},${tp.y}) rotate(${ang})"><rect x="${(-text.length * 3.6 - 5) * s}" y="${-7.5 * s}" width="${(text.length * 7.2 + 10) * s}" height="${15 * s}" rx="${3 * s}" fill="rgba(255,255,255,0.92)" /><text x="0" y="0" text-anchor="middle" dominant-baseline="central" fill="#0f172a" font-size="${10 * s}" font-weight="600">${escXml(text)}</text></g>`
    );
  }

  // Section lines overlay
  for (const sec of project.sectionLines ?? []) {
    const { lookDir } = getSectionBasis(sec);
    const arrowLen = 28 * s;
    const tag = sec.label.split('-')[0] || 'A';
    parts.push(
      `<line x1="${sec.startXCm}" y1="${sec.startYCm}" x2="${sec.endXCm}" y2="${sec.endYCm}" stroke="#dc2626" stroke-width="${2.2 * s}" stroke-dasharray="${12 * s} ${4 * s} ${3 * s} ${4 * s}" />`
    );
    for (const ep of [
      { x: sec.startXCm, y: sec.startYCm, t: tag },
      { x: sec.endXCm, y: sec.endYCm, t: `${tag}'` },
    ]) {
      const tipX = ep.x + lookDir.x * arrowLen;
      const tipY = ep.y + lookDir.y * arrowLen;
      parts.push(
        `<line x1="${ep.x}" y1="${ep.y}" x2="${tipX}" y2="${tipY}" stroke="#dc2626" stroke-width="${2.4 * s}" />`
      );
      parts.push(
        `<circle cx="${ep.x}" cy="${ep.y}" r="${11 * s}" fill="#dc2626" /><text x="${ep.x}" y="${ep.y}" text-anchor="middle" dominant-baseline="central" fill="#ffffff" font-size="${9.5 * s}" font-weight="700">${escXml(ep.t)}</text>`
      );
    }
  }

  // Room summary
  if (solved.polygonPoints.length >= 3) {
    parts.push(
      `<text x="${centerX}" y="${centerY - 8 * s}" text-anchor="middle" fill="#475569" font-size="${12.5 * s}" font-weight="600">${solved.areaSqMeters.toFixed(2)} m² · ${solved.areaPing.toFixed(2)} 坪</text>`
    );
    parts.push(
      `<text x="${centerX}" y="${centerY + 10 * s}" text-anchor="middle" fill="#64748b" font-size="${10 * s}">天花高度 ${escXml(formatDimension(project.ceilingHeightCm, project.unit))}</text>`
    );
  }

  parts.push('</svg>');
  return parts.join('');
}

/**
 * Generate a standalone architectural SVG string for an Elevation view generated from a SectionLine,
 * including complete width, height, and sill elevation dimensions for all visible doors & windows.
 */
export function buildElevationSvgString(
  project: FloorplanProject,
  solved: SolvedFloorplan,
  placements: SolvedElementPlacement[],
  sectionLine: SectionLine,
  precomputed?: SolvedElevation
): string {
  const elev = precomputed ?? computeSectionElevation(project, solved, placements, sectionLine);
  const span = Math.max(200, elev.sMaxCm - elev.sMinCm);
  const ceilH = Math.max(120, elev.ceilingHeightCm);
  const padLeft = Math.max(95, span * 0.16);
  const padRight = Math.max(95, span * 0.16);
  const padTop = Math.max(70, ceilH * 0.24);
  const padBottom = Math.max(75, ceilH * 0.26);

  const vbX = elev.sMinCm - padLeft;
  const vbY = -ceilH - padTop;
  const vbW = span + padLeft + padRight;
  const vbH = ceilH + padTop + padBottom;
  const s = Math.max(span, ceilH) / 720;

  const parts: string[] = [];
  parts.push(
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${vbX} ${vbY} ${vbW} ${vbH}" width="1800" height="1180" style="font-family:'Noto Sans TC','PingFang TC','Microsoft JhengHei',sans-serif;">`
  );
  parts.push(`<rect x="${vbX}" y="${vbY}" width="${vbW}" height="${vbH}" fill="#ffffff" />`);

  // Ceiling datum dashed line
  parts.push(
    `<line x1="${elev.sMinCm - 24 * s}" y1="${-ceilH}" x2="${elev.sMaxCm + 24 * s}" y2="${-ceilH}" stroke="#94a3b8" stroke-width="${1.2 * s}" stroke-dasharray="${6 * s} ${4 * s}" />`
  );

  // Unified Depth-Sorted Walls, Furniture, and Openings (back to front)
  const renderItems = buildElevationRenderItems(elev);
  for (const item of renderItems) {
    if (item.kind === 'wall') {
      const w = item.wall;
      const ww = Math.max(4, w.sEndCm - w.sStartCm);
      const elevY = w.elevationCm ?? 0;
      const yTop = -(elevY + w.heightCm);
      const isDwarf = w.isInterior && elevY + w.heightCm < ceilH - 1;
      const customWallHex = sanitizeHexColor(project.wallColor);
      const fill = w.isCutThrough ? '#cbd5e1' : isDwarf ? '#fef3c7' : customWallHex ?? (w.isInterior ? '#f8fafc' : '#f1f5f9');
      const stroke = w.isCutThrough ? '#0f172a' : isDwarf ? '#b45309' : '#475569';
      const sw = (w.isCutThrough ? 2.4 : isDwarf ? 1.8 : 1.6) * s;
      parts.push(
        `<rect x="${w.sStartCm}" y="${yTop}" width="${ww}" height="${w.heightCm}" fill="${fill}" stroke="${stroke}" stroke-width="${sw}" />`
      );
      if (isDwarf) {
        parts.push(
          `<line x1="${w.sStartCm}" y1="${yTop}" x2="${w.sStartCm + ww}" y2="${yTop}" stroke="#92400e" stroke-width="${2.6 * s}" />`
        );
      }
      continue;
    }

    if (item.kind === 'furniture') {
      const f = item.furniture;
      const fw = Math.max(4, f.sEndCm - f.sStartCm);
      const yTop = -(f.elevationCm + f.heightCm);
      const visMidX = ((f.visibleSStartCm ?? f.sStartCm) + (f.visibleSEndCm ?? f.sEndCm)) * 0.5;
      const palette: Record<string, { fill: string; stroke: string; opacity?: number }> = {
        cabinet: { fill: '#fef3c7', stroke: '#b45309' },
        wall_cabinet: { fill: '#ffedd5', stroke: '#c2410c', opacity: 0.9 },
        kitchen_counter: { fill: '#ffedd5', stroke: '#9a3412' },
        bed: { fill: '#ccfbf1', stroke: '#0f766e' },
        bed_curtain: { fill: '#d1fae5', stroke: '#059669', opacity: 0.42 },
        bedside_table: { fill: '#fef3c7', stroke: '#b45309' },
        table: { fill: '#fef9c3', stroke: '#a16207' },
        round_table: { fill: '#fef3c7', stroke: '#92400e' },
        chair: { fill: '#e2e8f0', stroke: '#475569' },
        sofa: { fill: '#ede9fe', stroke: '#6d28d9' },
        toilet: { fill: '#f0f9ff', stroke: '#0284c7' },
        accessible_toilet: { fill: '#f0f9ff', stroke: '#0369a1' },
        urinal: { fill: '#f0f9ff', stroke: '#0369a1' },
        shower: { fill: '#eef2ff', stroke: '#4f46e5' },
        sink: { fill: '#ecfeff', stroke: '#0891b2' },
        accessible_sink: { fill: '#ecfeff', stroke: '#0e7490' },
        bathroom_mirror: { fill: '#e0f2fe', stroke: '#0284c7' },
        grab_bar_vertical: { fill: '#e2e8f0', stroke: '#334155' },
        grab_bar_l: { fill: '#e2e8f0', stroke: '#334155' },
        grab_bar_horizontal: { fill: '#e2e8f0', stroke: '#334155' },
        panel_light: { fill: '#fef9c3', stroke: '#ca8a04' },
        track_light: { fill: '#fef3c7', stroke: '#334155' },
        recessed_light: { fill: '#fef08a', stroke: '#d97706' },
        wall_sconce: { fill: '#ffedd5', stroke: '#b45309' },
        custom_component: { fill: '#eef2ff', stroke: '#4338ca', opacity: 0.3 },
      };
      const baseP = palette[f.kind] ?? { fill: '#f1f5f9', stroke: '#475569' };
      const customFill = sanitizeHexColor(f.color);
      const fillHex = customFill ?? baseP.fill;
      const strokeHex = customFill ? darkenHexColor(customFill, 0.58) : baseP.stroke;
      const textHex = customFill ? getContrastTextColor(customFill) : '#334155';
      const dashAttr = f.kind === 'wall_cabinet' ? ` stroke-dasharray="${5 * s} ${3 * s}"` : '';
      parts.push(
        `<rect x="${f.sStartCm}" y="${yTop}" width="${fw}" height="${f.heightCm}" fill="${fillHex}" fill-opacity="${baseP.opacity ?? 0.92}" stroke="${strokeHex}" stroke-width="${1.4 * s}"${dashAttr} />`
      );
      if (f.kind === 'custom_component') {
        const compSpec = sanitizeCustomComponentSpec(
          f.customComponentSpec,
          { widthCm: fw, depthCm: f.depthCm, heightCm: f.heightCm },
          customFill
        );
        const elevParts = projectCustomComponentElevation2D(compSpec, fw, f.heightCm);
        const midX = (f.sStartCm + f.sEndCm) * 0.5;
        for (const ep of elevParts) {
          const epFill = customFill || ep.color;
          const epStroke = darkenHexColor(epFill, 0.58);
          const px = midX + ep.cx - ep.wCm * 0.5;
          const py = -(f.elevationCm + ep.yBottomCm + ep.hCm);
          if (ep.isRound) {
            parts.push(
              `<ellipse cx="${midX + ep.cx}" cy="${py + ep.hCm * 0.5}" rx="${ep.wCm * 0.5}" ry="${ep.hCm * 0.5}" fill="${epFill}" fill-opacity="${ep.opacity}" stroke="${epStroke}" stroke-width="${1 * s}" />`
            );
          } else {
            parts.push(
              `<rect x="${px}" y="${py}" width="${ep.wCm}" height="${ep.hCm}" fill="${epFill}" fill-opacity="${ep.opacity}" stroke="${epStroke}" stroke-width="${1 * s}" />`
            );
          }
        }
      }
      let elevLabelY = yTop + f.heightCm * 0.5;
      let elevLabelColor = textHex;
      if (isCabinetElementKind(f.kind)) {
        const cabSpec = resolveCabinetSpecForElement({
          kind: f.kind,
          widthCm: fw,
          cabinetSpec: f.cabinetSpec,
        });
        const modularElev = computeKitchenModularLayout({
          widthCm: fw,
          depthCm: f.depthCm,
          heightCm: f.heightCm,
          baseKind: f.kind,
          spec: cabSpec,
          includeCooktopIfKitchenDefault: f.kind === 'kitchen_counter' && !f.cabinetSpec,
        });
        const midX = (f.sStartCm + f.sEndCm) * 0.5;
        const hasKneeSpace = modularElev.bays.some((b) => b.moduleKind === 'knee-space');
        const nonKneeBay = modularElev.bays.find((b) => b.moduleKind !== 'knee-space');
        const hasModularBays = Boolean(cabSpec.kitchenModules && cabSpec.kitchenModules.length > 0);
        if (hasModularBays) {
          modularElev.bays.forEach((bay, bIdx) => {
            const bxW = bay.widthM * 100;
            const bxStart = midX + bay.centerXM * 100 - bxW * 0.5;
            const bxMid = midX + bay.centerXM * 100;
            if (bIdx > 0) {
              parts.push(
                `<line x1="${bxStart}" y1="${yTop + 4 * s}" x2="${bxStart}" y2="${yTop + f.heightCm}" stroke="${strokeHex}" stroke-opacity="0.55" stroke-width="${1.1 * s}" />`
              );
            }
            if (bay.moduleKind === 'knee-space') {
              const apronCm = Math.max(10, Math.min(18, f.heightCm - 68));
              const kneeCutY = yTop + apronCm;
              const kneeCutH = Math.max(20, f.heightCm - apronCm);
              const cheekPad = Math.min(3, bxW * 0.05);
              parts.push(
                `<rect x="${bxStart + cheekPad}" y="${kneeCutY}" width="${Math.max(12, bxW - cheekPad * 2)}" height="${kneeCutH}" fill="#f8fafc" fill-opacity="0.92" stroke="${strokeHex}" stroke-width="${1.1 * s}" />`
              );
              parts.push(
                `<path d="M ${bxMid} ${kneeCutY + 5} L ${bxMid} ${kneeCutY + 15} Q ${bxMid} ${kneeCutY + 20} ${bxMid + 5} ${kneeCutY + 18} L ${bxMid + 5} ${kneeCutY + kneeCutH}" fill="none" stroke="#64748b" stroke-width="${1.2 * s}" stroke-dasharray="${2.5 * s} ${1.5 * s}" />`
              );
            } else if (bay.moduleKind === 'drawers') {
              const dCount = cabSpec.drawerCount === 2 ? 2 : 3;
              const perH = (f.heightCm - 8) / dCount;
              for (let dIdx = 1; dIdx < dCount; dIdx++) {
                const ly = yTop + 6 + perH * dIdx;
                parts.push(
                  `<line x1="${bxStart}" y1="${ly}" x2="${bxStart + bxW}" y2="${ly}" stroke="${strokeHex}" stroke-opacity="0.45" stroke-width="${1 * s}" />`
                );
              }
            }
          });
        } else {
          const hasUpper =
            cabSpec.doorMode !== 'none' || cabSpec.shelfCount > 0 || cabSpec.hasHangingRod;
          const drawerRatio =
            cabSpec.drawerCount > 0
              ? Math.min(hasUpper ? 0.54 : 0.9, cabSpec.drawerCount * 0.16)
              : 0;
          const drawerZoneH = f.heightCm * drawerRatio;
          const upperH = Math.max(0, f.heightCm - drawerZoneH);
          const yDrawerTop = yTop + upperH;
          if (cabSpec.drawerCount > 0) {
            for (let dIdx = 0; dIdx < cabSpec.drawerCount; dIdx++) {
              const perH = drawerZoneH / cabSpec.drawerCount;
              const lineY = yDrawerTop + perH * dIdx;
              parts.push(
                `<line x1="${f.sStartCm}" y1="${lineY}" x2="${f.sEndCm}" y2="${lineY}" stroke="${strokeHex}" stroke-opacity="0.5" stroke-width="${1 * s}" />`
              );
            }
          }
          if (upperH > 12 && cabSpec.doorMode === 'double') {
            parts.push(
              `<line x1="${midX}" y1="${yTop + 4 * s}" x2="${midX}" y2="${yTop + upperH - 3 * s}" stroke="${strokeHex}" stroke-opacity="0.5" stroke-width="${1 * s}" />`
            );
          }
        }
        if (cabSpec.hasSink && modularElev.sinkPosition !== 'none') {
          const sx = midX + modularElev.sinkXM * 100;
          parts.push(
            `<path d="M ${sx} ${yTop} L ${sx} ${yTop - 16 * s} Q ${sx} ${yTop - 22 * s} ${sx + 8 * s} ${yTop - 18 * s}" fill="none" stroke="#475569" stroke-width="${1.6 * s}" stroke-linecap="round" />`
          );
        }
        if (cabSpec.hasFaucetPracticeBoard) {
          const pbW = Math.min(40, fw * 0.28);
          const pbCx = hasKneeSpace && nonKneeBay ? midX + nonKneeBay.centerXM * 100 : midX;
          parts.push(
            `<rect x="${pbCx - pbW * 0.5}" y="${yTop - 36}" width="${pbW}" height="14" rx="1.5" fill="#fef3c7" stroke="${strokeHex}" stroke-width="${1 * s}" />`
          );
        }
        if (modularElev.upper.enabled) {
          const uH = modularElev.upper.heightM * 100;
          const uElev = modularElev.upper.elevationM * 100;
          const uyTop = -(uElev + uH);
          parts.push(
            `<rect x="${f.sStartCm}" y="${uyTop}" width="${fw}" height="${uH}" fill="#ffedd5" fill-opacity="0.72" stroke="#c2410c" stroke-width="${1.3 * s}" stroke-dasharray="${5 * s} ${3 * s}" />`
          );
          if (
            modularElev.upper.hasPullDownRack &&
            modularElev.upper.pullDownBayIndex !== null &&
            modularElev.bays[modularElev.upper.pullDownBayIndex]
          ) {
            const rb = modularElev.bays[modularElev.upper.pullDownBayIndex];
            const rx = midX + (rb.centerXM - rb.widthM * 0.5) * 100 + 5;
            const rw = Math.max(12, rb.widthM * 100 - 10);
            const splitY = uyTop + uH * 0.36;
            parts.push(
              `<rect x="${rx}" y="${splitY + 3}" width="${rw}" height="${Math.max(12, uH * 0.64 - 5)}" fill="#f8fafc" fill-opacity="0.85" stroke="#475569" stroke-width="${1.1 * s}" />`
            );
          }
        }
        if (hasKneeSpace) {
          elevLabelY = modularElev.upper.enabled
            ? -((modularElev.upper.elevationM + modularElev.upper.heightM) * 100) - 9 * s
            : yTop + f.heightCm - 9 * s;
          elevLabelColor = '#1e293b';
        }
      }
      parts.push(
        `<text x="${visMidX}" y="${elevLabelY}" text-anchor="middle" dominant-baseline="central" fill="${elevLabelColor}" font-size="${8.5 * s}" font-weight="600">${escXml(f.name)}</text>`
      );
      continue;
    }

    const op = item.opening;
    const ow = Math.max(6, op.sEndCm - op.sStartCm);
    const yTop = -(op.elevationCm + op.heightCm);
    const midX = (op.sStartCm + op.sEndCm) * 0.5;
    const visMidX = ((op.visibleSStartCm ?? op.sStartCm) + (op.visibleSEndCm ?? op.sEndCm)) * 0.5;
    const midY = yTop + op.heightCm * 0.5;
    const customOpFill = sanitizeHexColor(op.color);
    const opOuterFill = customOpFill ?? (op.kind === 'window' ? '#e0f2fe' : '#fef3c7');
    const opInnerFill = customOpFill
      ? darkenHexColor(customOpFill, 0.88)
      : op.kind === 'window'
        ? '#bae6fd'
        : '#fde68a';
    const opStroke = customOpFill
      ? darkenHexColor(customOpFill, 0.58)
      : op.kind === 'window'
        ? '#0284c7'
        : '#78350f';
    const opSubStroke = customOpFill
      ? darkenHexColor(customOpFill, 0.65)
      : op.kind === 'window'
        ? '#0369a1'
        : '#92400e';
    const opTextColor = customOpFill ? getContrastTextColor(opOuterFill) : '#0f172a';
    const opSubTextColor = customOpFill
      ? getContrastTextColor(opOuterFill)
      : op.kind === 'window'
        ? '#0369a1'
        : '#78350f';

    if (op.kind === 'window') {
      const winSpec = sanitizeWindowSpec(op.windowSpec, op.heightCm);
      parts.push(
        `<rect x="${op.sStartCm}" y="${yTop}" width="${ow}" height="${op.heightCm}" fill="${opOuterFill}" stroke="${opStroke}" stroke-width="${2.2 * s}" />`
      );
      const inset = Math.min(ow, op.heightCm) * 0.08;
      const innerX = op.sStartCm + inset;
      const innerY = yTop + inset;
      const innerW = Math.max(2, ow - inset * 2);
      const innerH = Math.max(2, op.heightCm - inset * 2);
      parts.push(
        `<rect x="${innerX}" y="${innerY}" width="${innerW}" height="${innerH}" fill="${opInnerFill}" fill-opacity="0.6" stroke="${opSubStroke}" stroke-width="${1.1 * s}" />`
      );
      if (winSpec.style === 'sliding') {
        parts.push(
          `<line x1="${midX}" y1="${innerY}" x2="${midX}" y2="${innerY + innerH}" stroke="${opSubStroke}" stroke-width="${1.2 * s}" />`
        );
      } else if (winSpec.style === 'awning') {
        parts.push(
          `<polyline points="${innerX},${innerY} ${midX},${innerY + innerH} ${innerX + innerW},${innerY}" fill="none" stroke="${opSubStroke}" stroke-width="${1.2 * s}" stroke-dasharray="${4 * s} ${3 * s}" />`
        );
      } else if (winSpec.style === 'split_fixed_top_sliding') {
        const { topFixedCm } = computeWindowSplitHeightsCm(op.heightCm, winSpec.fixedTopHeightCm);
        const splitY = innerY + Math.min(innerH - 8, Math.max(6, topFixedCm - inset * 0.5));
        parts.push(
          `<line x1="${op.sStartCm}" y1="${splitY}" x2="${op.sEndCm}" y2="${splitY}" stroke="${opStroke}" stroke-width="${2 * s}" />`
        );
        parts.push(
          `<line x1="${midX}" y1="${splitY}" x2="${midX}" y2="${innerY + innerH}" stroke="${opSubStroke}" stroke-width="${1.2 * s}" />`
        );
      }
    } else {
      const parsedDoor = parseDoorSwing(op.swingDirection);
      parts.push(
        `<rect x="${op.sStartCm}" y="${yTop}" width="${ow}" height="${op.heightCm}" fill="${opOuterFill}" stroke="${opStroke}" stroke-width="${2.4 * s}" />`
      );
      const inset = Math.min(ow * 0.12, 8 * s);
      parts.push(
        `<rect x="${op.sStartCm + inset}" y="${yTop + inset}" width="${Math.max(2, ow - inset * 2)}" height="${Math.max(2, op.heightCm - inset)}" fill="${opInnerFill}" fill-opacity="0.45" stroke="${opSubStroke}" stroke-width="${1.2 * s}" />`
      );
      if (parsedDoor.mode === 'sliding') {
        const dirSign = op.slideSignInView ?? 1;
        parts.push(
          `<line x1="${op.sStartCm - 12 * s}" y1="${yTop - 5 * s}" x2="${op.sEndCm + 12 * s}" y2="${yTop - 5 * s}" stroke="#334155" stroke-width="${2.4 * s}" stroke-linecap="round" />`
        );
        const ax1 = midX - dirSign * Math.min(ow * 0.25, 20 * s);
        const ax2 = midX + dirSign * Math.min(ow * 0.25, 20 * s);
        const ay = yTop + op.heightCm * 0.72;
        parts.push(
          `<line x1="${ax1}" y1="${ay}" x2="${ax2}" y2="${ay}" stroke="#2563eb" stroke-width="${1.8 * s}" />`
        );
        parts.push(
          `<polygon points="${ax2},${ay} ${ax2 - dirSign * 6 * s},${ay - 3.5 * s} ${ax2 - dirSign * 6 * s},${ay + 3.5 * s}" fill="#2563eb" />`
        );
      } else if (parsedDoor.mode === 'double') {
        const panelGap = 2 * s;
        const halfInnerW = Math.max(2, (ow - inset * 2 - panelGap * 2) * 0.5);
        parts.push(
          `<line x1="${midX}" y1="${yTop}" x2="${midX}" y2="${yTop + op.heightCm}" stroke="${opStroke}" stroke-width="${1.8 * s}" />`
        );
        parts.push(
          `<rect x="${op.sStartCm + inset}" y="${yTop + inset}" width="${halfInnerW}" height="${Math.max(2, op.heightCm - inset)}" fill="${opInnerFill}" fill-opacity="0.35" stroke="${opSubStroke}" stroke-width="${1.1 * s}" />`
        );
        parts.push(
          `<rect x="${midX + panelGap}" y="${yTop + inset}" width="${halfInnerW}" height="${Math.max(2, op.heightCm - inset)}" fill="${opInnerFill}" fill-opacity="0.35" stroke="${opSubStroke}" stroke-width="${1.1 * s}" />`
        );
        parts.push(
          `<circle cx="${midX - 6 * s}" cy="${yTop + op.heightCm * 0.52}" r="${2.3 * s}" fill="#451a03" />`
        );
        parts.push(
          `<circle cx="${midX + 6 * s}" cy="${yTop + op.heightCm * 0.52}" r="${2.3 * s}" fill="#451a03" />`
        );
      } else {
        const handleX =
          (op.slideSignInView ?? -1) >= 0 ? op.sEndCm - inset * 1.8 : op.sStartCm + inset * 1.8;
        parts.push(
          `<circle cx="${handleX}" cy="${yTop + op.heightCm * 0.52}" r="${2.6 * s}" fill="#451a03" />`
        );
      }
    }

    // Opening title & height inside visible area
    const hText = `高 ${formatDimension(op.heightCm, project.unit)}`;
    parts.push(
      `<text x="${visMidX}" y="${midY - 7 * s}" text-anchor="middle" dominant-baseline="central" fill="${opTextColor}" font-size="${9.5 * s}" font-weight="700">${escXml(op.name)}</text>`
    );
    parts.push(
      `<text x="${visMidX}" y="${midY + 8 * s}" text-anchor="middle" dominant-baseline="central" fill="${opSubTextColor}" font-size="${8.8 * s}" font-weight="700">${escXml(hText)}</text>`
    );
  }

  // Visible Opening Dimension & Sill Annotations (top layer)
  elev.openings.forEach((op, idx) => {
    const yTop = -(op.elevationCm + op.heightCm);
    const dimStart = op.dimSStartCm ?? op.sStartCm;
    const dimEnd = op.dimSEndCm ?? op.sEndCm;
    const dimMidX = (dimStart + dimEnd) * 0.5;
    const visMidX = ((op.visibleSStartCm ?? op.sStartCm) + (op.visibleSEndCm ?? op.sEndCm)) * 0.5;
    const dimY = yTop - (16 + (idx % 2) * 18) * s;
    const wText = `寬 ${formatDimension(op.actualWidthCm, project.unit)}`;
    parts.push(
      `<line x1="${dimStart}" y1="${yTop - 3 * s}" x2="${dimStart}" y2="${dimY - 4 * s}" stroke="#64748b" stroke-width="${0.9 * s}" />`
    );
    parts.push(
      `<line x1="${dimEnd}" y1="${yTop - 3 * s}" x2="${dimEnd}" y2="${dimY - 4 * s}" stroke="#64748b" stroke-width="${0.9 * s}" />`
    );
    parts.push(
      `<line x1="${dimStart}" y1="${dimY}" x2="${dimEnd}" y2="${dimY}" stroke="#2563eb" stroke-width="${1.2 * s}" />`
    );
    const wBoxW = Math.max(48, wText.length * 6.8 + 10) * s;
    parts.push(
      `<rect x="${dimMidX - wBoxW * 0.5}" y="${dimY - 7 * s}" width="${wBoxW}" height="${14 * s}" rx="${3 * s}" fill="#eff6ff" stroke="#93c5fd" stroke-width="${0.9 * s}" />`
    );
    parts.push(
      `<text x="${dimMidX}" y="${dimY}" text-anchor="middle" dominant-baseline="central" fill="#1d4ed8" font-size="${8.8 * s}" font-weight="700">${escXml(wText)}</text>`
    );

    if (op.elevationCm > 0) {
      const sillText = `台高 ${formatDimension(op.elevationCm, project.unit)}`;
      parts.push(
        `<line x1="${visMidX}" y1="0" x2="${visMidX}" y2="${-op.elevationCm}" stroke="#0284c7" stroke-width="${1.1 * s}" stroke-dasharray="${3 * s} ${2 * s}" />`
      );
      parts.push(
        `<text x="${visMidX}" y="${-op.elevationCm * 0.5}" text-anchor="middle" dominant-baseline="central" fill="#0369a1" font-size="${8.5 * s}" font-weight="600">${escXml(sillText)}</text>`
      );
    }
  });

  // Floor baseline (FL ±0)
  parts.push(
    `<line x1="${elev.sMinCm - 32 * s}" y1="0" x2="${elev.sMaxCm + 32 * s}" y2="0" stroke="#0f172a" stroke-width="${2.6 * s}" />`
  );
  parts.push(
    `<text x="${elev.sMaxCm + 36 * s}" y="0" dominant-baseline="central" fill="#475569" font-size="${9.5 * s}" font-weight="600">FL ±0</text>`
  );
  parts.push(
    `<text x="${elev.sMaxCm + 36 * s}" y="${-ceilH}" dominant-baseline="central" fill="#475569" font-size="${9.5 * s}" font-weight="600">CL +${escXml(formatDimension(ceilH, project.unit))}</text>`
  );

  // Left ceiling height ruler
  const rulerX = elev.sMinCm - 38 * s;
  parts.push(
    `<line x1="${rulerX}" y1="0" x2="${rulerX}" y2="${-ceilH}" stroke="#0f766e" stroke-width="${1.4 * s}" />`
  );
  parts.push(
    `<line x1="${rulerX - 5 * s}" y1="0" x2="${rulerX + 5 * s}" y2="0" stroke="#0f766e" stroke-width="${1.4 * s}" />`
  );
  parts.push(
    `<line x1="${rulerX - 5 * s}" y1="${-ceilH}" x2="${rulerX + 5 * s}" y2="${-ceilH}" stroke="#0f766e" stroke-width="${1.4 * s}" />`
  );
  parts.push(
    `<text x="${rulerX - 8 * s}" y="${-ceilH * 0.5}" text-anchor="end" dominant-baseline="central" fill="#0f766e" font-size="${9.5 * s}" font-weight="700">天花板 ${escXml(formatDimension(ceilH, project.unit))}</text>`
  );

  // Bottom cut span dimension
  const spanY = 26 * s;
  parts.push(
    `<line x1="${elev.sMinCm}" y1="4" x2="${elev.sMinCm}" y2="${spanY + 6 * s}" stroke="#94a3b8" stroke-width="${1 * s}" />`
  );
  parts.push(
    `<line x1="${elev.sMaxCm}" y1="4" x2="${elev.sMaxCm}" y2="${spanY + 6 * s}" stroke="#94a3b8" stroke-width="${1 * s}" />`
  );
  parts.push(
    `<line x1="${elev.sMinCm}" y1="${spanY}" x2="${elev.sMaxCm}" y2="${spanY}" stroke="#475569" stroke-width="${1.3 * s}" />`
  );
  parts.push(
    `<text x="${(elev.sMinCm + elev.sMaxCm) * 0.5}" y="${spanY + 16 * s}" text-anchor="middle" dominant-baseline="central" fill="#0f172a" font-size="${10 * s}" font-weight="600">剖面 ${escXml(sectionLine.label)} 總寬度 ${escXml(formatDimension(span, project.unit))}</text>`
  );

  parts.push('</svg>');
  return parts.join('');
}
