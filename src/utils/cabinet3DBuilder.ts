import * as THREE from 'three';
import type { CabinetBaseKind, CabinetDoorMode, CabinetSpec, KitchenModuleKind } from '../types/floorplan';
import {
  computeCabinetCompartmentLayout,
  computeKitchenModularLayout,
  sanitizeCabinetSpec,
  type KitchenBayLayoutItem,
} from './cabinetDesigner';

export interface CabinetPartInteractionMeta {
  elementId: string;
  partId: string;
  partType: 'door' | 'drawer' | 'lift-rack';
  label: string;
}

export interface CabinetInteractivePartHandle {
  elementId: string;
  partId: string;
  key: string;
  partType: 'door' | 'drawer' | 'lift-rack';
  label: string;
  pivot?: THREE.Group;
  closedAngleRad?: number;
  openAngleRad?: number;
  drawerGroup?: THREE.Group;
  liftRackGroup?: THREE.Group;
  closedZ?: number;
  openZ?: number;
  closedY?: number;
  openY?: number;
  currentProgress: number;
}

export function getCabinetPartKey(elementId: string, partId: string): string {
  return `${elementId}::${partId}`;
}

export function applyCabinetPartProgress(
  handle: CabinetInteractivePartHandle,
  progress: number
): void {
  const p = Math.max(0, Math.min(1, progress));
  handle.currentProgress = p;
  if (handle.partType === 'door' && handle.pivot) {
    handle.pivot.rotation.y = THREE.MathUtils.lerp(
      handle.closedAngleRad ?? 0,
      handle.openAngleRad ?? 0,
      p
    );
  } else if (handle.partType === 'drawer' && handle.drawerGroup) {
    handle.drawerGroup.position.z = THREE.MathUtils.lerp(
      handle.closedZ ?? 0,
      handle.openZ ?? 0.25,
      p
    );
  } else if (handle.partType === 'lift-rack' && handle.liftRackGroup) {
    handle.liftRackGroup.position.y = THREE.MathUtils.lerp(
      handle.closedY ?? 0,
      handle.openY ?? -0.34,
      p
    );
    handle.liftRackGroup.position.z = THREE.MathUtils.lerp(
      handle.closedZ ?? 0,
      handle.openZ ?? 0.16,
      p
    );
  }
}

export interface Cabinet3DMaterials {
  bodyMat: THREE.Material;
  interiorMat: THREE.Material;
  doorMat: THREE.Material;
  plinthMat: THREE.Material;
  metalMat: THREE.Material;
  countertopMat: THREE.Material;
  waterMat: THREE.Material;
  cooktopMat?: THREE.Material;
  edgeLineMat: THREE.LineBasicMaterial;
}

export interface BuildCabinet3DOptions {
  elementId: string;
  elementName: string;
  baseKind: CabinetBaseKind;
  widthCm: number;
  depthCm: number;
  heightCm: number;
  spec: CabinetSpec;
  materials: Cabinet3DMaterials;
  showWireframe?: boolean;
  includeCooktopIfKitchenDefault?: boolean;
  castShadow?: boolean;
  receiveShadow?: boolean;
  openPartsMap?: Record<string, boolean>;
}

interface PopulateBayParams {
  targetGroup: THREE.Group;
  elementId: string;
  elementName: string;
  prefix: string;
  moduleKind: KitchenModuleKind;
  bayCenterXM: number;
  bayWidthM: number;
  depthM: number;
  panelTM: number;
  cavBottomYM: number;
  cavTopYM: number;
  materials: Cabinet3DMaterials;
  showWireframe: boolean;
  castShadow: boolean;
  receiveShadow: boolean;
  openPartsMap: Record<string, boolean>;
  parts: CabinetInteractivePartHandle[];
  interactableMeshes: THREE.Object3D[];
  shelfCountOverride?: number;
  drawerCountOverride?: number;
}

function addHingedDoorLeaf(params: {
  targetGroup: THREE.Group;
  elementId: string;
  elementName: string;
  partId: string;
  doorLabel: string;
  hingeXM: number;
  centerYM: number;
  frontZ: number;
  leafWidthM: number;
  leafHeightM: number;
  leafCenterOffsetXM: number;
  handleOffsetXM: number;
  openAngleRad: number;
  panelTM: number;
  materials: Cabinet3DMaterials;
  showWireframe: boolean;
  castShadow: boolean;
  receiveShadow: boolean;
  openPartsMap: Record<string, boolean>;
  parts: CabinetInteractivePartHandle[];
  interactableMeshes: THREE.Object3D[];
}): void {
  const {
    targetGroup,
    elementId,
    elementName,
    partId,
    doorLabel,
    hingeXM,
    centerYM,
    frontZ,
    leafWidthM,
    leafHeightM,
    leafCenterOffsetXM,
    handleOffsetXM,
    openAngleRad,
    panelTM,
    materials,
    showWireframe,
    castShadow,
    receiveShadow,
    openPartsMap,
    parts,
    interactableMeshes,
  } = params;

  const pivot = new THREE.Group();
  pivot.position.set(hingeXM, centerYM, frontZ);

  const key = getCabinetPartKey(elementId, partId);
  const label = `${elementName} · ${doorLabel}`;
  const meta: CabinetPartInteractionMeta = {
    elementId,
    partId,
    partType: 'door',
    label,
  };

  const doorPanel = new THREE.Mesh(
    new THREE.BoxGeometry(leafWidthM, leafHeightM, panelTM),
    materials.doorMat
  );
  doorPanel.position.set(leafCenterOffsetXM, 0, 0);
  doorPanel.castShadow = castShadow;
  doorPanel.receiveShadow = receiveShadow;
  doorPanel.userData.cabinetInteract = meta;
  pivot.add(doorPanel);
  interactableMeshes.push(doorPanel);

  const handleH = Math.min(0.22, leafHeightM * 0.28);
  const doorHandle = new THREE.Mesh(
    new THREE.BoxGeometry(0.014, handleH, 0.022),
    materials.metalMat
  );
  const handleYOffset = leafHeightM > 0.65 ? -leafHeightM * 0.06 : 0;
  doorHandle.position.set(
    leafCenterOffsetXM + handleOffsetXM,
    handleYOffset,
    panelTM * 0.5 + 0.011
  );
  doorHandle.userData.cabinetInteract = meta;
  pivot.add(doorHandle);
  interactableMeshes.push(doorHandle);

  if (showWireframe) {
    const outline = new THREE.LineSegments(
      new THREE.EdgesGeometry(new THREE.BoxGeometry(leafWidthM, leafHeightM, panelTM), 20),
      materials.edgeLineMat
    );
    outline.position.copy(doorPanel.position);
    pivot.add(outline);
  }

  const handle: CabinetInteractivePartHandle = {
    elementId,
    partId,
    key,
    partType: 'door',
    label,
    pivot,
    closedAngleRad: 0,
    openAngleRad,
    currentProgress: openPartsMap[key] ? 1 : 0,
  };
  applyCabinetPartProgress(handle, handle.currentProgress);
  parts.push(handle);
  targetGroup.add(pivot);
}

