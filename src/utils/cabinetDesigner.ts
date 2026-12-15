import type {
  CabinetBaseKind,
  CabinetDoorMode,
  CabinetSpec,
  CustomCabinetTemplate,
  ElementKind,
  FloorplanElement,
  FloorplanProject,
  KitchenCounterShape,
  KitchenModuleKind,
  KitchenSinkPosition,
  SolvedFloorplan,
} from '../types/floorplan';
import {
  getDefaultLayerIdForKind,
  getEffectiveLayers,
  sanitizeHexColor,
} from './floorplanGeometry';

export const CABINET_LOCAL_STORAGE_KEY = 'floorplan_custom_cabinets_v1';

export const ALLOWED_CABINET_DOOR_MODES: ReadonlyArray<CabinetDoorMode> = [
  'none',
  'single-left',
  'single-right',
  'double',
];

export const ALLOWED_CABINET_BASE_KINDS: ReadonlyArray<CabinetBaseKind> = [
  'cabinet',
  'wall_cabinet',
  'kitchen_counter',
];

export const ALLOWED_KITCHEN_SHAPES: ReadonlyArray<KitchenCounterShape> = [
  'straight',
  'l-left',
  'l-right',
];

export const ALLOWED_KITCHEN_SINK_POSITIONS: ReadonlyArray<KitchenSinkPosition> = [
  'none',
  'left',
  'center',
  'right',
];

export const ALLOWED_KITCHEN_MODULE_KINDS: ReadonlyArray<KitchenModuleKind> = [
  'drawers',
  'double-door',
  'single-left',
  'single-right',
  'corner',
  'open',
  'knee-space',
];

export const KITCHEN_MODULE_LABELS: Record<KitchenModuleKind, string> = {
  drawers: '抽屜櫃',
  'double-door': '左右雙開',
  'single-left': '單開(左)',
  'single-right': '單開(右)',
  corner: '轉角L櫃',
  open: '開放層架',
  'knee-space': '無障礙下凹空間',
};

export const KITCHEN_SINK_POSITION_LABELS: Record<KitchenSinkPosition, string> = {
  none: '無水槽',
  left: '左側水櫃',
  center: '中間水櫃',
  right: '右側水櫃',
};

export const KITCHEN_SHAPE_LABELS: Record<KitchenCounterShape, string> = {
  straight: '一字型',
  'l-left': '轉角 L 型 (左轉)',
  'l-right': '轉角 L 型 (右轉)',
};

export function isCabinetElementKind(kind: ElementKind): kind is CabinetBaseKind {
  return kind === 'cabinet' || kind === 'wall_cabinet' || kind === 'kitchen_counter';
}

export function resolveCabinetBaseKind(kind: unknown): CabinetBaseKind {
  if (kind === 'wall_cabinet' || kind === 'kitchen_counter' || kind === 'cabinet') {
    return kind;
  }
  return 'cabinet';
}

export function getDefaultCabinetSpec(
  baseKind: CabinetBaseKind = 'cabinet',
  widthCm = 90
): CabinetSpec {
  if (baseKind === 'wall_cabinet') {
    return {
      drawerCount: 0,
      doorMode: widthCm >= 75 ? 'double' : 'single-left',
      shelfCount: 1,
      hasHangingRod: false,
      hasSink: false,
    };
  }
  if (baseKind === 'kitchen_counter') {
    return {
      drawerCount: 1,
      doorMode: widthCm >= 75 ? 'double' : 'single-left',
      shelfCount: 1,
      hasHangingRod: false,
      hasSink: true,
      sinkPosition: 'left',
      kitchenShape: 'straight',
      kitchenModules:
        widthCm >= 150
          ? ['double-door', 'drawers', 'double-door']
          : ['double-door', 'drawers'],
    };
  }
  return {
    drawerCount: 0,
    doorMode: widthCm >= 75 ? 'double' : 'single-left',
    shelfCount: 2,
    hasHangingRod: false,
    hasSink: false,
  };
}

