import * as THREE from 'three';
import { METRES_TO_INCHES, createVff, type Point3, type VffGroupBuilder } from 'openskp';

export interface SkpExportStats {
  groupCount: number;
  faceCount: number;
  triangleCount: number;
  materialCount: number;
}

export interface SkpExportOptions {
  title?: string;
}

interface RawTri {
  p0: Point3;
  p1: Point3;
  p2: Point3;
  nx: number;
  ny: number;
  nz: number;
  planeD: number;
  matHandle: number;
  doubleSided: boolean;
}

interface Loop2DInfo {
  points3D: Point3[];
  points2D: [number, number][];
  signedArea: number;
}

const VERTEX_QUANT = 1e4; // 0.0001 inch (~0.0025 mm) snap
const MIN_EDGE_LEN_SQ = 1e-6; // > 0.001 inch minimum edge length
const MIN_TRI_AREA_SQ = 1e-8; // minimum cross-product squared

function quantizeCoord(v: number): number {
  const q = Math.round(v * VERTEX_QUANT) / VERTEX_QUANT;
  return q === 0 ? 0 : q;
}

function pointKey(p: Point3): string {
  return `${p[0]}|${p[1]}|${p[2]}`;
}

function isExportableMesh(obj: THREE.Object3D): obj is THREE.Mesh {
  return (obj as THREE.Mesh).isMesh === true && Boolean((obj as THREE.Mesh).geometry);
}

function isSkippableObject(obj: THREE.Object3D): boolean {
  if (!obj.visible) return true;
  if (
    (obj as THREE.Sprite).isSprite ||
    (obj as THREE.Line).isLine ||
    (obj as THREE.Points).isPoints ||
    (obj as THREE.Light).isLight
  ) {
    return true;
  }
  return false;
}

function hasAnyExportableMesh(obj: THREE.Object3D): boolean {
  if (isSkippableObject(obj)) return false;
  if (isExportableMesh(obj)) return true;
  for (const child of obj.children) {
    if (hasAnyExportableMesh(child)) return true;
  }
  return false;
}

/**
 * Maps a Three.js world-space meter coordinate (Y-up) into SketchUp Z-up inches.
 */
function toSkpInchPoint(xM: number, yM: number, zM: number): Point3 {
  return [
    quantizeCoord(xM * METRES_TO_INCHES),
    quantizeCoord(-zM * METRES_TO_INCHES),
    quantizeCoord(yM * METRES_TO_INCHES),
  ];
}

function inferTagName(objName: string): string {
  if (!objName) return '門窗與家具';
  if (objName === '地板') return '地板';
  if (objName === '天花板') return '天花板';
  if (objName.startsWith('外牆_') || objName.startsWith('隔間牆_')) return '牆體';
  return '門窗與家具';
}

function buildPlaneBasis(nx: number, ny: number, nz: number): {
  u: [number, number, number];
  v: [number, number, number];
} {
  // Choose a reference axis least aligned with normal
  const ref: [number, number, number] =
    Math.abs(nz) < 0.85 ? [0, 0, 1] : [1, 0, 0];
  // u = normalize(ref x n)
  let ux = ref[1] * nz - ref[2] * ny;
  let uy = ref[2] * nx - ref[0] * nz;
  let uz = ref[0] * ny - ref[1] * nx;
  const uLen = Math.hypot(ux, uy, uz) || 1;
  ux /= uLen;
  uy /= uLen;
  uz /= uLen;
  // v = n x u
  const vx = ny * uz - nz * uy;
  const vy = nz * ux - nx * uz;
  const vz = nx * uy - ny * ux;
  return { u: [ux, uy, uz], v: [vx, vy, vz] };
}

function project2D(
  p: Point3,
  u: [number, number, number],
  v: [number, number, number]
): [number, number] {
  return [
    p[0] * u[0] + p[1] * u[1] + p[2] * u[2],
    p[0] * v[0] + p[1] * v[1] + p[2] * v[2],
  ];
}

function computeSignedArea2D(pts: readonly [number, number][]): number {
  let sum = 0;
  for (let i = 0; i < pts.length; i++) {
    const a = pts[i];
    const b = pts[(i + 1) % pts.length];
    sum += a[0] * b[1] - b[0] * a[1];
  }
  return 0.5 * sum;
}

