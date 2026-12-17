import test from 'node:test';
import assert from 'node:assert/strict';
import {
  clampFixedTopHeightCm,
  computeWindowSplitHeightsCm,
  getWindowStyleLabel,
  isWindowInteractable,
  resolveWindowSpec,
  sanitizeWindowSpec,
} from './windowSpec';
import { findNearestSpaceInteractable } from './firstPersonNavigation';
import { compactProjectForShare, sanitizeSharedProject } from './shareLink';
import { solveFloorplan, resolveElementPlacements } from './floorplanGeometry';
import type { FloorplanProject } from '../types/floorplan';

test('sanitizeWindowSpec falls back to sliding and preserves valid window styles', () => {
  assert.deepEqual(sanitizeWindowSpec(undefined, 140), { style: 'sliding' });
  assert.deepEqual(sanitizeWindowSpec({ style: 'invalid' }, 140), { style: 'sliding' });
  assert.deepEqual(sanitizeWindowSpec({ style: 'fixed' }, 140), { style: 'fixed' });
  assert.deepEqual(sanitizeWindowSpec({ style: 'awning' }, 140), { style: 'awning' });
  assert.deepEqual(
    sanitizeWindowSpec({ style: 'split_fixed_top_sliding', fixedTopHeightCm: 45 }, 140),
    { style: 'split_fixed_top_sliding', fixedTopHeightCm: 45 }
  );
});

test('clampFixedTopHeightCm keeps both top fixed pane and bottom sliding pane valid', () => {
  assert.equal(clampFixedTopHeightCm(5, 140), 15);
  assert.equal(clampFixedTopHeightCm(135, 140), 115);
  assert.equal(clampFixedTopHeightCm(42, 140), 42);

  const split = computeWindowSplitHeightsCm(140, 42);
  assert.equal(split.topFixedCm, 42);
  assert.equal(split.bottomSlidingCm, 98);
});

test('isWindowInteractable returns false only for fixed windows', () => {
  assert.equal(isWindowInteractable(undefined), true);
  assert.equal(isWindowInteractable({ style: 'sliding' }), true);
  assert.equal(isWindowInteractable({ style: 'awning' }), true);
  assert.equal(isWindowInteractable({ style: 'split_fixed_top_sliding', fixedTopHeightCm: 40 }), true);
  assert.equal(isWindowInteractable({ style: 'fixed' }), false);
});

test('getWindowStyleLabel formats split window height cleanly', () => {
  assert.equal(getWindowStyleLabel({ style: 'fixed' }), '單一固定窗');
  assert.equal(getWindowStyleLabel({ style: 'awning' }), '外推窗');
  assert.equal(
    getWindowStyleLabel({ style: 'split_fixed_top_sliding', fixedTopHeightCm: 48 }),
    '上固定(48cm)＋下推拉窗'
  );
  assert.equal(
    getWindowStyleLabel({ style: 'split_fixed_top_sliding', fixedTopHeightCm: 48 }, { short: true }),
    '上固48cm/下推拉'
  );
});

test('resolveWindowSpec provides sensible default fixedTopHeightCm for short and tall windows', () => {
  const shortWin = resolveWindowSpec({
    windowSpec: { style: 'split_fixed_top_sliding' },
    heightCm: 80,
  });
  assert.equal(shortWin.style, 'split_fixed_top_sliding');
  assert.ok(shortWin.fixedTopHeightCm >= 12 && shortWin.fixedTopHeightCm <= 60);
});

test('findNearestSpaceInteractable picks openable windows and ignores fixed windows', () => {
  const project: FloorplanProject = {
    projectName: 'Window Interaction Test',
    ceilingHeightCm: 260,
    wallThicknessCm: 12,
    unit: 'cm',
    autoSnapAngles: true,
    snapToleranceDeg: 8,
    forceClose: false,
    edges: [
      { id: 'w1', label: 'N', lengthCm: 400, angleDeg: 0, hasWall: true },
      { id: 'w2', label: 'E', lengthCm: 300, angleDeg: 90, hasWall: true },
      { id: 'w3', label: 'S', lengthCm: 400, angleDeg: 180, hasWall: true },
      { id: 'w4', label: 'W', lengthCm: 300, angleDeg: 270, hasWall: true },
    ],
    elements: [
      {
        id: 'win-fixed',
        kind: 'window',
        name: '固定窗',
        placement: 'wall',
        edgeId: 'w1',
        offsetCm: 50,
        widthCm: 100,
        depthCm: 12,
        heightCm: 130,
        elevationCm: 90,
        side: 'inside',
        windowSpec: { style: 'fixed' },
      },
      {
        id: 'win-awning',
        kind: 'window',
        name: '外推窗',
        placement: 'wall',
        edgeId: 'w1',
        offsetCm: 220,
        widthCm: 100,
        depthCm: 12,
        heightCm: 130,
        elevationCm: 90,
        side: 'inside',
        windowSpec: { style: 'awning' },
      },
    ],
  };

  const solved = solveFloorplan(project);
  const placements = resolveElementPlacements(project.elements, solved);

  // Standing directly beside the fixed window should skip fixed and either find awning if within reach or null
  const nearFixed = findNearestSpaceInteractable(100, 40, 0, -1, placements, 120);
  assert.equal(nearFixed, null);

  // Standing near awning window should find win-awning
  const nearAwning = findNearestSpaceInteractable(270, 50, 0, -1, placements, 180);
  assert.equal(nearAwning?.id, 'win-awning');
  assert.equal(nearAwning?.kind, 'window');
});

test('share link compact & sanitize round-trip preserves windowSpec', () => {
  const project: FloorplanProject = {
    projectName: 'Share Window Test',
    ceilingHeightCm: 260,
    wallThicknessCm: 12,
    unit: 'cm',
    autoSnapAngles: true,
    snapToleranceDeg: 8,
    forceClose: false,
    edges: [
      { id: 'w1', label: 'N', lengthCm: 300, angleDeg: 0, hasWall: true },
      { id: 'w2', label: 'E', lengthCm: 300, angleDeg: 90, hasWall: true },
      { id: 'w3', label: 'S', lengthCm: 300, angleDeg: 180, hasWall: true },
      { id: 'w4', label: 'W', lengthCm: 300, angleDeg: 270, hasWall: true },
    ],
    elements: [
      {
        id: 'win-split',
        kind: 'window',
        name: '景觀氣窗',
        placement: 'wall',
        edgeId: 'w1',
        offsetCm: 80,
        widthCm: 140,
        depthCm: 12,
        heightCm: 150,
        elevationCm: 80,
        side: 'inside',
        windowSpec: { style: 'split_fixed_top_sliding', fixedTopHeightCm: 45 },
      },
    ],
  };

  const compacted = compactProjectForShare(project);
  const restored = sanitizeSharedProject(compacted);
  assert.ok(restored);
  assert.deepEqual(restored.elements[0].windowSpec, {
    style: 'split_fixed_top_sliding',
    fixedTopHeightCm: 45,
  });
});
