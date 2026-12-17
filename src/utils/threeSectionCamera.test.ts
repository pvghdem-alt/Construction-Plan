import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildPdfSheetPlan,
  clipPolygonHalfPlane2D,
  computePreset3DCameraPose,
  computeSection3DCameraPose,
  computeSectionClipPlaneData,
  MULTI_ANGLE_3D_VIEWS,
} from './threeSectionCamera';
import {
  createPresetSectionLine,
  solveFloorplan,
} from './floorplanGeometry';
import { CARE_ROOM_PRESET } from './samplePresets';
import type { SectionLine } from '../types/floorplan';

test('computePreset3DCameraPose places se, ne, nw, sw in distinct quadrants and top overhead', () => {
  const project = CARE_ROOM_PRESET;
  const solved = solveFloorplan(project);
  const cx = solved.bounds.centerX * 0.01;
  const cz = solved.bounds.centerY * 0.01;

  const se = computePreset3DCameraPose('se', solved, project.ceilingHeightCm);
  const ne = computePreset3DCameraPose('ne', solved, project.ceilingHeightCm);
  const nw = computePreset3DCameraPose('nw', solved, project.ceilingHeightCm);
  const sw = computePreset3DCameraPose('sw', solved, project.ceilingHeightCm);
  const top = computePreset3DCameraPose('top', solved, project.ceilingHeightCm);

  assert.ok(se.position.x > cx && se.position.z > cz, 'SE should be +X +Z');
  assert.ok(ne.position.x > cx && ne.position.z < cz, 'NE should be +X -Z');
  assert.ok(nw.position.x < cx && nw.position.z < cz, 'NW should be -X -Z');
  assert.ok(sw.position.x < cx && sw.position.z > cz, 'SW should be -X +Z');
  assert.ok(top.position.y > se.position.y, 'Top camera should be higher than isometric cameras');
  assert.equal(MULTI_ANGLE_3D_VIEWS.length, 4);
});

test('computeSectionClipPlaneData keeps the viewed side and clips the behind-camera side', () => {
  const project = CARE_ROOM_PRESET;
  const solved = solveFloorplan(project);
  const secNorth = createPresetSectionLine(solved, 'north', []);
  const secSouth = createPresetSectionLine(solved, 'south', [secNorth]);
  const secEast = createPresetSectionLine(solved, 'east', [secNorth, secSouth]);
  const secWest = createPresetSectionLine(solved, 'west', [secNorth, secSouth, secEast]);

  const evalPlane = (
    plane: ReturnType<typeof computeSectionClipPlaneData>,
    xM: number,
    zM: number
  ) => plane.normal.x * xM + plane.normal.z * zM + plane.constant;

  const pNorth = computeSectionClipPlaneData(secNorth);
  assert.ok(evalPlane(pNorth, secNorth.startXCm * 0.01, (secNorth.startYCm - 100) * 0.01) > 0.5);
  assert.ok(evalPlane(pNorth, secNorth.startXCm * 0.01, (secNorth.startYCm + 100) * 0.01) < -0.5);

  const pSouth = computeSectionClipPlaneData(secSouth);
  assert.ok(evalPlane(pSouth, secSouth.startXCm * 0.01, (secSouth.startYCm + 100) * 0.01) > 0.5);
  assert.ok(evalPlane(pSouth, secSouth.startXCm * 0.01, (secSouth.startYCm - 100) * 0.01) < -0.5);

  const pEast = computeSectionClipPlaneData(secEast);
  assert.ok(evalPlane(pEast, (secEast.startXCm + 100) * 0.01, secEast.startYCm * 0.01) > 0.5);
  assert.ok(evalPlane(pEast, (secEast.startXCm - 100) * 0.01, secEast.startYCm * 0.01) < -0.5);

  const pWest = computeSectionClipPlaneData(secWest);
  assert.ok(evalPlane(pWest, (secWest.startXCm - 100) * 0.01, secWest.startYCm * 0.01) > 0.5);
  assert.ok(evalPlane(pWest, (secWest.startXCm + 100) * 0.01, secWest.startYCm * 0.01) < -0.5);
});

test('computeSection3DCameraPose always positions camera on clipped side facing the viewed half', () => {
  const project = CARE_ROOM_PRESET;
  const solved = solveFloorplan(project);
  const dirs: Array<'north' | 'south' | 'west' | 'east'> = ['north', 'south', 'west', 'east'];

  for (const dir of dirs) {
    const sec = createPresetSectionLine(solved, dir, []);
    const plane = computeSectionClipPlaneData(sec);
    const pose = computeSection3DCameraPose(sec, solved, project.ceilingHeightCm, 1600 / 1080);

    const camSide =
      plane.normal.x * pose.position.x + plane.normal.z * pose.position.z + plane.constant;
    const targetSide =
      plane.normal.x * pose.target.x + plane.normal.z * pose.target.z + plane.constant;

    assert.ok(
      camSide < -0.5,
      `${dir} camera should sit behind clip plane (got camSide=${camSide})`
    );
    assert.ok(
      targetSide >= 0,
      `${dir} target should sit on kept side of clip plane (got targetSide=${targetSide})`
    );
  }

  // Also test angled diagonal section cut
  const diagSec: SectionLine = {
    id: 'sec-diag',
    label: '剖面斜切',
    startXCm: solved.bounds.minX,
    startYCm: solved.bounds.maxY,
    endXCm: solved.bounds.maxX,
    endYCm: solved.bounds.minY,
    viewDirection: 1,
  };
  const diagPlane = computeSectionClipPlaneData(diagSec);
  const diagPose = computeSection3DCameraPose(diagSec, solved, project.ceilingHeightCm);
  const diagCamDist =
    diagPlane.normal.x * diagPose.position.x +
    diagPlane.normal.z * diagPose.position.z +
    diagPlane.constant;
  assert.ok(diagCamDist < -0.5, 'diagonal section camera must stay behind cut plane');
});

test('clipPolygonHalfPlane2D cleanly splits room footprint along cut line', () => {
  const square = [
    { x: 0, y: 0 },
    { x: 400, y: 0 },
    { x: 400, y: 400 },
    { x: 0, y: 400 },
  ];
  const northHalf = clipPolygonHalfPlane2D(square, { x: 0, y: 200 }, { x: 0, y: -1 });
  assert.equal(northHalf.length, 4);
  for (const pt of northHalf) {
    assert.ok(pt.y <= 200.01);
  }
});

test('buildPdfSheetPlan generates 3 base sheets plus 2 sheets (2D elevation + 3D cutaway) per section line', () => {
  const emptyPlan = buildPdfSheetPlan([]);
  assert.equal(emptyPlan.length, 3);
  assert.deepEqual(
    emptyPlan.map((s) => s.kind),
    ['2d', '3d-hero', '3d-multi']
  );

  const project = CARE_ROOM_PRESET;
  const solved = solveFloorplan(project);
  const secA = createPresetSectionLine(solved, 'north', []);
  const secB = createPresetSectionLine(solved, 'west', [secA]);
  const fullPlan = buildPdfSheetPlan([secA, secB]);

  assert.equal(fullPlan.length, 7);
  assert.deepEqual(
    fullPlan.map((s) => s.kind),
    ['2d', '3d-hero', '3d-multi', 'elevation', '3d-section', 'elevation', '3d-section']
  );
  assert.equal(fullPlan[4].sectionLabel, secA.label);
  assert.equal(fullPlan[6].sectionLabel, secB.label);
});
