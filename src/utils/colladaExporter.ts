import * as THREE from 'three';

export type ColladaUnit = 'meter' | 'centimeter';
export type ColladaUpAxis = 'Z_UP' | 'Y_UP';

export interface ColladaExportOptions {
  unit?: ColladaUnit;
  upAxis?: ColladaUpAxis;
  authoringTool?: string;
  title?: string;
}

export interface ObjBundleResult {
  objText: string;
  mtlText: string;
  mtlFilename: string;
  meshCount: number;
  triangleCount: number;
  materialCount: number;
}

export interface ColladaExportStats {
  geometryCount: number;
  materialCount: number;
  nodeCount: number;
  triangleCount: number;
}

interface MaterialDef {
  id: string;
  effectId: string;
  name: string;
  r: number;
  g: number;
  b: number;
  opacity: number;
  doubleSided: boolean;
}

interface SubMeshTriangles {
  materialDef: MaterialDef;
  indices: number[];
}

interface GeometryDef {
  id: string;
  name: string;
  positions: number[];
  normals: number[];
  uvs: number[] | null;
  subMeshes: SubMeshTriangles[];
  triangleCount: number;
}

function escapeXml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function formatFloat(n: number): string {
  if (!Number.isFinite(n) || Math.abs(n) < 1e-7) return '0';
  const rounded = Math.round(n * 1e6) / 1e6;
  return String(rounded === 0 ? 0 : rounded);
}

function sanitizeXmlId(raw: string, fallback: string): string {
  const cleaned = raw.replace(/[^a-zA-Z0-9_-]/g, '_');
  if (!cleaned) return fallback;
  return /^[a-zA-Z_]/.test(cleaned) ? cleaned : `n_${cleaned}`;
}

function isExportableMesh(obj: THREE.Object3D): obj is THREE.Mesh {
  return (obj as THREE.Mesh).isMesh === true && Boolean((obj as THREE.Mesh).geometry);
}

function hasAnyExportableMesh(obj: THREE.Object3D): boolean {
  if (!obj.visible) return false;
  if (
    (obj as THREE.Sprite).isSprite ||
    (obj as THREE.Line).isLine ||
    (obj as THREE.Points).isPoints ||
    (obj as THREE.Light).isLight
  ) {
    return false;
  }
  if (isExportableMesh(obj)) return true;
  for (const child of obj.children) {
    if (hasAnyExportableMesh(child)) return true;
  }
  return false;
}

const _tmpColor = new THREE.Color();

function extractMaterialProps(mat: THREE.Material | undefined): {
  r: number;
  g: number;
  b: number;
  opacity: number;
  doubleSided: boolean;
  label: string;
} {
  if (!mat) {
    return { r: 0.85, g: 0.87, b: 0.9, opacity: 1, doubleSided: false, label: 'Default' };
  }
  const std = mat as THREE.MeshStandardMaterial & THREE.MeshBasicMaterial;
  if (std.color && typeof std.color.getRGB === 'function') {
    std.color.getRGB(_tmpColor, THREE.SRGBColorSpace);
  } else {
    _tmpColor.setRGB(0.85, 0.87, 0.9);
  }
  const opacity =
    std.transparent && typeof std.opacity === 'number'
      ? Math.max(0.05, Math.min(1, std.opacity))
      : 1;
  const doubleSided = std.side === THREE.DoubleSide;
  const label =
    mat.name && mat.name.trim()
      ? mat.name.trim()
      : `Mat_${_tmpColor.getHexString()}${opacity < 0.99 ? `_a${Math.round(opacity * 100)}` : ''}`;

  return {
    r: Math.max(0, Math.min(1, _tmpColor.r)),
    g: Math.max(0, Math.min(1, _tmpColor.g)),
    b: Math.max(0, Math.min(1, _tmpColor.b)),
    opacity,
    doubleSided,
    label,
  };
}

