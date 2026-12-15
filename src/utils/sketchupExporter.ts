import * as THREE from 'three';
import { GLTFExporter } from 'three/examples/jsm/exporters/GLTFExporter.js';
import { STLExporter } from 'three/examples/jsm/exporters/STLExporter.js';
import type {
  CabinetBaseKind,
  CabinetSpec,
  CustomComponentSpec,
  FloorplanProject,
  SolvedElementPlacement,
  SolvedFloorplan,
} from '../types/floorplan';
import { buildInteractiveCabinetMesh } from './cabinet3DBuilder';
import { buildCustomComponent3DGroup } from './customComponent3DBuilder';
import { sanitizeCabinetSpec } from './cabinetDesigner';
import {
  exportObjectToColladaXml,
  exportObjectToObjBundle,
  type ColladaUnit,
} from './colladaExporter';
import { sanitizeHexColor } from './floorplanGeometry';
import { exportObjectToSkpBytes } from './skpExporter';
import { buildRoomSceneGroup, disposeGroupContents } from './threeSceneBuilder';

export type SketchUpExportFormat = 'skp' | 'dae' | 'glb' | 'obj' | 'stl';

export interface FloorplanSketchUpExportOptions {
  format: SketchUpExportFormat;
  unit?: ColladaUnit;
  includeCeiling?: boolean;
  includeElements?: boolean;
}

export interface SketchUpExportResult {
  filename: string;
  secondaryFilename?: string;
  format: SketchUpExportFormat;
  content: string | Uint8Array;
  secondaryContent?: string;
  mimeType: string;
  triangleCount?: number;
  materialCount?: number;
}