export function sanitizeCabinetSpec(
  raw: unknown,
  fallbackKind: CabinetBaseKind = 'cabinet',
  widthCm = 90
): CabinetSpec {
  const base = getDefaultCabinetSpec(fallbackKind, widthCm);
  if (!raw || typeof raw !== 'object') {
    return base;
  }
  const obj = raw as Record<string, unknown>;
  const drawerRaw =
    typeof obj.drawerCount === 'number' && Number.isFinite(obj.drawerCount)
      ? Math.round(obj.drawerCount)
      : base.drawerCount;
  const shelfRaw =
    typeof obj.shelfCount === 'number' && Number.isFinite(obj.shelfCount)
      ? Math.round(obj.shelfCount)
      : base.shelfCount;
  const doorMode: CabinetDoorMode = ALLOWED_CABINET_DOOR_MODES.includes(
    obj.doorMode as CabinetDoorMode
  )
    ? (obj.doorMode as CabinetDoorMode)
    : base.doorMode;

  const hasExplicitSinkPos = ALLOWED_KITCHEN_SINK_POSITIONS.includes(
    obj.sinkPosition as KitchenSinkPosition
  );
  const sinkPosition = hasExplicitSinkPos
    ? (obj.sinkPosition as KitchenSinkPosition)
    : undefined;

  const hasSink = sinkPosition
    ? sinkPosition !== 'none'
    : typeof obj.hasSink === 'boolean'
      ? obj.hasSink
      : base.hasSink;

  const out: CabinetSpec = {
    drawerCount: Math.max(0, Math.min(6, drawerRaw)),
    doorMode,
    shelfCount: Math.max(0, Math.min(8, shelfRaw)),
    hasHangingRod:
      typeof obj.hasHangingRod === 'boolean' ? obj.hasHangingRod : base.hasHangingRod,
    hasSink,
  };

  if (sinkPosition) {
    out.sinkPosition = sinkPosition;
  }

  if (ALLOWED_KITCHEN_SHAPES.includes(obj.kitchenShape as KitchenCounterShape)) {
    out.kitchenShape = obj.kitchenShape as KitchenCounterShape;
  }

  if (
    out.kitchenShape &&
    out.kitchenShape !== 'straight' &&
    typeof obj.cornerWingCm === 'number' &&
    Number.isFinite(obj.cornerWingCm)
  ) {
    out.cornerWingCm = Math.max(60, Math.min(320, Math.round(obj.cornerWingCm * 10) / 10));
  } else if (out.kitchenShape && out.kitchenShape !== 'straight') {
    out.cornerWingCm = 160;
  }

  if (Array.isArray(obj.kitchenModules) && obj.kitchenModules.length > 0) {
    const validModules = obj.kitchenModules
      .filter((m): m is KitchenModuleKind =>
        ALLOWED_KITCHEN_MODULE_KINDS.includes(m as KitchenModuleKind)
      )
      .slice(0, 6);
    if (validModules.length > 0) {
      out.kitchenModules = validModules;
    }
  }

  if (typeof obj.hasCooktop === 'boolean') {
    out.hasCooktop = obj.hasCooktop;
  }

  if (obj.hasFaucetPracticeBoard === true) {
    out.hasFaucetPracticeBoard = true;
  }

  if (obj.hasUpperCabinets === true) {
    out.hasUpperCabinets = true;
    out.upperDoorMode = ALLOWED_CABINET_DOOR_MODES.includes(obj.upperDoorMode as CabinetDoorMode)
      ? (obj.upperDoorMode as CabinetDoorMode)
      : 'double';
    out.upperHeightCm =
      typeof obj.upperHeightCm === 'number' && Number.isFinite(obj.upperHeightCm)
        ? Math.max(35, Math.min(120, Math.round(obj.upperHeightCm * 10) / 10))
        : 70;
    out.upperDepthCm =
      typeof obj.upperDepthCm === 'number' && Number.isFinite(obj.upperDepthCm)
        ? Math.max(20, Math.min(55, Math.round(obj.upperDepthCm * 10) / 10))
        : 35;
    out.upperElevationCm =
      typeof obj.upperElevationCm === 'number' && Number.isFinite(obj.upperElevationCm)
        ? Math.max(115, Math.min(240, Math.round(obj.upperElevationCm * 10) / 10))
        : 145;
    if (obj.hasPullDownRack === true) {
      out.hasPullDownRack = true;
    }
  }

  return out;
}

export function resolveCabinetSpecForElement(
  element: Pick<FloorplanElement, 'kind' | 'widthCm' | 'cabinetSpec'>
): CabinetSpec {
  const baseKind = resolveCabinetBaseKind(element.kind);
  return sanitizeCabinetSpec(element.cabinetSpec, baseKind, element.widthCm);
}

export function resolveSinkPositionForSpec(
  spec: CabinetSpec,
  fallbackHasCooktop = false
): KitchenSinkPosition {
  if (spec.sinkPosition) {
    return spec.hasSink ? spec.sinkPosition : 'none';
  }
  if (!spec.hasSink) return 'none';
  return fallbackHasCooktop ? 'left' : 'center';
}

export function isCabinetSpecInteractable(spec: CabinetSpec): boolean {
  if (spec.doorMode !== 'none' || spec.drawerCount > 0) {
    return true;
  }
  if (spec.kitchenModules && spec.kitchenModules.some((m) => m !== 'open' && m !== 'knee-space')) {
    return true;
  }
  if (spec.kitchenShape && spec.kitchenShape !== 'straight') {
    return true;
  }
  if (spec.hasUpperCabinets && ((spec.upperDoorMode ?? 'double') !== 'none' || spec.hasPullDownRack)) {
    return true;
  }
  return false;
}

export function formatCabinetDoorModeLabel(doorMode: CabinetDoorMode): string {
  switch (doorMode) {
    case 'none':
      return '無門扇(開放)';
    case 'single-left':
      return '單開(左開)';
    case 'single-right':
      return '單開(右開)';
    case 'double':
      return '雙開門';
  }
}

