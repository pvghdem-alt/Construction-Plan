import test from 'node:test';
import assert from 'node:assert/strict';
import { solveFloorplan, resolveElementPlacements } from './floorplanGeometry';
import {
  computeClosestPointsBetweenSegments,
  getElementSideSegment,
  pickRulerAnchorAtPoint,
  resolveFloorplanRulers,
  resolveRulerMeasurement,
} from './rulerGeometry';
import type { FloorplanProject, FloorplanRuler } from '../types/floorplan';

function makeRoomProject(overrides?: Partial<FloorplanProject>): FloorplanProject {
  return {
    projectName: '尺規測試房間',
    ceilingHeightCm: 260,
    wallThicknessCm: 12,
    unit: 'cm',
    autoSnapAngles: true,
    snapToleranceDeg: 8,
    forceClose: false,
    edges: [
      { id: 'w1', label: '上牆', lengthCm: 500, angleDeg: 0, hasWall: true },
      { id: 'w2', label: '右牆', lengthCm: 400, angleDeg: 90, hasWall: true },
      { id: 'w3', label: '下牆', lengthCm: 500, angleDeg: 180, hasWall: true },
      { id: 'w4', label: '左牆', lengthCm: 400, angleDeg: 270, hasWall: true },
    ],
    interiorWalls: [
      {
        id: 'iw1',
        label: 'I1 矮隔間牆',
        startXCm: 350,
        startYCm: 0,
        lengthCm: 200,
        angleDeg: 90,
        heightCm: 120,
        hasWall: true,
      },
    ],
    elements: [
      {
        id: 'bed-1',
        kind: 'bed',
        name: '單人床',
        placement: 'free',
        edgeId: 'w1',
        offsetCm: 0,
        xCm: 100,
        yCm: 100,
        rotationDeg: 0,
        widthCm: 100,
        depthCm: 180,
        heightCm: 50,
        elevationCm: 0,
        side: 'inside',
      },
      {
        id: 'cab-1',
        kind: 'cabinet',
        name: '系統櫃',
        placement: 'free',
        edgeId: 'w2',
        offsetCm: 0,
        xCm: 300,
        yCm: 100,
        rotationDeg: 0,
        widthCm: 100,
        depthCm: 60,
        heightCm: 200,
        elevationCm: 0,
        side: 'inside',
      },
    ],
    ...overrides,
  };
}

test('parallel overlapping segments center the ruler line at overlap midpoint', () => {
  const res = computeClosestPointsBetweenSegments(
    { a: { x: 100, y: 0 }, b: { x: 100, y: 120 } },
    { a: { x: 250, y: 40 }, b: { x: 250, y: 160 } }
  );
  assert.equal(res.distanceCm, 150);
  // Overlap in y is [40, 120], midpoint y = 80
  assert.equal(res.start.x, 100);
  assert.equal(res.start.y, 80);
  assert.equal(res.end.x, 250);
  assert.equal(res.end.y, 80);
});

test('intersecting segments report zero distance', () => {
  const res = computeClosestPointsBetweenSegments(
    { a: { x: 0, y: 50 }, b: { x: 100, y: 50 } },
    { a: { x: 40, y: 0 }, b: { x: 40, y: 100 } }
  );
  assert.equal(res.distanceCm, 0);
  assert.deepEqual(res.start, { x: 40, y: 50 });
});

