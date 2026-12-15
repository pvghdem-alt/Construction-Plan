import type {
  CustomComponentMaterialFinish,
  CustomComponentPart,
  CustomComponentPartShape,
  CustomComponentSpec,
  CustomComponentTemplate,
  ElementCategoryId,
  FloorplanElement,
  FloorplanProject,
  SolvedFloorplan,
} from '../types/floorplan';
import {
  getDefaultLayerIdForKind,
  getEffectiveLayers,
  sanitizeHexColor,
} from './floorplanGeometry';

export const CUSTOM_COMPONENT_LOCAL_STORAGE_KEY = 'floorplan_custom_components_v1';

export const ALLOWED_COMPONENT_SHAPES: ReadonlyArray<CustomComponentPartShape> = [
  'box',
  'cylinder',
  'sphere',
  'cone',
  'torus',
];

export const ALLOWED_COMPONENT_FINISHES: ReadonlyArray<CustomComponentMaterialFinish> = [
  'matte',
  'wood',
  'metal',
  'glass',
];

export const ALLOWED_COMPONENT_CATEGORIES: ReadonlyArray<ElementCategoryId> = [
  'furniture',
  'storage',
  'bathroom',
  'medical',
  'lighting',
];

export const COMPONENT_SHAPE_LABELS: Record<CustomComponentPartShape, string> = {
  box: '方塊 / 板材',
  cylinder: '圓柱 / 管材',
  sphere: '球體 / 圓弧',
  cone: '錐體 / 燈罩',
  torus: '圓環 / 扶手框',
};

export const COMPONENT_FINISH_LABELS: Record<CustomComponentMaterialFinish, string> = {
  matte: '霧面烤漆/布料',
  wood: '實木/木紋',
  metal: '金屬/不鏽鋼',
  glass: '玻璃/半透明',
};

export const COMPONENT_CATEGORY_LABELS: Record<ElementCategoryId, string> = {
  opening: '門窗',
  furniture: '家具',
  storage: '廚具櫃體',
  bathroom: '衛浴設備',
  medical: '病房設施',
  lighting: '燈具照明',
};

function round1(n: number): number {
  return Math.round(n * 10) / 10;
}

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

function finiteOr(val: unknown, fallback: number): number {
  return typeof val === 'number' && Number.isFinite(val) ? val : fallback;
}

function clamp(n: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, n));
}

export function sanitizeCustomComponentPart(
  raw: unknown,
  idx: number,
  fallbackColor = '#d9b382'
): CustomComponentPart | null {
  if (!raw || typeof raw !== 'object') return null;
  const obj = raw as Record<string, unknown>;

  const shape: CustomComponentPartShape = ALLOWED_COMPONENT_SHAPES.includes(
    obj.shape as CustomComponentPartShape
  )
    ? (obj.shape as CustomComponentPartShape)
    : 'box';

  const finish: CustomComponentMaterialFinish = ALLOWED_COMPONENT_FINISHES.includes(
    obj.finish as CustomComponentMaterialFinish
  )
    ? (obj.finish as CustomComponentMaterialFinish)
    : 'matte';

  const idRaw = typeof obj.id === 'string' ? obj.id.trim().replace(/[^a-zA-Z0-9_-]/g, '_') : '';
  const id = (idRaw || `part-${idx + 1}`).slice(0, 64);

  const nameRaw = typeof obj.name === 'string' ? obj.name.trim() : '';
  const name = (nameRaw || `組件 ${idx + 1}`).slice(0, 48);

  const wCm = round1(clamp(finiteOr(obj.wCm, 40), 0.5, 800));
  const dCm = round1(clamp(finiteOr(obj.dCm, 40), 0.5, 800));
  const hCm = round1(clamp(finiteOr(obj.hCm, 40), 0.5, 800));

  const xCm = round1(clamp(finiteOr(obj.xCm, 0), -500, 500));
  const yCm = round1(clamp(finiteOr(obj.yCm, hCm * 0.5), -200, 600));
  const zCm = round1(clamp(finiteOr(obj.zCm, 0), -500, 500));

  const rotXDeg =
    typeof obj.rotXDeg === 'number' && Number.isFinite(obj.rotXDeg)
      ? round1(clamp(obj.rotXDeg, -360, 360))
      : undefined;
  const rotYDeg =
    typeof obj.rotYDeg === 'number' && Number.isFinite(obj.rotYDeg)
      ? round1(clamp(obj.rotYDeg, -360, 360))
      : undefined;
  const rotZDeg =
    typeof obj.rotZDeg === 'number' && Number.isFinite(obj.rotZDeg)
      ? round1(clamp(obj.rotZDeg, -360, 360))
      : undefined;

  const cleanColor =
    sanitizeHexColor(obj.color) ?? sanitizeHexColor(fallbackColor) ?? '#d9b382';

  const rawOpacity =
    typeof obj.opacity === 'number' && Number.isFinite(obj.opacity) ? obj.opacity : undefined;
  const opacity =
    rawOpacity !== undefined && rawOpacity < 0.995
      ? round2(clamp(rawOpacity, 0.15, 1))
      : undefined;

  return {
    id,
    name,
    shape,
    xCm,
    yCm,
    zCm,
    wCm,
    dCm,
    hCm,
    ...(rotXDeg ? { rotXDeg } : {}),
    ...(rotYDeg ? { rotYDeg } : {}),
    ...(rotZDeg ? { rotZDeg } : {}),
    color: cleanColor,
    finish,
    ...(opacity !== undefined ? { opacity } : {}),
  };
}