/**
 * Converts a Three.js local transform matrix (Y-up, meters) into target COLLADA space.
 * When upAxis === 'Z_UP', applies M * L * M^T for rotation/scale (det = +1 right-handed)
 * and unitScale * M * t for translation, keeping geometry dimensions 1:1 exact in SketchUp.
 */
function toColladaMatrixRowMajor(
  localMatrix: THREE.Matrix4,
  unitScale: number,
  upAxis: ColladaUpAxis
): number[] {
  // Three.js Matrix4.elements is column-major:
  // col0: e[0], e[1], e[2]
  // col1: e[4], e[5], e[6]
  // col2: e[8], e[9], e[10]
  // col3 (translation): e[12], e[13], e[14]
  const e = localMatrix.elements;
  if (upAxis === 'Y_UP') {
    return [
      e[0], e[4], e[8], e[12] * unitScale,
      e[1], e[5], e[9], e[13] * unitScale,
      e[2], e[6], e[10], e[14] * unitScale,
      0, 0, 0, 1,
    ];
  }

  // Z_UP change of basis M: (x, y, z) -> (x, -z, y), M^T: (x, y, z) -> (x, z, -y)
  // Row 0 of M*A*M^T = [ a00, -a02,  a01 ]
  // Row 1 of M*A*M^T = [-a20,  a22, -a21 ]
  // Row 2 of M*A*M^T = [ a10, -a12,  a11 ]
  // Translation M*t  = [ tx,  -tz,   ty  ] * unitScale
  const a00 = e[0], a10 = e[1], a20 = e[2];
  const a01 = e[4], a11 = e[5], a21 = e[6];
  const a02 = e[8], a12 = e[9], a22 = e[10];
  const tx = e[12], ty = e[13], tz = e[14];

  return [
    a00, -a02, a01, tx * unitScale,
    -a20, a22, -a21, -tz * unitScale,
    a10, -a12, a11, ty * unitScale,
    0, 0, 0, 1,
  ];
}

function transformPoint(
  x: number,
  y: number,
  z: number,
  unitScale: number,
  upAxis: ColladaUpAxis
): [number, number, number] {
  if (upAxis === 'Y_UP') {
    return [x * unitScale, y * unitScale, z * unitScale];
  }
  return [x * unitScale, -z * unitScale, y * unitScale];
}

function transformNormal(
  nx: number,
  ny: number,
  nz: number,
  upAxis: ColladaUpAxis
): [number, number, number] {
  const vx = nx;
  const vy = upAxis === 'Y_UP' ? ny : -nz;
  const vz = upAxis === 'Y_UP' ? nz : ny;
  const len = Math.hypot(vx, vy, vz);
  if (len < 1e-8) return [0, 0, 1];
  return [vx / len, vy / len, vz / len];
}