export function formatCabinetSpecSummary(spec: CabinetSpec): string {
  const parts: string[] = [];
  if (spec.kitchenShape && spec.kitchenShape !== 'straight') {
    parts.push(
      `${KITCHEN_SHAPE_LABELS[spec.kitchenShape]}${
        spec.cornerWingCm ? `(${Math.round(spec.cornerWingCm)}cm)` : ''
      }`
    );
  }
  if (spec.kitchenModules && spec.kitchenModules.length > 0) {
    parts.push(spec.kitchenModules.map((m) => KITCHEN_MODULE_LABELS[m]).join('+'));
  } else {
    parts.push(formatCabinetDoorModeLabel(spec.doorMode));
    if (spec.drawerCount > 0) parts.push(`${spec.drawerCount}抽屜`);
    if (spec.shelfCount > 0) parts.push(`${spec.shelfCount}隔層`);
    if (spec.hasHangingRod) parts.push('掛衣桿');
  }
  if (spec.hasSink) {
    const pos = resolveSinkPositionForSpec(spec);
    parts.push(pos === 'center' ? '含水槽' : KITCHEN_SINK_POSITION_LABELS[pos]);
  }
  if (spec.hasCooktop) {
    parts.push('IH爐');
  }
  if (spec.hasFaucetPracticeBoard) {
    parts.push('開關練習板');
  }
  if (spec.hasUpperCabinets) {
    parts.push(
      `含吊櫃組合(${formatCabinetDoorModeLabel(spec.upperDoorMode ?? 'double')}${
        spec.hasPullDownRack ? '+升降下拉籃' : ''
      })`
    );
  }
  return parts.join(' · ');
}

export function sanitizeCustomCabinetTemplate(
  raw: unknown,
  fallbackId = `cab-${Date.now().toString(36)}`
): CustomCabinetTemplate | null {
  if (!raw || typeof raw !== 'object') return null;
  const obj = raw as Record<string, unknown>;
  const idRaw = typeof obj.id === 'string' ? obj.id.trim() : '';
  const id = (idRaw || fallbackId).replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 80) || fallbackId;
  const baseKind = resolveCabinetBaseKind(obj.baseKind);
  const nameRaw = typeof obj.name === 'string' ? obj.name.trim() : '';
  const name = (nameRaw || '自訂櫃體').slice(0, 60);

  const finiteClamp = (val: unknown, fb: number, min: number, max: number) =>
    typeof val === 'number' && Number.isFinite(val)
      ? Math.max(min, Math.min(max, Math.round(val * 10) / 10))
      : fb;

  const widthCm = finiteClamp(
    obj.widthCm,
    baseKind === 'kitchen_counter' ? 180 : 90,
    20,
    600
  );
  const depthCm = finiteClamp(
    obj.depthCm,
    baseKind === 'wall_cabinet' ? 35 : 60,
    15,
    200
  );
  const heightCm = finiteClamp(
    obj.heightCm,
    baseKind === 'wall_cabinet' ? 70 : baseKind === 'kitchen_counter' ? 85 : 210,
    20,
    350
  );
  const elevationCm = finiteClamp(
    obj.elevationCm,
    baseKind === 'wall_cabinet' ? 145 : 0,
    0,
    300
  );
  const defaultPlacement = obj.defaultPlacement === 'free' ? 'free' : 'wall';
  const cleanColor = sanitizeHexColor(obj.color);
  const cabinetSpec = sanitizeCabinetSpec(obj.cabinetSpec, baseKind, widthCm);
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
    baseKind,
    widthCm,
    depthCm,
    heightCm,
    elevationCm,
    defaultPlacement,
    ...(cleanColor ? { color: cleanColor } : {}),
    cabinetSpec,
    createdAtMs,
    updatedAtMs,
  };
}

export interface CabinetDrawerLayoutItem {
  index: number;
  yCenterM: number;
  heightM: number;
  boxDepthM: number;
  openSlideZM: number;
}

export interface CabinetDoorLeafLayoutItem {
  partId: 'door-left' | 'door-right';
  label: string;
  hingeXM: number;
  leafCenterOffsetXM: number;
  leafWidthM: number;
  leafHeightM: number;
  centerYM: number;
  handleOffsetXM: number;
  closedAngleRad: number;
  openAngleRad: number;
}

export interface CabinetCompartmentLayout {
  wM: number;
  dM: number;
  hM: number;
  panelTM: number;
  plinthHM: number;
  topTrimHM: number;
  cavBottomYM: number;
  cavTopYM: number;
  cavHeightM: number;
  interiorWM: number;
  interiorDM: number;
  sinkRecessHM: number;
  drawers: CabinetDrawerLayoutItem[];
  upperBottomYM: number;
  upperTopYM: number;
  upperHeightM: number;
  doors: CabinetDoorLeafLayoutItem[];
  shelfYMs: number[];
  hangingRodYM: number | null;
}

export interface KitchenBayLayoutItem {
  index: number;
  moduleKind: KitchenModuleKind;
  centerXM: number;
  widthM: number;
  isCornerZone: boolean;
}

