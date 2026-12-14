import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { buildScene, checkIntegrity, parseSkp } from 'openskp';
import { exportObjectToColladaXml, exportObjectToObjBundle } from './colladaExporter';
import { exportObjectToSkpBytes } from './skpExporter';
import {
  buildExportableCabinetGroup,
  buildExportableFloorplanGroup,
  exportFloorplanForSketchUp,
  exportObjectForSketchUp,
} from './sketchupExporter';
import { buildStarterCabinetPresets } from './cabinetDesigner';
import { resolveElementPlacements, solveFloorplan } from './floorplanGeometry';
import { ATTACHED_SKETCH_PRESET, ROOM_IN_ROOM_PRESET } from './samplePresets';

test('exportObjectToColladaXml emits valid Z-up COLLADA 1.4.1 preserving hierarchy, materials, transparency, and skipping helpers', () => {
  const root = new THREE.Group();
  root.name = 'TestRoom & <Studio>';

  const wallGroup = new THREE.Group();
  wallGroup.name = '外牆_W1';
  const boxGeo = new THREE.BoxGeometry(2, 3, 0.2); // 2m wide, 3m tall, 0.2m thick
  const wallMat = new THREE.MeshStandardMaterial({ color: '#ff8800' });
  const wallMesh = new THREE.Mesh(boxGeo, wallMat);
  wallMesh.name = 'MainWall';
  wallMesh.position.set(1, 1.5, -4); // Three.js (x=1, y=1.5 up, z=-4)
  wallGroup.add(wallMesh);

  // Wireframe helper line should be skipped
  const helperLine = new THREE.LineSegments(new THREE.EdgesGeometry(boxGeo));
  wallGroup.add(helperLine);

  // Invisible mesh should be skipped
  const hiddenMesh = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), wallMat);
  hiddenMesh.name = 'HiddenHelper';
  hiddenMesh.visible = false;
  wallGroup.add(hiddenMesh);

  const glassMat = new THREE.MeshPhysicalMaterial({
    color: '#bae6fd',
    transparent: true,
    opacity: 0.45,
    side: THREE.DoubleSide,
  });
  const glassMesh = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 0.02), glassMat);
  glassMesh.name = 'WindowGlass';

  root.add(wallGroup);
  root.add(glassMesh);

  const { xml, stats } = exportObjectToColladaXml(root, {
    unit: 'meter',
    upAxis: 'Z_UP',
  });

  assert.ok(xml.startsWith('<?xml version="1.0" encoding="utf-8"?>'));
  assert.ok(xml.includes('<COLLADA xmlns="http://www.collada.org/2005/11/COLLADASchema" version="1.4.1">'));
  assert.ok(xml.includes('<unit name="meter" meter="1"/>'));
  assert.ok(xml.includes('<up_axis>Z_UP</up_axis>'));
  assert.ok(xml.includes('name="TestRoom &amp; &lt;Studio&gt;"'));
  assert.ok(xml.includes('name="外牆_W1"'));
  assert.ok(xml.includes('name="WindowGlass"'));
  assert.ok(!xml.includes('HiddenHelper'), 'Invisible meshes must be omitted');
  assert.equal(stats.geometryCount, 2);
  assert.equal(stats.materialCount, 2);
  assert.ok(stats.triangleCount >= 24);
  assert.ok(xml.includes('<transparency><float>0.45</float></transparency>'));
  assert.ok(xml.includes('<double_sided>1</double_sided>'));

  // Verify Z-up translation matrix for wallMesh: Three(1, 1.5, -4) -> Z_UP(1, 4, 1.5)
  assert.ok(
    xml.includes('<matrix sid="transform">1 0 0 1 0 1 0 4 0 0 1 1.5 0 0 0 1</matrix>'),
    `Expected Z-up matrix for (1, 4, 1.5), got:\n${xml}`
  );

  // Verify centimeter scaling converts coordinates and translations by 100x
  const cmOut = exportObjectToColladaXml(root, { unit: 'centimeter', upAxis: 'Z_UP' });
  assert.ok(cmOut.xml.includes('<unit name="centimeter" meter="0.01"/>'));
  assert.ok(
    cmOut.xml.includes('<matrix sid="transform">1 0 0 100 0 1 0 400 0 0 1 150 0 0 0 1</matrix>')
  );

  // Verify 90 deg Y-rotation in Three.js becomes +90 deg Z-rotation in Z_UP: [[0,-1,0],[1,0,0],[0,0,1]]
  const rotGroup = new THREE.Group();
  const rotMesh = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), wallMat);
  rotMesh.name = 'RotatedMesh';
  rotMesh.rotation.y = Math.PI / 2;
  rotGroup.add(rotMesh);
  const rotOut = exportObjectToColladaXml(rotGroup, { unit: 'meter', upAxis: 'Z_UP' });
  assert.ok(
    rotOut.xml.includes('<matrix sid="transform">0 -1 0 0 1 0 0 0 0 0 1 0 0 0 0 1</matrix>'),
    `Expected Z-up 90deg rotation matrix, got:\n${rotOut.xml}`
  );
});