function buildColladaGeometryAndMaterial(
  mesh: THREE.Mesh,
  unitScale: number,
  upAxis: ColladaUpAxis,
  getOrCreateMaterial: (mat: THREE.Material | undefined) => MaterialDef,
  geomCache: Map<string, GeometryDef>,
  nextGeomSeq: () => number
): GeometryDef | null {
  const geo = mesh.geometry;
  const posAttr = geo.attributes.position;
  if (!posAttr || posAttr.count === 0) return null;

  const matsArray = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
  const matKeyPart = matsArray
    .map((m) => getOrCreateMaterial(m).id)
    .join('+');
  const cacheKey = `${geo.uuid}::${matKeyPart}`;
  const cached = geomCache.get(cacheKey);
  if (cached) return cached;

  const seq = nextGeomSeq();
  const geomId = `geom_${seq}`;
  const geomName = mesh.name?.trim() || `Mesh_${seq}`;

  const vertCount = posAttr.count;
  const positions: number[] = [];
  for (let i = 0; i < vertCount; i++) {
    const [x, y, z] = transformPoint(
      posAttr.getX(i),
      posAttr.getY(i),
      posAttr.getZ(i),
      unitScale,
      upAxis
    );
    positions.push(x, y, z);
  }

  let normalAttr = geo.attributes.normal;
  if (!normalAttr || normalAttr.count !== vertCount) {
    geo.computeVertexNormals();
    normalAttr = geo.attributes.normal;
  }

  const normals: number[] = [];
  if (normalAttr && normalAttr.count === vertCount) {
    for (let i = 0; i < vertCount; i++) {
      const [nx, ny, nz] = transformNormal(
        normalAttr.getX(i),
        normalAttr.getY(i),
        normalAttr.getZ(i),
        upAxis
      );
      normals.push(nx, ny, nz);
    }
  } else {
    for (let i = 0; i < vertCount; i++) {
      normals.push(0, 0, 1);
    }
  }

  const uvAttr = geo.attributes.uv;
  let uvs: number[] | null = null;
  if (uvAttr && uvAttr.count === vertCount) {
    uvs = [];
    for (let i = 0; i < vertCount; i++) {
      uvs.push(uvAttr.getX(i), uvAttr.getY(i));
    }
  }

  const indexAttr = geo.getIndex();
  const totalIndexCount = indexAttr ? indexAttr.count : vertCount;
  const rawGroups =
    geo.groups && geo.groups.length > 0
      ? geo.groups
      : [{ start: 0, count: totalIndexCount, materialIndex: 0 }];

  const subMeshes: SubMeshTriangles[] = [];
  let triangleCount = 0;

  for (const grp of rawGroups) {
    const start = Math.max(0, grp.start);
    const end = Math.min(totalIndexCount, grp.start + grp.count);
    const triList: number[] = [];
    for (let i = start; i + 2 < end; i += 3) {
      const i0 = indexAttr ? indexAttr.getX(i) : i;
      const i1 = indexAttr ? indexAttr.getX(i + 1) : i + 1;
      const i2 = indexAttr ? indexAttr.getX(i + 2) : i + 2;
      if (i0 < vertCount && i1 < vertCount && i2 < vertCount) {
        triList.push(i0, i1, i2);
        triangleCount += 1;
      }
    }
    if (triList.length > 0) {
      const mat = matsArray[grp.materialIndex ?? 0] ?? matsArray[0];
      subMeshes.push({
        materialDef: getOrCreateMaterial(mat),
        indices: triList,
      });
    }
  }

  if (subMeshes.length === 0) return null;

  const def: GeometryDef = {
    id: geomId,
    name: geomName,
    positions,
    normals,
    uvs,
    subMeshes,
    triangleCount,
  };
  geomCache.set(cacheKey, def);
  return def;
}

/**
 * Generates a self-contained COLLADA 1.4.1 (.dae) XML string from a Three.js scene/group.
 * Preserves hierarchy groups, 1:1 physical units, material colors, and glass transparency
 * so SketchUp (Free, Web, Make, Pro) opens every wall, floor, door, window, and cabinet cleanly.
 */