export interface KitchenModularLayout {
  isModular: boolean;
  kitchenShape: KitchenCounterShape;
  cornerWingM: number;
  sinkPosition: KitchenSinkPosition;
  sinkXM: number;
  sinkWidthM: number;
  bays: KitchenBayLayoutItem[];
  wingBays: KitchenBayLayoutItem[];
  upper: {
    enabled: boolean;
    doorMode: CabinetDoorMode;
    heightM: number;
    depthM: number;
    elevationM: number;
    bayCount: number;
    wingBayCount: number;
    hasPullDownRack: boolean;
    pullDownBayIndex: number | null;
  };
}

const CM_TO_M = 0.01;

/**
 * Pure deterministic layout math (meters) for cabinet carcass, bottom drawers,
 * hinged left/right/double doors, interior shelves, clothes hanging rod, and sink clearance.
 */
export function computeCabinetCompartmentLayout(params: {
  widthCm: number;
  depthCm: number;
  heightCm: number;
  baseKind: CabinetBaseKind;
  spec: CabinetSpec;
}): CabinetCompartmentLayout {
  const wM = Math.max(0.2, params.widthCm * CM_TO_M);
  const dM = Math.max(0.15, params.depthCm * CM_TO_M);
  const hM = Math.max(0.2, params.heightCm * CM_TO_M);
  const spec = sanitizeCabinetSpec(params.spec, params.baseKind, params.widthCm);

  const panelTM = Math.min(0.022, wM * 0.06, dM * 0.08);
  const plinthHM =
    params.baseKind === 'wall_cabinet' ? 0 : Math.min(0.085, hM * 0.11);
  const topTrimHM =
    spec.hasSink || params.baseKind === 'kitchen_counter'
      ? Math.min(0.036, hM * 0.08)
      : Math.min(0.024, hM * 0.06);

  const cavBottomYM = plinthHM + panelTM;
  const cavTopYM = Math.max(cavBottomYM + 0.08, hM - topTrimHM);
  const cavHeightM = Math.max(0.08, cavTopYM - cavBottomYM);

  const interiorWM = Math.max(0.08, wM - panelTM * 2);
  const interiorDM = Math.max(0.08, dM - panelTM * 2.2);

  const sinkRecessHM = spec.hasSink ? Math.min(0.16, cavHeightM * 0.34) : 0;

  // 1. Drawer stack (bottom compartment)
  const drawers: CabinetDrawerLayoutItem[] = [];
  let drawerZoneHM = 0;

  if (spec.drawerCount > 0) {
    const hasUpperFeatures =
      spec.doorMode !== 'none' || spec.shelfCount > 0 || spec.hasHangingRod;
    const maxDrawerRatio = hasUpperFeatures ? 0.56 : 0.94;
    const idealPerDrawer = Math.min(0.22, Math.max(0.11, cavHeightM * 0.16));
    const maxAllowedTotal = Math.max(0.1, (cavHeightM - sinkRecessHM * 0.4) * maxDrawerRatio);
    drawerZoneHM = Math.min(maxAllowedTotal, idealPerDrawer * spec.drawerCount);
    const gapM = 0.008;
    const perDrawerH = Math.max(
      0.045,
      (drawerZoneHM - gapM * (spec.drawerCount + 1)) / spec.drawerCount
    );
    const boxDepthM = Math.max(0.08, interiorDM - 0.02);
    const openSlideZM = Math.max(0.07, Math.min(dM * 0.62, 0.38));

    for (let i = 0; i < spec.drawerCount; i++) {
      const yCenterM =
        cavBottomYM + gapM + perDrawerH * 0.5 + i * (perDrawerH + gapM);
      drawers.push({
        index: i,
        yCenterM,
        heightM: perDrawerH,
        boxDepthM,
        openSlideZM,
      });
    }
  }

  // 2. Upper compartment (above drawers)
  const upperBottomYM = cavBottomYM + drawerZoneHM;
  const upperTopYM = cavTopYM;
  const upperHeightM = Math.max(0, upperTopYM - upperBottomYM);

  // 3. Hinged Doors across upper compartment (front faces +Z)
  const doors: CabinetDoorLeafLayoutItem[] = [];
  if (spec.doorMode !== 'none' && upperHeightM >= 0.09) {
    const doorGap = 0.01;
    const doorH = Math.max(0.07, upperHeightM - 0.014);
    const centerYM = upperBottomYM + upperHeightM * 0.5;
    const swingAngleRad = 1.78; // ~102 deg outward toward +Z

    if (spec.doorMode === 'single-left' || spec.doorMode === 'single-right') {
      const leafW = Math.max(0.1, wM - doorGap * 2);
      if (spec.doorMode === 'single-left') {
        doors.push({
          partId: 'door-left',
          label: '左開門',
          hingeXM: -wM * 0.5 + doorGap,
          leafCenterOffsetXM: leafW * 0.5,
          leafWidthM: leafW,
          leafHeightM: doorH,
          centerYM,
          handleOffsetXM: leafW * 0.36,
          closedAngleRad: 0,
          openAngleRad: -swingAngleRad,
        });
      } else {
        doors.push({
          partId: 'door-right',
          label: '右開門',
          hingeXM: wM * 0.5 - doorGap,
          leafCenterOffsetXM: -leafW * 0.5,
          leafWidthM: leafW,
          leafHeightM: doorH,
          centerYM,
          handleOffsetXM: -leafW * 0.36,
          closedAngleRad: 0,
          openAngleRad: swingAngleRad,
        });
      }
    } else if (spec.doorMode === 'double') {
      const leafW = Math.max(0.07, (wM - doorGap * 3) * 0.5);
      doors.push({
        partId: 'door-left',
        label: '左門片',
        hingeXM: -wM * 0.5 + doorGap,
        leafCenterOffsetXM: leafW * 0.5,
        leafWidthM: leafW,
        leafHeightM: doorH,
        centerYM,
        handleOffsetXM: leafW * 0.36,
        closedAngleRad: 0,
        openAngleRad: -swingAngleRad,
      });
      doors.push({
        partId: 'door-right',
        label: '右門片',
        hingeXM: wM * 0.5 - doorGap,
        leafCenterOffsetXM: -leafW * 0.5,
        leafWidthM: leafW,
        leafHeightM: doorH,
        centerYM,
        handleOffsetXM: -leafW * 0.36,
        closedAngleRad: 0,
        openAngleRad: swingAngleRad,
      });
    }
  }

  // 4. Hanging rod near top of upper compartment
  const rodClearTopYM = upperTopYM - sinkRecessHM;
  let hangingRodYM: number | null = null;
  if (spec.hasHangingRod && rodClearTopYM - upperBottomYM >= 0.32) {
    hangingRodYM = rodClearTopYM - 0.085;
  }

  // 5. Interior shelves inside usable upper compartment
  const shelfYMs: number[] = [];
  const shelfTopLimitYM =
    hangingRodYM !== null ? Math.min(rodClearTopYM, hangingRodYM - 0.16) : rodClearTopYM;
  const shelfSpanHM = shelfTopLimitYM - upperBottomYM;
  if (spec.shelfCount > 0 && shelfSpanHM >= 0.12) {
    for (let s = 1; s <= spec.shelfCount; s++) {
      const y = upperBottomYM + (shelfSpanHM * s) / (spec.shelfCount + 1);
      shelfYMs.push(y);
    }
  }

  return {
    wM,
    dM,
    hM,
    panelTM,
    plinthHM,
    topTrimHM,
    cavBottomYM,
    cavTopYM,
    cavHeightM,
    interiorWM,
    interiorDM,
    sinkRecessHM,
    drawers,
    upperBottomYM,
    upperTopYM,
    upperHeightM,
    doors,
    shelfYMs,
    hangingRodYM,
  };
}