test('exportObjectToObjBundle generates clean Z-up OBJ + MTL with object names and material colors', () => {
  const root = new THREE.Group();
  root.name = 'ObjTest';
  const box = new THREE.Mesh(
    new THREE.BoxGeometry(1, 2, 3),
    new THREE.MeshStandardMaterial({ color: '#336699', transparent: true, opacity: 0.7 })
  );
  box.name = 'Column_A';
  root.add(box);

  const bundle = exportObjectToObjBundle(root, {
    unit: 'centimeter',
    upAxis: 'Z_UP',
    mtlFilename: 'custom.mtl',
  });

  assert.equal(bundle.meshCount, 1);
  assert.equal(bundle.triangleCount, 12);
  assert.equal(bundle.materialCount, 1);
  assert.ok(bundle.objText.includes('mtllib custom.mtl'));
  assert.ok(bundle.objText.includes('o ObjTest_Column_A'));
  assert.ok(bundle.objText.includes('usemtl mat_0'));
  assert.ok(bundle.mtlText.includes('newmtl mat_0'));
  assert.ok(bundle.mtlText.includes('d 0.7'));
});

test('buildExportableFloorplanGroup & exportFloorplanForSketchUp export full room models for SketchUp without DOM', async () => {
  const solved = solveFloorplan(ROOM_IN_ROOM_PRESET);
  const placements = resolveElementPlacements(ROOM_IN_ROOM_PRESET.elements, solved);

  const noCeilGroup = buildExportableFloorplanGroup(ROOM_IN_ROOM_PRESET, solved, placements, {
    includeCeiling: false,
    includeElements: true,
  });
  const noCeilResult = await exportFloorplanForSketchUp(ROOM_IN_ROOM_PRESET, solved, placements, {
    format: 'dae',
    unit: 'meter',
    includeCeiling: false,
    includeElements: true,
  });
  assert.ok(noCeilResult.filename.endsWith('.dae'));
  assert.equal(typeof noCeilResult.content, 'string');
  const daeXml = noCeilResult.content as string;
  assert.ok(daeXml.includes('name="地板"'));
  assert.ok(!daeXml.includes('name="天花板"'), 'Ceiling omitted when includeCeiling=false');
  assert.ok(daeXml.includes('外牆_'));
  assert.ok(daeXml.includes('隔間牆_'));
  assert.ok((noCeilResult.triangleCount ?? 0) > 50);
  assert.ok(noCeilGroup.children.length > 0);

  const withCeilResult = await exportFloorplanForSketchUp(
    ATTACHED_SKETCH_PRESET,
    solveFloorplan(ATTACHED_SKETCH_PRESET),
    resolveElementPlacements(ATTACHED_SKETCH_PRESET.elements, solveFloorplan(ATTACHED_SKETCH_PRESET)),
    {
      format: 'dae',
      unit: 'centimeter',
      includeCeiling: true,
      includeElements: false,
    }
  );
  const ceilXml = withCeilResult.content as string;
  assert.ok(ceilXml.includes('name="天花板"'));
  assert.ok(!ceilXml.includes('name="入口門"'), 'Elements excluded when includeElements=false');

  const stlResult = await exportFloorplanForSketchUp(ROOM_IN_ROOM_PRESET, solved, placements, {
    format: 'stl',
    unit: 'centimeter',
    includeCeiling: false,
    includeElements: true,
  });
  assert.ok(stlResult.filename.endsWith('.stl'));
  assert.ok(stlResult.content instanceof Uint8Array);
  assert.ok(stlResult.content.byteLength > 500);
});