export function buildFallbackCustomComponentSpec(
  bounds: { widthCm?: number; depthCm?: number; heightCm?: number } = {},
  color = '#d9b382'
): CustomComponentSpec {
  const w = Math.max(10, Math.round(bounds.widthCm ?? 80));
  const d = Math.max(10, Math.round(bounds.depthCm ?? 60));
  const h = Math.max(10, Math.round(bounds.heightCm ?? 80));
  return {
    summary: '基礎自訂量體',
    parts: [
      {
        id: 'part-body',
        name: '主體結構',
        shape: 'box',
        xCm: 0,
        yCm: round1(h * 0.5),
        zCm: 0,
        wCm: w,
        dCm: d,
        hCm: h,
        color: sanitizeHexColor(color) ?? '#d9b382',
        finish: 'matte',
      },
    ],
  };
}

export function sanitizeCustomComponentSpec(
  raw: unknown,
  bounds?: { widthCm?: number; depthCm?: number; heightCm?: number },
  fallbackColor?: string
): CustomComponentSpec {
  if (!raw || typeof raw !== 'object') {
    return buildFallbackCustomComponentSpec(bounds, fallbackColor);
  }
  const obj = raw as Record<string, unknown>;
  const rawParts = Array.isArray(obj.parts) ? obj.parts.slice(0, 32) : [];
  const parts: CustomComponentPart[] = [];
  rawParts.forEach((p, idx) => {
    const clean = sanitizeCustomComponentPart(p, idx, fallbackColor);
    if (clean) parts.push(clean);
  });
  if (parts.length === 0) {
    return buildFallbackCustomComponentSpec(bounds, fallbackColor);
  }
  const summary =
    typeof obj.summary === 'string' && obj.summary.trim()
      ? obj.summary.trim().slice(0, 200)
      : undefined;
  return {
    ...(summary ? { summary } : {}),
    parts,
  };
}

export function computeSpecBoundingBoxCm(spec: CustomComponentSpec): {
  widthCm: number;
  depthCm: number;
  heightCm: number;
  minYCm: number;
} {
  if (!spec.parts || spec.parts.length === 0) {
    return { widthCm: 80, depthCm: 60, heightCm: 80, minYCm: 0 };
  }
  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;
  let minZ = Infinity;
  let maxZ = -Infinity;
  for (const p of spec.parts) {
    minX = Math.min(minX, p.xCm - p.wCm * 0.5);
    maxX = Math.max(maxX, p.xCm + p.wCm * 0.5);
    minY = Math.min(minY, p.yCm - p.hCm * 0.5);
    maxY = Math.max(maxY, p.yCm + p.hCm * 0.5);
    minZ = Math.min(minZ, p.zCm - p.dCm * 0.5);
    maxZ = Math.max(maxZ, p.zCm + p.dCm * 0.5);
  }
  return {
    widthCm: round1(Math.max(10, maxX - minX)),
    depthCm: round1(Math.max(8, maxZ - minZ)),
    heightCm: round1(Math.max(8, maxY - Math.min(0, minY))),
    minYCm: round1(minY),
  };
}

