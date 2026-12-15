import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import {
  buildStarterCabinetPresets,
  computeCabinetCompartmentLayout,
  computeKitchenModularLayout,
  createElementFromCabinetTemplate,
  formatCabinetSpecSummary,
  getAccessibleKitchenCounterPreset,
  getDefaultCabinetSpec,
  isCabinetSpecInteractable,
  mergeCustomCabinetLibraries,
  resolveCabinetSpecForElement,
  sanitizeCabinetSpec,
  sanitizeCustomCabinetTemplate,
} from './cabinetDesigner';
import {
  applyCabinetPartProgress,
  buildInteractiveCabinetMesh,
} from './cabinet3DBuilder';
import { findNearestSpaceInteractable } from './firstPersonNavigation';
import { ATTACHED_SKETCH_PRESET } from './samplePresets';
import { resolveElementPlacements, solveFloorplan } from './floorplanGeometry';
import { sanitizeSharedProject } from './shareLink';

test('sanitizeCabinetSpec enforces bounds, fallbacks, and door modes', () => {
  const clamped = sanitizeCabinetSpec(
    {
      drawerCount: 99,
      doorMode: 'invalid-mode',
      shelfCount: -3,
      hasHangingRod: true,
      hasSink: true,
    },
    'cabinet',
    120
  );
  assert.equal(clamped.drawerCount, 6);
  assert.equal(clamped.doorMode, 'double');
  assert.equal(clamped.shelfCount, 0);
  assert.equal(clamped.hasHangingRod, true);
  assert.equal(clamped.hasSink, true);

  const defKitchen = getDefaultCabinetSpec('kitchen_counter', 180);
  assert.equal(defKitchen.hasSink, true);
  assert.equal(defKitchen.drawerCount, 1);

  const summary = formatCabinetSpecSummary({
    drawerCount: 2,
    doorMode: 'single-left',
    shelfCount: 3,
    hasHangingRod: true,
    hasSink: true,
  });
  assert.ok(summary.includes('單開(左開)'));
  assert.ok(summary.includes('2抽屜'));
  assert.ok(summary.includes('3隔層'));
  assert.ok(summary.includes('掛衣桿'));
  assert.ok(summary.includes('含水槽'));
});

test('computeCabinetCompartmentLayout computes outward left/right hinges, drawers, rod, and shelves cleanly', () => {
  const leftLayout = computeCabinetCompartmentLayout({
    widthCm: 80,
    depthCm: 60,
    heightCm: 210,
    baseKind: 'cabinet',
    spec: {
      drawerCount: 2,
      doorMode: 'single-left',
      shelfCount: 2,
      hasHangingRod: true,
      hasSink: false,
    },
  });
  assert.equal(leftLayout.drawers.length, 2);
  assert.ok(leftLayout.drawers[0].yCenterM < leftLayout.drawers[1].yCenterM);
  assert.ok(leftLayout.drawers[0].openSlideZM > 0.1);
  assert.equal(leftLayout.doors.length, 1);
  assert.equal(leftLayout.doors[0].partId, 'door-left');
  assert.ok(leftLayout.doors[0].hingeXM < 0);
  assert.ok(leftLayout.doors[0].openAngleRad < 0, 'Left-hinged door swings outward (+Z) with negative Y rotation');
  assert.ok(leftLayout.hangingRodYM !== null);
  assert.equal(leftLayout.shelfYMs.length, 2);
  for (const shelfY of leftLayout.shelfYMs) {
    assert.ok(shelfY > leftLayout.upperBottomYM && shelfY < (leftLayout.hangingRodYM ?? 99));
  }

  const rightLayout = computeCabinetCompartmentLayout({
    widthCm: 60,
    depthCm: 55,
    heightCm: 200,
    baseKind: 'cabinet',
    spec: {
      drawerCount: 1,
      doorMode: 'single-right',
      shelfCount: 3,
      hasHangingRod: false,
      hasSink: false,
    },
  });
  assert.equal(rightLayout.doors.length, 1);
  assert.equal(rightLayout.doors[0].partId, 'door-right');
  assert.ok(rightLayout.doors[0].hingeXM > 0);
  assert.ok(rightLayout.doors[0].openAngleRad > 0, 'Right-hinged door swings outward (+Z) with positive Y rotation');
  assert.equal(rightLayout.hangingRodYM, null);
  assert.equal(rightLayout.shelfYMs.length, 3);

  const openChest = computeCabinetCompartmentLayout({
    widthCm: 80,
    depthCm: 50,
    heightCm: 90,
    baseKind: 'cabinet',
    spec: {
      drawerCount: 4,
      doorMode: 'none',
      shelfCount: 0,
      hasHangingRod: false,
      hasSink: true,
    },
  });
  assert.equal(openChest.doors.length, 0);
  assert.equal(openChest.drawers.length, 4);
  assert.ok(openChest.sinkRecessHM > 0);
});