function addSlidingDrawer(params: {
  targetGroup: THREE.Group;
  elementId: string;
  elementName: string;
  partId: string;
  drawerLabel: string;
  centerXM: number;
  yCenterM: number;
  frontZ: number;
  frontWidthM: number;
  boxWidthM: number;
  heightM: number;
  boxDepthM: number;
  openSlideZM: number;
  panelTM: number;
  materials: Cabinet3DMaterials;
  showWireframe: boolean;
  castShadow: boolean;
  receiveShadow: boolean;
  openPartsMap: Record<string, boolean>;
  parts: CabinetInteractivePartHandle[];
  interactableMeshes: THREE.Object3D[];
}): void {
  const {
    targetGroup,
    elementId,
    elementName,
    partId,
    drawerLabel,
    centerXM,
    yCenterM,
    frontZ,
    frontWidthM,
    boxWidthM,
    heightM,
    boxDepthM,
    openSlideZM,
    panelTM,
    materials,
    showWireframe,
    castShadow,
    receiveShadow,
    openPartsMap,
    parts,
    interactableMeshes,
  } = params;

  const drawerGroup = new THREE.Group();
  drawerGroup.position.set(centerXM, yCenterM, 0);

  const key = getCabinetPartKey(elementId, partId);
  const label = `${elementName} · ${drawerLabel}`;
  const meta: CabinetPartInteractionMeta = {
    elementId,
    partId,
    partType: 'drawer',
    label,
  };

  const boxH = Math.max(0.03, heightM * 0.72);
  const boxWallT = 0.012;
  const boxCenterZ = frontZ - panelTM * 0.5 - boxDepthM * 0.5;
  const boxYOffset = -heightM * 0.1;

  const dBottom = new THREE.Mesh(
    new THREE.BoxGeometry(boxWidthM, boxWallT, boxDepthM),
    materials.interiorMat
  );
  dBottom.position.set(0, boxYOffset - boxH * 0.5 + boxWallT * 0.5, boxCenterZ);
  drawerGroup.add(dBottom);

  const dLeft = new THREE.Mesh(
    new THREE.BoxGeometry(boxWallT, boxH, boxDepthM),
    materials.interiorMat
  );
  dLeft.position.set(-boxWidthM * 0.5 + boxWallT * 0.5, boxYOffset, boxCenterZ);
  drawerGroup.add(dLeft);

  const dRight = new THREE.Mesh(
    new THREE.BoxGeometry(boxWallT, boxH, boxDepthM),
    materials.interiorMat
  );
  dRight.position.set(boxWidthM * 0.5 - boxWallT * 0.5, boxYOffset, boxCenterZ);
  drawerGroup.add(dRight);

  const dBack = new THREE.Mesh(
    new THREE.BoxGeometry(Math.max(0.04, boxWidthM - boxWallT * 2), boxH, boxWallT),
    materials.interiorMat
  );
  dBack.position.set(0, boxYOffset, boxCenterZ - boxDepthM * 0.5 + boxWallT * 0.5);
  drawerGroup.add(dBack);

  const dFront = new THREE.Mesh(
    new THREE.BoxGeometry(frontWidthM, heightM, panelTM),
    materials.doorMat
  );
  dFront.position.set(0, 0, frontZ);
  dFront.castShadow = castShadow;
  dFront.receiveShadow = receiveShadow;
  dFront.userData.cabinetInteract = meta;
  drawerGroup.add(dFront);
  interactableMeshes.push(dFront);

  const pullBar = new THREE.Mesh(
    new THREE.BoxGeometry(Math.min(0.18, frontWidthM * 0.42), 0.014, 0.022),
    materials.metalMat
  );
  pullBar.position.set(0, 0, frontZ + panelTM * 0.5 + 0.011);
  pullBar.userData.cabinetInteract = meta;
  drawerGroup.add(pullBar);
  interactableMeshes.push(pullBar);

  if (showWireframe) {
    const outline = new THREE.LineSegments(
      new THREE.EdgesGeometry(new THREE.BoxGeometry(frontWidthM, heightM, panelTM), 20),
      materials.edgeLineMat
    );
    outline.position.copy(dFront.position);
    drawerGroup.add(outline);
  }

  const handle: CabinetInteractivePartHandle = {
    elementId,
    partId,
    key,
    partType: 'drawer',
    label,
    drawerGroup,
    closedZ: 0,
    openZ: openSlideZM,
    currentProgress: openPartsMap[key] ? 1 : 0,
  };
  applyCabinetPartProgress(handle, handle.currentProgress);
  parts.push(handle);
  targetGroup.add(drawerGroup);
}