/**
 * Shift & clamp parts vertically so the lowest part sits cleanly on y >= 0,
 * and horizontally center them around (0, 0).
 */
export function normalizeCustomComponentPartsOrigin(
  parts: ReadonlyArray<CustomComponentPart>
): CustomComponentPart[] {
  if (parts.length === 0) return [];
  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let minZ = Infinity;
  let maxZ = -Infinity;
  for (const p of parts) {
    minX = Math.min(minX, p.xCm - p.wCm * 0.5);
    maxX = Math.max(maxX, p.xCm + p.wCm * 0.5);
    minY = Math.min(minY, p.yCm - p.hCm * 0.5);
    minZ = Math.min(minZ, p.zCm - p.dCm * 0.5);
    maxZ = Math.max(maxZ, p.zCm + p.dCm * 0.5);
  }
  const shiftX = (minX + maxX) * 0.5;
  const shiftZ = (minZ + maxZ) * 0.5;
  const shiftY = minY;

  return parts.map((p) => ({
    ...p,
    xCm: round1(p.xCm - shiftX),
    yCm: round1(p.yCm - shiftY),
    zCm: round1(p.zCm - shiftZ),
  }));
}

export function rescaleCustomComponentSpec(
  spec: CustomComponentSpec,
  fromDims: { widthCm: number; depthCm: number; heightCm: number },
  toDims: { widthCm: number; depthCm: number; heightCm: number }
): CustomComponentSpec {
  const sx = toDims.widthCm / Math.max(1, fromDims.widthCm);
  const sy = toDims.heightCm / Math.max(1, fromDims.heightCm);
  const sz = toDims.depthCm / Math.max(1, fromDims.depthCm);
  return {
    ...spec,
    parts: spec.parts.map((p) => ({
      ...p,
      xCm: round1(p.xCm * sx),
      yCm: round1(p.yCm * sy),
      zCm: round1(p.zCm * sz),
      wCm: round1(Math.max(0.5, p.wCm * sx)),
      hCm: round1(Math.max(0.5, p.hCm * sy)),
      dCm: round1(Math.max(0.5, p.dCm * sz)),
    })),
  };
}

export function sanitizeCustomComponentTemplate(
  raw: unknown,
  fallbackId?: string
): CustomComponentTemplate | null {
  if (!raw || typeof raw !== 'object') return null;
  const obj = raw as Record<string, unknown>;

  const rawId = typeof obj.id === 'string' ? obj.id.trim().replace(/[^a-zA-Z0-9_-]/g, '_') : '';
  const id = (rawId || fallbackId || `comp-${Date.now().toString(36)}`).slice(0, 80);

  const name =
    typeof obj.name === 'string' && obj.name.trim()
      ? obj.name.trim().slice(0, 60)
      : 'AI 自訂元件';

  const category: ElementCategoryId = ALLOWED_COMPONENT_CATEGORIES.includes(
    obj.category as ElementCategoryId
  )
    ? (obj.category as ElementCategoryId)
    : 'furniture';

  const prompt =
    typeof obj.prompt === 'string' && obj.prompt.trim()
      ? obj.prompt.trim().slice(0, 1000)
      : name;

  const cleanColor = sanitizeHexColor(obj.color);

  const rawSpec = sanitizeCustomComponentSpec(obj.spec, undefined, cleanColor);
  const normalizedParts = normalizeCustomComponentPartsOrigin(rawSpec.parts);
  const normalizedSpec: CustomComponentSpec = {
    ...(rawSpec.summary ? { summary: rawSpec.summary } : {}),
    parts: normalizedParts,
  };
  const measured = computeSpecBoundingBoxCm(normalizedSpec);

  const widthCm = round1(
    clamp(finiteOr(obj.widthCm, measured.widthCm), 8, 600)
  );
  const depthCm = round1(
    clamp(finiteOr(obj.depthCm, measured.depthCm), 6, 600)
  );
  const heightCm = round1(
    clamp(finiteOr(obj.heightCm, measured.heightCm), 4, 400)
  );
  const elevationCm = round1(clamp(finiteOr(obj.elevationCm, 0), 0, 350));

  const defaultPlacement = obj.defaultPlacement === 'wall' ? 'wall' : 'free';
  const now = Date.now();
  const createdAtMs =
    typeof obj.createdAtMs === 'number' && Number.isFinite(obj.createdAtMs)
      ? obj.createdAtMs
      : now;
  const updatedAtMs =
    typeof obj.updatedAtMs === 'number' && Number.isFinite(obj.updatedAtMs)
      ? obj.updatedAtMs
      : createdAtMs;

  return {
    id,
    name,
    category,
    prompt,
    widthCm,
    depthCm,
    heightCm,
    elevationCm,
    defaultPlacement,
    ...(cleanColor ? { color: cleanColor } : {}),
    spec: normalizedSpec,
    createdAtMs,
    updatedAtMs,
  };
}