function simplifyCollinearLoop(pts3: Point3[], pts2: [number, number][]): {
  pts3: Point3[];
  pts2: [number, number][];
} {
  if (pts3.length <= 3) return { pts3, pts2 };
  const out3: Point3[] = [];
  const out2: [number, number][] = [];
  const n = pts3.length;
  for (let i = 0; i < n; i++) {
    const prev = pts2[(i - 1 + n) % n];
    const curr = pts2[i];
    const next = pts2[(i + 1) % n];
    const dx1 = curr[0] - prev[0];
    const dy1 = curr[1] - prev[1];
    const dx2 = next[0] - curr[0];
    const dy2 = next[1] - curr[1];
    const l1 = Math.hypot(dx1, dy1);
    const l2 = Math.hypot(dx2, dy2);
    if (l1 < 1e-6 || l2 < 1e-6) continue;
    const cross = Math.abs(dx1 * dy2 - dy1 * dx2) / (l1 * l2);
    const dot = (dx1 * dx2 + dy1 * dy2) / (l1 * l2);
    // Skip vertex if straight continuation (cross ~ 0 and dot > 0)
    if (cross < 1e-4 && dot > 0.999) {
      continue;
    }
    out3.push(pts3[i]);
    out2.push(pts2[i]);
  }
  return out3.length >= 3 ? { pts3: out3, pts2: out2 } : { pts3, pts2 };
}

function pointInPolygon2D(pt: [number, number], poly: readonly [number, number][]): boolean {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const xi = poly[i][0];
    const yi = poly[i][1];
    const xj = poly[j][0];
    const yj = poly[j][1];
    const intersect =
      yi > pt[1] !== yj > pt[1] &&
      pt[0] < ((xj - xi) * (pt[1] - yi)) / (yj - yi || 1e-12) + xi;
    if (intersect) inside = !inside;
  }
  return inside;
}

/**
 * Merges coplanar triangles with matching normal & material into clean planar polygon faces
 * (so box walls/cabinets/floors become clean quads/polygons without triangulation lines).
 * Falls back cleanly to raw triangles for any non-manifold cluster.
 */