export function exportObjectToColladaXml(
  root: THREE.Object3D,
  options: ColladaExportOptions = {}
): { xml: string; stats: ColladaExportStats } {
  const unit: ColladaUnit = options.unit ?? 'meter';
  const upAxis: ColladaUpAxis = options.upAxis ?? 'Z_UP';
  const unitScale = unit === 'centimeter' ? 100 : 1;
  const unitMeterFactor = unit === 'centimeter' ? '0.01' : '1';
  const authoringTool = options.authoringTool ?? 'Floorplan 2D/3D Studio';

  root.updateMatrixWorld(true);

  const materialsMap = new Map<string, MaterialDef>();
  const materialsList: MaterialDef[] = [];
  let matSeq = 0;

  const getOrCreateMaterial = (mat: THREE.Material | undefined): MaterialDef => {
    const props = extractMaterialProps(mat);
    const key = `${Math.round(props.r * 255)}_${Math.round(props.g * 255)}_${Math.round(
      props.b * 255
    )}_${Math.round(props.opacity * 100)}_${props.doubleSided ? 1 : 0}`;
    const existing = materialsMap.get(key);
    if (existing) return existing;

    const seq = matSeq++;
    const def: MaterialDef = {
      id: `mat_${seq}`,
      effectId: `eff_${seq}`,
      name: props.label,
      r: props.r,
      g: props.g,
      b: props.b,
      opacity: props.opacity,
      doubleSided: props.doubleSided,
    };
    materialsMap.set(key, def);
    materialsList.push(def);
    return def;
  };

  const geomCache = new Map<string, GeometryDef>();
  let geomSeq = 0;
  let nodeSeq = 0;
  let totalTriangles = 0;

  const renderNodeXml = (obj: THREE.Object3D, indent: string, isRootWrapper = false): string => {
    if (!hasAnyExportableMesh(obj)) return '';

    const idx = nodeSeq++;
    const rawName = obj.name?.trim() || (isRootWrapper ? options.title || 'SpaceModel' : `Group_${idx}`);
    const nodeId = sanitizeXmlId(`node_${idx}_${rawName}`, `node_${idx}`);
    const lines: string[] = [];

    lines.push(`${indent}<node id="${nodeId}" name="${escapeXml(rawName)}" type="NODE">`);

    if (!isRootWrapper) {
      obj.updateMatrix();
      const matRowMajor = toColladaMatrixRowMajor(obj.matrix, unitScale, upAxis);
      lines.push(`${indent}  <matrix sid="transform">${matRowMajor.map(formatFloat).join(' ')}</matrix>`);
    }

    if (isExportableMesh(obj)) {
      const geomDef = buildColladaGeometryAndMaterial(
        obj,
        unitScale,
        upAxis,
        getOrCreateMaterial,
        geomCache,
        () => geomSeq++
      );
      if (geomDef) {
        totalTriangles += geomDef.triangleCount;
        lines.push(`${indent}  <instance_geometry url="#${geomDef.id}">`);
        lines.push(`${indent}    <bind_material>`);
        lines.push(`${indent}      <technique_common>`);
        const seenSymbols = new Set<string>();
        for (const sub of geomDef.subMeshes) {
          const sym = sub.materialDef.id;
          if (seenSymbols.has(sym)) continue;
          seenSymbols.add(sym);
          lines.push(
            `${indent}        <instance_material symbol="${sym}" target="#${sub.materialDef.id}"/>`
          );
        }
        lines.push(`${indent}      </technique_common>`);
        lines.push(`${indent}    </bind_material>`);
        lines.push(`${indent}  </instance_geometry>`);
      }
    }

    for (const child of obj.children) {
      const childXml = renderNodeXml(child, `${indent}  `, false);
      if (childXml) {
        lines.push(childXml);
      }
    }

    lines.push(`${indent}</node>`);
    return lines.join('\n');
  };

  // Traverse first to collect all geometries & materials before emitting XML libraries
  const visualSceneNodes = renderNodeXml(root, '      ', true);

  const effectsXml = materialsList
    .map((m) => {
      const colorStr = `${formatFloat(m.r)} ${formatFloat(m.g)} ${formatFloat(m.b)} 1`;
      const transparencyXml =
        m.opacity < 0.999
          ? `\n            <transparent opaque="A_ONE"><color>1 1 1 1</color></transparent>\n            <transparency><float>${formatFloat(m.opacity)}</float></transparency>`
          : '';
      const doubleSidedExtra = m.doubleSided
        ? `\n        <extra>\n          <technique profile="GOOGLEEARTH">\n            <double_sided>1</double_sided>\n          </technique>\n        </extra>`
        : '';
      return `    <effect id="${m.effectId}" name="${escapeXml(m.name)}_effect">
      <profile_COMMON>
        <technique sid="common">
          <lambert>
            <emission><color>0 0 0 1</color></emission>
            <ambient><color>0.2 0.2 0.2 1</color></ambient>
            <diffuse><color>${colorStr}</color></diffuse>
            <index_of_refraction><float>1</float></index_of_refraction>${transparencyXml}
          </lambert>
        </technique>${doubleSidedExtra}
      </profile_COMMON>
    </effect>`;
    })
    .join('\n');

  const materialsXml = materialsList
    .map(
      (m) =>
        `    <material id="${m.id}" name="${escapeXml(m.name)}">\n      <instance_effect url="#${m.effectId}"/>\n    </material>`
    )
    .join('\n');

  const uniqueGeometries = Array.from(geomCache.values());
  const geometriesXml = uniqueGeometries
    .map((g) => {
      const posId = `${g.id}-positions`;
      const posArrId = `${posId}-array`;
      const normId = `${g.id}-normals`;
      const normArrId = `${normId}-array`;
      const uvId = `${g.id}-uvs`;
      const uvArrId = `${uvId}-array`;
      const vertId = `${g.id}-vertices`;
      const vertCount = Math.floor(g.positions.length / 3);

      const uvSourceXml = g.uvs
        ? `\n        <source id="${uvId}">
          <float_array id="${uvArrId}" count="${g.uvs.length}">${g.uvs.map(formatFloat).join(' ')}</float_array>
          <technique_common>
            <accessor source="#${uvArrId}" count="${vertCount}" stride="2">
              <param name="S" type="float"/>
              <param name="T" type="float"/>
            </accessor>
          </technique_common>
        </source>`
        : '';

      const trianglesXml = g.subMeshes
        .map((sub) => {
          const triCount = Math.floor(sub.indices.length / 3);
          const pIndices: number[] = [];
          for (const idx of sub.indices) {
            if (g.uvs) {
              pIndices.push(idx, idx, idx);
            } else {
              pIndices.push(idx, idx);
            }
          }
          const uvInput = g.uvs
            ? `\n          <input semantic="TEXCOORD" source="#${uvId}" offset="2" set="0"/>`
            : '';
          return `        <triangles material="${sub.materialDef.id}" count="${triCount}">
          <input semantic="VERTEX" source="#${vertId}" offset="0"/>
          <input semantic="NORMAL" source="#${normId}" offset="1"/>${uvInput}
          <p>${pIndices.join(' ')}</p>
        </triangles>`;
        })
        .join('\n');

      return `    <geometry id="${g.id}" name="${escapeXml(g.name)}">
      <mesh>
        <source id="${posId}">
          <float_array id="${posArrId}" count="${g.positions.length}">${g.positions.map(formatFloat).join(' ')}</float_array>
          <technique_common>
            <accessor source="#${posArrId}" count="${vertCount}" stride="3">
              <param name="X" type="float"/>
              <param name="Y" type="float"/>
              <param name="Z" type="float"/>
            </accessor>
          </technique_common>
        </source>
        <source id="${normId}">
          <float_array id="${normArrId}" count="${g.normals.length}">${g.normals.map(formatFloat).join(' ')}</float_array>
          <technique_common>
            <accessor source="#${normArrId}" count="${vertCount}" stride="3">
              <param name="X" type="float"/>
              <param name="Y" type="float"/>
              <param name="Z" type="float"/>
            </accessor>
          </technique_common>
        </source>${uvSourceXml}
        <vertices id="${vertId}">
          <input semantic="POSITION" source="#${posId}"/>
        </vertices>
${trianglesXml}
      </mesh>
    </geometry>`;
    })
    .join('\n');

  const nowIso = new Date().toISOString();
  const xml = `<?xml version="1.0" encoding="utf-8"?>
<COLLADA xmlns="http://www.collada.org/2005/11/COLLADASchema" version="1.4.1">
  <asset>
    <contributor>
      <authoring_tool>${escapeXml(authoringTool)}</authoring_tool>
    </contributor>
    <created>${nowIso}</created>
    <modified>${nowIso}</modified>
    <unit name="${unit}" meter="${unitMeterFactor}"/>
    <up_axis>${upAxis}</up_axis>
  </asset>
  <library_effects>
${effectsXml}
  </library_effects>
  <library_materials>
${materialsXml}
  </library_materials>
  <library_geometries>
${geometriesXml}
  </library_geometries>
  <library_visual_scenes>
    <visual_scene id="Scene" name="Scene">
${visualSceneNodes}
    </visual_scene>
  </library_visual_scenes>
  <scene>
    <instance_visual_scene url="#Scene"/>
  </scene>
</COLLADA>
`;

  return {
    xml,
    stats: {
      geometryCount: uniqueGeometries.length,
      materialCount: materialsList.length,
      nodeCount: nodeSeq,
      triangleCount: totalTriangles,
    },
  };
}