export function buildDefaultPart(
  shape: CustomComponentPartShape,
  index: number,
  bounds: { widthCm: number; depthCm: number; heightCm: number }
): CustomComponentPart {
  const baseSize = Math.max(8, Math.round(Math.min(bounds.widthCm, bounds.depthCm) * 0.28));
  const h =
    shape === 'torus'
      ? Math.max(4, Math.round(baseSize * 0.25))
      : Math.max(8, Math.round(bounds.heightCm * 0.3));
  return {
    id: `part-${Date.now().toString(36)}-${index}`,
    name: `${COMPONENT_SHAPE_LABELS[shape].split(' ')[0]} ${index}`,
    shape,
    xCm: 0,
    yCm: round1(Math.min(bounds.heightCm * 0.5, h * 0.5 + 10)),
    zCm: 0,
    wCm: baseSize,
    dCm: baseSize,
    hCm: h,
    color: shape === 'cone' ? '#f59e0b' : '#cbd5e1',
    finish: shape === 'cylinder' || shape === 'torus' ? 'metal' : 'matte',
  };
}

export function formatCustomComponentSummary(template: {
  widthCm: number;
  depthCm: number;
  heightCm: number;
  spec: CustomComponentSpec;
}): string {
  return `${Math.round(template.widthCm)}×${Math.round(template.depthCm)}×${Math.round(
    template.heightCm
  )} cm · ${template.spec.parts.length} 個幾何組件`;
}

export interface Projected2DPartShape {
  id: string;
  kind: 'circle' | 'rect';
  cx: number;
  cy: number;
  w: number;
  d: number;
  rotDeg: number;
  color: string;
  opacity: number;
}

/**
 * Project 3D CustomComponentPart entries into normalized 2D top-down shapes
 * scaled proportionally into (widthCm, depthCm) centered at (0, 0).
 */
export function projectCustomComponentTopDown2D(
  spec: CustomComponentSpec,
  widthCm: number,
  depthCm: number
): Projected2DPartShape[] {
  const measured = computeSpecBoundingBoxCm(spec);
  const scaleX = widthCm / Math.max(1, measured.widthCm);
  const scaleZ = depthCm / Math.max(1, measured.depthCm);

  const sorted = [...spec.parts].sort((a, b) => a.yCm - b.yCm);
  return sorted.map((p) => {
    const isRound =
      p.shape === 'cylinder' || p.shape === 'sphere' || p.shape === 'cone' || p.shape === 'torus';
    return {
      id: p.id,
      kind: isRound ? 'circle' : 'rect',
      cx: p.xCm * scaleX,
      cy: p.zCm * scaleZ,
      w: Math.max(2, p.wCm * scaleX),
      d: Math.max(2, p.dCm * scaleZ),
      rotDeg: -(p.rotYDeg ?? 0),
      color: p.color,
      opacity: p.finish === 'glass' ? Math.min(p.opacity ?? 0.5, 0.55) : p.opacity ?? 0.92,
    };
  });
}

export interface ProjectedElevationPartShape {
  id: string;
  cx: number;
  yBottomCm: number;
  wCm: number;
  hCm: number;
  color: string;
  opacity: number;
  isRound: boolean;
}

/**
 * Project 3D parts into front-facing elevation boxes scaled to (widthCm, heightCm).
 */
