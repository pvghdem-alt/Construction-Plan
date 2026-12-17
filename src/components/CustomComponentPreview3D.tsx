import React, { useEffect, useMemo, useRef, useState } from 'react';
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { Box, Download, Eye, Layers, RotateCcw } from 'lucide-react';
import type { CustomComponentSpec } from '../types/floorplan';
import { buildCustomComponent3DGroup } from '../utils/customComponent3DBuilder';
import { sanitizeCustomComponentSpec } from '../utils/customComponentDesigner';
import {
  buildExportableCustomComponentGroup,
  exportObjectForSketchUp,
  triggerBrowserFileDownload,
} from '../utils/sketchupExporter';
import { detectSoftwareGl, disposeGroupContents } from '../utils/threeSceneBuilder';

interface CustomComponentPreview3DProps {
  name: string;
  widthCm: number;
  depthCm: number;
  heightCm: number;
  color?: string;
  spec: CustomComponentSpec;
  selectedPartId?: string | null;
  onSelectPart?: (partId: string | null) => void;
}

type PreviewCameraPreset = 'iso' | 'front' | 'top';

function disposeObjectSubtree(root: THREE.Object3D): void {
  const geometries = new Set<THREE.BufferGeometry>();
  const materials = new Set<THREE.Material>();
  root.traverse((obj) => {
    const mesh = obj as THREE.Mesh;
    if (mesh.geometry) geometries.add(mesh.geometry);
    if (mesh.material) {
      if (Array.isArray(mesh.material)) {
        mesh.material.forEach((m) => materials.add(m));
      } else {
        materials.add(mesh.material);
      }
    }
  });
  geometries.forEach((g) => g.dispose());
  materials.forEach((m) => m.dispose());
}