test('createElementFromCabinetTemplate repeatedly spawns distinct elements preserving cabinetSpec', () => {
  const preset = buildStarterCabinetPresets()[0];
  const solved = solveFloorplan(ATTACHED_SKETCH_PRESET);

  const first = createElementFromCabinetTemplate(preset, ATTACHED_SKETCH_PRESET, solved, {
    selectedEdgeId: ATTACHED_SKETCH_PRESET.edges[0].id,
  });
  assert.ok(first);
  assert.equal(first.customCabinetId, preset.id);
  assert.deepEqual(resolveCabinetSpecForElement(first), preset.cabinetSpec);

  const projWithFirst = {
    ...ATTACHED_SKETCH_PRESET,
    elements: [...ATTACHED_SKETCH_PRESET.elements, first],
  };
  const second = createElementFromCabinetTemplate(preset, projWithFirst, solved, {
    selectedEdgeId: ATTACHED_SKETCH_PRESET.edges[0].id,
  });
  assert.ok(second);
  assert.notEqual(second.id, first.id);
  assert.ok(second.offsetCm > first.offsetCm);
  assert.deepEqual(resolveCabinetSpecForElement(second), preset.cabinetSpec);
});

test('findNearestSpaceInteractable detects nearby interactable cabinets and skips open-only shelves', () => {
  const interactableCabId = 'cab-interactable-1';
  const openOnlyCabId = 'cab-open-only-1';
  const proj = {
    ...ATTACHED_SKETCH_PRESET,
    elements: [
      {
        id: interactableCabId,
        kind: 'cabinet' as const,
        name: '可開關衣櫃',
        placement: 'free' as const,
        edgeId: ATTACHED_SKETCH_PRESET.edges[0].id,
        offsetCm: 0,
        xCm: 250,
        yCm: 200,
        rotationDeg: 0,
        widthCm: 100,
        depthCm: 60,
        heightCm: 210,
        elevationCm: 0,
        side: 'inside' as const,
        cabinetSpec: {
          drawerCount: 2,
          doorMode: 'double' as const,
          shelfCount: 1,
          hasHangingRod: true,
          hasSink: false,
        },
      },
      {
        id: openOnlyCabId,
        kind: 'cabinet' as const,
        name: '純開放展示層架',
        placement: 'free' as const,
        edgeId: ATTACHED_SKETCH_PRESET.edges[0].id,
        offsetCm: 0,
        xCm: 500,
        yCm: 200,
        rotationDeg: 0,
        widthCm: 100,
        depthCm: 40,
        heightCm: 180,
        elevationCm: 0,
        side: 'inside' as const,
        cabinetSpec: {
          drawerCount: 0,
          doorMode: 'none' as const,
          shelfCount: 4,
          hasHangingRod: false,
          hasSink: false,
        },
      },
    ],
  };
  const solved = solveFloorplan(proj);
  const placements = resolveElementPlacements(proj.elements, solved);

  const nearCab = findNearestSpaceInteractable(250, 260, 0, -1, placements, 160);
  assert.ok(nearCab);
  assert.equal(nearCab.id, interactableCabId);
  assert.equal(nearCab.kind, 'cabinet');

  const nearOpenOnly = findNearestSpaceInteractable(500, 230, 0, -1, placements, 160);
  assert.equal(nearOpenOnly, null);
});

