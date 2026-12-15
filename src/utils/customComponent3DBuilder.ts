import * as THREE from 'three';
import type {
  CustomComponentMaterialFinish,
  CustomComponentPart,
  CustomComponentSpec,
} from '../types/floorplan';
import { sanitizeHexColor } from './floorplanGeometry';
import {
  computeSpecBoundingBoxCm,
  sanitizeCustomComponentSpec,
} from './customComponentDesigner';

const CM_TO_M = 0.01;
const DEG_TO_RAD = Math.PI / 180;

export interface BuildCustomComponent3DOptions {
  name: string;
  widthCm: number;
  depthCm: number;
  heightCm: number;
  spec: CustomComponentSpec;
  tintHex?: string;
  wireframe?: boolean;
  castShadow?: boolean;
  receiveShadow?: boolean;
  highlightPartId?: string | null;
  selectedAccentMat?: THREE.Material;
  edgeLineMat?: THREE.LineBasicMaterial;
}

function createMaterialForPart(params: {
  part: CustomComponentPart;
  tintHex?: string;
  wireframe: boolean;
  selectedAccentMat?: THREE.Material;
}): THREE.Material {
  const { part, tintHex, wireframe, selectedAccentMat } = params;
  if (selectedAccentMat) {
    return selectedAccentMat;
  }

  const baseHex = sanitizeHexColor(part.color) ?? '#cbd5e1';
  const cleanTint = sanitizeHexColor(tintHex);
  const effectiveColor = cleanTint
    ? new THREE.Color(baseHex).lerp(new THREE.Color(cleanTint), 0.72)
    : new THREE.Color(baseHex);

  const finish: CustomComponentMaterialFinish = part.finish;
  const opacity = part.opacity ?? 1;
  const isTransparent = finish === 'glass' || opacity < 0.995;

  const roughness =
    finish === 'metal'
      ? 0.28
      : finish === 'glass'
        ? 0.12
        : finish === 'wood'
          ? 0.68
          : 0.78;
  const metalness = finish === 'metal' ? 0.76 : finish === 'glass' ? 0.08 : 0.04;

  return new THREE.MeshStandardMaterial({
    color: effectiveColor,
    roughness,
    metalness,
    wireframe,
    ...(isTransparent
      ? {
          transparent: true,
          opacity: finish === 'glass' ? Math.min(opacity, 0.48) : opacity,
        }
      : {}),
  });
}

function createGeometryForPart(
  part: CustomComponentPart,
  scaleX: number,
  scaleY: number,
  scaleZ: number
): { geometry: THREE.BufferGeometry; extraScale: [number, number, number]; baseRotX: number } {
  const wM = Math.max(0.005, part.wCm * scaleX * CM_TO_M);
  const hM = Math.max(0.005, part.hCm * scaleY * CM_TO_M);
  const dM = Math.max(0.005, part.dCm * scaleZ * CM_TO_M);

  if (part.shape === 'cylinder') {
    const r = Math.max(0.003, wM * 0.5);
    return {
      geometry: new THREE.CylinderGeometry(r, r, hM, 24),
      extraScale: [1, 1, dM / Math.max(0.005, wM)],
      baseRotX: 0,
    };
  }

  if (part.shape === 'sphere') {
    return {
      geometry: new THREE.SphereGeometry(0.5, 22, 16),
      extraScale: [wM, hM, dM],
      baseRotX: 0,
    };
  }

  if (part.shape === 'cone') {
    const r = Math.max(0.003, wM * 0.5);
    return {
      geometry: new THREE.ConeGeometry(r, hM, 24),
      extraScale: [1, 1, dM / Math.max(0.005, wM)],
      baseRotX: 0,
    };
  }

  if (part.shape === 'torus') {
    const majorR = Math.max(0.012, Math.min(wM, dM) * 0.36);
    const tubeR = Math.max(0.005, Math.min(wM, dM, hM) * 0.14);
    const baseDiameter = Math.max(0.02, (majorR + tubeR) * 2);
    return {
      geometry: new THREE.TorusGeometry(majorR, tubeR, 14, 28),
      extraScale: [
        wM / baseDiameter,
        dM / baseDiameter,
        Math.max(0.25, hM / Math.max(0.01, tubeR * 2)),
      ],
      baseRotX: Math.PI * 0.5,
    };
  }

  return {
    geometry: new THREE.BoxGeometry(wM, hM, dM),
    extraScale: [1, 1, 1],
    baseRotX: 0,
  };
}

/**
 * Builds a Three.js Group centered at (0, 0, 0) on the ground plane (bottom at y = 0)
 * scaled cleanly into (widthCm × heightCm × depthCm).
 */
export function buildCustomComponent3DGroup(
  options: BuildCustomComponent3DOptions
): THREE.Group {
  const {
    name,
    widthCm,
    depthCm,
    heightCm,
    spec,
    tintHex,
    wireframe = false,
    castShadow = true,
    receiveShadow = true,
    highlightPartId = null,
    selectedAccentMat,
    edgeLineMat,
  } = options;

  const cleanSpec = sanitizeCustomComponentSpec(spec, {
    widthCm,
    depthCm,
    heightCm,
  });
  const measured = computeSpecBoundingBoxCm(cleanSpec);
  const scaleX = widthCm / Math.max(1, measured.widthCm);
  const scaleY = heightCm / Math.max(1, measured.heightCm);
  const scaleZ = depthCm / Math.max(1, measured.depthCm);

  const group = new THREE.Group();
  group.name = name || 'CustomComponent';

  for (const part of cleanSpec.parts) {
    const { geometry, extraScale, baseRotX } = createGeometryForPart(
      part,
      scaleX,
      scaleY,
      scaleZ
    );
    const mat = createMaterialForPart({
      part,
      tintHex,
      wireframe,
      selectedAccentMat,
    });

    const holder = new THREE.Group();
    holder.position.set(
      part.xCm * scaleX * CM_TO_M,
      Math.max(0.002, part.yCm * scaleY * CM_TO_M),
      part.zCm * scaleZ * CM_TO_M
    );
    holder.rotation.set(
      (part.rotXDeg ?? 0) * DEG_TO_RAD,
      (part.rotYDeg ?? 0) * DEG_TO_RAD,
      (part.rotZDeg ?? 0) * DEG_TO_RAD
    );

    const mesh = new THREE.Mesh(geometry, mat);
    mesh.name = part.name;
    mesh.scale.set(extraScale[0], extraScale[1], extraScale[2]);
    if (baseRotX !== 0) {
      mesh.rotation.x = baseRotX;
    }
    mesh.castShadow = castShadow;
    mesh.receiveShadow = receiveShadow;
    mesh.userData.customPartId = part.id;
    holder.add(mesh);

    if (highlightPartId && highlightPartId === part.id) {
      const hlEdges = new THREE.LineSegments(
        new THREE.EdgesGeometry(geometry, 18),
        new THREE.LineBasicMaterial({ color: '#2563eb' })
      );
      hlEdges.scale.set(extraScale[0] * 1.02, extraScale[1] * 1.02, extraScale[2] * 1.02);
      if (baseRotX !== 0) hlEdges.rotation.x = baseRotX;
      holder.add(hlEdges);
    } else if (!wireframe && edgeLineMat && part.shape === 'box') {
      const edges = new THREE.LineSegments(
        new THREE.EdgesGeometry(geometry, 25),
        edgeLineMat
      );
      edges.scale.set(extraScale[0], extraScale[1], extraScale[2]);
      holder.add(edges);
    }

    group.add(holder);
  }

  return group;
}