export const CustomComponentPreview3D: React.FC<CustomComponentPreview3DProps> = ({
  name,
  widthCm,
  depthCm,
  heightCm,
  color,
  spec,
  selectedPartId = null,
  onSelectPart,
}) => {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const [showWireframe, setShowWireframe] = useState(false);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);

  const onSelectPartRef = useRef(onSelectPart);
  onSelectPartRef.current = onSelectPart;

  const sceneRef = useRef<THREE.Scene | null>(null);
  const cameraRef = useRef<THREE.PerspectiveCamera | null>(null);
  const controlsRef = useRef<OrbitControls | null>(null);
  const componentRootRef = useRef<THREE.Group | null>(null);
  const partMeshesRef = useRef<THREE.Object3D[]>([]);
  const requestRenderRef = useRef<() => void>(() => {});
  const autoFrameNeededRef = useRef(true);
  const lastSizeSignatureRef = useRef('');
  const isSoftwareGlRef = useRef(false);

  const normalizedSpec = useMemo(
    () => sanitizeCustomComponentSpec(spec, { widthCm, depthCm, heightCm }, color),
    [spec, widthCm, depthCm, heightCm, color]
  );

  const selectedPart = useMemo(
    () => normalizedSpec.parts.find((p) => p.id === selectedPartId) ?? null,
    [normalizedSpec.parts, selectedPartId]
  );

  const frameCamera = (preset: PreviewCameraPreset) => {
    const camera = cameraRef.current;
    const controls = controlsRef.current;
    if (!camera || !controls) return;
    const wM = Math.max(0.2, widthCm * 0.01);
    const dM = Math.max(0.15, depthCm * 0.01);
    const hM = Math.max(0.2, heightCm * 0.01);
    const maxDim = Math.max(wM, dM, hM, 0.75);
    const targetY = hM * 0.48;
    controls.target.set(0, targetY, 0);

    if (preset === 'front') {
      camera.position.set(0, targetY + hM * 0.12, maxDim * 1.95);
    } else if (preset === 'top') {
      camera.position.set(0, maxDim * 2.25, 0.08);
    } else {
      camera.position.set(maxDim * 1.25, Math.max(hM * 0.85, 0.7) + maxDim * 0.42, maxDim * 1.48);
    }
    controls.update();
    requestRenderRef.current();
  };

  // One-time WebGL Studio Stage
  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    const swGl = detectSoftwareGl();
    isSoftwareGlRef.current = swGl;

    const scene = new THREE.Scene();
    scene.background = new THREE.Color('#eef2f6');
    sceneRef.current = scene;

    const width = Math.max(320, container.clientWidth);
    const height = Math.max(260, container.clientHeight);
    const camera = new THREE.PerspectiveCamera(42, width / height, 0.04, 60);
    camera.position.set(1.5, 1.35, 1.85);
    cameraRef.current = camera;

    const renderer = new THREE.WebGLRenderer({
      antialias: !swGl,
      powerPreference: 'high-performance',
    });
    renderer.setPixelRatio(swGl ? 1 : Math.min(window.devicePixelRatio || 1, 2));
    renderer.setSize(width, height);
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.shadowMap.enabled = !swGl;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    container.appendChild(renderer.domElement);

    const controls = new OrbitControls(camera, renderer.domElement);
    controls.enableDamping = true;
    controls.dampingFactor = 0.08;
    controls.minDistance = 0.35;
    controls.maxDistance = 12.0;
    controls.maxPolarAngle = Math.PI * 0.495;
    controls.target.set(0, 0.55, 0);
    controls.update();
    controlsRef.current = controls;

    // Studio three-point lighting
    const hemi = new THREE.HemisphereLight('#ffffff', '#cbd5e1', 0.92);
    scene.add(hemi);

    const keyLight = new THREE.DirectionalLight('#fffbf5', 1.12);
    keyLight.position.set(2.5, 3.8, 3.0);
    keyLight.castShadow = !swGl;
    if (!swGl) {
      keyLight.shadow.mapSize.set(1024, 1024);
      keyLight.shadow.camera.near = 0.3;
      keyLight.shadow.camera.far = 14;
      keyLight.shadow.camera.left = -2.5;
      keyLight.shadow.camera.right = 2.5;
      keyLight.shadow.camera.top = 2.5;
      keyLight.shadow.camera.bottom = -2.5;
      keyLight.shadow.bias = -0.0005;
    }
    scene.add(keyLight);

    const fillLight = new THREE.DirectionalLight('#e2e8f0', 0.48);
    fillLight.position.set(-2.4, 2.0, -1.8);
    scene.add(fillLight);

    const floorMesh = new THREE.Mesh(
      new THREE.CircleGeometry(4.8, 48),
      new THREE.MeshStandardMaterial({
        color: '#e2e8f0',
        roughness: 0.92,
        metalness: 0.02,
      })
    );
    floorMesh.rotation.x = -Math.PI / 2;
    floorMesh.position.y = -0.002;
    floorMesh.receiveShadow = !swGl;
    scene.add(floorMesh);

    const grid = new THREE.GridHelper(6, 24, '#94a3b8', '#cbd5e1');
    grid.position.y = 0.001;
    scene.add(grid);

    const componentRoot = new THREE.Group();
    scene.add(componentRoot);
    componentRootRef.current = componentRoot;

    let animFrameId: number | null = null;
    const tick = () => {
      animFrameId = null;
      const dampingChanged = controls.update();
      renderer.render(scene, camera);
      if (dampingChanged) {
        animFrameId = requestAnimationFrame(tick);
      }
    };

    const requestRender = () => {
      if (animFrameId === null) {
        animFrameId = requestAnimationFrame(tick);
      }
    };
    requestRenderRef.current = requestRender;
    controls.addEventListener('change', requestRender);

    // Click-to-select geometry part
    const raycaster = new THREE.Raycaster();
    const pointerNdc = new THREE.Vector2();
    let downX = 0;
    let downY = 0;

    const findPartId = (hitObj: THREE.Object3D | null): string | null => {
      let cur: THREE.Object3D | null = hitObj;
      while (cur) {
        if (typeof cur.userData?.customPartId === 'string') {
          return cur.userData.customPartId;
        }
        cur = cur.parent;
      }
      return null;
    };

    const handlePointerMove = (e: PointerEvent) => {
      const meshes = partMeshesRef.current;
      if (meshes.length === 0) {
        renderer.domElement.style.cursor = '';
        return;
      }
      const rect = renderer.domElement.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) return;
      pointerNdc.x = ((e.clientX - rect.left) / rect.width) * 2 - 1;
      pointerNdc.y = -((e.clientY - rect.top) / rect.height) * 2 + 1;
      raycaster.setFromCamera(pointerNdc, camera);
      const hits = raycaster.intersectObjects(meshes, false);
      renderer.domElement.style.cursor =
        hits.length > 0 && findPartId(hits[0].object) ? 'pointer' : '';
    };

    const handlePointerDown = (e: PointerEvent) => {
      downX = e.clientX;
      downY = e.clientY;
    };

    const handlePointerUp = (e: PointerEvent) => {
      if (e.button !== 0) return;
      if (Math.hypot(e.clientX - downX, e.clientY - downY) > 5) return;
      const meshes = partMeshesRef.current;
      const rect = renderer.domElement.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) return;
      pointerNdc.x = ((e.clientX - rect.left) / rect.width) * 2 - 1;
      pointerNdc.y = -((e.clientY - rect.top) / rect.height) * 2 + 1;
      raycaster.setFromCamera(pointerNdc, camera);
      const hits = raycaster.intersectObjects(meshes, false);
      if (hits.length === 0) {
        onSelectPartRef.current?.(null);
        return;
      }
      const partId = findPartId(hits[0].object);
      onSelectPartRef.current?.(partId);
    };

    renderer.domElement.addEventListener('pointermove', handlePointerMove);
    renderer.domElement.addEventListener('pointerdown', handlePointerDown);
    renderer.domElement.addEventListener('pointerup', handlePointerUp);

    const resizeObserver = new ResizeObserver(() => {
      const nextW = Math.max(240, container.clientWidth);
      const nextH = Math.max(200, container.clientHeight);
      camera.aspect = nextW / nextH;
      camera.updateProjectionMatrix();
      renderer.setSize(nextW, nextH);
      requestRender();
    });
    resizeObserver.observe(container);

    requestRender();

    return () => {
      if (animFrameId !== null) cancelAnimationFrame(animFrameId);
      resizeObserver.disconnect();
      controls.removeEventListener('change', requestRender);
      renderer.domElement.removeEventListener('pointermove', handlePointerMove);
      renderer.domElement.removeEventListener('pointerdown', handlePointerDown);
      renderer.domElement.removeEventListener('pointerup', handlePointerUp);
      controls.dispose();
      disposeObjectSubtree(scene);
      renderer.dispose();
      if (renderer.domElement.parentNode === container) {
        container.removeChild(renderer.domElement);
      }
      sceneRef.current = null;
      cameraRef.current = null;
      controlsRef.current = null;
      componentRootRef.current = null;
      partMeshesRef.current = [];
    };
  }, []);

  // Rebuild 3D geometry whenever component spec or dimensions change
  useEffect(() => {
    const root = componentRootRef.current;
    if (!root) return;

    while (root.children.length > 0) {
      const child = root.children[0];
      root.remove(child);
      disposeObjectSubtree(child);
    }

    const edgeLineMat = new THREE.LineBasicMaterial({
      color: '#334155',
      transparent: true,
      opacity: 0.25,
    });

    const swGl = isSoftwareGlRef.current;
    const built = buildCustomComponent3DGroup({
      name: name || 'CustomComponent',
      widthCm,
      depthCm,
      heightCm,
      spec: normalizedSpec,
      tintHex: color,
      wireframe: showWireframe,
      castShadow: !swGl,
      receiveShadow: !swGl,
      highlightPartId: selectedPartId,
      edgeLineMat,
    });

    root.add(built);

    const meshes: THREE.Object3D[] = [];
    built.traverse((obj) => {
      if ((obj as THREE.Mesh).isMesh && typeof obj.userData?.customPartId === 'string') {
        meshes.push(obj);
      }
    });
    partMeshesRef.current = meshes;

    const sizeSig = `${Math.round(widthCm / 25)}:${Math.round(depthCm / 25)}:${Math.round(heightCm / 25)}`;
    if (lastSizeSignatureRef.current !== sizeSig) {
      lastSizeSignatureRef.current = sizeSig;
      autoFrameNeededRef.current = true;
    }
    if (autoFrameNeededRef.current) {
      autoFrameNeededRef.current = false;
      frameCamera('iso');
    } else {
      requestRenderRef.current();
    }
  }, [name, widthCm, depthCm, heightCm, color, normalizedSpec, showWireframe, selectedPartId]);

  useEffect(() => {
    if (!statusMessage) return;
    const timer = window.setTimeout(() => setStatusMessage(null), 4000);
    return () => window.clearTimeout(timer);
  }, [statusMessage]);

  const handleExportSkp = async () => {
    const group = buildExportableCustomComponentGroup({
      name: name || 'CustomComponent',
      widthCm,
      depthCm,
      heightCm,
      color,
      spec: normalizedSpec,
    });
    try {
      const result = await exportObjectForSketchUp(group, name || 'custom-component', {
        format: 'skp',
        unit: 'meter',
      });
      triggerBrowserFileDownload(result.content, result.filename, result.mimeType);
      setStatusMessage(`已匯出 ${result.filename}（可於 SketchUp 開啟）`);
    } finally {
      disposeGroupContents(group);
    }
  };

  return (
    <div
      ref={containerRef}
      data-testid="custom-component-preview-3d"
      className="relative w-full h-full min-h-[280px] bg-[#eef2f6] select-none overflow-hidden touch-none"
    >
      {/* Top Studio Header Overlay: Spec Caption + Camera & Export Controls (flex-wrap prevents overlap) */}
      <div className="pointer-events-none absolute top-2.5 inset-x-2.5 z-10 flex flex-wrap items-start justify-between gap-2">
        <div className="flex flex-col gap-1 min-w-0 max-w-full">
          <div className="pointer-events-auto inline-flex items-center gap-1.5 bg-white/95 border border-slate-200 rounded-md px-2.5 py-1 text-xs text-slate-700 shadow-xs w-fit max-w-full">
            <span className="font-semibold text-slate-900 truncate max-w-[160px]">
              {name || '自訂元件預覽'}
            </span>
            <span className="text-slate-300">|</span>
            <span className="font-mono tabular-nums text-[11px] text-slate-600 whitespace-nowrap">
              {Math.round(widthCm)}×{Math.round(depthCm)}×{Math.round(heightCm)} cm
            </span>
            <span className="text-slate-300">|</span>
            <span className="text-[11px] text-indigo-700 font-medium whitespace-nowrap">
              {normalizedSpec.parts.length} 件
            </span>
          </div>

          {selectedPart && (
            <div className="inline-flex items-center gap-1.5 bg-blue-700/95 text-white rounded-md px-2.5 py-1 text-[11px] font-medium shadow-xs w-fit">
              <span>已選取：{selectedPart.name}</span>
              <span className="font-mono tabular-nums opacity-85 whitespace-nowrap">
                ({selectedPart.wCm}×{selectedPart.dCm}×{selectedPart.hCm} cm)
              </span>
            </div>
          )}

          {statusMessage && (
            <div className="inline-flex items-center gap-1.5 bg-slate-900/90 text-white rounded-md px-2.5 py-1 text-[11px] font-medium shadow-xs w-fit">
              <span>{statusMessage}</span>
            </div>
          )}
        </div>

        {/* Studio Camera & Export Controls */}
        <div className="pointer-events-auto flex items-center gap-1 flex-wrap justify-start sm:justify-end max-w-full">
          <button
            type="button"
            onClick={() => frameCamera('iso')}
            className="flex items-center gap-1 px-2 py-1 rounded-md text-xs font-medium bg-white/95 text-slate-700 border border-slate-200 hover:bg-slate-50 shadow-xs transition-colors whitespace-nowrap shrink-0"
          >
            <Box className="w-3.5 h-3.5" />
            <span>等角</span>
          </button>
          <button
            type="button"
            onClick={() => frameCamera('front')}
            className="flex items-center gap-1 px-2 py-1 rounded-md text-xs font-medium bg-white/95 text-slate-700 border border-slate-200 hover:bg-slate-50 shadow-xs transition-colors whitespace-nowrap shrink-0"
          >
            <span>正面</span>
          </button>
          <button
            type="button"
            onClick={() => frameCamera('top')}
            className="flex items-center gap-1 px-2 py-1 rounded-md text-xs font-medium bg-white/95 text-slate-700 border border-slate-200 hover:bg-slate-50 shadow-xs transition-colors whitespace-nowrap shrink-0"
          >
            <Layers className="w-3.5 h-3.5" />
            <span>俯視</span>
          </button>
          <button
            type="button"
            onClick={() => setShowWireframe((v) => !v)}
            className={`flex items-center gap-1 px-2 py-1 rounded-md text-xs font-medium border shadow-xs transition-colors whitespace-nowrap shrink-0 ${
              showWireframe
                ? 'bg-blue-600 text-white border-blue-600'
                : 'bg-white/95 text-slate-700 border-slate-200 hover:bg-slate-50'
            }`}
          >
            <Eye className="w-3.5 h-3.5" />
            <span>線框</span>
          </button>
          <button
            type="button"
            onClick={() => frameCamera('iso')}
            aria-label="重設 3D 元件預覽視角"
            className="flex items-center gap-1 px-2 py-1 rounded-md text-xs font-medium bg-white/95 text-slate-700 border border-slate-200 hover:bg-slate-50 shadow-xs transition-colors whitespace-nowrap shrink-0"
          >
            <RotateCcw className="w-3.5 h-3.5" />
            <span>重設</span>
          </button>
          <button
            type="button"
            onClick={() => void handleExportSkp()}
            data-testid="component-export-skp-btn"
            aria-label="匯出單體 SketchUp (.skp)"
            className="flex items-center gap-1 px-2.5 py-1 rounded-md text-xs font-semibold bg-amber-600 text-white hover:bg-amber-700 shadow-xs transition-colors whitespace-nowrap shrink-0"
          >
            <Download className="w-3.5 h-3.5" />
            <span>匯出 .skp</span>
          </button>
        </div>
      </div>

      {/* Bottom Hint */}
      <div className="pointer-events-none absolute bottom-2.5 left-2.5 sm:bottom-3 sm:left-3 z-10 max-w-[calc(100%-20px)] bg-white/90 border border-slate-200 rounded-md px-2.5 py-1 text-[11px] text-slate-600">
        左鍵/單指拖曳旋轉 · 滾輪/雙指縮放 ·{' '}
        <span className="font-semibold text-slate-900">點擊 3D 幾何組件即可同步選取編輯</span>
      </div>
    </div>
  );
};