function emitMergedFacesToGroup(
  grp: VffGroupBuilder,
  triangles: RawTri[],
  safeAddFace: (
    points: readonly Point3[],
    options: { material: number; backMaterial?: number; holes?: readonly Point3[][] }
  ) => void
): void {
  if (triangles.length === 0) return;

  // Group triangles by (matHandle, doubleSided, quantized normal, quantized planeD)
  const clusters = new Map<string, RawTri[]>();
  for (const tri of triangles) {
    const qnx = Math.round(tri.nx * 500);
    const qny = Math.round(tri.ny * 500);
    const qnz = Math.round(tri.nz * 500);
    const qd = Math.round(tri.planeD * 500);
    const key = `${tri.matHandle}_${tri.doubleSided ? 1 : 0}_${qnx}_${qny}_${qnz}_${qd}`;
    let arr = clusters.get(key);
    if (!arr) {
      arr = [];
      clusters.set(key, arr);
    }
    arr.push(tri);
  }

  for (const cluster of clusters.values()) {
    const first = cluster[0];
    const faceOptsBase = {
      material: first.matHandle,
      backMaterial: first.doubleSided ? first.matHandle : undefined,
    };

    if (cluster.length === 1) {
      safeAddFace([first.p0, first.p1, first.p2], faceOptsBase);
      continue;
    }

    // Build boundary half-edges cancelling opposing shared diagonals
    const keyToPoint = new Map<string, Point3>();
    const edgeSet = new Map<string, [string, string]>();

    const registerEdge = (a: Point3, b: Point3) => {
      const ka = pointKey(a);
      const kb = pointKey(b);
      if (ka === kb) return;
      keyToPoint.set(ka, a);
      keyToPoint.set(kb, b);
      const oppKey = `${kb}=>${ka}`;
      if (edgeSet.has(oppKey)) {
        edgeSet.delete(oppKey);
      } else {
        const fwdKey = `${ka}=>${kb}`;
        edgeSet.set(fwdKey, [ka, kb]);
      }
    };

    for (const tri of cluster) {
      registerEdge(tri.p0, tri.p1);
      registerEdge(tri.p1, tri.p2);
      registerEdge(tri.p2, tri.p0);
    }

    // Build adjacency list from remaining directed boundary edges
    const adj = new Map<string, string[]>();
    for (const [a, b] of edgeSet.values()) {
      let list = adj.get(a);
      if (!list) {
        list = [];
        adj.set(a, list);
      }
      list.push(b);
    }

    // Verify clean manifold degree (every vertex has exactly 1 outgoing edge)
    let isCleanManifold = adj.size > 0;
    for (const list of adj.values()) {
      if (list.length !== 1) {
        isCleanManifold = false;
        break;
      }
    }

    if (!isCleanManifold) {
      for (const tri of cluster) {
        safeAddFace([tri.p0, tri.p1, tri.p2], faceOptsBase);
      }
      continue;
    }

    const { u, v } = buildPlaneBasis(first.nx, first.ny, first.nz);
    const loops: Loop2DInfo[] = [];
    const visitedStarts = new Set<string>();
    let traceFailed = false;

    for (const startKey of adj.keys()) {
      if (visitedStarts.has(startKey)) continue;
      const rawPts3: Point3[] = [];
      let curr = startKey;
      let steps = 0;
      const maxSteps = adj.size + 2;
      while (!visitedStarts.has(curr) && steps < maxSteps) {
        visitedStarts.add(curr);
        const pt = keyToPoint.get(curr);
        const nextList = adj.get(curr);
        if (!pt || !nextList || nextList.length === 0) {
          traceFailed = true;
          break;
        }
        rawPts3.push(pt);
        curr = nextList[0];
        steps++;
        if (curr === startKey) break;
      }
      if (traceFailed || curr !== startKey || rawPts3.length < 3) {
        traceFailed = true;
        break;
      }

      const rawPts2 = rawPts3.map((p) => project2D(p, u, v));
      const simplified = simplifyCollinearLoop(rawPts3, rawPts2);
      const area = computeSignedArea2D(simplified.pts2);
      if (Math.abs(area) < 1e-4) continue;
      loops.push({
        points3D: simplified.pts3,
        points2D: simplified.pts2,
        signedArea: area,
      });
    }

    if (traceFailed || loops.length === 0) {
      for (const tri of cluster) {
        safeAddFace([tri.p0, tri.p1, tri.p2], faceOptsBase);
      }
      continue;
    }

    const outers = loops.filter((l) => l.signedArea > 0);
    const holes = loops.filter((l) => l.signedArea < 0);

    if (outers.length === 0) {
      for (const tri of cluster) {
        safeAddFace([tri.p0, tri.p1, tri.p2], faceOptsBase);
      }
      continue;
    }

    // Assign each hole to the smallest-area containing outer loop
    const outerWithHoles = outers.map((outer) => ({
      outer,
      holes: [] as Loop2DInfo[],
    }));
    outerWithHoles.sort((a, b) => a.outer.signedArea - b.outer.signedArea);

    let holeAssignmentFailed = false;
    for (const hole of holes) {
      const testPt = hole.points2D[0];
      const host = outerWithHoles.find((entry) =>
        pointInPolygon2D(testPt, entry.outer.points2D)
      );
      if (!host) {
        holeAssignmentFailed = true;
        break;
      }
      host.holes.push(hole);
    }

    if (holeAssignmentFailed) {
      for (const tri of cluster) {
        safeAddFace([tri.p0, tri.p1, tri.p2], faceOptsBase);
      }
      continue;
    }

    for (const entry of outerWithHoles) {
      safeAddFace(entry.outer.points3D, {
        ...faceOptsBase,
        holes: entry.holes.length > 0 ? entry.holes.map((h) => h.points3D) : undefined,
      });
    }
  }
}

const _tmpColor = new THREE.Color();
const _v0 = new THREE.Vector3();
const _v1 = new THREE.Vector3();
const _v2 = new THREE.Vector3();

/**
 * Generates a native SketchUp 2021-2025 VFF (.skp) binary file from a Three.js scene/group.
 * Preserves SketchUp Tags, named Outliner Groups, exact inches-from-meters physical scale,
 * material colors & transparency, clean merged quad faces, and an initial isometric camera.
 */