function populateCabinetBay(params: PopulateBayParams): void {
  const {
    targetGroup,
    elementId,
    elementName,
    prefix,
    moduleKind,
    bayCenterXM,
    bayWidthM,
    depthM,
    panelTM,
    cavBottomYM,
    cavTopYM,
    materials,
    showWireframe,
    castShadow,
    receiveShadow,
    openPartsMap,
    parts,
    interactableMeshes,
    shelfCountOverride,
    drawerCountOverride,
  } = params;

  const cavHeightM = Math.max(0.1, cavTopYM - cavBottomYM);
  const innerW = Math.max(0.08, bayWidthM - panelTM * 1.1);
  const innerD = Math.max(0.08, depthM - panelTM * 2.2);
  const backBoardT = Math.max(0.01, panelTM * 0.7);
  const frontZ = depthM * 0.5 - panelTM * 0.5;

  if (moduleKind === 'knee-space') {
    // Open wheelchair knee-clearance bay: no plinth, no bottom board, recessed back panel,
    // shallow front apron (~11-14 cm below countertop), shallow sink bowl underside + tucked drain trap.
    const kneeClearHeightM = Math.min(cavTopYM - 0.08, 0.68);
    const apronH = Math.max(0.075, cavTopYM - kneeClearHeightM);
    const apronYCenter = kneeClearHeightM + apronH * 0.5;

    // Front under-sink apron / fascia
    const apron = new THREE.Mesh(
      new THREE.BoxGeometry(Math.max(0.08, bayWidthM - panelTM), apronH, panelTM),
      materials.doorMat
    );
    apron.position.set(bayCenterXM, apronYCenter, frontZ);
    apron.castShadow = castShadow;
    apron.receiveShadow = receiveShadow;
    targetGroup.add(apron);

    // Recessed wood modesty back panel inside knee-clearance bay (all the way to floor)
    const kneeBack = new THREE.Mesh(
      new THREE.BoxGeometry(Math.max(0.08, bayWidthM - panelTM * 0.5), cavTopYM, backBoardT),
      materials.interiorMat
    );
    kneeBack.position.set(bayCenterXM, cavTopYM * 0.5, -depthM * 0.5 + backBoardT * 0.5);
    kneeBack.receiveShadow = receiveShadow;
    targetGroup.add(kneeBack);

    // Front anti-bump corner guards (防撞護角) along inner cheek edges
    const guardH = Math.max(0.2, kneeClearHeightM - 0.02);
    for (const sideSign of [-1, 1]) {
      const guard = new THREE.Mesh(
        new THREE.BoxGeometry(0.012, guardH, 0.014),
        materials.metalMat
      );
      guard.position.set(
        bayCenterXM + sideSign * (bayWidthM * 0.5 - panelTM * 0.55),
        guardH * 0.5,
        depthM * 0.5 - panelTM * 0.45
      );
      targetGroup.add(guard);
    }

    // Shallow stainless sink bowl underside (hidden behind apron from straight front)
    const bowlW = Math.min(0.54, Math.max(0.22, innerW * 0.72));
    const bowlD = Math.min(0.36, Math.max(0.18, depthM * 0.52));
    const bowlH = Math.min(0.13, Math.max(0.08, apronH + 0.02));
    const bowlUnderside = new THREE.Mesh(
      new THREE.BoxGeometry(bowlW, bowlH, bowlD),
      materials.metalMat
    );
    bowlUnderside.position.set(bayCenterXM, cavTopYM - bowlH * 0.5, 0.01);
    targetGroup.add(bowlUnderside);

    // Anti-scald insulated drain trap & recessed rear pipe (靠後收納防燙保溫管線)
    const trapDropH = Math.min(0.08, kneeClearHeightM * 0.12);
    const trapZ = -depthM * 0.32;
    const trapStub = new THREE.Mesh(
      new THREE.CylinderGeometry(0.024, 0.024, trapDropH, 12),
      materials.metalMat
    );
    trapStub.position.set(bayCenterXM, cavTopYM - bowlH - trapDropH * 0.45, trapZ);
    targetGroup.add(trapStub);

    const rearWallPipeZ = -depthM * 0.5 + 0.068;
    const horizontalRunLen = Math.max(0.04, trapZ - rearWallPipeZ);
    const trapRun = new THREE.Mesh(
      new THREE.CylinderGeometry(0.022, 0.022, horizontalRunLen, 12),
      materials.metalMat
    );
    trapRun.rotation.x = Math.PI * 0.5;
    trapRun.position.set(
      bayCenterXM,
      cavTopYM - bowlH - trapDropH * 0.85,
      rearWallPipeZ + horizontalRunLen * 0.5
    );
    targetGroup.add(trapRun);

    const rearPipeH = Math.max(0.2, cavTopYM - bowlH - trapDropH * 0.85);
    const rearDrain = new THREE.Mesh(
      new THREE.CylinderGeometry(0.026, 0.026, rearPipeH, 12),
      materials.plinthMat
    );
    rearDrain.position.set(bayCenterXM, rearPipeH * 0.5, rearWallPipeZ);
    targetGroup.add(rearDrain);

    if (showWireframe) {
      const apronOutline = new THREE.LineSegments(
        new THREE.EdgesGeometry(
          new THREE.BoxGeometry(Math.max(0.08, bayWidthM - panelTM), apronH, panelTM),
          20
        ),
        materials.edgeLineMat
      );
      apronOutline.position.copy(apron.position);
      targetGroup.add(apronOutline);
    }
    return;
  }

  if (moduleKind === 'drawers') {
    const count = Math.max(1, Math.min(4, drawerCountOverride ?? 3));
    const gapM = 0.008;
    const perDrawerH = Math.max(0.05, (cavHeightM - gapM * (count + 1)) / count);
    const boxDepthM = Math.max(0.08, innerD - 0.02);
    const openSlideZM = Math.max(0.07, Math.min(depthM * 0.6, 0.34));
    const frontW = Math.max(0.08, bayWidthM - 0.014);
    for (let i = 0; i < count; i++) {
      const yCenterM = cavBottomYM + gapM + perDrawerH * 0.5 + i * (perDrawerH + gapM);
      addSlidingDrawer({
        targetGroup,
        elementId,
        elementName,
        partId: `${prefix}-drawer-${i}`,
        drawerLabel: `${prefix.includes('wing') ? '轉角翼' : ''}抽屜 #${i + 1}`,
        centerXM: bayCenterXM,
        yCenterM,
        frontZ,
        frontWidthM: frontW,
        boxWidthM: Math.max(0.06, innerW - 0.016),
        heightM: perDrawerH,
        boxDepthM,
        openSlideZM,
        panelTM,
        materials,
        showWireframe,
        castShadow,
        receiveShadow,
        openPartsMap,
        parts,
        interactableMeshes,
      });
    }
    return;
  }

  // Interior shelves for non-drawer modules
  const shelfCount = shelfCountOverride ?? (moduleKind === 'open' ? 2 : 1);
  const shelfT = Math.max(0.012, panelTM * 0.8);
  const shelfDepth = Math.max(0.06, innerD - 0.015);
  if (moduleKind === 'corner') {
    // Rotating lazy-susan turntable shelf inside corner bay
    const diskR = Math.max(0.08, Math.min(innerW, shelfDepth) * 0.42);
    const disk = new THREE.Mesh(
      new THREE.CylinderGeometry(diskR, diskR, 0.016, 20),
      materials.interiorMat
    );
    disk.position.set(bayCenterXM, cavBottomYM + cavHeightM * 0.48, 0);
    disk.receiveShadow = receiveShadow;
    targetGroup.add(disk);

    const pole = new THREE.Mesh(
      new THREE.CylinderGeometry(0.014, 0.014, cavHeightM * 0.9, 12),
      materials.metalMat
    );
    pole.position.set(bayCenterXM, cavBottomYM + cavHeightM * 0.5, 0);
    targetGroup.add(pole);
  } else if (shelfCount > 0 && cavHeightM >= 0.22) {
    for (let s = 1; s <= shelfCount; s++) {
      const sy = cavBottomYM + (cavHeightM * s) / (shelfCount + 1);
      const shelf = new THREE.Mesh(
        new THREE.BoxGeometry(innerW - 0.004, shelfT, shelfDepth),
        materials.interiorMat
      );
      shelf.position.set(
        bayCenterXM,
        sy,
        -depthM * 0.5 + backBoardT + shelfDepth * 0.5 + 0.005
      );
      shelf.receiveShadow = receiveShadow;
      targetGroup.add(shelf);
    }
  }

  if (moduleKind === 'open') {
    return;
  }

  const doorGap = 0.008;
  const doorH = Math.max(0.08, cavHeightM - 0.014);
  const centerYM = cavBottomYM + cavHeightM * 0.5;
  const swingAngleRad = 1.72;

  if (moduleKind === 'double-door' || moduleKind === 'corner') {
    const leafW = Math.max(0.07, (bayWidthM - doorGap * 3) * 0.5);
    addHingedDoorLeaf({
      targetGroup,
      elementId,
      elementName,
      partId: `${prefix}-door-left`,
      doorLabel: moduleKind === 'corner' ? '轉角左門片' : '左門片',
      hingeXM: bayCenterXM - bayWidthM * 0.5 + doorGap,
      centerYM,
      frontZ,
      leafWidthM: leafW,
      leafHeightM: doorH,
      leafCenterOffsetXM: leafW * 0.5,
      handleOffsetXM: leafW * 0.35,
      openAngleRad: -swingAngleRad,
      panelTM,
      materials,
      showWireframe,
      castShadow,
      receiveShadow,
      openPartsMap,
      parts,
      interactableMeshes,
    });
    addHingedDoorLeaf({
      targetGroup,
      elementId,
      elementName,
      partId: `${prefix}-door-right`,
      doorLabel: moduleKind === 'corner' ? '轉角右門片' : '右門片',
      hingeXM: bayCenterXM + bayWidthM * 0.5 - doorGap,
      centerYM,
      frontZ,
      leafWidthM: leafW,
      leafHeightM: doorH,
      leafCenterOffsetXM: -leafW * 0.5,
      handleOffsetXM: -leafW * 0.35,
      openAngleRad: swingAngleRad,
      panelTM,
      materials,
      showWireframe,
      castShadow,
      receiveShadow,
      openPartsMap,
      parts,
      interactableMeshes,
    });
  } else if (moduleKind === 'single-left') {
    const leafW = Math.max(0.09, bayWidthM - doorGap * 2);
    addHingedDoorLeaf({
      targetGroup,
      elementId,
      elementName,
      partId: `${prefix}-door-left`,
      doorLabel: '左開門',
      hingeXM: bayCenterXM - bayWidthM * 0.5 + doorGap,
      centerYM,
      frontZ,
      leafWidthM: leafW,
      leafHeightM: doorH,
      leafCenterOffsetXM: leafW * 0.5,
      handleOffsetXM: leafW * 0.36,
      openAngleRad: -swingAngleRad,
      panelTM,
      materials,
      showWireframe,
      castShadow,
      receiveShadow,
      openPartsMap,
      parts,
      interactableMeshes,
    });
  } else if (moduleKind === 'single-right') {
    const leafW = Math.max(0.09, bayWidthM - doorGap * 2);
    addHingedDoorLeaf({
      targetGroup,
      elementId,
      elementName,
      partId: `${prefix}-door-right`,
      doorLabel: '右開門',
      hingeXM: bayCenterXM + bayWidthM * 0.5 - doorGap,
      centerYM,
      frontZ,
      leafWidthM: leafW,
      leafHeightM: doorH,
      leafCenterOffsetXM: -leafW * 0.5,
      handleOffsetXM: -leafW * 0.36,
      openAngleRad: swingAngleRad,
      panelTM,
      materials,
      showWireframe,
      castShadow,
      receiveShadow,
      openPartsMap,
      parts,
      interactableMeshes,
    });
  }
}