/**
 * Computes multi-bay kitchen counter / wall-cabinet modular subdivision,
 * L-shaped corner wing bays, sink placement, and optional upper wall cabinets.
 */
export function computeKitchenModularLayout(params: {
  widthCm: number;
  depthCm: number;
  heightCm: number;
  baseKind: CabinetBaseKind;
  spec: CabinetSpec;
  includeCooktopIfKitchenDefault?: boolean;
}): KitchenModularLayout {
  const wM = Math.max(0.2, params.widthCm * CM_TO_M);
  const dM = Math.max(0.15, params.depthCm * CM_TO_M);
  const spec = sanitizeCabinetSpec(params.spec, params.baseKind, params.widthCm);
  const kitchenShape: KitchenCounterShape = spec.kitchenShape ?? 'straight';
  const isL = kitchenShape !== 'straight';
  const cornerWingM = isL
    ? Math.max(0.6, Math.min(3.2, (spec.cornerWingCm ?? 160) * CM_TO_M))
    : 0;

  const hasModules = Boolean(spec.kitchenModules && spec.kitchenModules.length > 0);
  const isModular = hasModules || isL || Boolean(spec.hasUpperCabinets);

  const modules: KitchenModuleKind[] =
    spec.kitchenModules && spec.kitchenModules.length > 0
      ? [...spec.kitchenModules]
      : [
          spec.drawerCount >= 2
            ? 'drawers'
            : spec.doorMode === 'single-left'
              ? 'single-left'
              : spec.doorMode === 'single-right'
                ? 'single-right'
                : spec.doorMode === 'none'
                  ? 'open'
                  : 'double-door',
        ];

  const count = modules.length;
  const bayWeights = modules.map((m) => (m === 'knee-space' ? 8 / 7 : 1));
  const totalWeight = bayWeights.reduce((acc, w) => acc + w, 0) || count;
  let cursorXM = -wM * 0.5;
  const bays: KitchenBayLayoutItem[] = modules.map((moduleKind, idx) => {
    const widthM = (wM * bayWeights[idx]) / totalWeight;
    const centerXM = cursorXM + widthM * 0.5;
    cursorXM += widthM;
    const isCornerZone =
      moduleKind === 'corner' ||
      (kitchenShape === 'l-left' && idx === 0) ||
      (kitchenShape === 'l-right' && idx === count - 1);
    return {
      index: idx,
      moduleKind,
      centerXM,
      widthM,
      isCornerZone,
    };
  });

  // L-shaped wing bays (oriented along wing's local X axis)
  const wingBays: KitchenBayLayoutItem[] = [];
  if (isL && cornerWingM >= 0.5) {
    const wingModules: KitchenModuleKind[] =
      cornerWingM >= 1.75
        ? ['double-door', 'drawers', 'single-right']
        : cornerWingM >= 1.15
          ? ['double-door', 'drawers']
          : ['double-door'];
    const wCount = wingModules.length;
    const eachW = cornerWingM / wCount;
    for (let i = 0; i < wCount; i++) {
      wingBays.push({
        index: i,
        moduleKind: wingModules[i],
        centerXM: -cornerWingM * 0.5 + eachW * (i + 0.5),
        widthM: eachW,
        isCornerZone: false,
      });
    }
  }

  // Sink placement along main run
  const sinkPosition = resolveSinkPositionForSpec(
    spec,
    Boolean(params.includeCooktopIfKitchenDefault)
  );
  const kneeBay = bays.find((b) => b.moduleKind === 'knee-space');
  const sinkWidthM = kneeBay
    ? Math.min(0.68, Math.max(0.36, kneeBay.widthM * 0.78))
    : Math.min(0.68, Math.max(0.32, wM * 0.28));
  let sinkXM = 0;
  if (sinkPosition === 'left') {
    if (kneeBay && kneeBay.centerXM <= 0) {
      sinkXM = kneeBay.centerXM;
    } else {
      const minSafeLeft =
        kitchenShape === 'l-left'
          ? -wM * 0.5 + dM + sinkWidthM * 0.52
          : -wM * 0.5 + sinkWidthM * 0.58;
      sinkXM = Math.min(0, Math.max(minSafeLeft, -wM * 0.3));
    }
  } else if (sinkPosition === 'right') {
    if (kneeBay && kneeBay.centerXM >= 0) {
      sinkXM = kneeBay.centerXM;
    } else {
      const maxSafeRight =
        kitchenShape === 'l-right'
          ? wM * 0.5 - dM - sinkWidthM * 0.52
          : wM * 0.5 - sinkWidthM * 0.58;
      sinkXM = Math.max(0, Math.min(maxSafeRight, wM * 0.3));
    }
  } else if (sinkPosition === 'center') {
    sinkXM = kneeBay ? kneeBay.centerXM : 0;
  }

  const upperEnabled = Boolean(spec.hasUpperCabinets);
  const upperDoorMode: CabinetDoorMode = spec.upperDoorMode ?? 'double';
  const upperHeightM = Math.max(0.35, Math.min(1.2, (spec.upperHeightCm ?? 70) * CM_TO_M));
  const upperDepthM = Math.max(0.2, Math.min(0.55, (spec.upperDepthCm ?? 35) * CM_TO_M));
  const upperElevationM = Math.max(1.15, Math.min(2.4, (spec.upperElevationCm ?? 145) * CM_TO_M));
  const hasPullDownRack = Boolean(upperEnabled && spec.hasPullDownRack);
  const upperBayCount =
    hasPullDownRack && bays.length >= 2 && bays.length <= 4
      ? bays.length
      : Math.max(1, Math.min(6, Math.round(wM / 0.65)));
  const wingUpperLenM = isL ? Math.max(0.4, cornerWingM + dM - upperDepthM) : 0;
  const wingBayCount = isL ? Math.max(1, Math.min(4, Math.round(wingUpperLenM / 0.65))) : 0;

  let pullDownBayIndex: number | null = null;
  if (hasPullDownRack && upperBayCount > 0) {
    if (sinkPosition === 'right') {
      pullDownBayIndex = upperBayCount - 1;
    } else if (sinkPosition === 'center') {
      pullDownBayIndex = Math.floor(upperBayCount / 2);
    } else {
      pullDownBayIndex = 0;
    }
  }

  return {
    isModular,
    kitchenShape,
    cornerWingM,
    sinkPosition,
    sinkXM,
    sinkWidthM,
    bays,
    wingBays,
    upper: {
      enabled: upperEnabled,
      doorMode: upperDoorMode,
      heightM: upperHeightM,
      depthM: upperDepthM,
      elevationM: upperElevationM,
      bayCount: upperBayCount,
      wingBayCount,
      hasPullDownRack,
      pullDownBayIndex,
    },
  };
}