test('buildExportableCabinetGroup exports modular L-corner kitchen counter to COLLADA (.dae)', async () => {
  const lKitchen = buildStarterCabinetPresets().find((p) => p.id === 'preset-kitchen-l-corner');
  assert.ok(lKitchen);

  const cabGroup = buildExportableCabinetGroup({
    name: lKitchen.name,
    baseKind: lKitchen.baseKind,
    widthCm: lKitchen.widthCm,
    depthCm: lKitchen.depthCm,
    heightCm: lKitchen.heightCm,
    color: lKitchen.color,
    spec: lKitchen.cabinetSpec,
  });

  const result = await exportObjectForSketchUp(cabGroup, lKitchen.name, {
    format: 'dae',
    unit: 'meter',
  });
  assert.ok(result.filename.endsWith('.dae'));
  assert.ok(typeof result.content === 'string');
  assert.ok(result.content.includes('<COLLADA'));
  assert.ok((result.triangleCount ?? 0) > 60);

  const skpCab = await exportObjectForSketchUp(cabGroup, lKitchen.name, {
    format: 'skp',
  });
  assert.ok(skpCab.filename.endsWith('.skp'));
  assert.ok(skpCab.content instanceof Uint8Array);
  const cabBytes = skpCab.content as Uint8Array;
  assert.equal(checkIntegrity(cabBytes), true, 'Cabinet .skp must pass VFF ZIP integrity check');
  const parsedCab = parseSkp(cabBytes);
  assert.ok(parsedCab.materials.length >= 3);
  assert.ok(parsedCab.root.instances.length >= 1);
  const bakedCab = buildScene(cabBytes);
  assert.ok(bakedCab.glbPrimitives.length > 0);
  assert.ok(bakedCab.bounds !== null);
});

test('exportObjectToSkpBytes merges coplanar box triangles into 6 clean SketchUp faces and passes round-trip parse', () => {
  const root = new THREE.Group();
  root.name = 'BoxRoom';

  const wallGrp = new THREE.Group();
  wallGrp.name = '外牆_W1';
  const wallBox = new THREE.Mesh(
    new THREE.BoxGeometry(4, 2.5, 0.2),
    new THREE.MeshStandardMaterial({ color: '#f8fafc' })
  );
  wallBox.position.set(2, 1.25, -1);
  wallGrp.add(wallBox);
  root.add(wallGrp);

  const glassMesh = new THREE.Mesh(
    new THREE.BoxGeometry(1.2, 1.0, 0.04),
    new THREE.MeshPhysicalMaterial({
      color: '#bae6fd',
      transparent: true,
      opacity: 0.45,
      side: THREE.DoubleSide,
    })
  );
  glassMesh.name = '觀景窗';
  root.add(glassMesh);

  const { bytes, stats } = exportObjectToSkpBytes(root);
  assert.equal(checkIntegrity(bytes), true, 'VFF integrity check must pass');
  assert.equal(stats.groupCount, 2);
  // 2 rectangular boxes = 12 merged quad faces (not 24 triangles!)
  assert.equal(stats.faceCount, 12);

  const model = parseSkp(bytes);
  assert.equal(model.unreadRootEntities, 0);
  assert.ok(model.camera !== null, 'Start camera must be framed');
  assert.equal(model.root.instances.length, 2);
  assert.ok(model.layers.some((l) => l.name === '牆體'));
  assert.ok(model.materials.some((m) => m.transparency < 0.6));

  // Verify the wall group definition literally has 6 clean quad faces
  const wallInst = model.root.instances.find((inst) => inst.name === '外牆_W1');
  assert.ok(wallInst);
  const wallDef = model.definitions.get(wallInst.refIdx);
  assert.ok(wallDef);
  assert.equal(wallDef.faces.length, 6);
  for (const f of wallDef.faces) {
    assert.equal(f.loops[0].length, 4, 'Merged box face must be a 4-edge quad');
  }
});

test('exportFloorplanForSketchUp produces valid .skp for full room-in-room floorplan with SketchUp Tags & Groups', async () => {
  const solved = solveFloorplan(ROOM_IN_ROOM_PRESET);
  const placements = resolveElementPlacements(ROOM_IN_ROOM_PRESET.elements, solved);
  const skpRes = await exportFloorplanForSketchUp(ROOM_IN_ROOM_PRESET, solved, placements, {
    format: 'skp',
    includeCeiling: true,
    includeElements: true,
  });

  assert.ok(skpRes.filename.endsWith('.skp'));
  assert.ok(skpRes.content instanceof Uint8Array);
  const bytes = skpRes.content as Uint8Array;
  assert.equal(checkIntegrity(bytes), true, 'Full floorplan .skp must pass VFF integrity check');

  const model = parseSkp(bytes);
  const groupNames = model.root.instances.map((i) => i.name);
  assert.ok(groupNames.includes('地板'));
  assert.ok(groupNames.includes('天花板'));
  assert.ok(groupNames.some((n) => n.startsWith('外牆_')));
  assert.ok(groupNames.some((n) => n.startsWith('隔間牆_')));

  const baked = buildScene(bytes);
  assert.ok(baked.glbPrimitives.length > 5);
  assert.ok(baked.bounds !== null);
  assert.ok(
    baked.bounds.size[0] > 3.5 && baked.bounds.size[1] > 2.5 && baked.bounds.size[2] > 4.5,
    `Expected physical bounds ~3.8x2.6x4.9m, got ${JSON.stringify(baked.bounds.size)}`
  );
});