/**
 * Generates an ASCII Wavefront OBJ + MTL bundle in Z-up space with object groups and materials.
 */
export function exportObjectToObjBundle(
  root: THREE.Object3D,
  options: { unit?: ColladaUnit; upAxis?: ColladaUpAxis; mtlFilename?: string } = {}
): ObjBundleResult {
  const unit: ColladaUnit = options.unit ?? 'meter';
  const upAxis: ColladaUpAxis = options.upAxis ?? 'Z_UP';
  const unitScale = unit === 'centimeter' ? 100 : 1;
  const mtlFilename = options.mtlFilename ?? 'model.mtl';

  root.updateMatrixWorld(true);

  const materialsMap = new Map<string, MaterialDef>();
  const materialsList: MaterialDef[] = [];
  let matSeq = 0;

  const getOrCreateMaterial = (mat: THREE.Material | undefined): MaterialDef => {
    const props = extractMaterialProps(mat);
    const key = `${Math.round(props.r * 255)}_${Math.round(props.g * 255)}_${Math.round(
      props.b * 255
    )}_${Math.round(props.opacity * 100)}`;
    const existing = materialsMap.get(key);
    if (existing) return existing;

    const seq = matSeq++;
    const def: MaterialDef = {
      id: `mat_${seq}`,
      effectId: `eff_${seq}`,
      name: `mat_${seq}`,
      r: props.r,
      g: props.g,
      b: props.b,
      opacity: props.opacity,
      doubleSided: props.doubleSided,
    };
    materialsMap.set(key, def);
    materialsList.push(def);
    return def;
  };

  const objLines: string[] = [
    `# Floorplan 2D/3D Studio OBJ Export (unit: ${unit}, up: ${upAxis})`,
    `mtllib ${mtlFilename}`,
  ];

  let vOffset = 1;
  let vtOffset = 1;
  let vnOffset = 1;
  let meshCount = 0;
  let triangleCount = 0;

  const tmpPos = new THREE.Vector3();
  const tmpNorm = new THREE.Vector3();
  const normalMat = new THREE.Matrix3();

  const walk = (obj: THREE.Object3D, groupPrefix: string) => {
    if (!obj.visible) return;
    if (
      (obj as THREE.Sprite).isSprite ||
      (obj as THREE.Line).isLine ||
      (obj as THREE.Points).isPoints ||
      (obj as THREE.Light).isLight
    ) {
      return;
    }
    const cleanName = (obj.name?.trim() || '').replace(/\s+/g, '_');
    const nextPrefix = cleanName
      ? groupPrefix
        ? `${groupPrefix}_${cleanName}`
        : cleanName
      : groupPrefix;

    if (isExportableMesh(obj)) {
      const geo = obj.geometry;
      const posAttr = geo.attributes.position;
      if (posAttr && posAttr.count > 0) {
        meshCount += 1;
        objLines.push(`o ${nextPrefix || `Mesh_${meshCount}`}`);

        let normalAttr = geo.attributes.normal;
        if (!normalAttr || normalAttr.count !== posAttr.count) {
          geo.computeVertexNormals();
          normalAttr = geo.attributes.normal;
        }
        const uvAttr = geo.attributes.uv;
        normalMat.getNormalMatrix(obj.matrixWorld);

        const vertCount = posAttr.count;
        for (let i = 0; i < vertCount; i++) {
          tmpPos.fromBufferAttribute(posAttr, i).applyMatrix4(obj.matrixWorld);
          const [vx, vy, vz] = transformPoint(tmpPos.x, tmpPos.y, tmpPos.z, unitScale, upAxis);
          objLines.push(`v ${formatFloat(vx)} ${formatFloat(vy)} ${formatFloat(vz)}`);
        }

        const hasUvs = Boolean(uvAttr && uvAttr.count === vertCount);
        if (hasUvs && uvAttr) {
          for (let i = 0; i < vertCount; i++) {
            objLines.push(`vt ${formatFloat(uvAttr.getX(i))} ${formatFloat(uvAttr.getY(i))}`);
          }
        }

        for (let i = 0; i < vertCount; i++) {
          if (normalAttr && normalAttr.count === vertCount) {
            tmpNorm.fromBufferAttribute(normalAttr, i).applyMatrix3(normalMat).normalize();
          } else {
            tmpNorm.set(0, 1, 0);
          }
          const [nx, ny, nz] = transformNormal(tmpNorm.x, tmpNorm.y, tmpNorm.z, upAxis);
          objLines.push(`vn ${formatFloat(nx)} ${formatFloat(ny)} ${formatFloat(nz)}`);
        }

        const matsArray = Array.isArray(obj.material) ? obj.material : [obj.material];
        const indexAttr = geo.getIndex();
        const totalIndices = indexAttr ? indexAttr.count : vertCount;
        const groups =
          geo.groups && geo.groups.length > 0
            ? geo.groups
            : [{ start: 0, count: totalIndices, materialIndex: 0 }];

        for (const grp of groups) {
          const matDef = getOrCreateMaterial(matsArray[grp.materialIndex ?? 0] ?? matsArray[0]);
          objLines.push(`usemtl ${matDef.id}`);
          const start = Math.max(0, grp.start);
          const end = Math.min(totalIndices, grp.start + grp.count);
          for (let i = start; i + 2 < end; i += 3) {
            const i0 = indexAttr ? indexAttr.getX(i) : i;
            const i1 = indexAttr ? indexAttr.getX(i + 1) : i + 1;
            const i2 = indexAttr ? indexAttr.getX(i + 2) : i + 2;
            if (i0 < vertCount && i1 < vertCount && i2 < vertCount) {
              if (hasUvs) {
                objLines.push(
                  `f ${vOffset + i0}/${vtOffset + i0}/${vnOffset + i0} ${vOffset + i1}/${vtOffset + i1}/${vnOffset + i1} ${vOffset + i2}/${vtOffset + i2}/${vnOffset + i2}`
                );
              } else {
                objLines.push(
                  `f ${vOffset + i0}//${vnOffset + i0} ${vOffset + i1}//${vnOffset + i1} ${vOffset + i2}//${vnOffset + i2}`
                );
              }
              triangleCount += 1;
            }
          }
        }

        vOffset += vertCount;
        if (hasUvs) vtOffset += vertCount;
        vnOffset += vertCount;
      }
    }

    for (const child of obj.children) {
      walk(child, nextPrefix);
    }
  };

  walk(root, '');

  const mtlLines = ['# Floorplan 2D/3D Studio MTL'];
  for (const m of materialsList) {
    mtlLines.push(`newmtl ${m.id}`);
    mtlLines.push(`Ka ${formatFloat(m.r * 0.25)} ${formatFloat(m.g * 0.25)} ${formatFloat(m.b * 0.25)}`);
    mtlLines.push(`Kd ${formatFloat(m.r)} ${formatFloat(m.g)} ${formatFloat(m.b)}`);
    mtlLines.push(`Ks 0.1 0.1 0.1`);
    mtlLines.push(`d ${formatFloat(m.opacity)}`);
    mtlLines.push(`illum 2`);
  }

  return {
    objText: `${objLines.join('\n')}\n`,
    mtlText: `${mtlLines.join('\n')}\n`,
    mtlFilename,
    meshCount,
    triangleCount,
    materialCount: materialsList.length,
  };
}