function buildSinkAndCooktopOnTop(params: {
  cabGroup: THREE.Group;
  wM: number;
  dM: number;
  hM: number;
  sinkXM: number;
  sinkWidthM: number;
  hasSink: boolean;
  showCooktop: boolean;
  cooktopXM: number;
  materials: Cabinet3DMaterials;
}): void {
  const {
    cabGroup,
    dM,
    hM,
    sinkXM,
    sinkWidthM,
    hasSink,
    showCooktop,
    cooktopXM,
    materials,
  } = params;

  if (hasSink) {
    const sinkW = Math.min(0.66, Math.max(0.28, sinkWidthM));
    const sinkD = Math.min(dM * 0.68, 0.44);
    const sinkZ = 0.025;

    const sinkRim = new THREE.Mesh(
      new THREE.BoxGeometry(sinkW, 0.012, sinkD),
      materials.metalMat
    );
    sinkRim.position.set(sinkXM, hM + 0.006, sinkZ);
    cabGroup.add(sinkRim);

    const basinWater = new THREE.Mesh(
      new THREE.BoxGeometry(Math.max(0.08, sinkW * 0.84), 0.014, Math.max(0.08, sinkD * 0.78)),
      materials.waterMat
    );
    basinWater.position.set(sinkXM, hM + 0.008, sinkZ);
    cabGroup.add(basinWater);

    const drain = new THREE.Mesh(
      new THREE.CylinderGeometry(0.022, 0.022, 0.004, 14),
      materials.metalMat
    );
    drain.position.set(sinkXM, hM + 0.016, sinkZ);
    cabGroup.add(drain);

    const faucetBaseZ = sinkZ - sinkD * 0.5 - 0.03;
    const clampedFaucetZ = Math.max(-dM * 0.44, faucetBaseZ);

    const faucetStem = new THREE.Mesh(
      new THREE.CylinderGeometry(0.013, 0.016, 0.19, 12),
      materials.metalMat
    );
    faucetStem.position.set(sinkXM, hM + 0.095, clampedFaucetZ);
    cabGroup.add(faucetStem);

    const faucetNeck = new THREE.Mesh(
      new THREE.BoxGeometry(0.022, 0.02, 0.12),
      materials.metalMat
    );
    faucetNeck.position.set(sinkXM, hM + 0.185, clampedFaucetZ + 0.052);
    cabGroup.add(faucetNeck);

    const faucetSpoutTip = new THREE.Mesh(
      new THREE.CylinderGeometry(0.01, 0.01, 0.032, 10),
      materials.metalMat
    );
    faucetSpoutTip.position.set(sinkXM, hM + 0.164, clampedFaucetZ + 0.104);
    cabGroup.add(faucetSpoutTip);

    // Accessible long single-lever handle (長柄單槍手把)
    const leverArm = new THREE.Mesh(
      new THREE.BoxGeometry(0.01, 0.012, 0.095),
      materials.metalMat
    );
    leverArm.position.set(sinkXM + 0.024, hM + 0.065, clampedFaucetZ + 0.035);
    leverArm.rotation.x = -0.18;
    leverArm.rotation.y = 0.28;
    cabGroup.add(leverArm);
  }

  if (showCooktop && materials.cooktopMat) {
    const hobW = Math.min(0.62, Math.max(0.32, sinkWidthM * 0.85));
    const hobD = Math.min(0.42, dM * 0.64);
    const hob = new THREE.Mesh(
      new THREE.BoxGeometry(hobW, 0.012, hobD),
      materials.cooktopMat
    );
    hob.position.set(cooktopXM, hM + 0.006, 0.01);
    cabGroup.add(hob);

    const ringR = Math.min(0.085, hobW * 0.17);
    const burnerGeo = new THREE.CylinderGeometry(ringR, ringR, 0.004, 18);
    const burnerOffsets = hobW >= 0.44 ? [-hobW * 0.22, hobW * 0.22] : [0];
    for (const bOff of burnerOffsets) {
      const burner = new THREE.Mesh(burnerGeo, materials.metalMat);
      burner.position.set(cooktopXM + bOff, hM + 0.014, 0.01);
      cabGroup.add(burner);
    }
  }
}

function addPullDownLiftRackBay(params: {
  targetGroup: THREE.Group;
  elementId: string;
  elementName: string;
  partId: string;
  bayCenterXM: number;
  bayWidthM: number;
  depthM: number;
  panelTM: number;
  cavBottomYM: number;
  cavTopYM: number;
  materials: Cabinet3DMaterials;
  showWireframe: boolean;
  castShadow: boolean;
  receiveShadow: boolean;
  openPartsMap: Record<string, boolean>;
  parts: CabinetInteractivePartHandle[];
  interactableMeshes: THREE.Object3D[];
}): void {
  const {
    targetGroup,
    elementId,
    elementName,
    partId,
    bayCenterXM,
    bayWidthM,
    depthM,
    panelTM,
    cavBottomYM,
    cavTopYM,
    materials,
    showWireframe,
    castShadow,
    receiveShadow,
    openPartsMap,
    parts,
    interactableMeshes,
  } = params;

  const cavHeightM = Math.max(0.25, cavTopYM - cavBottomYM);
  const innerW = Math.max(0.18, bayWidthM - panelTM * 1.4);
  const innerD = Math.max(0.12, depthM - panelTM * 1.8);
  const frontZ = depthM * 0.5 - panelTM * 0.5;

  // Upper closed ~35% section with double doors (matching photo 2)
  const lowerRackZoneH = cavHeightM * 0.64;
  const upperDoorZoneH = Math.max(0.12, cavHeightM - lowerRackZoneH);
  const midShelfY = cavBottomYM + lowerRackZoneH;

  const midDivider = new THREE.Mesh(
    new THREE.BoxGeometry(innerW, Math.max(0.012, panelTM * 0.8), innerD),
    materials.interiorMat
  );
  midDivider.position.set(bayCenterXM, midShelfY, -panelTM * 0.4);
  midDivider.receiveShadow = receiveShadow;
  targetGroup.add(midDivider);

  const doorGap = 0.006;
  const upperLeafW = Math.max(0.07, (bayWidthM - doorGap * 3) * 0.5);
  const upperDoorH = Math.max(0.08, upperDoorZoneH - 0.012);
  const upperCenterY = midShelfY + upperDoorZoneH * 0.5;
  const swingAngleRad = 1.65;

  addHingedDoorLeaf({
    targetGroup,
    elementId,
    elementName,
    partId: `${partId}-top-door-left`,
    doorLabel: '升降上櫃左門',
    hingeXM: bayCenterXM - bayWidthM * 0.5 + doorGap,
    centerYM: upperCenterY,
    frontZ,
    leafWidthM: upperLeafW,
    leafHeightM: upperDoorH,
    leafCenterOffsetXM: upperLeafW * 0.5,
    handleOffsetXM: upperLeafW * 0.35,
    openAngleRad: -swingAngleRad,
    panelTM,
    materials,
    showWireframe,
    castShadow,
    receiveShadow,
    openPartsMap,
    parts,
    interactableMeshes,
  });

  addHingedDoorLeaf({
    targetGroup,
    elementId,
    elementName,
    partId: `${partId}-top-door-right`,
    doorLabel: '升降上櫃右門',
    hingeXM: bayCenterXM + bayWidthM * 0.5 - doorGap,
    centerYM: upperCenterY,
    frontZ,
    leafWidthM: upperLeafW,
    leafHeightM: upperDoorH,
    leafCenterOffsetXM: -upperLeafW * 0.5,
    handleOffsetXM: -upperLeafW * 0.35,
    openAngleRad: swingAngleRad,
    panelTM,
    materials,
    showWireframe,
    castShadow,
    receiveShadow,
    openPartsMap,
    parts,
    interactableMeshes,
  });

  // Lower open recess: Pull-down metallic wire dish rack (手拉式升降吊櫃籃架)
  const liftRackGroup = new THREE.Group();
  const rackW = Math.max(0.24, innerW - 0.03);
  const rackD = Math.max(0.14, innerD - 0.025);
  const rackH = Math.max(0.22, lowerRackZoneH - 0.04);
  const rackBottomY = cavBottomYM + 0.018;
  const key = getCabinetPartKey(elementId, partId);
  const label = `${elementName} · 手拉式升降吊櫃`;
  const meta: CabinetPartInteractionMeta = {
    elementId,
    partId,
    partType: 'lift-rack',
    label,
  };

  // Left & right side lift-mechanism arm plates
  for (const sideSign of [-1, 1]) {
    const sidePlate = new THREE.Mesh(
      new THREE.BoxGeometry(0.014, rackH, rackD * 0.88),
      materials.metalMat
    );
    sidePlate.position.set(
      bayCenterXM + sideSign * (rackW * 0.5 - 0.007),
      rackBottomY + rackH * 0.5,
      0.01
    );
    sidePlate.userData.cabinetInteract = meta;
    liftRackGroup.add(sidePlate);
    interactableMeshes.push(sidePlate);
  }

  // Two stainless wire dish-basket tiers
  const tierYOffsets = [rackBottomY + 0.04, rackBottomY + rackH * 0.56];
  for (const ty of tierYOffsets) {
    // Front & back horizontal rails
    for (const zSign of [-1, 1]) {
      const rail = new THREE.Mesh(
        new THREE.BoxGeometry(rackW - 0.02, 0.01, 0.01),
        materials.metalMat
      );
      rail.position.set(bayCenterXM, ty + 0.035, 0.01 + zSign * (rackD * 0.44));
      rail.userData.cabinetInteract = meta;
      liftRackGroup.add(rail);
      interactableMeshes.push(rail);
    }
    // Basket tray base + vertical ribs
    const wireCount = Math.max(5, Math.round(rackW / 0.06));
    for (let r = 0; r < wireCount; r++) {
      const wx = bayCenterXM - rackW * 0.42 + (rackW * 0.84 * r) / Math.max(1, wireCount - 1);
      const rib = new THREE.Mesh(
        new THREE.BoxGeometry(0.006, 0.006, rackD * 0.86),
        materials.metalMat
      );
      rib.position.set(wx, ty, 0.01);
      rib.userData.cabinetInteract = meta;
      liftRackGroup.add(rib);
      interactableMeshes.push(rib);
    }
  }

  // Front bottom horizontal pull-down bar (下拉把手桿) hanging slightly below upper cabinet
  const pullBarY = cavBottomYM - 0.025;
  const pullBar = new THREE.Mesh(
    new THREE.CylinderGeometry(0.009, 0.009, rackW - 0.02, 12),
    materials.metalMat
  );
  pullBar.rotation.z = Math.PI * 0.5;
  pullBar.position.set(bayCenterXM, pullBarY, depthM * 0.42);
  pullBar.userData.cabinetInteract = meta;
  liftRackGroup.add(pullBar);
  interactableMeshes.push(pullBar);

  for (const sideSign of [-1, 1]) {
    const pullDrop = new THREE.Mesh(
      new THREE.BoxGeometry(0.01, 0.05, 0.01),
      materials.metalMat
    );
    pullDrop.position.set(
      bayCenterXM + sideSign * (rackW * 0.46),
      pullBarY + 0.022,
      depthM * 0.42
    );
    pullDrop.userData.cabinetInteract = meta;
    liftRackGroup.add(pullDrop);
    interactableMeshes.push(pullDrop);
  }

  const handle: CabinetInteractivePartHandle = {
    elementId,
    partId,
    key,
    partType: 'lift-rack',
    label,
    liftRackGroup,
    closedY: 0,
    openY: -0.34,
    closedZ: 0,
    openZ: 0.16,
    currentProgress: openPartsMap[key] ? 1 : 0,
  };
  applyCabinetPartProgress(handle, handle.currentProgress);
  parts.push(handle);
  targetGroup.add(liftRackGroup);
}