test('mergeCustomCabinetLibraries & sanitizeSharedProject preserve cabinet templates and specs', () => {
  const localTpl = sanitizeCustomCabinetTemplate(
    {
      id: 'cab_1',
      name: '舊版名稱',
      baseKind: 'cabinet',
      widthCm: 90,
      depthCm: 60,
      heightCm: 200,
      elevationCm: 0,
      defaultPlacement: 'wall',
      cabinetSpec: {
        drawerCount: 1,
        doorMode: 'single-left',
        shelfCount: 2,
        hasHangingRod: false,
        hasSink: false,
      },
      createdAtMs: 1000,
      updatedAtMs: 1000,
    },
    'cab_1'
  )!;
  const cloudTpl = sanitizeCustomCabinetTemplate(
    {
      ...localTpl,
      name: '雲端最新雙門水槽櫃',
      updatedAtMs: 2000,
      cabinetSpec: {
        drawerCount: 2,
        doorMode: 'double',
        shelfCount: 1,
        hasHangingRod: false,
        hasSink: true,
      },
    },
    'cab_1'
  )!;

  const merged = mergeCustomCabinetLibraries([localTpl], [cloudTpl]);
  assert.equal(merged.length, 1);
  assert.equal(merged[0].name, '雲端最新雙門水槽櫃');
  assert.equal(merged[0].cabinetSpec.hasSink, true);

  const sanitizedProj = sanitizeSharedProject({
    ...ATTACHED_SKETCH_PRESET,
    elements: [
      {
        ...ATTACHED_SKETCH_PRESET.elements[0],
        id: 'cab-shared',
        kind: 'cabinet',
        name: '共用櫃體',
        customCabinetId: 'cab_1',
        cabinetSpec: {
          drawerCount: 3,
          doorMode: 'single-right',
          shelfCount: 2,
          hasHangingRod: true,
          hasSink: false,
        },
      },
    ],
  });
  assert.ok(sanitizedProj);
  assert.equal(sanitizedProj.elements[0].customCabinetId, 'cab_1');
  assert.equal(sanitizedProj.elements[0].cabinetSpec?.drawerCount, 3);
  assert.equal(sanitizedProj.elements[0].cabinetSpec?.doorMode, 'single-right');
  assert.equal(sanitizedProj.elements[0].cabinetSpec?.hasHangingRod, true);
});

test('sanitizeCabinetSpec handles modular kitchen counter fields, bounds, and zero-undefined keys', () => {
  const sanitized = sanitizeCabinetSpec(
    {
      drawerCount: 1,
      doorMode: 'double',
      shelfCount: 1,
      hasHangingRod: false,
      hasSink: false,
      sinkPosition: 'right',
      kitchenShape: 'l-left',
      cornerWingCm: 999,
      kitchenModules: ['corner', 'drawers', 'invalid-mod', 'single-left', 'double-door', 'open', 'single-right', 'drawers'],
      hasUpperCabinets: true,
      upperDoorMode: 'single-right',
      upperHeightCm: 20,
      upperDepthCm: 99,
      upperElevationCm: 500,
    },
    'kitchen_counter',
    240
  );

  assert.equal(sanitized.sinkPosition, 'right');
  assert.equal(sanitized.hasSink, true, 'sinkPosition=right sets hasSink=true');
  assert.equal(sanitized.kitchenShape, 'l-left');
  assert.equal(sanitized.cornerWingCm, 320, 'cornerWingCm clamps to max 320');
  assert.deepEqual(sanitized.kitchenModules, ['corner', 'drawers', 'single-left', 'double-door', 'open', 'single-right']);
  assert.equal(sanitized.hasUpperCabinets, true);
  assert.equal(sanitized.upperDoorMode, 'single-right');
  assert.equal(sanitized.upperHeightCm, 35);
  assert.equal(sanitized.upperDepthCm, 55);
  assert.equal(sanitized.upperElevationCm, 240);

  const plainCab = sanitizeCabinetSpec(
    { drawerCount: 0, doorMode: 'none', shelfCount: 2, hasHangingRod: false, hasSink: false },
    'cabinet',
    80
  );
  for (const [, val] of Object.entries(plainCab)) {
    assert.notEqual(val, undefined, 'Firestore payload must never contain undefined values');
  }
  assert.equal(isCabinetSpecInteractable(plainCab), false);
  assert.equal(isCabinetSpecInteractable(sanitized), true);

  const summary = formatCabinetSpecSummary(sanitized);
  assert.ok(summary.includes('轉角 L 型 (左轉)'));
  assert.ok(summary.includes('右側水櫃'));
  assert.ok(summary.includes('含吊櫃組合'));
});

