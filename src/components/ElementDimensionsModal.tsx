import React, { useEffect, useState } from 'react';
import { X, Trash2, Check, Palette, Lightbulb } from 'lucide-react';
import type {
  DoorSwing,
  ElementKind,
  FloorplanElement,
  UnitType,
  WindowStyle,
} from '../types/floorplan';
import {
  buildDoorSwing,
  ELEMENT_COLOR_PRESETS,
  formatDimension,
  parseDoorSwing,
  sanitizeHexColor,
} from '../utils/floorplanGeometry';
import { isLightingElementKind } from '../utils/firstPersonNavigation';
import {
  ALL_WINDOW_STYLES,
  clampFixedTopHeightCm,
  computeWindowSplitHeightsCm,
  getFixedTopHeightBoundsCm,
  sanitizeWindowSpec,
  WINDOW_STYLE_META,
} from '../utils/windowSpec';

interface ElementDimensionsModalProps {
  element: FloorplanElement | null;
  unit: UnitType;
  onClose: () => void;
  onSave: (elementId: string, patch: Partial<FloorplanElement>) => void;
  onDelete: (elementId: string) => void;
}

const KIND_LABELS: Record<ElementKind, string> = {
  door: '門扇',
  window: '窗戶',
  cabinet: '櫃體',
  wall_cabinet: '吊櫃',
  kitchen_counter: '廚房一字櫥櫃',
  table: '桌子',
  round_table: '圓桌',
  chair: '椅子',
  sofa: '沙發',
  bedside_table: '床邊桌',
  bed: '病床',
  bed_curtain: '病床隔簾(L型)',
  toilet: '馬桶',
  accessible_toilet: '無障礙馬桶',
  urinal: '小便斗',
  shower: '蓮蓬頭',
  sink: '洗手台',
  accessible_sink: '無障礙洗手台(有扶手)',
  bathroom_mirror: '衛浴鏡子',
  grab_bar_vertical: '衛浴扶手(垂直)',
  grab_bar_l: '衛浴扶手(L型)',
  grab_bar_horizontal: '衛浴扶手(水平)',
  panel_light: '平板燈',
  track_light: '軌道燈',
  recessed_light: '崁燈',
  wall_sconce: '壁燈',
  custom_component: 'AI 自訂元件',
};

