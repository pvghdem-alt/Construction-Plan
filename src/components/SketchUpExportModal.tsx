import React, { useEffect, useState } from 'react';
import { Box, Check, Download, Info, X } from 'lucide-react';
import type {
  FloorplanProject,
  SolvedElementPlacement,
  SolvedFloorplan,
} from '../types/floorplan';
import type { ColladaUnit } from '../utils/colladaExporter';
import {
  exportFloorplanForSketchUp,
  triggerBrowserFileDownload,
  type SketchUpExportFormat,
} from '../utils/sketchupExporter';

interface SketchUpExportModalProps {
  isOpen: boolean;
  onClose: () => void;
  project: FloorplanProject;
  solved: SolvedFloorplan;
  placements: SolvedElementPlacement[];
  onExportSuccess?: (message: string) => void;
}

const FORMAT_OPTIONS: Array<{
  id: SketchUpExportFormat;
  title: string;
  extLabel: string;
  badge?: string;
  description: string;
}> = [
  {
    id: 'skp',
    title: 'SketchUp 原生專案檔',
    extLabel: '.skp',
    badge: 'SketchUp 網頁版 / 桌面版通用',
    description:
      '直接輸出新版 VFF 格式 .skp 檔，在 SketchUp 免費網頁版點選「開啟 → 我的裝置」即可 1:1 開啟，保留群組、標籤圖層與材質色塊。',
  },
  {
    id: 'dae',
    title: 'COLLADA 3D 模型',
    extLabel: '.dae',
    description: '適用於 SketchUp Pro / Go 或 Blender，需透過「檔案 → 匯入」載入（網頁免費版不支援直接匯入 .dae）。',
  },
  {
    id: 'glb',
    title: 'glTF Binary',
    extLabel: '.glb',
    description: '適用於 SketchUp 2024+ 桌面版、Blender 與通用網頁 3D 檢視器。',
  },
  {
    id: 'obj',
    title: 'Wavefront OBJ + MTL',
    extLabel: '.obj',
    description: '通用 3D 軟體交換格式，同時輸出 .obj 幾何檔與 .mtl 色彩材質檔。',
  },
  {
    id: 'stl',
    title: 'STL 網格模型',
    extLabel: '.stl',
    description: '通用 CAD 量體與 3D 列印網格格式（不含色彩與群組）。',
  },
];