export function exportObjectToSkpBytes(
  root: THREE.Object3D,
  _options: SkpExportOptions = {}
): { bytes: Uint8Array; stats: SkpExportStats } {
  root.updateMatrixWorld(true);

  const builder = createVff();

  // Pre-register clean SketchUp Tags
  const tagHandles = new Map<string, number>();
  const getOrCreateTag = (tagName: string): number => {
    const existing = tagHandles.get(tagName);
    if (existing !== undefined) return existing;
    const handle = builder.addLayer(tagName);
    tagHandles.set(tagName, handle);
    return handle;
  };
  for (const name of ['地板', '天花板', '牆體', '門窗與家具']) {
    getOrCreateTag(name);
  }

  // Register materials cleanly (RGB 0..255 + opacity 0..1)
  const matCache = new Map<string, { handle: number; doubleSided: boolean }>();
  let matSeq = 0;

  const getOrCreateMaterial = (
    mat: THREE.Material | undefined
  ): { handle: number; doubleSided: boolean } => {
    const std = mat as (THREE.MeshStandardMaterial & THREE.MeshBasicMaterial) | undefined;
    if (std?.color && typeof std.color.getRGB === 'function') {
      std.color.getRGB(_tmpColor, THREE.SRGBColorSpace);
    } else {
      _tmpColor.setRGB(0.85, 0.87, 0.9);
    }
    const r = Math.max(0, Math.min(255, Math.round(_tmpColor.r * 255)));
    const g = Math.max(0, Math.min(255, Math.round(_tmpColor.g * 255)));
    const b = Math.max(0, Math.min(255, Math.round(_tmpColor.b * 255)));
    const opacity =
      std?.transparent && typeof std.opacity === 'number'
        ? Math.max(0.08, Math.min(1, Math.round(std.opacity * 100) / 100))
        : 1;
    const doubleSided = std?.side === THREE.DoubleSide;

    const cacheKey = `${r}_${g}_${b}_${Math.round(opacity * 100)}`;
    const existing = matCache.get(cacheKey);
    if (existing) {
      return { handle: existing.handle, doubleSided: existing.doubleSided || doubleSided };
    }

    const baseName =
      mat?.name && mat.name.trim()
        ? mat.name.trim()
        : `Color_${r}_${g}_${b}${opacity < 1 ? `_a${Math.round(opacity * 100)}` : ''}`;
    const uniqueName = builder.materialsByName.has(baseName)
      ? `${baseName}_${matSeq}`
      : baseName;
    matSeq += 1;

    const handle = builder.addMaterial(uniqueName, [r, g, b], opacity);
    const entry = { handle, doubleSided };
    matCache.set(cacheKey, entry);
    return entry;
  };

  let minX = Infinity;
  let minY = Infinity;
  let minZ = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  let maxZ = -Infinity;

  const trackPoint = (p: Point3) => {
    if (p[0] < minX) minX = p[0];
    if (p[1] < minY) minY = p[1];
    if (p[2] < minZ) minZ = p[2];
    if (p[0] > maxX) maxX = p[0];
    if (p[1] > maxY) maxY = p[1];
    if (p[2] > maxZ) maxZ = p[2];
  };

  let groupCount = 0;
  let faceCount = 0;
  let triangleCount = 0;

  const collectMeshTriangles = (mesh: THREE.Mesh, out: RawTri[]) => {
    const geo = mesh.geometry;
    const posAttr = geo.attributes.position;
    if (!posAttr || posAttr.count === 0) return;

    const matsArray = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
    const indexAttr = geo.getIndex();
    const totalIndices = indexAttr ? indexAttr.count : posAttr.count;
    const rawGroups =
      geo.groups && geo.groups.length > 0
        ? geo.groups
        : [{ start: 0, count: totalIndices, materialIndex: 0 }];

    for (const grp of rawGroups) {
      const matInfo = getOrCreateMaterial(matsArray[grp.materialIndex ?? 0] ?? matsArray[0]);
      const start = Math.max(0, grp.start);
      const end = Math.min(totalIndices, grp.start + grp.count);

      for (let i = start; i + 2 < end; i += 3) {
        const i0 = indexAttr ? indexAttr.getX(i) : i;
        const i1 = indexAttr ? indexAttr.getX(i + 1) : i + 1;
        const i2 = indexAttr ? indexAttr.getX(i + 2) : i + 2;
        if (i0 >= posAttr.count || i1 >= posAttr.count || i2 >= posAttr.count) continue;

        _v0.fromBufferAttribute(posAttr, i0).applyMatrix4(mesh.matrixWorld);
        _v1.fromBufferAttribute(posAttr, i1).applyMatrix4(mesh.matrixWorld);
        _v2.fromBufferAttribute(posAttr, i2).applyMatrix4(mesh.matrixWorld);

        const p0 = toSkpInchPoint(_v0.x, _v0.y, _v0.z);
        const p1 = toSkpInchPoint(_v1.x, _v1.y, _v1.z);
        const p2 = toSkpInchPoint(_v2.x, _v2.y, _v2.z);

        const e1x = p1[0] - p0[0];
        const e1y = p1[1] - p0[1];
        const e1z = p1[2] - p0[2];
        const e2x = p2[0] - p0[0];
        const e2y = p2[1] - p0[1];
        const e2z = p2[2] - p0[2];
        const e3x = p2[0] - p1[0];
        const e3y = p2[1] - p1[1];
        const e3z = p2[2] - p1[2];

        if (
          e1x * e1x + e1y * e1y + e1z * e1z < MIN_EDGE_LEN_SQ ||
          e2x * e2x + e2y * e2y + e2z * e2z < MIN_EDGE_LEN_SQ ||
          e3x * e3x + e3y * e3y + e3z * e3z < MIN_EDGE_LEN_SQ
        ) {
          continue;
        }

        const cx = e1y * e2z - e1z * e2y;
        const cy = e1z * e2x - e1x * e2z;
        const cz = e1x * e2y - e1y * e2x;
        const areaSq = cx * cx + cy * cy + cz * cz;
        if (areaSq < MIN_TRI_AREA_SQ) continue;

        const len = Math.sqrt(areaSq);
        const nx = cx / len;
        const ny = cy / len;
        const nz = cz / len;
        const planeD = -(nx * p0[0] + ny * p0[1] + nz * p0[2]);

        trackPoint(p0);
        trackPoint(p1);
        trackPoint(p2);

        triangleCount += 1;
        out.push({
          p0,
          p1,
          p2,
          nx,
          ny,
          nz,
          planeD,
          matHandle: matInfo.handle,
          doubleSided: matInfo.doubleSided,
        });
      }
    }
  };

  const gatherAllMeshesRecursive = (obj: THREE.Object3D, out: RawTri[]) => {
    if (isSkippableObject(obj)) return;
    if (isExportableMesh(obj)) {
      collectMeshTriangles(obj, out);
    }
    for (const child of obj.children) {
      gatherAllMeshesRecursive(child, out);
    }
  };

  const emitTopLevelGroup = (obj: THREE.Object3D, fallbackName: string) => {
    if (!hasAnyExportableMesh(obj)) return;
    const tris: RawTri[] = [];
    gatherAllMeshesRecursive(obj, tris);
    if (tris.length === 0) return;

    const groupName = obj.name?.trim() || fallbackName;
    const layerHandle = getOrCreateTag(inferTagName(groupName));
    groupCount += 1;

    builder.addGroup(
      groupName,
      (grp) => {
        emitMergedFacesToGroup(grp, tris, (points, opts) => {
          try {
            grp.addFace(points, {
              material: opts.material,
              backMaterial: opts.backMaterial,
              holes: opts.holes,
            });
            faceCount += 1;
          } catch {
            // Skip degenerate micro-sliver faces safely
          }
        });
      },
      { layer: layerHandle }
    );
  };

  // Emit each top-level architectural child (地板, 天花板, 外牆_*, 隔間牆_*, 入口門, 系統櫃...)
  // as a distinct SketchUp Group, or the root itself if meshes sit directly at root.
  if (root.children.length > 0) {
    let idx = 1;
    for (const child of root.children) {
      if (isExportableMesh(child)) {
        emitTopLevelGroup(child, `Object_${idx++}`);
      } else {
        // For intermediate wrapper groups without direct names (like Unnamed Group), flatten one level if needed
        if (!child.name?.trim() && child.children.length > 0) {
          for (const grand of child.children) {
            emitTopLevelGroup(grand, `Object_${idx++}`);
          }
        } else {
          emitTopLevelGroup(child, `Group_${idx++}`);
        }
      }
    }
  } else {
    emitTopLevelGroup(root, _options.title || 'SpaceModel');
  }

  // Frame initial camera nicely around the model bounding box
  if (Number.isFinite(minX) && Number.isFinite(maxX)) {
    const cx = (minX + maxX) * 0.5;
    const cy = (minY + maxY) * 0.5;
    const cz = (minZ + maxZ) * 0.5;
    const span = Math.max(maxX - minX, maxY - minY, maxZ - minZ, 80);
    const eye: Point3 = [cx + span * 0.85, cy - span * 1.15, cz + span * 0.85];
    const target: Point3 = [cx, cy, cz];
    try {
      builder.setCamera(eye, target, [0, 0, 1], { perspective: true, fov: 40 });
    } catch {
      // Keep default camera if bounds are degenerate
    }
  }

  const bytes = builder.toBytes();
  return {
    bytes,
    stats: {
      groupCount,
      faceCount,
      triangleCount,
      materialCount: matCache.size,
    },
  };
}
