import type {
  DoorSwing,
  ElementKind,
  FloorplanElement,
  FloorplanLayer,
  FloorplanProject,
  FloorplanRuler,
  InteriorWall,
  QuoteAreaUnit,
  QuoteLineItem,
  QuoteSurfaceTarget,
  SectionLine,
  UnitType,
  WallEdge,
} from '../types/floorplan';
import { ALL_DOOR_SWINGS, sanitizeHexColor } from './floorplanGeometry';
import {
  isCabinetElementKind,
  resolveCabinetBaseKind,
  sanitizeCabinetSpec,
} from './cabinetDesigner';
import { sanitizeCustomComponentSpec } from './customComponentDesigner';
import { parseRulersFromCloud } from './cloudFloorplanCodec';
import { sanitizeWindowSpec } from './windowSpec';

const ALLOWED_QUOTE_TARGETS = new Set<QuoteSurfaceTarget>([
  'ceiling',
  'wall',
  'floor',
  'element',
  'custom',
]);
const ALLOWED_QUOTE_UNITS = new Set<QuoteAreaUnit>(['m2', 'ping', 'm', 'pcs']);

const ALLOWED_KINDS = new Set<ElementKind>([
  'door',
  'window',
  'cabinet',
  'wall_cabinet',
  'kitchen_counter',
  'table',
  'round_table',
  'chair',
  'sofa',
  'bedside_table',
  'bed',
  'bed_curtain',
  'toilet',
  'accessible_toilet',
  'urinal',
  'shower',
  'sink',
  'accessible_sink',
  'bathroom_mirror',
  'grab_bar_vertical',
  'grab_bar_l',
  'grab_bar_horizontal',
  'panel_light',
  'track_light',
  'recessed_light',
  'wall_sconce',
  'custom_component',
]);
const ALLOWED_SWING_SET = new Set<DoorSwing>(ALL_DOOR_SWINGS);

