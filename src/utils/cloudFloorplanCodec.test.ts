import test from 'node:test';
import assert from 'node:assert/strict';
import {
  parseInteriorWallsFromCloud,
  parseRulersFromCloud,
  sanitizeInteriorWallForCloud,
  sanitizeRulerForCloud,
} from './cloudFloorplanCodec';
import { solveFloorplan } from './floorplanGeometry';
import type { FloorplanProject, FloorplanRuler, InteriorWall } from '../types/floorplan';

test('cloudFloorplanCodec preserves dwarf wall heightCm=120 and elevationCm across save/load round-trip', () => {
  const dwarfWall: InteriorWall = {
    id: 'iw-dwarf-120',
    label: '書桌矮牆',
    startXCm: 200,
    startYCm: 0,
    lengthCm: 150,
    angleDeg: 90,
    hasWall: true,
    heightCm: 120,
    elevationCm: 0,
    note: '半高隔間',
  };
  const fullWall: InteriorWall = {
    id: 'iw-full',
    label: '全高隔間',
    startXCm: 400,
    startYCm: 0,
    lengthCm: 200,
    angleDeg: 90,
    hasWall: true,
  };
  const suspendedWall: InteriorWall = {
    id: 'iw-upper',
    label: '上方隔屏',
    startXCm: 100,
    startYCm: 100,
    lengthCm: 120,
    angleDeg: 0,
    hasWall: true,
    heightCm: 80,
    elevationCm: 140,
  };

  const payload = [dwarfWall, fullWall, suspendedWall].map((w, idx) =>
    sanitizeInteriorWallForCloud(w, idx)
  );

  assert.equal(payload[0].heightCm, 120);
  assert.equal('elevationCm' in payload[0], false);
  assert.equal('heightCm' in payload[1], false);
  assert.equal(payload[2].heightCm, 80);
  assert.equal(payload[2].elevationCm, 140);

  const restored = parseInteriorWallsFromCloud(payload);
  assert.equal(restored.length, 3);
  assert.equal(restored[0].heightCm, 120);
  assert.equal(restored[0].note, '半高隔間');
  assert.equal(restored[1].heightCm, undefined);
  assert.equal(restored[2].heightCm, 80);
  assert.equal(restored[2].elevationCm, 140);

  const project: FloorplanProject = {
    projectName: '矮牆存檔測試',
    ceilingHeightCm: 260,
    wallThicknessCm: 12,
    unit: 'cm',
    autoSnapAngles: true,
    snapToleranceDeg: 8,
    forceClose: false,
    edges: [
      { id: 'e1', label: 'W1', lengthCm: 600, angleDeg: 0, hasWall: true },
      { id: 'e2', label: 'W2', lengthCm: 400, angleDeg: 90, hasWall: true },
      { id: 'e3', label: 'W3', lengthCm: 600, angleDeg: 180, hasWall: true },
      { id: 'e4', label: 'W4', lengthCm: 400, angleDeg: 270, hasWall: true },
    ],
    interiorWalls: restored,
    elements: [],
  };

  const solved = solveFloorplan(project);
  assert.equal(solved.solvedInteriorWalls[0].heightCm, 120);
  assert.equal(solved.solvedInteriorWalls[1].heightCm, 260);
  assert.equal(solved.solvedInteriorWalls[2].heightCm, 80);
  assert.equal(solved.solvedInteriorWalls[2].elevationCm, 140);
});

test('cloudFloorplanCodec preserves associative rulers across save/load round-trip', () => {
  const rulers: FloorplanRuler[] = [
    {
      id: 'ruler-1',
      from: { kind: 'element-side', elementId: 'bed-1', side: 'right' },
      to: { kind: 'wall', wallId: 'w2' },
    },
    {
      id: 'ruler-2',
      from: { kind: 'element-side', elementId: 'cab-1', side: 'front' },
      to: { kind: 'element', elementId: 'bed-1' },
      label: '走道寬',
    },
  ];
  const serialized = rulers
    .map((r, idx) => sanitizeRulerForCloud(r, idx))
    .filter((r): r is Record<string, unknown> => r !== null);
  assert.equal(serialized.length, 2);

  const restored = parseRulersFromCloud([
    ...serialized,
    { id: 'bad', from: { kind: 'element-side', elementId: 'x', side: 'invalid' }, to: { kind: 'wall', wallId: 'w1' } },
  ]);
  assert.equal(restored.length, 2);
  assert.deepEqual(restored[0], rulers[0]);
  assert.deepEqual(restored[1], rulers[1]);
});