export const ElementDimensionsModal: React.FC<ElementDimensionsModalProps> = ({
  element,
  unit,
  onClose,
  onSave,
  onDelete,
}) => {
  const [name, setName] = useState('');
  const [widthCm, setWidthCm] = useState('100');
  const [depthCm, setDepthCm] = useState('50');
  const [heightCm, setHeightCm] = useState('100');
  const [elevationCm, setElevationCm] = useState('0');
  const [offsetCm, setOffsetCm] = useState('0');
  const [xCm, setXCm] = useState('0');
  const [yCm, setYCm] = useState('0');
  const [rotationDeg, setRotationDeg] = useState('0');
  const [swingDirection, setSwingDirection] = useState<DoorSwing>('inward-right');
  const [windowStyle, setWindowStyle] = useState<WindowStyle>('sliding');
  const [fixedTopHeightCm, setFixedTopHeightCm] = useState('40');
  const [color, setColor] = useState('');
  const [lightOn, setLightOn] = useState(true);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  useEffect(() => {
    if (!element) return;
    setName(element.name);
    setWidthCm(String(element.widthCm));
    setDepthCm(String(element.depthCm));
    setHeightCm(String(element.heightCm));
    setElevationCm(String(element.elevationCm ?? 0));
    setOffsetCm(String(element.offsetCm ?? 0));
    setXCm(String(Math.round(element.xCm ?? 0)));
    setYCm(String(Math.round(element.yCm ?? 0)));
    setRotationDeg(String(Math.round(element.rotationDeg ?? 0)));
    setSwingDirection(element.swingDirection || 'inward-right');
    const resolvedWin = sanitizeWindowSpec(element.windowSpec, element.heightCm);
    setWindowStyle(resolvedWin.style);
    setFixedTopHeightCm(
      String(
        resolvedWin.fixedTopHeightCm ??
          getFixedTopHeightBoundsCm(element.heightCm).defaultCm
      )
    );
    setColor(sanitizeHexColor(element.color) ?? '');
    setLightOn(element.lightOn !== false);
    setErrorMsg(null);
  }, [element]);

  useEffect(() => {
    if (!element) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [element, onClose]);

  if (!element) return null;

  const isOpening = element.kind === 'door' || element.kind === 'window';
  const isFree = !isOpening && element.placement === 'free';

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const w = Number(widthCm);
    const d = Number(depthCm);
    const h = Number(heightCm);
    const elev = Number(elevationCm);

    if (!Number.isFinite(w) || w < 5) {
      setErrorMsg('寬度須為大於或等於 5 cm 的有效數值。');
      return;
    }
    if (!Number.isFinite(d) || d < 2) {
      setErrorMsg('深度／厚度須為大於或等於 2 cm 的有效數值。');
      return;
    }
    if (!Number.isFinite(h) || h < 5) {
      setErrorMsg('高度須為大於或等於 5 cm 的有效數值。');
      return;
    }
    if (!Number.isFinite(elev) || elev < 0) {
      setErrorMsg('離地高度不可為負數。');
      return;
    }

    const trimmedName = name.trim() || element.name;
    const patch: Partial<FloorplanElement> = {
      name: trimmedName,
      widthCm: Math.round(w * 10) / 10,
      depthCm: Math.round(d * 10) / 10,
      heightCm: Math.round(h * 10) / 10,
      elevationCm: Math.round(elev * 10) / 10,
      color: sanitizeHexColor(color),
      ...(isLightingElementKind(element.kind) ? { lightOn } : {}),
    };

    if (isFree) {
      const nx = Number(xCm);
      const ny = Number(yCm);
      const nrot = Number(rotationDeg);
      if (Number.isFinite(nx)) patch.xCm = nx;
      if (Number.isFinite(ny)) patch.yCm = ny;
      if (Number.isFinite(nrot)) patch.rotationDeg = ((nrot % 360) + 360) % 360;
    } else {
      const noff = Number(offsetCm);
      if (!Number.isFinite(noff) || noff < 0) {
        setErrorMsg('沿牆起點偏移距離不可為負數。');
        return;
      }
      patch.offsetCm = Math.round(noff * 10) / 10;
      if (element.kind === 'door') {
        patch.swingDirection = swingDirection;
      } else if (element.kind === 'window') {
        const parsedTopH = Number(fixedTopHeightCm);
        patch.windowSpec = sanitizeWindowSpec(
          {
            style: windowStyle,
            ...(windowStyle === 'split_fixed_top_sliding'
              ? {
                  fixedTopHeightCm: Number.isFinite(parsedTopH) ? parsedTopH : undefined,
                }
              : {}),
          },
          h
        );
      } else if (!isOpening) {
        const nrot = Number(rotationDeg);
        if (Number.isFinite(nrot)) patch.rotationDeg = ((nrot % 360) + 360) % 360;
      }
    }

    onSave(element.id, patch);
    onClose();
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/45 p-3 sm:p-4"
      role="presentation"
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="element-dimensions-title"
        className="w-full max-w-md max-h-[92dvh] flex flex-col bg-white rounded-xl border border-slate-200 shadow-xl overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="px-4 sm:px-5 py-3.5 border-b border-slate-200 flex items-center justify-between shrink-0">
          <div className="flex items-center gap-2 min-w-0">
            <h2
              id="element-dimensions-title"
              className="text-sm font-bold text-slate-900 truncate"
            >
              調整物品尺寸
            </h2>
            <span className="text-xs font-medium text-slate-500">
              · {KIND_LABELS[element.kind]}
            </span>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="關閉調整視窗"
            className="p-1.5 rounded-md text-slate-400 hover:text-slate-700 hover:bg-slate-100 transition-colors"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="flex flex-col flex-1 min-h-0">
          <div className="flex-1 min-h-0 overflow-y-auto p-4 sm:p-5 space-y-4">
          <div>
            <label
              htmlFor="modal-el-name"
              className="block text-xs font-medium text-slate-700 mb-1"
            >
              物品名稱
            </label>
            <input
              id="modal-el-name"
              type="text"
              value={name}
              onChange={(e) => setName(e.target.value)}
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500"
            />
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label
                htmlFor="modal-el-width"
                className="block text-xs font-medium text-slate-700 mb-1"
              >
                寬度 (cm)
              </label>
              <input
                id="modal-el-width"
                type="number"
                min={5}
                step="0.5"
                value={widthCm}
                onChange={(e) => setWidthCm(e.target.value)}
                autoFocus
                className="w-full px-3 py-2 text-sm font-mono tabular-nums border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500"
              />
              {unit !== 'cm' && Number.isFinite(Number(widthCm)) && (
                <p className="text-[11px] text-slate-400 mt-0.5 font-mono">
                  ≈ {formatDimension(Number(widthCm), unit)}
                </p>
              )}
            </div>

            <div>
              <label
                htmlFor="modal-el-depth"
                className="block text-xs font-medium text-slate-700 mb-1"
              >
                {isOpening ? '牆厚／門框深 (cm)' : '深度／長度 (cm)'}
              </label>
              <input
                id="modal-el-depth"
                type="number"
                min={2}
                step="0.5"
                value={depthCm}
                onChange={(e) => setDepthCm(e.target.value)}
                className="w-full px-3 py-2 text-sm font-mono tabular-nums border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500"
              />
              {unit !== 'cm' && Number.isFinite(Number(depthCm)) && (
                <p className="text-[11px] text-slate-400 mt-0.5 font-mono">
                  ≈ {formatDimension(Number(depthCm), unit)}
                </p>
              )}
            </div>

            <div>
              <label
                htmlFor="modal-el-height"
                className="block text-xs font-medium text-slate-700 mb-1"
              >
                3D 高度 (cm)
              </label>
              <input
                id="modal-el-height"
                type="number"
                min={5}
                step="1"
                value={heightCm}
                onChange={(e) => setHeightCm(e.target.value)}
                className="w-full px-3 py-2 text-sm font-mono tabular-nums border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500"
              />
            </div>

            <div>
              <label
                htmlFor="modal-el-elevation"
                className="block text-xs font-medium text-slate-700 mb-1"
              >
                {element.kind === 'window' ? '窗台離地高度 (cm)' : '離地高度 (cm)'}
              </label>
              <input
                id="modal-el-elevation"
                type="number"
                min={0}
                step="1"
                value={elevationCm}
                onChange={(e) => setElevationCm(e.target.value)}
                className="w-full px-3 py-2 text-sm font-mono tabular-nums border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500"
              />
            </div>
          </div>

          {isFree ? (
            <div className="grid grid-cols-3 gap-3 pt-1 border-t border-slate-100">
              <div>
                <label
                  htmlFor="modal-el-x"
                  className="block text-xs font-medium text-slate-600 mb-1"
                >
                  X 座標 (cm)
                </label>
                <input
                  id="modal-el-x"
                  type="number"
                  step="1"
                  value={xCm}
                  onChange={(e) => setXCm(e.target.value)}
                  className="w-full px-2.5 py-1.5 text-sm font-mono tabular-nums border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500"
                />
              </div>
              <div>
                <label
                  htmlFor="modal-el-y"
                  className="block text-xs font-medium text-slate-600 mb-1"
                >
                  Y 座標 (cm)
                </label>
                <input
                  id="modal-el-y"
                  type="number"
                  step="1"
                  value={yCm}
                  onChange={(e) => setYCm(e.target.value)}
                  className="w-full px-2.5 py-1.5 text-sm font-mono tabular-nums border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500"
                />
              </div>
              <div>
                <label
                  htmlFor="modal-el-rot"
                  className="block text-xs font-medium text-slate-600 mb-1"
                >
                  旋轉角度 (°)
                </label>
                <input
                  id="modal-el-rot"
                  type="number"
                  step="15"
                  value={rotationDeg}
                  onChange={(e) => setRotationDeg(e.target.value)}
                  className="w-full px-2.5 py-1.5 text-sm font-mono tabular-nums border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500"
                />
              </div>
            </div>
          ) : (
            <div className="grid grid-cols-2 gap-3 pt-1 border-t border-slate-100">
              <div>
                <label
                  htmlFor="modal-el-offset"
                  className="block text-xs font-medium text-slate-600 mb-1"
                >
                  沿牆起點偏移 (cm)
                </label>
                <input
                  id="modal-el-offset"
                  type="number"
                  min={0}
                  step="1"
                  value={offsetCm}
                  onChange={(e) => setOffsetCm(e.target.value)}
                  className="w-full px-2.5 py-1.5 text-sm font-mono tabular-nums border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500"
                />
              </div>
              {element.kind === 'door' &&
                (() => {
                  const parsed = parseDoorSwing(swingDirection);
                  return (
                    <div className="col-span-2 space-y-2">
                      <span className="block text-xs font-medium text-slate-600">
                        門型與開門方向
                      </span>
                      <div className="grid grid-cols-1 sm:grid-cols-3 gap-1.5">
                        <div className="flex items-center gap-0.5 bg-slate-100 p-0.5 rounded-lg">
                          <button
                            type="button"
                            onClick={() =>
                              setSwingDirection(buildDoorSwing('swing', parsed.side, parsed.dir))
                            }
                            className={`flex-1 py-1 text-xs rounded-md transition-colors ${
                              parsed.mode === 'swing'
                                ? 'bg-white text-slate-900 font-semibold shadow-xs'
                                : 'text-slate-600'
                            }`}
                          >
                            推開門
                          </button>
                          <button
                            type="button"
                            onClick={() =>
                              setSwingDirection(buildDoorSwing('sliding', parsed.side, parsed.dir))
                            }
                            className={`flex-1 py-1 text-xs rounded-md transition-colors ${
                              parsed.mode === 'sliding'
                                ? 'bg-indigo-600 text-white font-semibold shadow-xs'
                                : 'text-slate-600'
                            }`}
                          >
                            橫拉門
                          </button>
                          <button
                            type="button"
                            onClick={() =>
                              setSwingDirection(buildDoorSwing('double', parsed.side, parsed.dir))
                            }
                            className={`flex-1 py-1 text-xs rounded-md transition-colors ${
                              parsed.mode === 'double'
                                ? 'bg-blue-600 text-white font-semibold shadow-xs'
                                : 'text-slate-600'
                            }`}
                          >
                            雙開門
                          </button>
                        </div>
                        <div className="flex items-center gap-0.5 bg-slate-100 p-0.5 rounded-lg">
                          <button
                            type="button"
                            onClick={() =>
                              setSwingDirection(buildDoorSwing(parsed.mode, 'inward', parsed.dir))
                            }
                            className={`flex-1 py-1 text-xs rounded-md transition-colors ${
                              parsed.side === 'inward'
                                ? 'bg-white text-slate-900 font-semibold shadow-xs'
                                : 'text-slate-600'
                            }`}
                          >
                            {parsed.mode === 'sliding'
                              ? '內橫拉'
                              : parsed.mode === 'double'
                                ? '內雙開'
                                : '內開'}
                          </button>
                          <button
                            type="button"
                            onClick={() =>
                              setSwingDirection(buildDoorSwing(parsed.mode, 'outward', parsed.dir))
                            }
                            className={`flex-1 py-1 text-xs rounded-md transition-colors ${
                              parsed.side === 'outward'
                                ? 'bg-white text-slate-900 font-semibold shadow-xs'
                                : 'text-slate-600'
                            }`}
                          >
                            {parsed.mode === 'sliding'
                              ? '外橫拉'
                              : parsed.mode === 'double'
                                ? '外雙開'
                                : '外開'}
                          </button>
                        </div>
                        {parsed.mode === 'double' ? (
                          <div className="flex items-center justify-center bg-slate-50 border border-slate-200 rounded-lg text-xs text-slate-500 py-1">
                            雙扇對開
                          </div>
                        ) : (
                          <div className="flex items-center gap-0.5 bg-slate-100 p-0.5 rounded-lg">
                            <button
                              type="button"
                              onClick={() =>
                                setSwingDirection(buildDoorSwing(parsed.mode, parsed.side, 'left'))
                              }
                              className={`flex-1 py-1 text-xs rounded-md transition-colors ${
                                parsed.dir === 'left'
                                  ? 'bg-white text-slate-900 font-semibold shadow-xs'
                                  : 'text-slate-600'
                              }`}
                            >
                              {parsed.mode === 'sliding' ? '往左拉' : '左開'}
                            </button>
                            <button
                              type="button"
                              onClick={() =>
                                setSwingDirection(buildDoorSwing(parsed.mode, parsed.side, 'right'))
                              }
                              className={`flex-1 py-1 text-xs rounded-md transition-colors ${
                                parsed.dir === 'right'
                                  ? 'bg-white text-slate-900 font-semibold shadow-xs'
                                  : 'text-slate-600'
                              }`}
                            >
                              {parsed.mode === 'sliding' ? '往右拉' : '右開'}
                            </button>
                          </div>
                        )}
                      </div>
                    </div>
                  );
                })()}
              {element.kind === 'window' &&
                (() => {
                  const totalWinH = Math.max(
                    30,
                    Number.isFinite(Number(heightCm)) ? Number(heightCm) : element.heightCm
                  );
                  const bounds = getFixedTopHeightBoundsCm(totalWinH);
                  const requestedTopH = Number(fixedTopHeightCm);
                  const { topFixedCm, bottomSlidingCm } = computeWindowSplitHeightsCm(
                    totalWinH,
                    Number.isFinite(requestedTopH) ? requestedTopH : bounds.defaultCm
                  );
                  const topRatio = Math.max(0.15, Math.min(0.82, topFixedCm / totalWinH));
                  const svgSplitY = 6 + 68 * topRatio;

                  return (
                    <div className="col-span-2 space-y-2.5 pt-1">
                      <div className="flex items-center justify-between gap-2">
                        <span className="block text-xs font-medium text-slate-700">
                          窗戶開啟形式
                        </span>
                        <span className="text-[11px] font-medium text-sky-700 bg-sky-50 border border-sky-200 rounded px-1.5 py-0.5">
                          {WINDOW_STYLE_META[windowStyle].interactable
                            ? '3D 可點擊開關'
                            : '3D 固定不開啟'}
                        </span>
                      </div>

                      <div
                        className="grid grid-cols-2 gap-1.5"
                        role="radiogroup"
                        aria-label="窗戶開啟形式"
                      >
                        {ALL_WINDOW_STYLES.map((styleKey) => {
                          const meta = WINDOW_STYLE_META[styleKey];
                          const active = windowStyle === styleKey;
                          return (
                            <button
                              key={styleKey}
                              type="button"
                              role="radio"
                              aria-checked={active}
                              data-window-style-option={styleKey}
                              onClick={() => {
                                setWindowStyle(styleKey);
                                if (styleKey === 'split_fixed_top_sliding') {
                                  const clamped = clampFixedTopHeightCm(
                                    Number(fixedTopHeightCm),
                                    totalWinH
                                  );
                                  setFixedTopHeightCm(String(clamped));
                                }
                              }}
                              className={`text-left px-2.5 py-2 rounded-lg border transition-colors ${
                                active
                                  ? 'bg-sky-600 text-white border-sky-600 shadow-xs'
                                  : 'bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100'
                              }`}
                            >
                              <div className="text-xs font-semibold leading-tight">
                                {meta.label}
                              </div>
                              <div
                                className={`text-[10px] mt-0.5 leading-snug ${
                                  active ? 'text-sky-100' : 'text-slate-500'
                                }`}
                              >
                                {meta.description}
                              </div>
                            </button>
                          );
                        })}
                      </div>

                      <div className="flex items-center gap-3 rounded-lg border border-slate-200 bg-slate-50 p-2.5">
                        <svg
                          width="92"
                          height="80"
                          viewBox="0 0 92 80"
                          className="shrink-0 rounded border border-slate-200 bg-white"
                          aria-hidden="true"
                        >
                          <rect
                            x="6"
                            y="6"
                            width="80"
                            height="68"
                            fill="#e0f2fe"
                            stroke="#0284c7"
                            strokeWidth="2.5"
                          />
                          {windowStyle === 'fixed' && (
                            <line
                              x1="16"
                              y1="62"
                              x2="30"
                              y2="48"
                              stroke="#38bdf8"
                              strokeWidth="1.5"
                            />
                          )}
                          {windowStyle === 'sliding' && (
                            <>
                              <line
                                x1="46"
                                y1="7"
                                x2="46"
                                y2="73"
                                stroke="#0369a1"
                                strokeWidth="1.8"
                              />
                              <path
                                d="M35 40 H20 M24 36 L19 40 L24 44"
                                fill="none"
                                stroke="#0284c7"
                                strokeWidth="1.8"
                                strokeLinecap="round"
                                strokeLinejoin="round"
                              />
                              <path
                                d="M57 40 H72 M68 36 L73 40 L68 44"
                                fill="none"
                                stroke="#0284c7"
                                strokeWidth="1.8"
                                strokeLinecap="round"
                                strokeLinejoin="round"
                              />
                            </>
                          )}
                          {windowStyle === 'awning' && (
                            <>
                              <polyline
                                points="8,8 46,72 84,8"
                                fill="none"
                                stroke="#0284c7"
                                strokeWidth="1.6"
                                strokeDasharray="4 3"
                              />
                              <line
                                x1="38"
                                y1="69"
                                x2="54"
                                y2="69"
                                stroke="#0369a1"
                                strokeWidth="2.4"
                                strokeLinecap="round"
                              />
                            </>
                          )}
                          {windowStyle === 'split_fixed_top_sliding' && (
                            <>
                              <line
                                x1="6"
                                y1={svgSplitY}
                                x2="86"
                                y2={svgSplitY}
                                stroke="#0369a1"
                                strokeWidth="2.4"
                              />
                              <text
                                x="46"
                                y={Math.max(15, (6 + svgSplitY) * 0.5 + 3)}
                                textAnchor="middle"
                                fontSize="8"
                                fontWeight="700"
                                fill="#0369a1"
                              >
                                固定 {topFixedCm}
                              </text>
                              <line
                                x1="46"
                                y1={svgSplitY}
                                x2="46"
                                y2="73"
                                stroke="#0369a1"
                                strokeWidth="1.6"
                              />
                              <path
                                d={`M34 ${(svgSplitY + 74) * 0.5} H20 M24 ${(svgSplitY + 74) * 0.5 - 3} L19 ${(svgSplitY + 74) * 0.5} L24 ${(svgSplitY + 74) * 0.5 + 3}`}
                                fill="none"
                                stroke="#0284c7"
                                strokeWidth="1.5"
                                strokeLinecap="round"
                                strokeLinejoin="round"
                              />
                              <path
                                d={`M58 ${(svgSplitY + 74) * 0.5} H72 M68 ${(svgSplitY + 74) * 0.5 - 3} L73 ${(svgSplitY + 74) * 0.5} L68 ${(svgSplitY + 74) * 0.5 + 3}`}
                                fill="none"
                                stroke="#0284c7"
                                strokeWidth="1.5"
                                strokeLinecap="round"
                                strokeLinejoin="round"
                              />
                            </>
                          )}
                        </svg>

                        <div className="flex-1 min-w-0 space-y-1.5">
                          <div className="text-xs font-semibold text-slate-800">
                            {WINDOW_STYLE_META[windowStyle].label}
                          </div>
                          {windowStyle === 'split_fixed_top_sliding' ? (
                            <>
                              <label
                                htmlFor="modal-win-fixed-top-height"
                                className="block text-[11px] font-medium text-slate-600"
                              >
                                上層固定窗高度 (cm · {bounds.minCm}–{bounds.maxCm})
                              </label>
                              <div className="flex items-center gap-2">
                                <input
                                  type="range"
                                  min={bounds.minCm}
                                  max={bounds.maxCm}
                                  step={1}
                                  aria-label="上層固定窗高度滑桿"
                                  value={topFixedCm}
                                  onChange={(e) => setFixedTopHeightCm(e.target.value)}
                                  className="flex-1 accent-sky-600"
                                />
                                <input
                                  id="modal-win-fixed-top-height"
                                  type="number"
                                  min={bounds.minCm}
                                  max={bounds.maxCm}
                                  step={1}
                                  value={fixedTopHeightCm}
                                  onChange={(e) => setFixedTopHeightCm(e.target.value)}
                                  className="w-18 px-2 py-1 text-xs font-mono tabular-nums border border-slate-300 rounded-md bg-white focus:outline-none focus:ring-2 focus:ring-sky-500"
                                />
                              </div>
                              <div className="text-[11px] font-mono text-slate-600">
                                上層固定 {topFixedCm} cm ＋ 下層推拉 {bottomSlidingCm} cm
                              </div>
                            </>
                          ) : (
                            <p className="text-[11px] text-slate-500 leading-relaxed">
                              {WINDOW_STYLE_META[windowStyle].description}
                            </p>
                          )}
                        </div>
                      </div>
                    </div>
                  );
                })()}
              {!isOpening && (
                <div>
                  <label
                    htmlFor="modal-el-rot-wall"
                    className="block text-xs font-medium text-slate-600 mb-1"
                  >
                    旋轉角度 (°)
                  </label>
                  <input
                    id="modal-el-rot-wall"
                    type="number"
                    step="15"
                    value={rotationDeg}
                    onChange={(e) => setRotationDeg(e.target.value)}
                    className="w-full px-2.5 py-1.5 text-sm font-mono tabular-nums border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500"
                  />
                </div>
              )}
            </div>
          )}

          <div className="pt-2 border-t border-slate-100 space-y-1.5">
            <div className="flex items-center justify-between">
              <span className="flex items-center gap-1.5 text-xs font-medium text-slate-700">
                <Palette className="w-3.5 h-3.5 text-slate-500" />
                <span>物品色彩</span>
              </span>
              <button
                type="button"
                onClick={() => setColor('')}
                className={`px-2 py-0.5 text-[11px] rounded border transition-colors ${
                  !color
                    ? 'bg-slate-900 text-white border-slate-900'
                    : 'bg-slate-50 text-slate-600 border-slate-200 hover:bg-slate-100'
                }`}
              >
                預設材質
              </button>
            </div>
            <div className="flex items-center gap-2 flex-wrap">
              {ELEMENT_COLOR_PRESETS.map((preset) => {
                const active = sanitizeHexColor(color) === preset.hex;
                return (
                  <button
                    key={preset.hex}
                    type="button"
                    title={preset.label}
                    aria-label={`物品色彩：${preset.label}`}
                    onClick={() => setColor(preset.hex)}
                    className={`w-6 h-6 rounded-md border transition-transform ${
                      active
                        ? 'border-blue-600 ring-2 ring-blue-500/40 scale-110'
                        : 'border-slate-300 hover:scale-105'
                    }`}
                    style={{ backgroundColor: preset.hex }}
                  />
                );
              })}
              <label className="flex items-center gap-1 text-[11px] text-slate-600 cursor-pointer ml-auto">
                <span>自訂</span>
                <input
                  type="color"
                  aria-label="物品自訂色彩"
                  value={sanitizeHexColor(color) ?? '#d9b382'}
                  onChange={(e) => setColor(e.target.value)}
                  className="w-6 h-6 p-0 border border-slate-300 rounded cursor-pointer bg-transparent"
                />
              </label>
            </div>
          </div>

          {isLightingElementKind(element.kind) && (
            <div className="pt-2 border-t border-slate-100 flex items-center justify-between">
              <span className="flex items-center gap-1.5 text-xs font-medium text-slate-700">
                <Lightbulb className="w-3.5 h-3.5 text-amber-500" />
                <span>燈具電源開關</span>
              </span>
              <button
                type="button"
                aria-pressed={lightOn}
                onClick={() => setLightOn((v) => !v)}
                className={`px-3 py-1 rounded-md text-xs font-semibold border transition-colors ${
                  lightOn
                    ? 'bg-amber-500 text-white border-amber-500 hover:bg-amber-600'
                    : 'bg-slate-100 text-slate-600 border-slate-200 hover:bg-slate-200'
                }`}
              >
                {lightOn ? '開燈中' : '已關燈'}
              </button>
            </div>
          )}

            {errorMsg && (
              <p role="alert" className="text-xs text-red-700 bg-red-50 border border-red-200 rounded-lg px-3 py-2">
                {errorMsg}
              </p>
            )}
          </div>

          <div className="shrink-0 px-4 sm:px-5 py-3 border-t border-slate-200 bg-white flex flex-wrap items-center justify-between gap-2">
            <button
              type="button"
              onClick={() => {
                onDelete(element.id);
                onClose();
              }}
              className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium text-red-600 hover:bg-red-50 transition-colors"
            >
              <Trash2 className="w-3.5 h-3.5" />
              <span>刪除此物品</span>
            </button>

            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={onClose}
                className="px-3.5 py-1.5 rounded-lg text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 transition-colors"
              >
                取消
              </button>
              <button
                type="submit"
                className="flex items-center gap-1.5 px-4 py-1.5 rounded-lg text-xs font-semibold text-white bg-blue-600 hover:bg-blue-700 transition-colors"
              >
                <Check className="w-3.5 h-3.5" />
                <span>套用變更</span>
              </button>
            </div>
          </div>
        </form>
      </div>
    </div>
  );
};