function buildUpperWallCabinetRun(params: {
  targetGroup: THREE.Group;
  elementId: string;
  elementName: string;
  prefix: string;
  runWidthM: number;
  depthM: number;
  heightM: number;
  bayCount: number;
  doorMode: CabinetDoorMode;
  baysLayout?: KitchenBayLayoutItem[];
  hasPullDownRack?: boolean;
  pullDownBayIndex?: number | null;
  materials: Cabinet3DMaterials;
  showWireframe: boolean;
  castShadow: boolean;
  receiveShadow: boolean;
  openPartsMap: Record<string, boolean>;
  parts: CabinetInteractivePartHandle[];
  interactableMeshes: THREE.Object3D[];
}): void {
  const {
    targetGroup,
    elementId,
    elementName,
    prefix,
    runWidthM,
    depthM,
    heightM,
    bayCount,
    doorMode,
    baysLayout,
    hasPullDownRack = false,
    pullDownBayIndex = null,
    materials,
    showWireframe,
    castShadow,
    receiveShadow,
    openPartsMap,
    parts,
    interactableMeshes,
  } = params;

  const panelTM = Math.min(0.018, runWidthM * 0.04, depthM * 0.08);
  const carcassDepth = Math.max(0.08, depthM - panelTM);
  const carcassCenterZ = -panelTM * 0.5;
  const cavBottomYM = panelTM;
  const cavTopYM = Math.max(cavBottomYM + 0.1, heightM - panelTM);
  const cavHeightM = cavTopYM - cavBottomYM;
  const interiorWM = Math.max(0.08, runWidthM - panelTM * 2);
  const backBoardT = Math.max(0.01, panelTM * 0.65);

  const alignedBays: Array<{ centerXM: number; widthM: number }> =
    baysLayout && baysLayout.length === bayCount
      ? baysLayout.map((b) => ({ centerXM: b.centerXM, widthM: b.widthM }))
      : Array.from({ length: bayCount }, (_, i) => {
          const bw = runWidthM / bayCount;
          return { centerXM: -runWidthM * 0.5 + bw * (i + 0.5), widthM: bw };
        });

  if (hasPullDownRack && pullDownBayIndex !== null) {
    // Only add bottom panels for upper bays that are NOT the open pull-down lift rack housing
    for (let i = 0; i < alignedBays.length; i++) {
      if (i === pullDownBayIndex) continue;
      const b = alignedBays[i];
      const segBottom = new THREE.Mesh(
        new THREE.BoxGeometry(b.widthM, panelTM, carcassDepth),
        materials.bodyMat
      );
      segBottom.position.set(b.centerXM, panelTM * 0.5, carcassCenterZ);
      segBottom.castShadow = castShadow;
      segBottom.receiveShadow = receiveShadow;
      targetGroup.add(segBottom);
    }
  } else {
    const bottomPanel = new THREE.Mesh(
      new THREE.BoxGeometry(runWidthM, panelTM, carcassDepth),
      materials.bodyMat
    );
    bottomPanel.position.set(0, panelTM * 0.5, carcassCenterZ);
    bottomPanel.castShadow = castShadow;
    bottomPanel.receiveShadow = receiveShadow;
    targetGroup.add(bottomPanel);
  }

  const topPanel = new THREE.Mesh(
    new THREE.BoxGeometry(runWidthM, panelTM, carcassDepth),
    materials.bodyMat
  );
  topPanel.position.set(0, heightM - panelTM * 0.5, carcassCenterZ);
  topPanel.castShadow = castShadow;
  topPanel.receiveShadow = receiveShadow;
  targetGroup.add(topPanel);

  const leftSide = new THREE.Mesh(
    new THREE.BoxGeometry(panelTM, cavHeightM, carcassDepth),
    materials.bodyMat
  );
  leftSide.position.set(-runWidthM * 0.5 + panelTM * 0.5, cavBottomYM + cavHeightM * 0.5, carcassCenterZ);
  targetGroup.add(leftSide);

  const rightSide = new THREE.Mesh(
    new THREE.BoxGeometry(panelTM, cavHeightM, carcassDepth),
    materials.bodyMat
  );
  rightSide.position.set(runWidthM * 0.5 - panelTM * 0.5, cavBottomYM + cavHeightM * 0.5, carcassCenterZ);
  targetGroup.add(rightSide);

  const backPanel = new THREE.Mesh(
    new THREE.BoxGeometry(interiorWM + 0.002, cavHeightM, backBoardT),
    materials.interiorMat
  );
  backPanel.position.set(0, cavBottomYM + cavHeightM * 0.5, -depthM * 0.5 + backBoardT * 0.5);
  targetGroup.add(backPanel);

  const modKind: KitchenModuleKind =
    doorMode === 'none'
      ? 'open'
      : doorMode === 'single-left'
        ? 'single-left'
        : doorMode === 'single-right'
          ? 'single-right'
          : 'double-door';

  let runningX = -runWidthM * 0.5;
  for (let i = 0; i < alignedBays.length; i++) {
    const bay = alignedBays[i];
    if (i > 0) {
      const divMesh = new THREE.Mesh(
        new THREE.BoxGeometry(panelTM * 0.85, cavHeightM, carcassDepth),
        materials.bodyMat
      );
      divMesh.position.set(runningX, cavBottomYM + cavHeightM * 0.5, carcassCenterZ);
      targetGroup.add(divMesh);
    }
    runningX += bay.widthM;

    if (hasPullDownRack && pullDownBayIndex === i) {
      addPullDownLiftRackBay({
        targetGroup,
        elementId,
        elementName,
        partId: `${prefix}-${i}-lift-rack`,
        bayCenterXM: bay.centerXM,
        bayWidthM: bay.widthM,
        depthM,
        panelTM,
        cavBottomYM,
        cavTopYM,
        materials,
        showWireframe,
        castShadow,
        receiveShadow,
        openPartsMap,
        parts,
        interactableMeshes,
      });
    } else {
      populateCabinetBay({
        targetGroup,
        elementId,
        elementName,
        prefix: `${prefix}-${i}`,
        moduleKind: modKind,
        bayCenterXM: bay.centerXM,
        bayWidthM: bay.widthM,
        depthM,
        panelTM,
        cavBottomYM,
        cavTopYM,
        materials,
        showWireframe,
        castShadow,
        receiveShadow,
        openPartsMap,
        parts,
        interactableMeshes,
        shelfCountOverride: 1,
      });
    }
  }

  if (showWireframe) {
    const outerOutline = new THREE.LineSegments(
      new THREE.EdgesGeometry(new THREE.BoxGeometry(runWidthM, heightM, depthM), 20),
      materials.edgeLineMat
    );
    outerOutline.position.set(0, heightM * 0.5, 0);
    targetGroup.add(outerOutline);
  }
}