test('computeKitchenModularLayout computes multi-bay subdivisions, L-wing, sink offset, and upper cabinets', () => {
  const layout = computeKitchenModularLayout({
    widthCm: 240,
    depthCm: 65,
    heightCm: 85,
    baseKind: 'kitchen_counter',
    spec: {
      drawerCount: 1,
      doorMode: 'double',
      shelfCount: 1,
      hasHangingRod: false,
      hasSink: true,
      sinkPosition: 'left',
      kitchenShape: 'l-left',
      cornerWingCm: 180,
      kitchenModules: ['corner', 'double-door', 'drawers', 'single-right'],
      hasUpperCabinets: true,
      upperDoorMode: 'double',
      upperHeightCm: 75,
      upperDepthCm: 35,
      upperElevationCm: 145,
    },
  });

  assert.equal(layout.isModular, true);
  assert.equal(layout.kitchenShape, 'l-left');
  assert.equal(layout.bays.length, 4);
  assert.equal(layout.bays[0].isCornerZone, true);
  assert.ok(Math.abs(layout.bays[0].widthM - 0.6) < 1e-6);
  assert.equal(layout.wingBays.length, 3);
  assert.equal(layout.sinkPosition, 'left');
  assert.ok(layout.sinkXM < 0, 'sinkPosition=left places sink on negative X side');
  assert.ok(
    layout.sinkXM - layout.sinkWidthM * 0.5 >= -1.2 + 0.65 - 0.05,
    'L-left corner clearance keeps sink clear of corner return depth'
  );
  assert.equal(layout.upper.enabled, true);
  assert.equal(layout.upper.bayCount, 4);
  assert.ok(layout.upper.wingBayCount >= 2);
});

test('kitchen starter presets spawn and roundtrip through sanitizeSharedProject', () => {
  const presets = buildStarterCabinetPresets();
  const lKitchen = presets.find((p) => p.id === 'preset-kitchen-l-corner');
  assert.ok(lKitchen, 'Expected L-corner kitchen preset in starter library');
  assert.equal(lKitchen.baseKind, 'kitchen_counter');
  assert.equal(lKitchen.cabinetSpec.kitchenShape, 'l-right');
  assert.equal(lKitchen.cabinetSpec.hasUpperCabinets, true);

  const solved = solveFloorplan(ATTACHED_SKETCH_PRESET);
  const spawned = createElementFromCabinetTemplate(lKitchen, ATTACHED_SKETCH_PRESET, solved, {
    selectedEdgeId: ATTACHED_SKETCH_PRESET.edges[0].id,
  });
  assert.ok(spawned);
  assert.equal(spawned.cabinetSpec?.kitchenShape, 'l-right');
  assert.equal(spawned.cabinetSpec?.sinkPosition, lKitchen.cabinetSpec.sinkPosition);

  const roundtrip = sanitizeSharedProject({
    ...ATTACHED_SKETCH_PRESET,
    elements: [spawned],
  });
  assert.ok(roundtrip);
  assert.equal(roundtrip.elements[0].cabinetSpec?.kitchenShape, 'l-right');
  assert.deepEqual(
    roundtrip.elements[0].cabinetSpec?.kitchenModules,
    lKitchen.cabinetSpec.kitchenModules
  );
  assert.equal(roundtrip.elements[0].cabinetSpec?.hasUpperCabinets, true);
  assert.equal(roundtrip.elements[0].cabinetSpec?.cornerWingCm, lKitchen.cabinetSpec.cornerWingCm);
});