function sanitizeFilenameBase(raw: string, fallback: string): string {
  const cleaned = raw
    .trim()
    .replace(/[\\/:*?"<>|]/g, '_')
    .replace(/\s+/g, '_');
  return cleaned || fallback;
}

/**
 * Builds a clean, texture-free, helper-free Three.js scene group for CAD / SketchUp export.
 * Works identically in Node.js (unit tests) and browser runtimes.
 */
export function buildExportableFloorplanGroup(
  project: FloorplanProject,
  solved: SolvedFloorplan,
  placements: SolvedElementPlacement[],
  options: {
    includeCeiling?: boolean;
    includeElements?: boolean;
  } = {}
): THREE.Group {
  const includeCeiling = options.includeCeiling ?? false;
  const includeElements = options.includeElements ?? true;

  const group = new THREE.Group();
  group.name = project.projectName?.trim() || 'FloorplanSpace';

  buildRoomSceneGroup(group, {
    project,
    solved,
    placements: includeElements ? placements : [],
    selectedEdgeId: null,
    selectedElementId: null,
    wallTransparent: false,
    showCeiling: includeCeiling,
    solidCeiling: includeCeiling,
    showWireframe: false,
    showDimensions: false,
    enableLightingRender: false,
    isSoftwareGl: true,
    floorTexture: null,
  });

  return group;
}

/**
 * Builds a standalone Three.js group for a single cabinet / kitchen counter design from Cabinet Designer.
 */
export function buildExportableCabinetGroup(params: {
  name: string;
  baseKind: CabinetBaseKind;
  widthCm: number;
  depthCm: number;
  heightCm: number;
  color?: string;
  spec: CabinetSpec;
}): THREE.Group {
  const bodyHex = sanitizeHexColor(params.color) || '#f4efe6';
  const bodyColor = new THREE.Color(bodyHex);
  const doorColor = bodyColor.clone().multiplyScalar(0.92);

  const bodyMat = new THREE.MeshStandardMaterial({
    color: bodyColor,
    roughness: 0.62,
    metalness: 0.02,
  });
  const interiorMat = new THREE.MeshStandardMaterial({
    color: 0xf8fafc,
    roughness: 0.68,
    metalness: 0.02,
  });
  const doorMat = new THREE.MeshStandardMaterial({
    color: doorColor,
    roughness: 0.44,
    metalness: 0.03,
  });
  const plinthMat = new THREE.MeshStandardMaterial({
    color: 0x334155,
    roughness: 0.72,
    metalness: 0.05,
  });
  const metalMat = new THREE.MeshStandardMaterial({
    color: 0xd1d5db,
    roughness: 0.25,
    metalness: 0.85,
  });
  const countertopMat = new THREE.MeshStandardMaterial({
    color: 0xf8fafc,
    roughness: 0.25,
    metalness: 0.04,
  });
  const waterMat = new THREE.MeshStandardMaterial({
    color: 0x7dd3fc,
    roughness: 0.15,
    metalness: 0.05,
    transparent: true,
    opacity: 0.65,
  });
  const cooktopMat = new THREE.MeshStandardMaterial({
    color: 0x0f172a,
    roughness: 0.18,
    metalness: 0.25,
  });
  const edgeLineMat = new THREE.LineBasicMaterial({ color: 0x94a3b8 });

  const { group } = buildInteractiveCabinetMesh({
    elementId: 'export-cabinet',
    elementName: params.name || 'CustomCabinet',
    baseKind: params.baseKind,
    widthCm: params.widthCm,
    depthCm: params.depthCm,
    heightCm: params.heightCm,
    spec: sanitizeCabinetSpec(params.spec, params.baseKind, params.widthCm),
    materials: {
      bodyMat,
      interiorMat,
      doorMat,
      plinthMat,
      metalMat,
      countertopMat,
      waterMat,
      cooktopMat,
      edgeLineMat,
    },
    showWireframe: false,
    includeCooktopIfKitchenDefault: params.baseKind === 'kitchen_counter',
    castShadow: false,
    receiveShadow: false,
    openPartsMap: {},
  });

  group.name = params.name?.trim() || 'CustomCabinet';
  return group;
}

/**
 * Builds a standalone Three.js group for a single custom AI-generated component for SketchUp / CAD export.
 */
export function buildExportableCustomComponentGroup(params: {
  name: string;
  widthCm: number;
  depthCm: number;
  heightCm: number;
  color?: string;
  spec: CustomComponentSpec;
}): THREE.Group {
  return buildCustomComponent3DGroup({
    name: params.name || 'CustomComponent',
    widthCm: params.widthCm,
    depthCm: params.depthCm,
    heightCm: params.heightCm,
    spec: params.spec,
    tintHex: params.color,
    wireframe: false,
    castShadow: false,
    receiveShadow: false,
  });
}

/**
 * Strips non-geometry helpers (Sprites, LineSegments, invisible nodes) and converts Z-up for STL.
 */
function cloneCleanMeshGroupForBinaryExport(
  root: THREE.Object3D,
  options: { zUp?: boolean; unitScale?: number } = {}
): THREE.Group {
  const cleanRoot = new THREE.Group();
  cleanRoot.name = root.name || 'SpaceModel';
  root.updateMatrixWorld(true);

  const zUp = options.zUp ?? false;
  const unitScale = options.unitScale ?? 1;

  root.traverse((obj) => {
    if (!obj.visible) return;
    if ((obj as THREE.Mesh).isMesh) {
      const src = obj as THREE.Mesh;
      if (!src.geometry) return;
      const clonedGeo = src.geometry.clone();
      clonedGeo.applyMatrix4(src.matrixWorld);
      if (zUp) {
        // Rotate +90 deg around X: (x, y, z) -> (x, -z, y)
        const rot = new THREE.Matrix4().makeRotationX(Math.PI * 0.5);
        clonedGeo.applyMatrix4(rot);
      }
      if (unitScale !== 1) {
        clonedGeo.scale(unitScale, unitScale, unitScale);
      }
      const dst = new THREE.Mesh(clonedGeo, src.material);
      dst.name = src.name || src.parent?.name || 'Mesh';
      cleanRoot.add(dst);
    }
  });

  return cleanRoot;
}

export async function exportObjectForSketchUp(
  root: THREE.Object3D,
  baseFilename: string,
  options: FloorplanSketchUpExportOptions
): Promise<SketchUpExportResult> {
  const safeBase = sanitizeFilenameBase(baseFilename, 'floorplan_3d');
  const unit: ColladaUnit = options.unit ?? 'meter';
  const unitScale = unit === 'centimeter' ? 100 : 1;

  if (options.format === 'skp') {
    const { bytes, stats } = exportObjectToSkpBytes(root, { title: safeBase });
    return {
      filename: `${safeBase}.skp`,
      format: 'skp',
      content: bytes,
      mimeType: 'application/octet-stream',
      triangleCount: stats.triangleCount,
      materialCount: stats.materialCount,
    };
  }

  if (options.format === 'dae') {
    const { xml, stats } = exportObjectToColladaXml(root, {
      unit,
      upAxis: 'Z_UP',
      title: safeBase,
    });
    return {
      filename: `${safeBase}.dae`,
      format: 'dae',
      content: xml,
      mimeType: 'model/vnd.collada+xml;charset=utf-8',
      triangleCount: stats.triangleCount,
      materialCount: stats.materialCount,
    };
  }

  if (options.format === 'obj') {
    const mtlFilename = `${safeBase}.mtl`;
    const bundle = exportObjectToObjBundle(root, {
      unit,
      upAxis: 'Z_UP',
      mtlFilename,
    });
    return {
      filename: `${safeBase}.obj`,
      secondaryFilename: mtlFilename,
      format: 'obj',
      content: bundle.objText,
      secondaryContent: bundle.mtlText,
      mimeType: 'text/plain;charset=utf-8',
      triangleCount: bundle.triangleCount,
      materialCount: bundle.materialCount,
    };
  }

  if (options.format === 'stl') {
    const clean = cloneCleanMeshGroupForBinaryExport(root, { zUp: true, unitScale });
    try {
      const exporter = new STLExporter();
      const buffer = exporter.parse(clean, { binary: true }) as DataView;
      const bytes = new Uint8Array(buffer.buffer, buffer.byteOffset, buffer.byteLength).slice();
      return {
        filename: `${safeBase}.stl`,
        format: 'stl',
        content: bytes,
        mimeType: 'model/stl',
      };
    } finally {
      disposeGroupContents(clean);
    }
  }

  // GLB (glTF 2.0 binary — Y-up in meters per glTF specification)
  const clean = cloneCleanMeshGroupForBinaryExport(root, { zUp: false, unitScale: 1 });
  try {
    const exporter = new GLTFExporter();
    const arrayBuffer = await exporter.parseAsync(clean, { binary: true });
    if (arrayBuffer instanceof ArrayBuffer) {
      return {
        filename: `${safeBase}.glb`,
        format: 'glb',
        content: new Uint8Array(arrayBuffer),
        mimeType: 'model/gltf-binary',
      };
    }
    const jsonText = JSON.stringify(arrayBuffer, null, 2);
    return {
      filename: `${safeBase}.gltf`,
      format: 'glb',
      content: jsonText,
      mimeType: 'model/gltf+json;charset=utf-8',
    };
  } finally {
    disposeGroupContents(clean);
  }
}

export async function exportFloorplanForSketchUp(
  project: FloorplanProject,
  solved: SolvedFloorplan,
  placements: SolvedElementPlacement[],
  options: FloorplanSketchUpExportOptions
): Promise<SketchUpExportResult> {
  const group = buildExportableFloorplanGroup(project, solved, placements, {
    includeCeiling: options.includeCeiling,
    includeElements: options.includeElements,
  });
  try {
    return await exportObjectForSketchUp(
      group,
      `${project.projectName || 'floorplan'}_sketchup`,
      options
    );
  } finally {
    disposeGroupContents(group);
  }
}

export function triggerBrowserFileDownload(
  content: string | Uint8Array,
  filename: string,
  mimeType: string
): void {
  const blobPart: BlobPart =
    typeof content === 'string'
      ? content
      : new Uint8Array(content.buffer as ArrayBuffer, content.byteOffset, content.byteLength);
  const blob = new Blob([blobPart], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  setTimeout(() => URL.revokeObjectURL(url), 1500);
}