export function buildInteractiveCabinetMesh(options: BuildCabinet3DOptions): {
  group: THREE.Group;
  parts: CabinetInteractivePartHandle[];
  interactableMeshes: THREE.Object3D[];
} {
  const {
    elementId,
    elementName,
    baseKind,
    widthCm,
    depthCm,
    heightCm,
    materials,
    showWireframe = false,
    includeCooktopIfKitchenDefault = false,
    castShadow = false,
    receiveShadow = false,
    openPartsMap = {},
  } = options;

  const spec = sanitizeCabinetSpec(options.spec, baseKind, widthCm);
  const layout = computeCabinetCompartmentLayout({
    widthCm,
    depthCm,
    heightCm,
    baseKind,
    spec,
  });
  const modular = computeKitchenModularLayout({
    widthCm,
    depthCm,
    heightCm,
    baseKind,
    spec,
    includeCooktopIfKitchenDefault,
  });

  const {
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
    drawers,
    upperBottomYM,
    doors,
    shelfYMs,
    hangingRodYM,
  } = layout;

  const cabGroup = new THREE.Group();
  const parts: CabinetInteractivePartHandle[] = [];
  const interactableMeshes: THREE.Object3D[] = [];

  const carcassDepth = Math.max(0.08, dM - panelTM);
  const carcassCenterZ = -panelTM * 0.5;
  const backBoardT = Math.max(0.01, panelTM * 0.7);

  const useModularBays = Boolean(spec.kitchenModules && spec.kitchenModules.length > 0);
  const hasKneeSpace =
    useModularBays && modular.bays.some((b) => b.moduleKind === 'knee-space');

  // 1. Main Run Carcass (split plinth & bottom when knee-space bay exists so leg room is truly open)
  if (!hasKneeSpace) {
    if (plinthHM > 0.005) {
      const plinth = new THREE.Mesh(
        new THREE.BoxGeometry(Math.max(0.08, wM - 0.015), plinthHM, Math.max(0.06, dM - 0.045)),
        materials.plinthMat
      );
      plinth.position.set(0, plinthHM * 0.5, -0.018);
      plinth.castShadow = castShadow;
      plinth.receiveShadow = receiveShadow;
      cabGroup.add(plinth);
    }

    const bottomPanel = new THREE.Mesh(
      new THREE.BoxGeometry(wM, panelTM, carcassDepth),
      materials.bodyMat
    );
    bottomPanel.position.set(0, plinthHM + panelTM * 0.5, carcassCenterZ);
    bottomPanel.castShadow = castShadow;
    bottomPanel.receiveShadow = receiveShadow;
    cabGroup.add(bottomPanel);

    const leftSide = new THREE.Mesh(
      new THREE.BoxGeometry(panelTM, cavHeightM, carcassDepth),
      materials.bodyMat
    );
    leftSide.position.set(-wM * 0.5 + panelTM * 0.5, cavBottomYM + cavHeightM * 0.5, carcassCenterZ);
    leftSide.castShadow = castShadow;
    leftSide.receiveShadow = receiveShadow;
    cabGroup.add(leftSide);

    const rightSide = new THREE.Mesh(
      new THREE.BoxGeometry(panelTM, cavHeightM, carcassDepth),
      materials.bodyMat
    );
    rightSide.position.set(wM * 0.5 - panelTM * 0.5, cavBottomYM + cavHeightM * 0.5, carcassCenterZ);
    rightSide.castShadow = castShadow;
    rightSide.receiveShadow = receiveShadow;
    cabGroup.add(rightSide);

    const backPanel = new THREE.Mesh(
      new THREE.BoxGeometry(interiorWM + 0.002, cavHeightM, backBoardT),
      materials.interiorMat
    );
    backPanel.position.set(0, cavBottomYM + cavHeightM * 0.5, -dM * 0.5 + backBoardT * 0.5);
    backPanel.receiveShadow = receiveShadow;
    cabGroup.add(backPanel);
  } else {
    // Per-bay base construction so knee-space stays 100% open to floor
    for (const bay of modular.bays) {
      if (bay.moduleKind === 'knee-space') continue;
      if (plinthHM > 0.005) {
        const segPlinth = new THREE.Mesh(
          new THREE.BoxGeometry(Math.max(0.06, bay.widthM - 0.012), plinthHM, Math.max(0.06, dM - 0.045)),
          materials.plinthMat
        );
        segPlinth.position.set(bay.centerXM, plinthHM * 0.5, -0.018);
        segPlinth.castShadow = castShadow;
        segPlinth.receiveShadow = receiveShadow;
        cabGroup.add(segPlinth);
      }
      const segBottom = new THREE.Mesh(
        new THREE.BoxGeometry(bay.widthM, panelTM, carcassDepth),
        materials.bodyMat
      );
      segBottom.position.set(bay.centerXM, plinthHM + panelTM * 0.5, carcassCenterZ);
      segBottom.castShadow = castShadow;
      segBottom.receiveShadow = receiveShadow;
      cabGroup.add(segBottom);

      const segBack = new THREE.Mesh(
        new THREE.BoxGeometry(Math.max(0.06, bay.widthM - panelTM * 0.5), cavHeightM, backBoardT),
        materials.interiorMat
      );
      segBack.position.set(bay.centerXM, cavBottomYM + cavHeightM * 0.5, -dM * 0.5 + backBoardT * 0.5);
      segBack.receiveShadow = receiveShadow;
      cabGroup.add(segBack);
    }

    const leftIsKnee = modular.bays[0]?.moduleKind === 'knee-space';
    const leftH = leftIsKnee ? cavTopYM : cavHeightM;
    const leftY = leftIsKnee ? cavTopYM * 0.5 : cavBottomYM + cavHeightM * 0.5;
    const leftSide = new THREE.Mesh(
      new THREE.BoxGeometry(panelTM, leftH, carcassDepth),
      materials.bodyMat
    );
    leftSide.position.set(-wM * 0.5 + panelTM * 0.5, leftY, carcassCenterZ);
    leftSide.castShadow = castShadow;
    leftSide.receiveShadow = receiveShadow;
    cabGroup.add(leftSide);

    const rightIsKnee = modular.bays[modular.bays.length - 1]?.moduleKind === 'knee-space';
    const rightH = rightIsKnee ? cavTopYM : cavHeightM;
    const rightY = rightIsKnee ? cavTopYM * 0.5 : cavBottomYM + cavHeightM * 0.5;
    const rightSide = new THREE.Mesh(
      new THREE.BoxGeometry(panelTM, rightH, carcassDepth),
      materials.bodyMat
    );
    rightSide.position.set(wM * 0.5 - panelTM * 0.5, rightY, carcassCenterZ);
    rightSide.castShadow = castShadow;
    rightSide.receiveShadow = receiveShadow;
    cabGroup.add(rightSide);
  }

  // 2. Top Slab / Countertop + Sink + Optional Cooktop + Faucet Practice Board
  const isCounterStyle = spec.hasSink || baseKind === 'kitchen_counter';
  const nonKneeBay = useModularBays
    ? modular.bays.find((b) => b.moduleKind !== 'knee-space')
    : undefined;
  if (isCounterStyle) {
    const topSlab = new THREE.Mesh(
      new THREE.BoxGeometry(wM + 0.012, topTrimHM, dM + 0.012),
      materials.countertopMat
    );
    topSlab.position.set(0, cavTopYM + topTrimHM * 0.5, 0);
    topSlab.castShadow = castShadow;
    topSlab.receiveShadow = receiveShadow;
    cabGroup.add(topSlab);

    const splashH = 0.055;
    const backsplash = new THREE.Mesh(
      new THREE.BoxGeometry(wM + 0.012, splashH, 0.02),
      materials.countertopMat
    );
    backsplash.position.set(0, hM + splashH * 0.5, -dM * 0.5 + 0.006);
    cabGroup.add(backsplash);

    const showCooktop =
      Boolean(materials.cooktopMat) &&
      baseKind === 'kitchen_counter' &&
      (spec.hasCooktop !== undefined
        ? spec.hasCooktop
        : (includeCooktopIfKitchenDefault && wM >= 1.2) ||
          (wM >= 1.55 &&
            (modular.sinkPosition === 'left' || modular.sinkPosition === 'right')));

    const cooktopXM =
      hasKneeSpace && nonKneeBay
        ? nonKneeBay.centerXM
        : modular.sinkPosition === 'right'
          ? Math.max(-wM * 0.34, modular.kitchenShape === 'l-left' ? -wM * 0.5 + dM + 0.38 : -wM * 0.28)
          : Math.min(wM * 0.34, modular.kitchenShape === 'l-right' ? wM * 0.5 - dM - 0.38 : wM * 0.28);

    buildSinkAndCooktopOnTop({
      cabGroup,
      wM,
      dM,
      hM,
      sinkXM: modular.sinkXM,
      sinkWidthM: modular.sinkWidthM,
      hasSink: spec.hasSink && modular.sinkPosition !== 'none',
      showCooktop,
      cooktopXM,
      materials,
    });

    // Faucet Switch Practice Panel on Backsplash Wall (水龍頭開關練習面板)
    if (spec.hasFaucetPracticeBoard) {
      const boardW = Math.min(0.42, wM * 0.3);
      const boardH = 0.16;
      const boardT = 0.02;
      const boardX = nonKneeBay
        ? nonKneeBay.centerXM * 0.48
        : modular.sinkPosition === 'right'
          ? -wM * 0.16
          : wM * 0.16;
      const boardY = hM + 0.28;
      const boardZ = -dM * 0.5 + boardT * 0.5 + 0.004;

      const board = new THREE.Mesh(
        new THREE.BoxGeometry(boardW, boardH, boardT),
        materials.doorMat
      );
      board.position.set(boardX, boardY, boardZ);
      board.castShadow = castShadow;
      board.receiveShadow = receiveShadow;
      cabGroup.add(board);

      for (const sOff of [-boardW * 0.28, 0, boardW * 0.28]) {
        const knobBase = new THREE.Mesh(
          new THREE.CylinderGeometry(0.015, 0.015, 0.028, 10),
          materials.metalMat
        );
        knobBase.rotation.x = Math.PI * 0.5;
        knobBase.position.set(boardX + sOff, boardY - 0.015, boardZ + boardT * 0.5 + 0.014);
        cabGroup.add(knobBase);

        const knobLever = new THREE.Mesh(
          new THREE.BoxGeometry(0.036, 0.009, 0.01),
          materials.metalMat
        );
        knobLever.position.set(boardX + sOff, boardY - 0.015, boardZ + boardT * 0.5 + 0.03);
        cabGroup.add(knobLever);
      }
    }
  } else {
    const topCap = new THREE.Mesh(
      new THREE.BoxGeometry(wM + 0.008, topTrimHM, dM + 0.006),
      materials.doorMat
    );
    topCap.position.set(0, cavTopYM + topTrimHM * 0.5, 0);
    topCap.castShadow = castShadow;
    topCap.receiveShadow = receiveShadow;
    cabGroup.add(topCap);
  }

  // 3. Interior & Doors / Drawers: Modular Multi-Bay Mode vs Classic Single-Bay Mode
  if (useModularBays) {
    const bays: KitchenBayLayoutItem[] = modular.bays;
    let runningX = -wM * 0.5;
    for (let i = 0; i < bays.length; i++) {
      if (i > 0) {
        const touchesKnee =
          bays[i - 1].moduleKind === 'knee-space' || bays[i].moduleKind === 'knee-space';
        const divH = touchesKnee ? cavTopYM : cavHeightM;
        const divY = touchesKnee ? cavTopYM * 0.5 : cavBottomYM + cavHeightM * 0.5;
        const divMesh = new THREE.Mesh(
          new THREE.BoxGeometry(
            touchesKnee ? panelTM : panelTM * 0.78,
            divH,
            touchesKnee ? carcassDepth : Math.max(0.06, interiorDM)
          ),
          touchesKnee ? materials.bodyMat : materials.interiorMat
        );
        divMesh.position.set(runningX, divY, touchesKnee ? carcassCenterZ : carcassCenterZ);
        divMesh.receiveShadow = receiveShadow;
        cabGroup.add(divMesh);
      }
      runningX += bays[i].widthM;
      populateCabinetBay({
        targetGroup: cabGroup,
        elementId,
        elementName,
        prefix: `bay-${i}`,
        moduleKind: bays[i].moduleKind,
        bayCenterXM: bays[i].centerXM,
        bayWidthM: bays[i].widthM,
        depthM: dM,
        panelTM,
        cavBottomYM,
        cavTopYM,
        materials,
        showWireframe,
        castShadow,
        receiveShadow,
        openPartsMap,
        parts,
        interactableMeshes,
        drawerCountOverride: spec.drawerCount === 2 ? 2 : 3,
      });
    }
  } else {
    // Classic single-compartment builder (100% preserves legacy part IDs & behavior)
    if (drawers.length > 0 && layout.upperHeightM > 0.06) {
      const dividerT = Math.max(0.012, panelTM * 0.8);
      const divider = new THREE.Mesh(
        new THREE.BoxGeometry(interiorWM, dividerT, interiorDM),
        materials.interiorMat
      );
      divider.position.set(0, upperBottomYM, carcassCenterZ - 0.005);
      divider.receiveShadow = receiveShadow;
      cabGroup.add(divider);
    }

    const shelfT = Math.max(0.012, panelTM * 0.8);
    const shelfDepth = Math.max(0.06, interiorDM - 0.015);
    for (const shelfY of shelfYMs) {
      const shelf = new THREE.Mesh(
        new THREE.BoxGeometry(interiorWM - 0.004, shelfT, shelfDepth),
        materials.interiorMat
      );
      shelf.position.set(0, shelfY, -dM * 0.5 + backBoardT + shelfDepth * 0.5 + 0.005);
      shelf.receiveShadow = receiveShadow;
      cabGroup.add(shelf);
    }

    if (hangingRodYM !== null) {
      const rodLen = Math.max(0.06, interiorWM - 0.01);
      const rodMesh = new THREE.Mesh(
        new THREE.CylinderGeometry(0.012, 0.012, rodLen, 14),
        materials.metalMat
      );
      rodMesh.rotation.z = Math.PI * 0.5;
      rodMesh.position.set(0, hangingRodYM, 0);
      cabGroup.add(rodMesh);

      const flangeGeo = new THREE.CylinderGeometry(0.022, 0.022, 0.014, 12);
      for (const sideSign of [-1, 1]) {
        const flange = new THREE.Mesh(flangeGeo, materials.metalMat);
        flange.rotation.z = Math.PI * 0.5;
        flange.position.set(sideSign * (interiorWM * 0.5 - 0.007), hangingRodYM, 0);
        cabGroup.add(flange);
      }

      const hangerOffsets = rodLen >= 0.45 ? [-rodLen * 0.22, rodLen * 0.22] : [0];
      for (const hx of hangerOffsets) {
        const hook = new THREE.Mesh(
          new THREE.BoxGeometry(0.008, 0.045, 0.008),
          materials.metalMat
        );
        hook.position.set(hx, hangingRodYM - 0.022, 0);
        cabGroup.add(hook);

        const bar = new THREE.Mesh(
          new THREE.BoxGeometry(0.012, 0.012, Math.min(0.28, interiorDM * 0.65)),
          materials.metalMat
        );
        bar.position.set(hx, hangingRodYM - 0.065, 0);
        cabGroup.add(bar);
      }
    }

    const frontZ = dM * 0.5 - panelTM * 0.5;
    for (const d of drawers) {
      addSlidingDrawer({
        targetGroup: cabGroup,
        elementId,
        elementName,
        partId: `drawer-${d.index}`,
        drawerLabel: `抽屜 #${d.index + 1}`,
        centerXM: 0,
        yCenterM: d.yCenterM,
        frontZ,
        frontWidthM: Math.max(0.08, wM - 0.016),
        boxWidthM: Math.max(0.06, interiorWM - 0.02),
        heightM: d.heightM,
        boxDepthM: d.boxDepthM,
        openSlideZM: d.openSlideZM,
        panelTM,
        materials,
        showWireframe,
        castShadow,
        receiveShadow,
        openPartsMap,
        parts,
        interactableMeshes,
      });
    }

    for (const door of doors) {
      addHingedDoorLeaf({
        targetGroup: cabGroup,
        elementId,
        elementName,
        partId: door.partId,
        doorLabel: door.label,
        hingeXM: door.hingeXM,
        centerYM: door.centerYM,
        frontZ,
        leafWidthM: door.leafWidthM,
        leafHeightM: door.leafHeightM,
        leafCenterOffsetXM: door.leafCenterOffsetXM,
        handleOffsetXM: door.handleOffsetXM,
        openAngleRad: door.openAngleRad,
        panelTM,
        materials,
        showWireframe,
        castShadow,
        receiveShadow,
        openPartsMap,
        parts,
        interactableMeshes,
      });
    }
  }

  // 4. L-Shaped Return Wing (extends forward +Z from front edge +dM/2)
  if (modular.kitchenShape !== 'straight' && modular.cornerWingM >= 0.5) {
    const wingLenM = modular.cornerWingM;
    const wingGroup = new THREE.Group();
    const isLeftWing = modular.kitchenShape === 'l-left';
    wingGroup.position.set(
      isLeftWing ? -wM * 0.5 + dM * 0.5 : wM * 0.5 - dM * 0.5,
      0,
      dM * 0.5 + wingLenM * 0.5
    );
    wingGroup.rotation.y = isLeftWing ? Math.PI * 0.5 : -Math.PI * 0.5;

    if (plinthHM > 0.005) {
      const wingPlinth = new THREE.Mesh(
        new THREE.BoxGeometry(Math.max(0.08, wingLenM - 0.015), plinthHM, Math.max(0.06, dM - 0.045)),
        materials.plinthMat
      );
      wingPlinth.position.set(0, plinthHM * 0.5, -0.018);
      wingPlinth.castShadow = castShadow;
      wingPlinth.receiveShadow = receiveShadow;
      wingGroup.add(wingPlinth);
    }

    const wingBottom = new THREE.Mesh(
      new THREE.BoxGeometry(wingLenM, panelTM, carcassDepth),
      materials.bodyMat
    );
    wingBottom.position.set(0, plinthHM + panelTM * 0.5, carcassCenterZ);
    wingBottom.castShadow = castShadow;
    wingBottom.receiveShadow = receiveShadow;
    wingGroup.add(wingBottom);

    const wingLeftSide = new THREE.Mesh(
      new THREE.BoxGeometry(panelTM, cavHeightM, carcassDepth),
      materials.bodyMat
    );
    wingLeftSide.position.set(-wingLenM * 0.5 + panelTM * 0.5, cavBottomYM + cavHeightM * 0.5, carcassCenterZ);
    wingGroup.add(wingLeftSide);

    const wingRightSide = new THREE.Mesh(
      new THREE.BoxGeometry(panelTM, cavHeightM, carcassDepth),
      materials.bodyMat
    );
    wingRightSide.position.set(wingLenM * 0.5 - panelTM * 0.5, cavBottomYM + cavHeightM * 0.5, carcassCenterZ);
    wingGroup.add(wingRightSide);

    const wingBack = new THREE.Mesh(
      new THREE.BoxGeometry(Math.max(0.08, wingLenM - panelTM * 2), cavHeightM, backBoardT),
      materials.interiorMat
    );
    wingBack.position.set(0, cavBottomYM + cavHeightM * 0.5, -dM * 0.5 + backBoardT * 0.5);
    wingGroup.add(wingBack);

    const wingTop = new THREE.Mesh(
      new THREE.BoxGeometry(wingLenM + 0.008, topTrimHM, dM + 0.012),
      isCounterStyle ? materials.countertopMat : materials.doorMat
    );
    wingTop.position.set(0, cavTopYM + topTrimHM * 0.5, 0);
    wingTop.castShadow = castShadow;
    wingTop.receiveShadow = receiveShadow;
    wingGroup.add(wingTop);

    if (isCounterStyle) {
      const wingSplash = new THREE.Mesh(
        new THREE.BoxGeometry(wingLenM + 0.008, 0.055, 0.02),
        materials.countertopMat
      );
      wingSplash.position.set(0, hM + 0.055 * 0.5, -dM * 0.5 + 0.006);
      wingGroup.add(wingSplash);
    }

    const wingBayCount = modular.wingBays.length;
    for (let i = 0; i < wingBayCount; i++) {
      if (i > 0) {
        const divX = -wingLenM * 0.5 + (wingLenM / wingBayCount) * i;
        const divMesh = new THREE.Mesh(
          new THREE.BoxGeometry(panelTM * 0.78, cavHeightM, Math.max(0.06, interiorDM)),
          materials.interiorMat
        );
        divMesh.position.set(divX, cavBottomYM + cavHeightM * 0.5, carcassCenterZ);
        wingGroup.add(divMesh);
      }
      populateCabinetBay({
        targetGroup: wingGroup,
        elementId,
        elementName,
        prefix: `wing-bay-${i}`,
        moduleKind: modular.wingBays[i].moduleKind,
        bayCenterXM: modular.wingBays[i].centerXM,
        bayWidthM: modular.wingBays[i].widthM,
        depthM: dM,
        panelTM,
        cavBottomYM,
        cavTopYM,
        materials,
        showWireframe,
        castShadow,
        receiveShadow,
        openPartsMap,
        parts,
        interactableMeshes,
      });
    }

    if (showWireframe) {
      const wingOutline = new THREE.LineSegments(
        new THREE.EdgesGeometry(new THREE.BoxGeometry(wingLenM, hM, dM), 20),
        materials.edgeLineMat
      );
      wingOutline.position.set(0, hM * 0.5, 0);
      wingGroup.add(wingOutline);
    }

    cabGroup.add(wingGroup);
  }

  // 5. Integrated Upper Wall Cabinet Combo (above counter)
  if (modular.upper.enabled) {
    const upperGroup = new THREE.Group();
    upperGroup.position.set(
      0,
      modular.upper.elevationM,
      -dM * 0.5 + modular.upper.depthM * 0.5
    );
    buildUpperWallCabinetRun({
      targetGroup: upperGroup,
      elementId,
      elementName,
      prefix: 'upper-bay',
      runWidthM: wM,
      depthM: modular.upper.depthM,
      heightM: modular.upper.heightM,
      bayCount: modular.upper.bayCount,
      doorMode: modular.upper.doorMode,
      baysLayout: useModularBays ? modular.bays : undefined,
      hasPullDownRack: modular.upper.hasPullDownRack,
      pullDownBayIndex: modular.upper.pullDownBayIndex,
      materials,
      showWireframe,
      castShadow,
      receiveShadow,
      openPartsMap,
      parts,
      interactableMeshes,
    });
    cabGroup.add(upperGroup);

    if (modular.kitchenShape !== 'straight' && modular.cornerWingM >= 0.5) {
      const isLeftWing = modular.kitchenShape === 'l-left';
      const uDepth = modular.upper.depthM;
      const wingUpperLenM = Math.max(0.45, modular.cornerWingM + dM - uDepth);
      const wingUpperGroup = new THREE.Group();
      const wingCenterZ = -dM * 0.5 + uDepth + wingUpperLenM * 0.5;
      wingUpperGroup.position.set(
        isLeftWing ? -wM * 0.5 + uDepth * 0.5 : wM * 0.5 - uDepth * 0.5,
        modular.upper.elevationM,
        wingCenterZ
      );
      wingUpperGroup.rotation.y = isLeftWing ? Math.PI * 0.5 : -Math.PI * 0.5;

      buildUpperWallCabinetRun({
        targetGroup: wingUpperGroup,
        elementId,
        elementName,
        prefix: 'upper-wing',
        runWidthM: wingUpperLenM,
        depthM: uDepth,
        heightM: modular.upper.heightM,
        bayCount: modular.upper.wingBayCount,
        doorMode: modular.upper.doorMode,
        materials,
        showWireframe,
        castShadow,
        receiveShadow,
        openPartsMap,
        parts,
        interactableMeshes,
      });
      cabGroup.add(wingUpperGroup);
    }
  }

  if (showWireframe) {
    const outerOutline = new THREE.LineSegments(
      new THREE.EdgesGeometry(new THREE.BoxGeometry(wM, hM, dM), 20),
      materials.edgeLineMat
    );
    outerOutline.position.set(0, hM * 0.5, 0);
    cabGroup.add(outerOutline);
  }

  return { group: cabGroup, parts, interactableMeshes };
}