export const SketchUpExportModal: React.FC<SketchUpExportModalProps> = ({
  isOpen,
  onClose,
  project,
  solved,
  placements,
  onExportSuccess,
}) => {
  const [format, setFormat] = useState<SketchUpExportFormat>('skp');
  const [unit, setUnit] = useState<ColladaUnit>('meter');
  const [includeElements, setIncludeElements] = useState(true);
  const [includeCeiling, setIncludeCeiling] = useState(false);
  const [isExporting, setIsExporting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  useEffect(() => {
    if (!isOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [isOpen, onClose]);

  if (!isOpen) return null;

  const wallCount =
    solved.solvedEdges.filter((e) => e.hasWall).length +
    solved.solvedInteriorWalls.filter((w) => w.hasWall).length;

  const handleDownload = async () => {
    if (isExporting) return;
    setIsExporting(true);
    setErrorMsg(null);
    try {
      const result = await exportFloorplanForSketchUp(project, solved, placements, {
        format,
        unit,
        includeCeiling,
        includeElements,
      });
      triggerBrowserFileDownload(result.content, result.filename, result.mimeType);
      if (result.secondaryFilename && result.secondaryContent) {
        setTimeout(() => {
          triggerBrowserFileDownload(
            result.secondaryContent!,
            result.secondaryFilename!,
            'text/plain;charset=utf-8'
          );
        }, 120);
      }
      onExportSuccess?.(
        format === 'skp'
          ? `已匯出 ${result.filename}，請於 SketchUp 點選「開啟 → 我的裝置」載入`
          : `已匯出 ${result.filename}，可於 SketchUp 中匯入開啟`
      );
      onClose();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : '匯出 3D 模型時發生錯誤');
    } finally {
      setIsExporting(false);
    }
  };

  const selectedFormatMeta = FORMAT_OPTIONS.find((f) => f.id === format) ?? FORMAT_OPTIONS[0];

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/45 backdrop-blur-[1px] p-4"
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="sketchup-export-title"
        data-testid="sketchup-export-modal"
        className="w-full max-w-lg rounded-xl bg-white border border-slate-200 shadow-2xl overflow-hidden flex flex-col max-h-[92vh]"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-8 h-8 rounded-lg bg-amber-50 border border-amber-200 flex items-center justify-center shrink-0">
              <Box className="w-4 h-4 text-amber-700" />
            </div>
            <div className="min-w-0">
              <h2 id="sketchup-export-title" className="text-sm font-bold text-slate-900">
                匯出 3D 模型（支援 SketchUp 開啟）
              </h2>
              <p className="text-xs text-slate-500 truncate">
                {project.projectName} · 牆段 {wallCount} 段 · 門窗家具 {placements.length} 件
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="關閉匯出視窗"
            className="p-1.5 rounded-md text-slate-400 hover:text-slate-700 hover:bg-slate-100 transition-colors"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-5 space-y-4 overflow-y-auto text-xs">
          {/* Format Cards */}
          <div className="space-y-2">
            <div className="font-semibold text-slate-800">選擇輸出檔案格式</div>
            <div className="grid grid-cols-1 gap-2">
              {FORMAT_OPTIONS.map((opt) => {
                const active = format === opt.id;
                return (
                  <button
                    key={opt.id}
                    type="button"
                    data-testid={`sketchup-format-${opt.id}`}
                    aria-pressed={active}
                    onClick={() => setFormat(opt.id)}
                    className={`w-full text-left p-3 rounded-lg border transition-colors flex items-start justify-between gap-3 ${
                      active
                        ? 'bg-amber-50/70 border-amber-500 ring-1 ring-amber-500/30'
                        : 'bg-white border-slate-200 hover:border-slate-300 hover:bg-slate-50'
                    }`}
                  >
                    <div className="space-y-1 min-w-0">
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className="font-bold text-slate-900">{opt.title}</span>
                        <span className="font-mono text-[11px] font-semibold text-slate-700 bg-slate-100 px-1.5 py-0.5 rounded">
                          {opt.extLabel}
                        </span>
                        {opt.badge && (
                          <span className="text-[11px] font-semibold text-amber-800 bg-amber-100 px-1.5 py-0.5 rounded">
                            {opt.badge}
                          </span>
                        )}
                      </div>
                      <p className="text-[11px] text-slate-600 leading-relaxed">
                        {opt.description}
                      </p>
                    </div>
                    <div
                      className={`w-4 h-4 rounded-full border flex items-center justify-center shrink-0 mt-0.5 ${
                        active
                          ? 'bg-amber-600 border-amber-600 text-white'
                          : 'border-slate-300 bg-white'
                      }`}
                    >
                      {active && <Check className="w-2.5 h-2.5" />}
                    </div>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Scale & Content Options */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1">
            {format !== 'skp' && format !== 'glb' && (
              <div className="space-y-1.5">
                <div className="font-semibold text-slate-800">模型座標單位</div>
                <div className="grid grid-cols-2 gap-1.5">
                  <button
                    type="button"
                    onClick={() => setUnit('meter')}
                    aria-pressed={unit === 'meter'}
                    className={`py-1.5 px-2.5 rounded-md border text-xs font-medium transition-colors ${
                      unit === 'meter'
                        ? 'bg-slate-900 text-white border-slate-900'
                        : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
                    }`}
                  >
                    公尺 (m)
                  </button>
                  <button
                    type="button"
                    onClick={() => setUnit('centimeter')}
                    aria-pressed={unit === 'centimeter'}
                    className={`py-1.5 px-2.5 rounded-md border text-xs font-medium transition-colors ${
                      unit === 'centimeter'
                        ? 'bg-slate-900 text-white border-slate-900'
                        : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
                    }`}
                  >
                    公分 (cm)
                  </button>
                </div>
              </div>
            )}

            <div className={`space-y-2 ${format === 'skp' || format === 'glb' ? 'sm:col-span-2' : ''}`}>
              <div className="font-semibold text-slate-800">匯出圖層內容</div>
              <label className="flex items-center gap-2 cursor-pointer select-none text-slate-700">
                <input
                  type="checkbox"
                  checked={includeElements}
                  onChange={(e) => setIncludeElements(e.target.checked)}
                  className="rounded border-slate-300 text-slate-900 focus:ring-slate-500"
                />
                <span>包含門窗、櫃體、家具與燈具</span>
              </label>
              <label className="flex items-center gap-2 cursor-pointer select-none text-slate-700">
                <input
                  type="checkbox"
                  checked={includeCeiling}
                  onChange={(e) => setIncludeCeiling(e.target.checked)}
                  className="rounded border-slate-300 text-slate-900 focus:ring-slate-500"
                />
                <span>包含天花板頂板（不勾選方便俯視編輯）</span>
              </label>
            </div>
          </div>

          {/* SketchUp Import Guide */}
          <div className="p-3 rounded-lg bg-slate-50 border border-slate-200 flex items-start gap-2.5 text-[11px] text-slate-600 leading-relaxed">
            <Info className="w-4 h-4 text-blue-600 shrink-0 mt-0.5" />
            <div className="space-y-1">
              <div className="font-semibold text-slate-800">
                {format === 'skp' ? 'SketchUp 網頁版／桌面版開啟方式' : 'SketchUp 匯入方式'}
              </div>
              {format === 'skp' ? (
                <p>
                  開啟 SketchUp 網頁版或桌面版後，直接點選左側選單{' '}
                  <span className="font-semibold text-slate-900">開啟 → 我的裝置</span>
                  （無需使用「匯入」），選擇剛下載的{' '}
                  <span className="font-mono font-semibold text-slate-900">.skp</span>{' '}
                  檔案即可 1:1 比例開啟與推拉編輯！
                </p>
              ) : (
                <p>
                  開啟 SketchUp 後請點選選單{' '}
                  <span className="font-semibold text-slate-900">匯入 → 我的裝置 (Import)</span>
                  ，選擇剛下載的{' '}
                  <span className="font-mono font-semibold text-slate-900">
                    {selectedFormatMeta.extLabel}
                  </span>{' '}
                  檔案（註：SketchUp 免費網頁版僅能「開啟」`.skp`，匯入 `.dae`/`.stl` 需 Go/Pro 或桌面版）。
                </p>
              )}
            </div>
          </div>

          {errorMsg && (
            <div className="p-2.5 rounded-lg bg-rose-50 border border-rose-200 text-rose-700 text-xs">
              {errorMsg}
            </div>
          )}
        </div>

        <div className="px-5 py-3.5 border-t border-slate-200 bg-slate-50 flex items-center justify-end gap-2">
          <button
            type="button"
            onClick={onClose}
            className="px-3.5 py-2 rounded-lg text-xs font-medium text-slate-700 bg-white border border-slate-200 hover:bg-slate-100 transition-colors"
          >
            取消
          </button>
          <button
            type="button"
            data-testid="sketchup-download-btn"
            disabled={isExporting}
            onClick={handleDownload}
            className="flex items-center gap-1.5 px-4 py-2 rounded-lg text-xs font-semibold bg-amber-600 text-white hover:bg-amber-700 disabled:opacity-50 transition-colors shadow-xs"
          >
            <Download className="w-3.5 h-3.5" />
            <span>
              {isExporting
                ? '正在產生 3D 模型...'
                : `下載 ${selectedFormatMeta.extLabel} 檔案`}
            </span>
          </button>
        </div>
      </div>
    </div>
  );
};