test('accessible recessed kitchen preset computes 70/80cm weighted bays, open knee space in 3D, interactive pull-down rack, and survives share roundtrip', () => {
  const pac = getAccessibleKitchenCounterPreset();
  assert.equal(pac.id, 'preset-kitchen-accessible-pac');
  assert.equal(pac.widthCm, 150);
  assert.equal(pac.depthCm, 60);
  assert.equal(pac.heightCm, 82);
  assert.equal(pac.cabinetSpec.upperHeightCm, 80);
  assert.equal(pac.cabinetSpec.upperDepthCm, 40);
  assert.equal(pac.cabinetSpec.upperElevationCm, 152);
  assert.equal(pac.cabinetSpec.hasPullDownRack, true);
  assert.equal(pac.cabinetSpec.hasFaucetPracticeBoard, true);
  assert.equal(pac.cabinetSpec.hasCooktop, true);
  assert.equal(isCabinetSpecInteractable(pac.cabinetSpec), true);

  const layout = computeKitchenModularLayout({
    widthCm: pac.widthCm,
    depthCm: pac.depthCm,
    heightCm: pac.heightCm,
    baseKind: pac.baseKind,
    spec: pac.cabinetSpec,
  });
  assert.equal(layout.bays.length, 2);
  assert.equal(layout.bays[0].moduleKind, 'drawers');
  assert.equal(layout.bays[1].moduleKind, 'knee-space');
  assert.ok(Math.abs(layout.bays[0].widthM - 0.7) < 1e-4, 'left drawer bay is 70 cm');
  assert.ok(Math.abs(layout.bays[1].widthM - 0.8) < 1e-4, 'right knee-space bay is 80 cm');
  assert.equal(layout.upper.hasPullDownRack, true);
  assert.equal(layout.upper.pullDownBayIndex, 1);
  assert.ok(Math.abs(layout.sinkXM - layout.bays[1].centerXM) < 1e-4, 'sink centers over knee-space bay');

  const dummyMat = new THREE.MeshBasicMaterial();
  const edgeMat = new THREE.LineBasicMaterial();
  const built = buildInteractiveCabinetMesh({
    elementId: 'pac-1',
    elementName: pac.name,
    baseKind: pac.baseKind,
    widthCm: pac.widthCm,
    depthCm: pac.depthCm,
    heightCm: pac.heightCm,
    spec: pac.cabinetSpec,
    materials: {
      bodyMat: dummyMat,
      interiorMat: dummyMat,
      doorMat: dummyMat,
      plinthMat: dummyMat,
      metalMat: dummyMat,
      countertopMat: dummyMat,
      waterMat: dummyMat,
      cooktopMat: dummyMat,
      edgeLineMat: edgeMat,
    },
  });

  const drawers = built.parts.filter((p) => p.partType === 'drawer');
  const liftRacks = built.parts.filter((p) => p.partType === 'lift-rack');
  assert.equal(drawers.length, 2, 'renders 2 drawers in left 70 cm bay');
  assert.equal(liftRacks.length, 1, 'renders interactive pull-down lift rack in upper right bay');

  applyCabinetPartProgress(liftRacks[0], 1);
  assert.ok((liftRacks[0].liftRackGroup?.position.y ?? 0) < -0.2, 'pull-down rack lowers on interaction');
  assert.ok((liftRacks[0].liftRackGroup?.position.z ?? 0) > 0.1, 'pull-down rack pulls forward on interaction');

  // Verify no mesh box occupies floor-level front knee clearance under right bay (x in [0.05..0.68], y < 0.62, z > -0.15)
  built.group.updateMatrixWorld(true);
  const box = new THREE.Box3();
  const kneeClearTestZone = new THREE.Box3(
    new THREE.Vector3(0.05, 0.02, -0.15),
    new THREE.Vector3(0.68, 0.62, 0.25)
  );
  let blocked = false;
  built.group.traverse((obj) => {
    if ((obj as THREE.Mesh).isMesh) {
      box.setFromObject(obj);
      if (box.intersectsBox(kneeClearTestZone)) {
        blocked = true;
      }
    }
  });
  assert.equal(blocked, false, 'front knee-clearance zone under sink must be completely unobstructed');

  const solved = solveFloorplan(ATTACHED_SKETCH_PRESET);
  const spawned = createElementFromCabinetTemplate(pac, ATTACHED_SKETCH_PRESET, solved, {
    selectedEdgeId: ATTACHED_SKETCH_PRESET.edges[0].id,
  });
  assert.ok(spawned);
  const roundtrip = sanitizeSharedProject({
    ...ATTACHED_SKETCH_PRESET,
    elements: [spawned],
  });
  assert.ok(roundtrip);
  assert.deepEqual(roundtrip.elements[0].cabinetSpec?.kitchenModules, ['drawers', 'knee-space']);
  assert.equal(roundtrip.elements[0].cabinetSpec?.hasPullDownRack, true);
  assert.equal(roundtrip.elements[0].cabinetSpec?.hasFaucetPracticeBoard, true);
  assert.equal(roundtrip.elements[0].cabinetSpec?.hasCooktop, true);
});