test('ruler updates distance live when element moves and rotates relative to wall or second element', () => {
  const project = makeRoomProject();
  // bed-1 is at (100, 100), width 100 (x: 50..150), depth 180 (y: 10..190)
  // cab-1 is at (300, 100), width 100 (x: 250..350), depth 60 (y: 70..130)
  // right outer wall w2 is at x = 500; interior wall iw1 is at x = 350
  const rulerToWall: FloorplanRuler = {
    id: 'r-wall',
    from: { kind: 'element-side', elementId: 'bed-1', side: 'right' },
    to: { kind: 'wall', wallId: 'w2' },
  };
  const rulerToElement: FloorplanRuler = {
    id: 'r-elem',
    from: { kind: 'element-side', elementId: 'bed-1', side: 'right' },
    to: { kind: 'element-side', elementId: 'cab-1', side: 'left' },
  };
  const rulerToWholeElement: FloorplanRuler = {
    id: 'r-whole',
    from: { kind: 'element-side', elementId: 'bed-1', side: 'right' },
    to: { kind: 'element', elementId: 'cab-1' },
  };

  let solved = solveFloorplan(project);
  let placements = resolveElementPlacements(project.elements, solved);

  let mWall = resolveRulerMeasurement(rulerToWall, solved, placements, project.wallThicknessCm);
  assert.ok(mWall);
  assert.equal(mWall.distanceCm, 350); // 500 - 150

  let mElem = resolveRulerMeasurement(rulerToElement, solved, placements, project.wallThicknessCm);
  assert.ok(mElem);
  assert.equal(mElem.distanceCm, 100); // 250 - 150

  let mWhole = resolveRulerMeasurement(rulerToWholeElement, solved, placements, project.wallThicknessCm);
  assert.ok(mWhole);
  assert.equal(mWhole.distanceCm, 100);
  assert.equal(mWhole.resolvedToSide, 'left');

  // Move bed right by 40cm -> distances shrink by 40cm immediately
  const movedProject: FloorplanProject = {
    ...project,
    elements: project.elements.map((el) =>
      el.id === 'bed-1' ? { ...el, xCm: 140 } : el
    ),
  };
  solved = solveFloorplan(movedProject);
  placements = resolveElementPlacements(movedProject.elements, solved);

  mWall = resolveRulerMeasurement(rulerToWall, solved, placements, movedProject.wallThicknessCm);
  mElem = resolveRulerMeasurement(rulerToElement, solved, placements, movedProject.wallThicknessCm);
  assert.equal(mWall?.distanceCm, 310); // 500 - 190
  assert.equal(mElem?.distanceCm, 60); // 250 - 190

  // Move cab to the LEFT of bed (xCm=10 -> covers x:-40..60 while bed-1 right is at x=190 -> wait put cab-1 at x=50 => x:0..100, bed at x=250 => x:200..300)
  // Whole-element ruler automatically picks cab-1's RIGHT side!
  const swappedProject: FloorplanProject = {
    ...project,
    elements: project.elements.map((el) => {
      if (el.id === 'bed-1') return { ...el, xCm: 250 }; // x: 200..300, right edge = 300
      if (el.id === 'cab-1') return { ...el, xCm: 50 }; // x: 0..100, right edge = 100
      return el;
    }),
  };
  solved = solveFloorplan(swappedProject);
  placements = resolveElementPlacements(swappedProject.elements, solved);
  mWhole = resolveRulerMeasurement(rulerToWholeElement, solved, placements, swappedProject.wallThicknessCm);
  assert.equal(mWhole?.distanceCm, 200); // bed right (300) to cab right (100)
  assert.equal(mWhole?.resolvedToSide, 'right');

  // Rotate bed 90deg at (140, 100): tangent becomes (0,1), normal becomes (-1,0)
  // So bed right side (+tangent) is along +Y bottom edge at y = 100 + 50 = 150, x from 140-90=50 to 140+90=230
  const rotatedProject: FloorplanProject = {
    ...movedProject,
    elements: movedProject.elements.map((el) =>
      el.id === 'bed-1' ? { ...el, rotationDeg: 90 } : el
    ),
  };
  solved = solveFloorplan(rotatedProject);
  placements = resolveElementPlacements(rotatedProject.elements, solved);
  const bedPl = placements.find((p) => p.element.id === 'bed-1')!;
  const rightSeg = getElementSideSegment(bedPl, 'right', rotatedProject.wallThicknessCm);
  assert.ok(Math.abs(rightSeg.a.y - 150) < 0.1);
  assert.ok(Math.abs(rightSeg.b.y - 150) < 0.1);
});

test('missing target elements or walls are safely skipped by resolveFloorplanRulers', () => {
  const project = makeRoomProject({
    rulers: [
      {
        id: 'r-valid',
        from: { kind: 'element-side', elementId: 'bed-1', side: 'right' },
        to: { kind: 'wall', wallId: 'iw1' },
      },
      {
        id: 'r-stale',
        from: { kind: 'element-side', elementId: 'deleted-el', side: 'left' },
        to: { kind: 'wall', wallId: 'w2' },
      },
    ],
  });
  const solved = solveFloorplan(project);
  const placements = resolveElementPlacements(project.elements, solved);
  const measurements = resolveFloorplanRulers(project.rulers, solved, placements);
  assert.equal(measurements.length, 1);
  assert.equal(measurements[0].id, 'r-valid');
  assert.equal(measurements[0].distanceCm, 200); // iw1 is at x=350, bed right is at x=150
});

test('pickRulerAnchorAtPoint picks element side, whole element on step 2, and wall accurately', () => {
  const project = makeRoomProject();
  const solved = solveFloorplan(project);
  const placements = resolveElementPlacements(project.elements, solved);

  // Near right edge of bed-1 (x=150, y=100)
  const pick1 = pickRulerAnchorAtPoint({ x: 148, y: 100 }, solved, placements, 12);
  assert.ok(pick1);
  assert.deepEqual(pick1.anchor, {
    kind: 'element-side',
    elementId: 'bed-1',
    side: 'right',
  });

  // Step 2: clicking center of cab-1 (x=300, y=100) picks whole element 'cab-1'
  const pick2Whole = pickRulerAnchorAtPoint({ x: 300, y: 100 }, solved, placements, 12, {
    draftFrom: pick1.anchor,
  });
  assert.ok(pick2Whole);
  assert.deepEqual(pick2Whole.anchor, {
    kind: 'element',
    elementId: 'cab-1',
  });

  // Step 2: clicking interior wall iw1 at (350, 150) picks 'iw1'
  const pick2Wall = pickRulerAnchorAtPoint({ x: 352, y: 150 }, solved, placements, 12, {
    draftFrom: pick1.anchor,
  });
  assert.ok(pick2Wall);
  assert.deepEqual(pick2Wall.anchor, {
    kind: 'wall',
    wallId: 'iw1',
  });

  // Step 2: clicking on bed-1 itself does NOT return bed-1 (prevents self-measurement)
  const pickSelf = pickRulerAnchorAtPoint({ x: 100, y: 100 }, solved, placements, 12, {
    draftFrom: pick1.anchor,
  });
  assert.equal(pickSelf, null);
});