function bytesToBase64Url(bytes: Uint8Array): string {
  let binary = '';
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

function base64UrlToBytes(b64u: string): Uint8Array {
  const padLen = (4 - (b64u.length % 4)) % 4;
  const b64 = b64u.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat(padLen);
  const binary = atob(b64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

async function compressDeflateRaw(bytes: Uint8Array): Promise<Uint8Array | null> {
  if (typeof CompressionStream === 'undefined' || typeof Blob === 'undefined') return null;
  try {
    const copy = new Uint8Array(bytes);
    const stream = new Blob([copy]).stream().pipeThrough(new CompressionStream('deflate-raw'));
    const out = await new Response(stream).arrayBuffer();
    return new Uint8Array(out);
  } catch {
    return null;
  }
}

async function decompressDeflateRaw(bytes: Uint8Array): Promise<Uint8Array | null> {
  if (typeof DecompressionStream === 'undefined' || typeof Blob === 'undefined') return null;
  try {
    const copy = new Uint8Array(bytes);
    const stream = new Blob([copy]).stream().pipeThrough(new DecompressionStream('deflate-raw'));
    const out = await new Response(stream).arrayBuffer();
    return new Uint8Array(out);
  } catch {
    return null;
  }
}

function finiteOr(val: unknown, fallback: number): number {
  return typeof val === 'number' && Number.isFinite(val) ? val : fallback;
}

function clampString(val: unknown, fallback: string, maxLen: number): string {
  const s = typeof val === 'string' ? val.trim() : '';
  return (s || fallback).slice(0, maxLen);
}

/**
 * Strictly validates and sanitizes a decoded shared project payload.
 * Returns null if the data lacks valid room geometry (< 3 perimeter walls).
 */
export function sanitizeSharedProject(raw: unknown): FloorplanProject | null {
  if (!raw || typeof raw !== 'object') return null;
  const rec = raw as Record<string, unknown>;
  if (!Array.isArray(rec.edges) || rec.edges.length < 3) return null;

  const edges: WallEdge[] = rec.edges
    .slice(0, 60)
    .filter((e): e is Record<string, unknown> => Boolean(e) && typeof e === 'object')
    .map((e, idx) => ({
      id: clampString(e.id, `w-${idx + 1}`, 64),
      label: clampString(e.label, `W${idx + 1}`, 80),
      lengthCm: Math.max(1, Math.min(50000, finiteOr(e.lengthCm, 100))),
      angleDeg: ((finiteOr(e.angleDeg, 0) % 360) + 360) % 360,
      hasWall: e.hasWall !== false,
      ...(typeof e.note === 'string' && e.note.trim()
        ? { note: e.note.trim().slice(0, 200) }
        : {}),
    }));

  if (edges.length < 3) return null;

  const interiorWalls: InteriorWall[] = Array.isArray(rec.interiorWalls)
    ? rec.interiorWalls
        .slice(0, 40)
        .filter((w): w is Record<string, unknown> => Boolean(w) && typeof w === 'object')
        .map((w, idx) => {
          const rawH = typeof w.heightCm === 'number' && Number.isFinite(w.heightCm)
            ? Math.max(10, Math.min(1000, Math.round(w.heightCm * 10) / 10))
            : undefined;
          const rawElev = typeof w.elevationCm === 'number' && Number.isFinite(w.elevationCm)
            ? Math.max(0, Math.min(1000, Math.round(w.elevationCm * 10) / 10))
            : undefined;
          return {
            id: clampString(w.id, `iw-${idx + 1}`, 64),
            label: clampString(w.label, `I${idx + 1}`, 80),
            startXCm: Math.round(finiteOr(w.startXCm, 0) * 10) / 10,
            startYCm: Math.round(finiteOr(w.startYCm, 0) * 10) / 10,
            lengthCm: Math.max(1, Math.min(50000, finiteOr(w.lengthCm, 100))),
            angleDeg: ((finiteOr(w.angleDeg, 0) % 360) + 360) % 360,
            ...(rawH !== undefined ? { heightCm: rawH } : {}),
            ...(rawElev !== undefined && rawElev > 0 ? { elevationCm: rawElev } : {}),
            hasWall: w.hasWall !== false,
            ...(typeof w.note === 'string' && w.note.trim()
              ? { note: w.note.trim().slice(0, 200) }
              : {}),
          };
        })
    : [];

  const elements: FloorplanElement[] = Array.isArray(rec.elements)
    ? rec.elements
        .slice(0, 120)
        .filter((el): el is Record<string, unknown> => Boolean(el) && typeof el === 'object')
        .map((el, idx) => {
          const kindRaw = String(el.kind || '') as ElementKind;
          const kind: ElementKind = ALLOWED_KINDS.has(kindRaw) ? kindRaw : 'cabinet';
          const swingRaw = String(el.swingDirection || '') as DoorSwing;
          const swingDirection =
            kind === 'door'
              ? ALLOWED_SWING_SET.has(swingRaw)
                ? swingRaw
                : 'inward-right'
              : undefined;
          const placement = el.placement === 'free' ? 'free' : 'wall';
          return {
            id: clampString(el.id, `el-${idx + 1}`, 64),
            kind,
            name: clampString(el.name, '元件', 60),
            placement,
            edgeId: clampString(el.edgeId, edges[0].id, 64),
            offsetCm: Math.max(0, finiteOr(el.offsetCm, 0)),
            ...(typeof el.xCm === 'number' && Number.isFinite(el.xCm)
              ? { xCm: Math.round(el.xCm * 10) / 10 }
              : {}),
            ...(typeof el.yCm === 'number' && Number.isFinite(el.yCm)
              ? { yCm: Math.round(el.yCm * 10) / 10 }
              : {}),
            ...(typeof el.rotationDeg === 'number' && Number.isFinite(el.rotationDeg)
              ? { rotationDeg: ((el.rotationDeg % 360) + 360) % 360 }
              : {}),
            widthCm: Math.max(5, Math.min(5000, finiteOr(el.widthCm, 90))),
            depthCm: Math.max(2, Math.min(5000, finiteOr(el.depthCm, 12))),
            heightCm: Math.max(5, Math.min(1000, finiteOr(el.heightCm, 210))),
            elevationCm: Math.max(0, Math.min(1000, finiteOr(el.elevationCm, 0))),
            side: el.side === 'outside' ? 'outside' : 'inside',
            ...(swingDirection ? { swingDirection } : {}),
            ...(kind === 'window' && el.windowSpec && typeof el.windowSpec === 'object'
              ? {
                  windowSpec: sanitizeWindowSpec(
                    el.windowSpec,
                    Math.max(5, Math.min(1000, finiteOr(el.heightCm, 130)))
                  ),
                }
              : {}),
            ...(typeof el.showClearance === 'boolean'
              ? { showClearance: el.showClearance }
              : {}),
            ...(typeof el.showWallDistances === 'boolean'
              ? { showWallDistances: el.showWallDistances }
              : {}),
            ...(typeof el.wallDistanceOffsetU === 'number' &&
            Number.isFinite(el.wallDistanceOffsetU)
              ? {
                  wallDistanceOffsetU:
                    Math.round(Math.max(-0.5, Math.min(0.5, el.wallDistanceOffsetU)) * 1000) /
                    1000,
                }
              : {}),
            ...(typeof el.wallDistanceOffsetV === 'number' &&
            Number.isFinite(el.wallDistanceOffsetV)
              ? {
                  wallDistanceOffsetV:
                    Math.round(Math.max(-0.5, Math.min(0.5, el.wallDistanceOffsetV)) * 1000) /
                    1000,
                }
              : {}),
            ...(sanitizeHexColor(el.color) ? { color: sanitizeHexColor(el.color) } : {}),
            ...(typeof el.layerId === 'string' && el.layerId.trim()
              ? { layerId: clampString(el.layerId, '', 64) }
              : {}),
            ...(typeof el.lightOn === 'boolean' ? { lightOn: el.lightOn } : {}),
            ...(isCabinetElementKind(kind) && el.cabinetSpec && typeof el.cabinetSpec === 'object'
              ? {
                  cabinetSpec: sanitizeCabinetSpec(
                    el.cabinetSpec,
                    resolveCabinetBaseKind(kind),
                    Math.max(5, Math.min(5000, finiteOr(el.widthCm, 90)))
                  ),
                }
              : {}),
            ...(typeof el.customCabinetId === 'string' && el.customCabinetId.trim()
              ? { customCabinetId: clampString(el.customCabinetId, '', 80) }
              : {}),
            ...(kind === 'custom_component' &&
            el.customComponentSpec &&
            typeof el.customComponentSpec === 'object'
              ? {
                  customComponentSpec: sanitizeCustomComponentSpec(
                    el.customComponentSpec,
                    {
                      widthCm: Math.max(5, Math.min(5000, finiteOr(el.widthCm, 100))),
                      depthCm: Math.max(2, Math.min(5000, finiteOr(el.depthCm, 60))),
                      heightCm: Math.max(5, Math.min(1000, finiteOr(el.heightCm, 80))),
                    },
                    sanitizeHexColor(el.color)
                  ),
                }
              : {}),
            ...(typeof el.customComponentId === 'string' && el.customComponentId.trim()
              ? { customComponentId: clampString(el.customComponentId, '', 80) }
              : {}),
          };
        })
    : [];

  const sectionLines: SectionLine[] = Array.isArray(rec.sectionLines)
    ? rec.sectionLines
        .slice(0, 20)
        .filter((s): s is Record<string, unknown> => Boolean(s) && typeof s === 'object')
        .map((s, idx) => ({
          id: clampString(s.id, `sec-${idx + 1}`, 64),
          label: clampString(
            s.label,
            `${String.fromCharCode(65 + (idx % 26))}-${String.fromCharCode(65 + (idx % 26))}`,
            40
          ),
          startXCm: Math.round(finiteOr(s.startXCm, 0) * 10) / 10,
          startYCm: Math.round(finiteOr(s.startYCm, 0) * 10) / 10,
          endXCm: Math.round(finiteOr(s.endXCm, 200) * 10) / 10,
          endYCm: Math.round(finiteOr(s.endYCm, 0) * 10) / 10,
          viewDirection: s.viewDirection === -1 ? -1 : 1,
        }))
    : [];

  const unit: UnitType = rec.unit === 'm' || rec.unit === 'mm' ? rec.unit : 'cm';

  const layers: FloorplanLayer[] = Array.isArray(rec.layers)
    ? rec.layers
        .slice(0, 30)
        .filter((l): l is Record<string, unknown> => Boolean(l) && typeof l === 'object')
        .map((l, idx) => {
          const cleanColor = sanitizeHexColor(l.color);
          return {
            id: clampString(l.id, `layer-${idx + 1}`, 64),
            name: clampString(l.name, `圖層 ${idx + 1}`, 60),
            visible: l.visible !== false,
            ...(cleanColor ? { color: cleanColor } : {}),
          };
        })
    : [];

  const quoteItems: QuoteLineItem[] = Array.isArray(rec.quoteItems)
    ? rec.quoteItems
        .slice(0, 200)
        .filter((q): q is Record<string, unknown> => Boolean(q) && typeof q === 'object')
        .map((q, idx) => {
          const tRaw = String(q.target || 'custom') as QuoteSurfaceTarget;
          const uRaw = String(q.unit || 'pcs') as QuoteAreaUnit;
          return {
            id: clampString(q.id, `q-${idx + 1}`, 64),
            target: ALLOWED_QUOTE_TARGETS.has(tRaw) ? tRaw : 'custom',
            ...(typeof q.linkedElementId === 'string' && q.linkedElementId.trim()
              ? { linkedElementId: clampString(q.linkedElementId, '', 64) }
              : {}),
            itemName: typeof q.itemName === 'string' ? q.itemName.trim().slice(0, 120) : '',
            ...(typeof q.specNote === 'string' && q.specNote.trim()
              ? { specNote: q.specNote.trim().slice(0, 200) }
              : {}),
            unit: ALLOWED_QUOTE_UNITS.has(uRaw) ? uRaw : 'pcs',
            quantity: Math.max(0, finiteOr(q.quantity, 1)),
            manualQuantity: Boolean(q.manualQuantity),
            unitPrice: Math.max(0, finiteOr(q.unitPrice, 0)),
          };
        })
    : [];

  const rulers: FloorplanRuler[] = parseRulersFromCloud(rec.rulers);

  return {
    projectName: clampString(rec.projectName, '分享空間平面圖', 100),
    ceilingHeightCm: Math.min(1000, Math.max(100, finiteOr(rec.ceilingHeightCm, 250))),
    wallThicknessCm: Math.min(100, Math.max(4, finiteOr(rec.wallThicknessCm, 12))),
    unit,
    autoSnapAngles: rec.autoSnapAngles !== false,
    snapToleranceDeg: Math.min(45, Math.max(0, finiteOr(rec.snapToleranceDeg, 8))),
    forceClose: Boolean(rec.forceClose),
    edges,
    ...(interiorWalls.length > 0 ? { interiorWalls } : {}),
    elements,
    ...(sectionLines.length > 0 ? { sectionLines } : {}),
    ...(rulers.length > 0 ? { rulers } : {}),
    ...(sanitizeHexColor(rec.wallColor) ? { wallColor: sanitizeHexColor(rec.wallColor) } : {}),
    ...(sanitizeHexColor(rec.floorColor) ? { floorColor: sanitizeHexColor(rec.floorColor) } : {}),
    ...(layers.length > 0 ? { layers } : {}),
    ...(quoteItems.length > 0 ? { quoteItems } : {}),
    ...(typeof rec.analysisNotes === 'string' && rec.analysisNotes.trim()
      ? { analysisNotes: rec.analysisNotes.trim().slice(0, 1000) }
      : {}),
  };
}

export const SHORT_LINK_ID_REGEX = /^[a-zA-Z0-9_-]{8,32}$/;

const SHORT_ID_ALPHABET = '23456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnpqrstuvwxyz';

/**
 * Generates a URL-safe, unambiguous 8-character short link ID (~9.67e13 combinations).
 */
export function generateShortShareId(length = 8): string {
  const safeLen = Math.max(8, Math.min(32, Math.floor(length)));
  const randomBytes = new Uint8Array(safeLen);
  if (typeof crypto !== 'undefined' && typeof crypto.getRandomValues === 'function') {
    crypto.getRandomValues(randomBytes);
  } else {
    for (let i = 0; i < safeLen; i++) {
      randomBytes[i] = Math.floor(Math.random() * 256);
    }
  }
  let out = '';
  for (let i = 0; i < safeLen; i++) {
    out += SHORT_ID_ALPHABET[randomBytes[i] % SHORT_ID_ALPHABET.length];
  }
  return out;
}

/**
 * Strips default values and empty optional arrays before URL encoding
 * so offline fallback tokens stay as compact as possible while preserving
 * 100% fidelity under sanitizeSharedProject().
 */
export function compactProjectForShare(project: FloorplanProject): Record<string, unknown> {
  const out: Record<string, unknown> = {
    projectName: project.projectName,
    edges: project.edges.map((e) => ({
      id: e.id,
      label: e.label,
      lengthCm: e.lengthCm,
      angleDeg: e.angleDeg,
      ...(e.hasWall === false ? { hasWall: false } : {}),
      ...(e.note?.trim() ? { note: e.note.trim() } : {}),
    })),
    elements: project.elements.map((el) => ({
      id: el.id,
      kind: el.kind,
      name: el.name,
      ...(el.placement === 'free' ? { placement: 'free' } : {}),
      edgeId: el.edgeId,
      offsetCm: el.offsetCm,
      ...(typeof el.xCm === 'number' ? { xCm: el.xCm } : {}),
      ...(typeof el.yCm === 'number' ? { yCm: el.yCm } : {}),
      ...(typeof el.rotationDeg === 'number' && el.rotationDeg !== 0
        ? { rotationDeg: el.rotationDeg }
        : {}),
      widthCm: el.widthCm,
      depthCm: el.depthCm,
      heightCm: el.heightCm,
      ...(el.elevationCm !== 0 ? { elevationCm: el.elevationCm } : {}),
      ...(el.side === 'outside' ? { side: 'outside' } : {}),
      ...(el.swingDirection ? { swingDirection: el.swingDirection } : {}),
      ...(el.kind === 'window' && el.windowSpec ? { windowSpec: el.windowSpec } : {}),
      ...(el.showClearance ? { showClearance: true } : {}),
      ...(el.showWallDistances ? { showWallDistances: true } : {}),
      ...(typeof el.wallDistanceOffsetU === 'number' && el.wallDistanceOffsetU !== 0
        ? { wallDistanceOffsetU: el.wallDistanceOffsetU }
        : {}),
      ...(typeof el.wallDistanceOffsetV === 'number' && el.wallDistanceOffsetV !== 0
        ? { wallDistanceOffsetV: el.wallDistanceOffsetV }
        : {}),
      ...(el.color ? { color: el.color } : {}),
      ...(el.layerId ? { layerId: el.layerId } : {}),
      ...(el.lightOn === false ? { lightOn: false } : {}),
      ...(el.cabinetSpec ? { cabinetSpec: el.cabinetSpec } : {}),
      ...(el.customCabinetId ? { customCabinetId: el.customCabinetId } : {}),
      ...(el.customComponentSpec ? { customComponentSpec: el.customComponentSpec } : {}),
      ...(el.customComponentId ? { customComponentId: el.customComponentId } : {}),
    })),
  };

  if (project.ceilingHeightCm !== 250) out.ceilingHeightCm = project.ceilingHeightCm;
  if (project.wallThicknessCm !== 12) out.wallThicknessCm = project.wallThicknessCm;
  if (project.unit !== 'cm') out.unit = project.unit;
  if (project.autoSnapAngles === false) out.autoSnapAngles = false;
  if (project.snapToleranceDeg !== 8) out.snapToleranceDeg = project.snapToleranceDeg;
  if (project.forceClose) out.forceClose = true;
  if (project.interiorWalls && project.interiorWalls.length > 0) {
    out.interiorWalls = project.interiorWalls;
  }
  if (project.sectionLines && project.sectionLines.length > 0) {
    out.sectionLines = project.sectionLines;
  }
  if (project.rulers && project.rulers.length > 0) {
    out.rulers = project.rulers;
  }
  if (project.wallColor) out.wallColor = project.wallColor;
  if (project.floorColor) out.floorColor = project.floorColor;
  if (project.layers && project.layers.length > 0) out.layers = project.layers;
  if (project.quoteItems && project.quoteItems.length > 0) out.quoteItems = project.quoteItems;
  if (project.analysisNotes?.trim()) out.analysisNotes = project.analysisNotes.trim();
  return out;
}

/**
 * Synchronous base64url encoder (`u:` prefix) for immediate share URL generation.
 */
export function encodeShareTokenSync(project: FloorplanProject): string {
  const json = JSON.stringify(compactProjectForShare(project));
  const bytes = new TextEncoder().encode(json);
  return `u:${bytesToBase64Url(bytes)}`;
}

/**
 * Async compressed encoder (`z:` deflate-raw prefix when smaller & supported, else `u:`).
 */
export async function encodeShareToken(project: FloorplanProject): Promise<string> {
  const json = JSON.stringify(compactProjectForShare(project));
  const bytes = new TextEncoder().encode(json);
  const compressed = await compressDeflateRaw(bytes);
  if (compressed && compressed.length < bytes.length) {
    return `z:${bytesToBase64Url(compressed)}`;
  }
  return `u:${bytesToBase64Url(bytes)}`;
}

export function decodeShareTokenSync(token: string): FloorplanProject | null {
  try {
    const trimmed = token.trim();
    if (!trimmed) return null;
    const raw = trimmed.startsWith('u:') ? trimmed.slice(2) : trimmed;
    if (trimmed.startsWith('z:')) return null;
    const bytes = base64UrlToBytes(raw);
    const json = new TextDecoder().decode(bytes);
    return sanitizeSharedProject(JSON.parse(json));
  } catch {
    return null;
  }
}

export async function decodeShareToken(token: string): Promise<FloorplanProject | null> {
  try {
    const trimmed = token.trim();
    if (!trimmed) return null;
    if (trimmed.startsWith('z:')) {
      const compressed = base64UrlToBytes(trimmed.slice(2));
      const decompressed = await decompressDeflateRaw(compressed);
      if (!decompressed) return null;
      const json = new TextDecoder().decode(decompressed);
      return sanitizeSharedProject(JSON.parse(json));
    }
    return decodeShareTokenSync(trimmed);
  } catch {
    return null;
  }
}

export function extractShareTokenFromLocation(
  hash: string,
  search: string
): string | null {
  if (hash) {
    const cleanHash = hash.startsWith('#') ? hash.slice(1) : hash;
    const params = new URLSearchParams(cleanHash);
    const fromHash = params.get('share');
    if (fromHash && fromHash.trim()) {
      return fromHash.trim();
    }
  }
  if (search) {
    const cleanSearch = search.startsWith('?') ? search.slice(1) : search;
    const params = new URLSearchParams(cleanSearch);
    const fromSearch = params.get('share');
    if (fromSearch && fromSearch.trim()) {
      return fromSearch.trim();
    }
  }
  return null;
}

export function extractShortShareIdFromLocation(
  hash: string,
  search: string
): string | null {
  if (search) {
    const cleanSearch = search.startsWith('?') ? search.slice(1) : search;
    const params = new URLSearchParams(cleanSearch);
    const fromSearch = params.get('s')?.trim();
    if (fromSearch && SHORT_LINK_ID_REGEX.test(fromSearch)) {
      return fromSearch;
    }
  }
  if (hash) {
    const cleanHash = hash.startsWith('#') ? hash.slice(1) : hash;
    const params = new URLSearchParams(cleanHash);
    const fromHash = params.get('s')?.trim();
    if (fromHash && SHORT_LINK_ID_REGEX.test(fromHash)) {
      return fromHash;
    }
  }
  return null;
}

export function buildShortShareUrl(baseHref: string, shortId: string): string {
  const url = new URL(baseHref);
  url.hash = '';
  url.search = `s=${encodeURIComponent(shortId)}`;
  return url.toString();
}

export function buildGitHubPagesShareUrl(baseHref: string, token: string): string {
  const url = new URL(baseHref);
  url.search = '';
  url.hash = `share=${encodeURIComponent(token)}`;
  return url.toString();
}