export function projectCustomComponentElevation2D(
  spec: CustomComponentSpec,
  widthCm: number,
  heightCm: number
): ProjectedElevationPartShape[] {
  const measured = computeSpecBoundingBoxCm(spec);
  const scaleX = widthCm / Math.max(1, measured.widthCm);
  const scaleY = heightCm / Math.max(1, measured.heightCm);

  const sorted = [...spec.parts].sort((a, b) => a.zCm - b.zCm);
  return sorted.map((p) => {
    const scaledW = Math.max(2, p.wCm * scaleX);
    const scaledH = Math.max(2, p.hCm * scaleY);
    return {
      id: p.id,
      cx: p.xCm * scaleX,
      yBottomCm: Math.max(0, (p.yCm - p.hCm * 0.5) * scaleY),
      wCm: scaledW,
      hCm: scaledH,
      color: p.color,
      opacity: p.finish === 'glass' ? Math.min(p.opacity ?? 0.5, 0.55) : p.opacity ?? 0.92,
      isRound: p.shape === 'sphere' || p.shape === 'cone' || p.shape === 'torus',
    };
  });
}

export function createElementFromCustomComponent(params: {
  template: CustomComponentTemplate;
  project: FloorplanProject;
  solved: SolvedFloorplan;
  selectedEdgeId?: string | null;
  layerFilter?: string;
}): FloorplanElement {
  const { template, project, solved, selectedEdgeId, layerFilter } = params;
  const targetEdgeId =
    selectedEdgeId || project.edges[0]?.id || project.interiorWalls?.[0]?.id || '';
  const placement =
    template.defaultPlacement === 'wall' && targetEdgeId ? 'wall' : 'free';

  const baseLayers = getEffectiveLayers(project.layers);
  const categoryLayerId = `layer-${template.category}`;
  const defaultLayerId = baseLayers.some((l) => l.id === categoryLayerId)
    ? categoryLayerId
    : getDefaultLayerIdForKind('custom_component', baseLayers);
  const assignedLayerId =
    layerFilter && layerFilter !== 'all' && baseLayers.some((l) => l.id === layerFilter)
      ? layerFilter
      : defaultLayerId;

  const freeCount = project.elements.filter((e) => e.placement === 'free').length;
  const staggerX = ((freeCount % 3) - 1) * 55;
  const staggerY = ((Math.floor(freeCount / 3) % 3) - 1) * 55;

  return {
    id: `el-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    kind: 'custom_component',
    name: template.name,
    placement,
    edgeId: targetEdgeId,
    offsetCm: 30,
    xCm: Math.round(solved.bounds.centerX + staggerX),
    yCm: Math.round(solved.bounds.centerY + staggerY),
    rotationDeg: 0,
    widthCm: template.widthCm,
    depthCm: template.depthCm,
    heightCm: template.heightCm,
    elevationCm: template.elevationCm,
    side: 'inside',
    layerId: assignedLayerId,
    ...(template.color ? { color: sanitizeHexColor(template.color) } : {}),
    customComponentId: template.id,
    customComponentSpec: sanitizeCustomComponentSpec(template.spec, {
      widthCm: template.widthCm,
      depthCm: template.depthCm,
      heightCm: template.heightCm,
    }),
  };
}

export function buildStarterComponentPresets(): CustomComponentTemplate[] {
  const now = Date.now();
  return [
    {
      id: 'preset-comp-dining-table',
      name: '北歐圓弧實木餐桌',
      category: 'furniture',
      prompt: '一張 140×85cm 北歐淺橡木圓角長餐桌，搭配四支斜角實木桌腳與下方補強橫撐',
      widthCm: 140,
      depthCm: 85,
      heightCm: 75,
      elevationCm: 0,
      defaultPlacement: 'free',
      spec: {
        summary: '淺橡木桌面搭配四支斜角實木桌腳與結構橫框',
        parts: [
          {
            id: 'top',
            name: '實木桌面',
            shape: 'box',
            xCm: 0,
            yCm: 73,
            zCm: 0,
            wCm: 140,
            dCm: 85,
            hCm: 4,
            color: '#d9b382',
            finish: 'wood',
          },
          {
            id: 'apron',
            name: '桌下圍框',
            shape: 'box',
            xCm: 0,
            yCm: 68,
            zCm: 0,
            wCm: 122,
            dCm: 68,
            hCm: 6,
            color: '#b88e5a',
            finish: 'wood',
          },
          {
            id: 'leg-fl',
            name: '左前桌腳',
            shape: 'cylinder',
            xCm: -58,
            yCm: 35.5,
            zCm: 32,
            wCm: 5.5,
            dCm: 5.5,
            hCm: 71,
            rotXDeg: 4,
            rotZDeg: -4,
            color: '#a67b48',
            finish: 'wood',
          },
          {
            id: 'leg-fr',
            name: '右前桌腳',
            shape: 'cylinder',
            xCm: 58,
            yCm: 35.5,
            zCm: 32,
            wCm: 5.5,
            dCm: 5.5,
            hCm: 71,
            rotXDeg: 4,
            rotZDeg: 4,
            color: '#a67b48',
            finish: 'wood',
          },
          {
            id: 'leg-bl',
            name: '左後桌腳',
            shape: 'cylinder',
            xCm: -58,
            yCm: 35.5,
            zCm: -32,
            wCm: 5.5,
            dCm: 5.5,
            hCm: 71,
            rotXDeg: -4,
            rotZDeg: -4,
            color: '#a67b48',
            finish: 'wood',
          },
          {
            id: 'leg-br',
            name: '右後桌腳',
            shape: 'cylinder',
            xCm: 58,
            yCm: 35.5,
            zCm: -32,
            wCm: 5.5,
            dCm: 5.5,
            hCm: 71,
            rotXDeg: -4,
            rotZDeg: 4,
            color: '#a67b48',
            finish: 'wood',
          },
        ],
      },
      createdAtMs: now,
      updatedAtMs: now,
    },
    {
      id: 'preset-comp-lounge-chair',
      name: '現代布面單人扶手椅',
      category: 'furniture',
      prompt: '一張現代簡約單人休閒扶手椅，深灰綠布面坐墊與厚實靠背，搭配霧黑金屬細腳與兩側扶手',
      widthCm: 78,
      depthCm: 80,
      heightCm: 78,
      elevationCm: 0,
      defaultPlacement: 'free',
      spec: {
        summary: '布面坐墊、傾斜靠背、雙側扶手與金屬腳座',
        parts: [
          {
            id: 'seat',
            name: '主坐墊',
            shape: 'box',
            xCm: 0,
            yCm: 34,
            zCm: 4,
            wCm: 62,
            dCm: 64,
            hCm: 16,
            color: '#475569',
            finish: 'matte',
          },
          {
            id: 'back',
            name: '傾斜椅背',
            shape: 'box',
            xCm: 0,
            yCm: 57,
            zCm: -26,
            wCm: 62,
            dCm: 16,
            hCm: 42,
            rotXDeg: -10,
            color: '#475569',
            finish: 'matte',
          },
          {
            id: 'arm-l',
            name: '左側扶手',
            shape: 'box',
            xCm: -34,
            yCm: 43,
            zCm: -2,
            wCm: 10,
            dCm: 72,
            hCm: 34,
            color: '#334155',
            finish: 'matte',
          },
          {
            id: 'arm-r',
            name: '右側扶手',
            shape: 'box',
            xCm: 34,
            yCm: 43,
            zCm: -2,
            wCm: 10,
            dCm: 72,
            hCm: 34,
            color: '#334155',
            finish: 'matte',
          },
          {
            id: 'leg-fl',
            name: '左前金屬腳',
            shape: 'cylinder',
            xCm: -31,
            yCm: 13,
            zCm: 29,
            wCm: 3.5,
            dCm: 3.5,
            hCm: 26,
            color: '#1e293b',
            finish: 'metal',
          },
          {
            id: 'leg-fr',
            name: '右前金屬腳',
            shape: 'cylinder',
            xCm: 31,
            yCm: 13,
            zCm: 29,
            wCm: 3.5,
            dCm: 3.5,
            hCm: 26,
            color: '#1e293b',
            finish: 'metal',
          },
          {
            id: 'leg-bl',
            name: '左後金屬腳',
            shape: 'cylinder',
            xCm: -31,
            yCm: 13,
            zCm: -29,
            wCm: 3.5,
            dCm: 3.5,
            hCm: 26,
            color: '#1e293b',
            finish: 'metal',
          },
          {
            id: 'leg-br',
            name: '右後金屬腳',
            shape: 'cylinder',
            xCm: 31,
            yCm: 13,
            zCm: -29,
            wCm: 3.5,
            dCm: 3.5,
            hCm: 26,
            color: '#1e293b',
            finish: 'metal',
          },
        ],
      },
      createdAtMs: now,
      updatedAtMs: now,
    },
    {
      id: 'preset-comp-medical-cart',
      name: '護理工作推車',
      category: 'medical',
      prompt: '一台醫院病房使用的不鏽鋼雙層護理推車，含頂部扶手推把、兩層托盤、下方抽屜與四顆萬向輪',
      widthCm: 68,
      depthCm: 48,
      heightCm: 92,
      elevationCm: 0,
      defaultPlacement: 'free',
      spec: {
        summary: '不鏽鋼立柱、雙層置物平台、抽屜盒與四輪底座',
        parts: [
          {
            id: 'top-tray',
            name: '上層工作檯面',
            shape: 'box',
            xCm: 0,
            yCm: 80,
            zCm: 0,
            wCm: 64,
            dCm: 46,
            hCm: 4,
            color: '#f8fafc',
            finish: 'metal',
          },
          {
            id: 'drawer',
            name: '藥品抽屜盒',
            shape: 'box',
            xCm: 0,
            yCm: 69,
            zCm: 0,
            wCm: 58,
            dCm: 42,
            hCm: 14,
            color: '#bae6fd',
            finish: 'matte',
          },
          {
            id: 'bottom-tray',
            name: '下層置物盤',
            shape: 'box',
            xCm: 0,
            yCm: 22,
            zCm: 0,
            wCm: 64,
            dCm: 46,
            hCm: 4,
            color: '#e2e8f0',
            finish: 'metal',
          },
          {
            id: 'handle-bar',
            name: '頂部推把',
            shape: 'cylinder',
            xCm: 33,
            yCm: 90,
            zCm: 0,
            wCm: 3,
            dCm: 3,
            hCm: 44,
            rotXDeg: 90,
            color: '#94a3b8',
            finish: 'metal',
          },
          {
            id: 'post-fl',
            name: '左前立柱',
            shape: 'cylinder',
            xCm: -30,
            yCm: 44,
            zCm: 21,
            wCm: 3,
            dCm: 3,
            hCm: 72,
            color: '#cbd5e1',
            finish: 'metal',
          },
          {
            id: 'post-fr',
            name: '右前立柱',
            shape: 'cylinder',
            xCm: 30,
            yCm: 48,
            zCm: 21,
            wCm: 3,
            dCm: 3,
            hCm: 80,
            color: '#cbd5e1',
            finish: 'metal',
          },
          {
            id: 'post-bl',
            name: '左後立柱',
            shape: 'cylinder',
            xCm: -30,
            yCm: 44,
            zCm: -21,
            wCm: 3,
            dCm: 3,
            hCm: 72,
            color: '#cbd5e1',
            finish: 'metal',
          },
          {
            id: 'post-br',
            name: '右後立柱',
            shape: 'cylinder',
            xCm: 30,
            yCm: 48,
            zCm: -21,
            wCm: 3,
            dCm: 3,
            hCm: 80,
            color: '#cbd5e1',
            finish: 'metal',
          },
          {
            id: 'wheel-fl',
            name: '左前滾輪',
            shape: 'sphere',
            xCm: -30,
            yCm: 4,
            zCm: 21,
            wCm: 8,
            dCm: 8,
            hCm: 8,
            color: '#334155',
            finish: 'matte',
          },
          {
            id: 'wheel-fr',
            name: '右前滾輪',
            shape: 'sphere',
            xCm: 30,
            yCm: 4,
            zCm: 21,
            wCm: 8,
            dCm: 8,
            hCm: 8,
            color: '#334155',
            finish: 'matte',
          },
          {
            id: 'wheel-bl',
            name: '左後滾輪',
            shape: 'sphere',
            xCm: -30,
            yCm: 4,
            zCm: -21,
            wCm: 8,
            dCm: 8,
            hCm: 8,
            color: '#334155',
            finish: 'matte',
          },
          {
            id: 'wheel-br',
            name: '右後滾輪',
            shape: 'sphere',
            xCm: 30,
            yCm: 4,
            zCm: -21,
            wCm: 8,
            dCm: 8,
            hCm: 8,
            color: '#334155',
            finish: 'matte',
          },
        ],
      },
      createdAtMs: now,
      updatedAtMs: now,
    },
    {
      id: 'preset-comp-pendant-lamp',
      name: '極簡造型吊燈',
      category: 'lighting',
      prompt: '一盞直徑45cm的現代霧金圓錐罩餐桌吊燈，上方有圓形吸頂座與金屬吊桿，內部有暖白球型燈泡',
      widthCm: 46,
      depthCm: 46,
      heightCm: 65,
      elevationCm: 185,
      defaultPlacement: 'free',
      spec: {
        summary: '吸頂圓盤、吊桿、霧金錐形燈罩與暖白光源球體',
        parts: [
          {
            id: 'canopy',
            name: '吸頂底座',
            shape: 'cylinder',
            xCm: 0,
            yCm: 63,
            zCm: 0,
            wCm: 14,
            dCm: 14,
            hCm: 4,
            color: '#1e293b',
            finish: 'metal',
          },
          {
            id: 'rod',
            name: '金屬吊桿',
            shape: 'cylinder',
            xCm: 0,
            yCm: 44,
            zCm: 0,
            wCm: 2.4,
            dCm: 2.4,
            hCm: 36,
            color: '#d97706',
            finish: 'metal',
          },
          {
            id: 'shade',
            name: '圓錐燈罩',
            shape: 'cone',
            xCm: 0,
            yCm: 16,
            zCm: 0,
            wCm: 46,
            dCm: 46,
            hCm: 24,
            color: '#f59e0b',
            finish: 'metal',
          },
          {
            id: 'bulb',
            name: '暖白燈泡',
            shape: 'sphere',
            xCm: 0,
            yCm: 7,
            zCm: 0,
            wCm: 12,
            dCm: 12,
            hCm: 12,
            color: '#fef08a',
            finish: 'glass',
            opacity: 0.9,
          },
        ],
      },
      createdAtMs: now,
      updatedAtMs: now,
    },
  ];
}

export function loadLocalCustomComponents(): CustomComponentTemplate[] {
  if (typeof window === 'undefined' || !window.localStorage) return [];
  try {
    const raw = window.localStorage.getItem(CUSTOM_COMPONENT_LOCAL_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    const list: CustomComponentTemplate[] = [];
    parsed.forEach((item, idx) => {
      const sanitized = sanitizeCustomComponentTemplate(item, `comp-local-${idx + 1}`);
      if (sanitized) list.push(sanitized);
    });
    return list;
  } catch {
    return [];
  }
}

export function saveLocalCustomComponents(
  templates: ReadonlyArray<CustomComponentTemplate>
): void {
  if (typeof window === 'undefined' || !window.localStorage) return;
  try {
    const clean = templates
      .slice(0, 60)
      .map((t, idx) => sanitizeCustomComponentTemplate(t, `comp-${idx + 1}`))
      .filter((t): t is CustomComponentTemplate => Boolean(t));
    window.localStorage.setItem(CUSTOM_COMPONENT_LOCAL_STORAGE_KEY, JSON.stringify(clean));
  } catch {
    // Ignore storage quota / private mode failures
  }
}

export function mergeCustomComponentLibraries(
  localList: ReadonlyArray<CustomComponentTemplate>,
  cloudList: ReadonlyArray<CustomComponentTemplate>
): CustomComponentTemplate[] {
  const byId = new Map<string, CustomComponentTemplate>();
  for (const item of localList) {
    byId.set(item.id, item);
  }
  for (const item of cloudList) {
    const prev = byId.get(item.id);
    if (!prev || item.updatedAtMs >= prev.updatedAtMs) {
      byId.set(item.id, item);
    }
  }
  return Array.from(byId.values()).sort((a, b) => b.updatedAtMs - a.updatedAtMs);
}
