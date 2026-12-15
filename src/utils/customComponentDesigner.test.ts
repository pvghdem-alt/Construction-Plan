import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import {
  buildStarterComponentPresets,
  computeSpecBoundingBoxCm,
  createElementFromCustomComponent,
  mergeCustomComponentLibraries,
  normalizeCustomComponentPartsOrigin,
  projectCustomComponentElevation2D,
  projectCustomComponentTopDown2D,
  rescaleCustomComponentSpec,
  sanitizeCustomComponentSpec,
  sanitizeCustomComponentTemplate,
} from './customComponentDesigner';
import { buildCustomComponent3DGroup } from './customComponent3DBuilder';
import {
  buildExportableCustomComponentGroup,
  exportObjectForSketchUp,
} from './sketchupExporter';
import {
  computeSectionElevation,
  resolveElementPlacements,
  solveFloorplan,
} from './floorplanGeometry';
import { ATTACHED_SKETCH_PRESET } from './samplePresets';
import { buildElevationSvgString, buildFloorplan2DSvgString } from './drawingSvgExport';
import {
  decodeShareToken,
  encodeShareToken,
} from './shareLink';
import type { CustomComponentTemplate } from '../types/floorplan';

test('sanitizeCustomComponentTemplate clamps dimensions, grounds origin, and validates parts', () => {
  const dirty = {
    id: 'bad id!!##',
    name: '  測試自訂餐桌  ',
    category: 'invalid_cat',
    prompt: '實木餐桌',
    widthCm: 9999,
    depthCm: 1,
    heightCm: 75,
    elevationCm: -10,
    defaultPlacement: 'free',
    color: '#d9b382',
    spec: {
      summary: '桌子與四腳',
      parts: [
        {
          id: 'p1',
          name: '桌面',
          shape: 'box',
          xCm: 50,
          yCm: 80,
          zCm: -20,
          wCm: 120,
          dCm: 70,
          hCm: 4,
          color: '#abcdef',
          finish: 'wood',
        },
        {
          id: 'p2',
          name: '圓柱腳',
          shape: 'cylinder',
          xCm: 50,
          yCm: 45,
          zCm: -20,
          wCm: 6,
          dCm: 6,
          hCm: 70,
          color: 'not-a-hex',
          finish: 'metal',
        },
      ],
    },
  };

  const clean = sanitizeCustomComponentTemplate(dirty);
  assert.ok(clean);
  assert.equal(clean.id, 'bad_id____');
  assert.equal(clean.name, '測試自訂餐桌');
  assert.equal(clean.category, 'furniture');
  assert.equal(clean.widthCm, 600);
  assert.equal(clean.depthCm, 6);
  assert.equal(clean.elevationCm, 0);
  assert.equal(clean.spec.parts.length, 2);
  // Grounded: bottom of lowest part sits at y = 0 (yCm - hCm/2 >= 0)
  const minY = Math.min(...clean.spec.parts.map((p) => p.yCm - p.hCm * 0.5));
  assert.ok(Math.abs(minY) < 0.2, `Expected minY ~ 0, got ${minY}`);
  // Invalid hex falls back cleanly
  assert.match(clean.spec.parts[1].color, /^#[0-9a-f]{6}$/);
});

test('normalizeCustomComponentPartsOrigin centers X/Z and grounds Y to floor', () => {
  const normalized = normalizeCustomComponentPartsOrigin([
    {
      id: 'base',
      name: '底座',
      shape: 'box',
      xCm: 40,
      yCm: 25,
      zCm: -30,
      wCm: 60,
      dCm: 40,
      hCm: 10,
      color: '#ffffff',
      finish: 'matte',
    },
  ]);

  assert.equal(normalized.length, 1);
  assert.equal(normalized[0].xCm, 0);
  assert.equal(normalized[0].zCm, 0);
  assert.equal(normalized[0].yCm, 5);
});

test('rescaleCustomComponentSpec proportionally scales part positions and sizes', () => {
  const baseSpec = sanitizeCustomComponentSpec({
    parts: [
      {
        id: 'top',
        name: 'Top',
        shape: 'box',
        xCm: 0,
        yCm: 48,
        zCm: 0,
        wCm: 100,
        dCm: 50,
        hCm: 4,
        color: '#d9b382',
        finish: 'wood',
      },
      {
        id: 'leg',
        name: 'Leg',
        shape: 'cylinder',
        xCm: 40,
        yCm: 23,
        zCm: 20,
        wCm: 5,
        dCm: 5,
        hCm: 46,
        color: '#334155',
        finish: 'metal',
      },
    ],
  });

  const scaled = rescaleCustomComponentSpec(
    baseSpec,
    { widthCm: 100, depthCm: 50, heightCm: 50 },
    { widthCm: 200, depthCm: 100, heightCm: 100 }
  );

  assert.equal(scaled.parts[0].wCm, 200);
  assert.equal(scaled.parts[0].dCm, 100);
  assert.equal(scaled.parts[1].xCm, 80);
  assert.equal(scaled.parts[1].zCm, 40);
  assert.equal(scaled.parts[1].hCm, 92);
});

test('buildCustomComponent3DGroup builds all 5 shapes and exports valid SketchUp .skp', async () => {
  const allShapesSpec = sanitizeCustomComponentSpec({
    summary: '五種基本幾何測試組合',
    parts: [
      {
        id: 'p-box',
        name: '底板',
        shape: 'box',
        xCm: 0,
        yCm: 5,
        zCm: 0,
        wCm: 80,
        dCm: 60,
        hCm: 10,
        color: '#d9b382',
        finish: 'wood',
      },
      {
        id: 'p-cyl',
        name: '支柱',
        shape: 'cylinder',
        xCm: 0,
        yCm: 35,
        zCm: 0,
        wCm: 10,
        dCm: 10,
        hCm: 50,
        color: '#94a3b8',
        finish: 'metal',
      },
      {
        id: 'p-sph',
        name: '球燈',
        shape: 'sphere',
        xCm: 0,
        yCm: 68,
        zCm: 0,
        wCm: 18,
        dCm: 18,
        hCm: 18,
        color: '#fef08a',
        finish: 'glass',
        opacity: 0.7,
      },
      {
        id: 'p-cone',
        name: '燈罩',
        shape: 'cone',
        xCm: 20,
        yCm: 60,
        zCm: 0,
        wCm: 24,
        dCm: 24,
        hCm: 20,
        color: '#f59e0b',
        finish: 'matte',
      },
      {
        id: 'p-torus',
        name: '圓環扶手',
        shape: 'torus',
        xCm: -20,
        yCm: 45,
        zCm: 0,
        wCm: 22,
        dCm: 22,
        hCm: 6,
        color: '#475569',
        finish: 'metal',
      },
    ],
  });

  const group = buildCustomComponent3DGroup({
    name: 'AllShapesComponent',
    widthCm: 80,
    depthCm: 60,
    heightCm: 80,
    spec: allShapesSpec,
    highlightPartId: 'p-sph',
  });

  let meshCount = 0;
  group.traverse((obj) => {
    if ((obj as THREE.Mesh).isMesh) {
      meshCount += 1;
      assert.ok(typeof obj.userData.customPartId === 'string');
    }
  });
  assert.equal(meshCount, 5);

  const exportGroup = buildExportableCustomComponentGroup({
    name: 'AllShapesExport',
    widthCm: 80,
    depthCm: 60,
    heightCm: 80,
    spec: allShapesSpec,
  });

  const skp = await exportObjectForSketchUp(exportGroup, 'all_shapes', {
    format: 'skp',
    unit: 'meter',
  });
  assert.ok(skp.filename.endsWith('.skp'));
  assert.ok(skp.content instanceof Uint8Array);
  assert.ok(skp.content.byteLength > 100);
});

test('custom_component integrates cleanly into floorplan 2D/elevation projections, SVG exports, and share links', async () => {
  const presets = buildStarterComponentPresets();
  assert.ok(presets.length >= 3);
  const diningPreset = presets[0];

  const solvedBase = solveFloorplan(ATTACHED_SKETCH_PRESET);
  const el = createElementFromCustomComponent({
    template: diningPreset,
    project: ATTACHED_SKETCH_PRESET,
    solved: solvedBase,
  });

  assert.equal(el.kind, 'custom_component');
  assert.equal(el.name, diningPreset.name);
  assert.ok(el.customComponentSpec);
  assert.equal(el.customComponentSpec.parts.length, diningPreset.spec.parts.length);

  const projWithComp = {
    ...ATTACHED_SKETCH_PRESET,
    elements: [...ATTACHED_SKETCH_PRESET.elements, el],
  };

  // Top-down & elevation projections
  const top2d = projectCustomComponentTopDown2D(el.customComponentSpec!, el.widthCm, el.depthCm);
  assert.equal(top2d.length, diningPreset.spec.parts.length);
  const elev2d = projectCustomComponentElevation2D(
    el.customComponentSpec!,
    el.widthCm,
    el.heightCm
  );
  assert.equal(elev2d.length, diningPreset.spec.parts.length);

  // SVG 2D and Section Elevation integration
  const solved = solveFloorplan(projWithComp);
  const placements = resolveElementPlacements(projWithComp.elements, solved);
  const svg2d = buildFloorplan2DSvgString(projWithComp, solved, placements);
  assert.ok(svg2d.includes(diningPreset.name));

  const section = {
    id: 'sec-test',
    label: 'A',
    startXCm: solved.bounds.minX,
    startYCm: solved.bounds.centerY,
    endXCm: solved.bounds.maxX,
    endYCm: solved.bounds.centerY,
    viewDirection: 1 as const,
  };
  const elev = computeSectionElevation(projWithComp, solved, placements, section);
  const elevItem = elev.furniture.find((f) => f.elementId === el.id);
  assert.ok(elevItem);
  assert.equal(elevItem.kind, 'custom_component');
  assert.ok(elevItem.customComponentSpec);

  const elevSvg = buildElevationSvgString(projWithComp, solved, placements, section, elev);
  assert.ok(elevSvg.includes(diningPreset.name));

  // Share link round-trip preserves customComponentSpec
  const encoded = await encodeShareToken(projWithComp);
  const decoded = await decodeShareToken(encoded);
  assert.ok(decoded);
  const decodedEl = decoded.elements.find((d) => d.kind === 'custom_component');
  assert.ok(decodedEl);
  assert.equal(decodedEl.name, diningPreset.name);
  assert.equal(decodedEl.customComponentSpec?.parts.length, diningPreset.spec.parts.length);
});

test('mergeCustomComponentLibraries keeps newest updates by id and sorts descending by updatedAtMs', () => {
  const presets = buildStarterComponentPresets();
  const baseA: CustomComponentTemplate = { ...presets[0], id: 'c1', updatedAtMs: 1000 };
  const baseB: CustomComponentTemplate = { ...presets[1], id: 'c2', updatedAtMs: 2000 };
  const cloudNewerA: CustomComponentTemplate = {
    ...presets[0],
    id: 'c1',
    name: '新版餐桌',
    updatedAtMs: 5000,
  };

  const merged = mergeCustomComponentLibraries([baseA], [baseB, cloudNewerA]);
  assert.equal(merged.length, 2);
  assert.equal(merged[0].id, 'c1');
  assert.equal(merged[0].name, '新版餐桌');
  assert.equal(merged[1].id, 'c2');
});

test('computeSpecBoundingBoxCm reports positive extents for empty or populated specs', () => {
  const measured = computeSpecBoundingBoxCm(buildStarterComponentPresets()[2].spec);
  assert.ok(measured.widthCm >= 40);
  assert.ok(measured.depthCm >= 30);
  assert.ok(measured.heightCm >= 50);
});