export function createElementFromCabinetTemplate(
  template: CustomCabinetTemplate,
  project: FloorplanProject,
  solved: SolvedFloorplan,
  options: {
    selectedEdgeId?: string | null;
    layerFilter?: string;
    instanceSeq?: number;
  } = {}
): FloorplanElement | null {
  const targetEdgeId =
    options.selectedEdgeId ||
    project.edges[0]?.id ||
    project.interiorWalls?.[0]?.id ||
    '';
  if (!targetEdgeId && template.defaultPlacement === 'wall') {
    return null;
  }

  const baseLayers = getEffectiveLayers(project.layers);
  const assignedLayerId =
    options.layerFilter &&
    options.layerFilter !== 'all' &&
    baseLayers.some((l) => l.id === options.layerFilter)
      ? options.layerFilter
      : getDefaultLayerIdForKind(template.baseKind, baseLayers);

  const countSameTemplate = project.elements.filter(
    (e) => e.customCabinetId === template.id
  ).length;
  const seq = options.instanceSeq ?? countSameTemplate;
  const freeCount = project.elements.filter((e) => e.placement === 'free').length;
  const staggerX = ((freeCount % 3) - 1) * 65;
  const staggerY = ((Math.floor(freeCount / 3) % 3) - 1) * 65;

  const newId = `el-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
  const cleanColor = sanitizeHexColor(template.color);

  return {
    id: newId,
    kind: template.baseKind,
    name: template.name,
    placement: template.defaultPlacement,
    edgeId: targetEdgeId,
    offsetCm: Math.min(180, 20 + seq * 25),
    xCm: Math.round(solved.bounds.centerX) + staggerX,
    yCm: Math.round(solved.bounds.centerY) + staggerY,
    rotationDeg: 0,
    widthCm: template.widthCm,
    depthCm: template.depthCm,
    heightCm: template.heightCm,
    elevationCm: template.elevationCm,
    side: 'inside',
    layerId: assignedLayerId,
    ...(cleanColor ? { color: cleanColor } : {}),
    cabinetSpec: sanitizeCabinetSpec(
      template.cabinetSpec,
      template.baseKind,
      template.widthCm
    ),
    customCabinetId: template.id,
  };
}

export function buildStarterCabinetPresets(): CustomCabinetTemplate[] {
  const now = 1700000000000;
  return [
    {
      id: 'preset-wardrobe-rod',
      name: '雙開掛衣收納櫃',
      baseKind: 'cabinet',
      widthCm: 100,
      depthCm: 60,
      heightCm: 210,
      elevationCm: 0,
      defaultPlacement: 'wall',
      color: '#d9b382',
      cabinetSpec: {
        drawerCount: 2,
        doorMode: 'double',
        shelfCount: 1,
        hasHangingRod: true,
        hasSink: false,
      },
      createdAtMs: now,
      updatedAtMs: now,
    },
    {
      id: 'preset-vanity-sink',
      name: '浴櫃洗手台（雙抽+水槽）',
      baseKind: 'cabinet',
      widthCm: 90,
      depthCm: 52,
      heightCm: 82,
      elevationCm: 0,
      defaultPlacement: 'wall',
      color: '#f8fafc',
      cabinetSpec: {
        drawerCount: 2,
        doorMode: 'double',
        shelfCount: 1,
        hasHangingRod: false,
        hasSink: true,
      },
      createdAtMs: now,
      updatedAtMs: now,
    },
    {
      id: 'preset-chest-drawers',
      name: '四抽矮櫃（無門扇）',
      baseKind: 'cabinet',
      widthCm: 80,
      depthCm: 48,
      heightCm: 95,
      elevationCm: 0,
      defaultPlacement: 'wall',
      color: '#f3e8d2',
      cabinetSpec: {
        drawerCount: 4,
        doorMode: 'none',
        shelfCount: 0,
        hasHangingRod: false,
        hasSink: false,
      },
      createdAtMs: now,
      updatedAtMs: now,
    },
    {
      id: 'preset-single-right-tall',
      name: '單門右開儲物高櫃',
      baseKind: 'cabinet',
      widthCm: 55,
      depthCm: 58,
      heightCm: 210,
      elevationCm: 0,
      defaultPlacement: 'wall',
      color: '#d9b382',
      cabinetSpec: {
        drawerCount: 1,
        doorMode: 'single-right',
        shelfCount: 4,
        hasHangingRod: false,
        hasSink: false,
      },
      createdAtMs: now,
      updatedAtMs: now,
    },
    {
      id: 'preset-kitchen-straight-combo',
      name: '一字型廚具組合（含水槽+吊櫃）',
      baseKind: 'kitchen_counter',
      widthCm: 240,
      depthCm: 62,
      heightCm: 85,
      elevationCm: 0,
      defaultPlacement: 'wall',
      color: '#f5efe6',
      cabinetSpec: {
        drawerCount: 3,
        doorMode: 'double',
        shelfCount: 1,
        hasHangingRod: false,
        hasSink: true,
        sinkPosition: 'left',
        kitchenShape: 'straight',
        kitchenModules: ['double-door', 'drawers', 'single-left', 'double-door'],
        hasUpperCabinets: true,
        upperDoorMode: 'double',
        upperHeightCm: 70,
        upperDepthCm: 35,
        upperElevationCm: 145,
      },
      createdAtMs: now,
      updatedAtMs: now,
    },
    {
      id: 'preset-kitchen-l-corner',
      name: 'L 型轉角廚具組合（含吊櫃）',
      baseKind: 'kitchen_counter',
      widthCm: 240,
      depthCm: 62,
      heightCm: 85,
      elevationCm: 0,
      defaultPlacement: 'wall',
      color: '#f8fafc',
      cabinetSpec: {
        drawerCount: 3,
        doorMode: 'double',
        shelfCount: 1,
        hasHangingRod: false,
        hasSink: true,
        sinkPosition: 'left',
        kitchenShape: 'l-right',
        cornerWingCm: 165,
        kitchenModules: ['double-door', 'drawers', 'single-right', 'corner'],
        hasUpperCabinets: true,
        upperDoorMode: 'double',
        upperHeightCm: 72,
        upperDepthCm: 35,
        upperElevationCm: 145,
      },
      createdAtMs: now,
      updatedAtMs: now,
    },
    {
      id: 'preset-kitchen-prep-counter',
      name: '多抽屜單雙開備餐櫃（無水槽）',
      baseKind: 'kitchen_counter',
      widthCm: 180,
      depthCm: 60,
      heightCm: 85,
      elevationCm: 0,
      defaultPlacement: 'wall',
      color: '#e2e8f0',
      cabinetSpec: {
        drawerCount: 3,
        doorMode: 'double',
        shelfCount: 1,
        hasHangingRod: false,
        hasSink: false,
        sinkPosition: 'none',
        kitchenShape: 'straight',
        kitchenModules: ['drawers', 'double-door', 'single-right'],
      },
      createdAtMs: now,
      updatedAtMs: now,
    },
    {
      id: 'preset-kitchen-accessible-pac',
      name: '無障礙下凹式流理台 (150cm)',
      baseKind: 'kitchen_counter',
      widthCm: 150,
      depthCm: 60,
      heightCm: 82,
      elevationCm: 0,
      defaultPlacement: 'wall',
      color: '#d9b382',
      cabinetSpec: {
        drawerCount: 2,
        doorMode: 'double',
        shelfCount: 1,
        hasHangingRod: false,
        hasSink: true,
        sinkPosition: 'right',
        kitchenShape: 'straight',
        kitchenModules: ['drawers', 'knee-space'],
        hasCooktop: true,
        hasUpperCabinets: true,
        upperDoorMode: 'double',
        upperHeightCm: 80,
        upperDepthCm: 40,
        upperElevationCm: 152,
        hasPullDownRack: true,
        hasFaucetPracticeBoard: true,
      },
      createdAtMs: now,
      updatedAtMs: now,
    },
    {
      id: 'preset-kitchen-upper-combo',
      name: '廚房壁掛吊櫃組合（雙開+開放架）',
      baseKind: 'wall_cabinet',
      widthCm: 200,
      depthCm: 35,
      heightCm: 72,
      elevationCm: 145,
      defaultPlacement: 'wall',
      color: '#ffedd5',
      cabinetSpec: {
        drawerCount: 0,
        doorMode: 'double',
        shelfCount: 1,
        hasHangingRod: false,
        hasSink: false,
        kitchenShape: 'straight',
        kitchenModules: ['single-left', 'double-door', 'open', 'single-right'],
      },
      createdAtMs: now,
      updatedAtMs: now,
    },
  ];
}

export function getAccessibleKitchenCounterPreset(): CustomCabinetTemplate {
  const found = buildStarterCabinetPresets().find(
    (p) => p.id === 'preset-kitchen-accessible-pac'
  );
  if (found) return found;
  return buildStarterCabinetPresets()[0];
}

export function loadLocalCustomCabinets(): CustomCabinetTemplate[] {
  if (typeof window === 'undefined' || !window.localStorage) return [];
  try {
    const raw = window.localStorage.getItem(CABINET_LOCAL_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    const list: CustomCabinetTemplate[] = [];
    parsed.forEach((item, idx) => {
      const sanitized = sanitizeCustomCabinetTemplate(item, `cab-local-${idx + 1}`);
      if (sanitized) list.push(sanitized);
    });
    return list;
  } catch {
    return [];
  }
}

export function saveLocalCustomCabinets(templates: ReadonlyArray<CustomCabinetTemplate>): void {
  if (typeof window === 'undefined' || !window.localStorage) return;
  try {
    const clean = templates
      .slice(0, 60)
      .map((t, idx) => sanitizeCustomCabinetTemplate(t, `cab-${idx + 1}`))
      .filter((t): t is CustomCabinetTemplate => Boolean(t));
    window.localStorage.setItem(CABINET_LOCAL_STORAGE_KEY, JSON.stringify(clean));
  } catch {
    // Ignore storage quota / private mode failures
  }
}

export function mergeCustomCabinetLibraries(
  localList: ReadonlyArray<CustomCabinetTemplate>,
  cloudList: ReadonlyArray<CustomCabinetTemplate>
): CustomCabinetTemplate[] {
  const byId = new Map<string, CustomCabinetTemplate>();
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
