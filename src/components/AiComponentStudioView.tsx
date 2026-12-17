import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Check,
  CopyPlus,
  Database,
  FolderPlus,
  ImagePlus,
  Loader2,
  Pencil,
  Plus,
  Save,
  Scaling,
  Search,
  Sparkles,
  Trash2,
  Wand2,
  X,
} from 'lucide-react';
import type {
  CustomComponentMaterialFinish,
  CustomComponentPart,
  CustomComponentPartShape,
  CustomComponentSpec,
  CustomComponentTemplate,
  ElementCategoryId,
  FloorplanElement,
} from '../types/floorplan';
import {
  ALLOWED_COMPONENT_CATEGORIES,
  ALLOWED_COMPONENT_FINISHES,
  ALLOWED_COMPONENT_SHAPES,
  buildDefaultPart,
  buildStarterComponentPresets,
  COMPONENT_CATEGORY_LABELS,
  COMPONENT_FINISH_LABELS,
  COMPONENT_SHAPE_LABELS,
  computeSpecBoundingBoxCm,
  formatCustomComponentSummary,
  normalizeCustomComponentPartsOrigin,
  rescaleCustomComponentSpec,
  sanitizeCustomComponentPart,
  sanitizeCustomComponentSpec,
  sanitizeCustomComponentTemplate,
} from '../utils/customComponentDesigner';
import { ELEMENT_COLOR_PRESETS, sanitizeHexColor } from '../utils/floorplanGeometry';
import { CustomComponentPreview3D } from './CustomComponentPreview3D';

interface AiComponentStudioViewProps {
  customComponents: CustomComponentTemplate[];
  editingElement: FloorplanElement | null;
  readOnly?: boolean;
  onSaveTemplate: (template: CustomComponentTemplate, isNew: boolean) => Promise<void> | void;
  onDeleteTemplate: (templateId: string) => Promise<void> | void;
  onInsertTemplate: (template: CustomComponentTemplate) => void;
  onApplyToFloorplanElement?: (elementId: string, draft: CustomComponentTemplate) => void;
  onClearEditingElement?: () => void;
}

interface ComponentDraftState {
  editingTemplateId: string | null;
  name: string;
  category: ElementCategoryId;
  prompt: string;
  widthCm: number;
  depthCm: number;
  heightCm: number;
  elevationCm: number;
  defaultPlacement: 'wall' | 'free';
  color?: string;
  spec: CustomComponentSpec;
}

const PROMPT_SUGGESTIONS: ReadonlyArray<{ label: string; prompt: string }> = [
  {
    label: '護理工作推車',
    prompt: '一台醫院病房使用的不鏽鋼雙層護理推車，上方有推把與藍色抽屜盒，底部四顆滾輪，整體約 68x48x92cm',
  },
  {
    label: '實木格柵電視櫃',
    prompt: '一座 180x42x50cm 的現代胡桃木矮電視櫃，底部四支黑色金屬細腳，中央開放層架兩側門片',
  },
  {
    label: '中島吧台高腳椅',
    prompt: '一張現代吧台高腳椅，座高68cm，深灰色弧形坐墊與靠背，霧黑金屬細框腳架與踏桿',
  },
  {
    label: '醫療床邊置物櫃',
    prompt: '一座醫療病房床邊櫃 48x45x78cm，淺米白色防水烤漆櫃體，上方抽屜、下方單開門與頂部防滑邊框',
  },
  {
    label: '圓形餐桌吊燈',
    prompt: '一盞直徑46cm的暖金圓錐形餐桌吊燈，搭配吸頂底座、纖細吊桿與暖黃球體燈泡，離地高度185cm',
  },
];

function buildInitialDraft(
  editingElement: FloorplanElement | null,
  starterPresets: ReadonlyArray<CustomComponentTemplate>
): ComponentDraftState {
  if (editingElement && editingElement.customComponentSpec) {
    const cleanSpec = sanitizeCustomComponentSpec(
      editingElement.customComponentSpec,
      {
        widthCm: editingElement.widthCm,
        depthCm: editingElement.depthCm,
        heightCm: editingElement.heightCm,
      },
      editingElement.color
    );
    return {
      editingTemplateId: editingElement.customComponentId ?? null,
      name: editingElement.name,
      category: 'furniture',
      prompt: cleanSpec.summary || editingElement.name,
      widthCm: editingElement.widthCm,
      depthCm: editingElement.depthCm,
      heightCm: editingElement.heightCm,
      elevationCm: editingElement.elevationCm,
      defaultPlacement: editingElement.placement === 'wall' ? 'wall' : 'free',
      color: sanitizeHexColor(editingElement.color),
      spec: cleanSpec,
    };
  }

  const first = starterPresets[0];
  return {
    editingTemplateId: null,
    name: first.name,
    category: first.category,
    prompt: first.prompt,
    widthCm: first.widthCm,
    depthCm: first.depthCm,
    heightCm: first.heightCm,
    elevationCm: first.elevationCm,
    defaultPlacement: first.defaultPlacement,
    color: sanitizeHexColor(first.color),
    spec: sanitizeCustomComponentSpec(first.spec),
  };
}

export const AiComponentStudioView: React.FC<AiComponentStudioViewProps> = ({
  customComponents,
  editingElement,
  readOnly = false,
  onSaveTemplate,
  onDeleteTemplate,
  onInsertTemplate,
  onApplyToFloorplanElement,
  onClearEditingElement,
}) => {
  const starterPresets = useMemo(() => buildStarterComponentPresets(), []);
  const [draft, setDraft] = useState<ComponentDraftState>(() =>
    buildInitialDraft(editingElement, starterPresets)
  );
  const [promptInput, setPromptInput] = useState<string>(draft.prompt);
  const [categoryHint, setCategoryHint] = useState<string>('');
  const [referenceImage, setReferenceImage] = useState<{
    mimeType: string;
    dataUrl: string;
    label: string;
  } | null>(null);
  const [isDraggingImage, setIsDraggingImage] = useState(false);
  const refImageInputRef = useRef<HTMLInputElement | null>(null);
  const [selectedPartId, setSelectedPartId] = useState<string | null>(
    () => draft.spec.parts[0]?.id ?? null
  );
  const [isGenerating, setIsGenerating] = useState(false);
  const [generateError, setGenerateError] = useState<string | null>(null);
  const [isSaving, setIsSaving] = useState(false);
  const [dbSearch, setDbSearch] = useState('');
  const [dbCategoryFilter, setDbCategoryFilter] = useState<'all' | ElementCategoryId>('all');

  const processReferenceImageFile = useCallback(async (file: File, sourceLabel?: string) => {
    const validMimes = new Set(['image/jpeg', 'image/png', 'image/webp']);
    const fallbackMime = file.type && validMimes.has(file.type) ? file.type : 'image/png';
    if (file.type && !file.type.startsWith('image/')) {
      setGenerateError('請貼上或上傳 JPG、PNG 或 WebP 圖片檔案。');
      return;
    }
    try {
      const rawDataUrl = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result || ''));
        reader.onerror = () => reject(new Error('read_failed'));
        reader.readAsDataURL(file);
      });

      const img = await new Promise<HTMLImageElement>((resolve, reject) => {
        const imageEl = new Image();
        imageEl.onload = () => resolve(imageEl);
        imageEl.onerror = () => reject(new Error('decode_failed'));
        imageEl.src = rawDataUrl;
      });

      const maxDim = 1280;
      const scale = Math.min(1, maxDim / Math.max(1, img.width, img.height));
      const targetW = Math.max(1, Math.round(img.width * scale));
      const targetH = Math.max(1, Math.round(img.height * scale));
      const canvas = document.createElement('canvas');
      canvas.width = targetW;
      canvas.height = targetH;
      const ctx = canvas.getContext('2d');
      let finalDataUrl = rawDataUrl;
      let finalMime = fallbackMime;
      if (ctx) {
        ctx.drawImage(img, 0, 0, targetW, targetH);
        finalMime = fallbackMime === 'image/png' && rawDataUrl.length < 1_500_000
          ? 'image/png'
          : 'image/jpeg';
        finalDataUrl = canvas.toDataURL(finalMime, 0.88);
      }
      setReferenceImage({
        mimeType: finalMime,
        dataUrl: finalDataUrl,
        label: sourceLabel || file.name || '剪貼簿參考圖片',
      });
      setGenerateError(null);
    } catch {
      setGenerateError('無法讀取參考圖片，請改用 JPG、PNG 或 WebP 格式重試。');
    }
  }, []);

  useEffect(() => {
    if (readOnly) return;
    const handleWindowPaste = (e: ClipboardEvent) => {
      const items = e.clipboardData?.items;
      if (!items) return;
      for (let i = 0; i < items.length; i++) {
        const item = items[i];
        if (item.type.startsWith('image/')) {
          const file = item.getAsFile();
          if (file) {
            e.preventDefault();
            void processReferenceImageFile(file, '剪貼簿貼上參考圖');
            return;
          }
        }
      }
    };
    window.addEventListener('paste', handleWindowPaste);
    return () => window.removeEventListener('paste', handleWindowPaste);
  }, [readOnly, processReferenceImageFile]);

  useEffect(() => {
    if (editingElement && editingElement.customComponentSpec) {
      const next = buildInitialDraft(editingElement, starterPresets);
      setDraft(next);
      setPromptInput(next.prompt);
      setSelectedPartId(next.spec.parts[0]?.id ?? null);
      setGenerateError(null);
    }
  }, [editingElement, starterPresets]);

  const activeSavedTemplate = useMemo(
    () =>
      draft.editingTemplateId
        ? customComponents.find((c) => c.id === draft.editingTemplateId) ?? null
        : null,
    [customComponents, draft.editingTemplateId]
  );

  const selectedPart = useMemo(
    () => draft.spec.parts.find((p) => p.id === selectedPartId) ?? null,
    [draft.spec.parts, selectedPartId]
  );

  const filteredDatabase = useMemo(() => {
    const q = dbSearch.trim().toLowerCase();
    return customComponents.filter((tpl) => {
      if (dbCategoryFilter !== 'all' && tpl.category !== dbCategoryFilter) {
        return false;
      }
      if (!q) return true;
      return (
        tpl.name.toLowerCase().includes(q) ||
        tpl.prompt.toLowerCase().includes(q) ||
        (tpl.spec.summary ?? '').toLowerCase().includes(q)
      );
    });
  }, [customComponents, dbCategoryFilter, dbSearch]);

  const buildTemplateFromDraft = (forceNewId: boolean): CustomComponentTemplate => {
    const existingId = !forceNewId && activeSavedTemplate ? activeSavedTemplate.id : null;
    const id =
      existingId ?? `comp-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
    const now = Date.now();
    const cleanParts = normalizeCustomComponentPartsOrigin(draft.spec.parts);
    const spec: CustomComponentSpec = {
      ...(draft.spec.summary ? { summary: draft.spec.summary } : {}),
      parts: cleanParts,
    };

    return (
      sanitizeCustomComponentTemplate(
        {
          id,
          name: draft.name.trim() || 'AI 自訂元件',
          category: draft.category,
          prompt: promptInput.trim() || draft.prompt.trim() || draft.name.trim() || '自訂元件',
          widthCm: draft.widthCm,
          depthCm: draft.depthCm,
          heightCm: draft.heightCm,
          elevationCm: draft.elevationCm,
          defaultPlacement: draft.defaultPlacement,
          ...(sanitizeHexColor(draft.color) ? { color: sanitizeHexColor(draft.color) } : {}),
          spec,
          createdAtMs: activeSavedTemplate && !forceNewId ? activeSavedTemplate.createdAtMs : now,
          updatedAtMs: now,
        },
        id
      ) ?? {
        id,
        name: draft.name.trim() || 'AI 自訂元件',
        category: draft.category,
        prompt: promptInput.trim() || draft.name.trim() || '自訂元件',
        widthCm: draft.widthCm,
        depthCm: draft.depthCm,
        heightCm: draft.heightCm,
        elevationCm: draft.elevationCm,
        defaultPlacement: draft.defaultPlacement,
        ...(sanitizeHexColor(draft.color) ? { color: sanitizeHexColor(draft.color) } : {}),
        spec,
        createdAtMs: now,
        updatedAtMs: now,
      }
    );
  };

  const handleGenerate = async (mode: 'new' | 'refine') => {
    const trimmed = promptInput.trim();
    if (trimmed.length < 2 && !referenceImage) {
      setGenerateError('請輸入至少 2 個字的元件描述，或貼上／上傳一張參考圖片。');
      return;
    }
    setGenerateError(null);
    setIsGenerating(true);
    const controller = new AbortController();
    const timeoutId = window.setTimeout(() => controller.abort(), 55000);
    try {
      const payload: Record<string, unknown> = {
        prompt: trimmed,
        ...(categoryHint ? { categoryHint } : {}),
        ...(referenceImage
          ? {
              referenceImage: {
                mimeType: referenceImage.mimeType,
                dataBase64: referenceImage.dataUrl,
              },
            }
          : {}),
      };
      if (mode === 'refine') {
        payload.currentComponent = {
          name: draft.name,
          category: draft.category,
          widthCm: draft.widthCm,
          depthCm: draft.depthCm,
          heightCm: draft.heightCm,
          elevationCm: draft.elevationCm,
          defaultPlacement: draft.defaultPlacement,
          spec: draft.spec,
        };
      }

      const res = await fetch('/api/generate-component', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
        signal: controller.signal,
      });
      const data = await res.json();
      if (!res.ok || !data?.component) {
        setGenerateError(
          typeof data?.error === 'string' && data.error
            ? data.error
            : 'AI 生成元件失敗，請稍後再試。'
        );
        return;
      }

      const sanitized = sanitizeCustomComponentTemplate(data.component);
      if (!sanitized) {
        setGenerateError('回傳的元件資料格式異常，請再試一次。');
        return;
      }

      setDraft((prev) => ({
        ...prev,
        editingTemplateId: mode === 'refine' ? prev.editingTemplateId : null,
        name: sanitized.name,
        category: sanitized.category,
        prompt: trimmed || sanitized.prompt || '依據參考圖片生成',
        widthCm: sanitized.widthCm,
        depthCm: sanitized.depthCm,
        heightCm: sanitized.heightCm,
        elevationCm: sanitized.elevationCm,
        defaultPlacement: sanitized.defaultPlacement,
        color: undefined,
        spec: sanitized.spec,
      }));
      setSelectedPartId(sanitized.spec.parts[0]?.id ?? null);
    } catch (err) {
      if (err instanceof Error && err.name === 'AbortError') {
        setGenerateError('AI 生成元件連線逾時（超過 55 秒），請稍後再試或簡化元件描述。');
      } else {
        setGenerateError('無法連線至 AI 生成伺服器，請確認網路或伺服器狀態。');
      }
    } finally {
      window.clearTimeout(timeoutId);
      setIsGenerating(false);
    }
  };

  const handleSave = async (forceNew: boolean) => {
    if (readOnly || isSaving) return;
    setIsSaving(true);
    try {
      const isNew = forceNew || !activeSavedTemplate;
      const tpl = buildTemplateFromDraft(forceNew);
      await onSaveTemplate(tpl, isNew);
      setDraft((prev) => ({
        ...prev,
        editingTemplateId: tpl.id,
        name: tpl.name,
        prompt: tpl.prompt,
        spec: tpl.spec,
      }));
    } finally {
      setIsSaving(false);
    }
  };

  const handleLoadTemplate = (tpl: CustomComponentTemplate, asNewDraft = false) => {
    if (!asNewDraft) {
      onClearEditingElement?.();
    }
    const cleanSpec = sanitizeCustomComponentSpec(
      tpl.spec,
      { widthCm: tpl.widthCm, depthCm: tpl.depthCm, heightCm: tpl.heightCm },
      tpl.color
    );
    setDraft({
      editingTemplateId: asNewDraft ? null : tpl.id,
      name: asNewDraft ? tpl.name : tpl.name,
      category: tpl.category,
      prompt: tpl.prompt,
      widthCm: tpl.widthCm,
      depthCm: tpl.depthCm,
      heightCm: tpl.heightCm,
      elevationCm: tpl.elevationCm,
      defaultPlacement: tpl.defaultPlacement,
      color: sanitizeHexColor(tpl.color),
      spec: cleanSpec,
    });
    setPromptInput(tpl.prompt);
    setSelectedPartId(cleanSpec.parts[0]?.id ?? null);
    setGenerateError(null);
  };

  const handleRescalePartsToBox = () => {
    setDraft((prev) => {
      const measured = computeSpecBoundingBoxCm(prev.spec);
      const rescaled = rescaleCustomComponentSpec(
        prev.spec,
        {
          widthCm: measured.widthCm,
          depthCm: measured.depthCm,
          heightCm: measured.heightCm,
        },
        {
          widthCm: prev.widthCm,
          depthCm: prev.depthCm,
          heightCm: prev.heightCm,
        }
      );
      return {
        ...prev,
        spec: {
          ...rescaled,
          parts: normalizeCustomComponentPartsOrigin(rescaled.parts),
        },
      };
    });
  };

  const handleAddPart = (shape: CustomComponentPartShape) => {
    setDraft((prev) => {
      const nextPart = buildDefaultPart(shape, prev.spec.parts.length + 1, {
        widthCm: prev.widthCm,
        depthCm: prev.depthCm,
        heightCm: prev.heightCm,
      });
      setSelectedPartId(nextPart.id);
      return {
        ...prev,
        spec: {
          ...prev.spec,
          parts: [...prev.spec.parts, nextPart],
        },
      };
    });
  };

  const handleUpdatePart = (partId: string, patch: Partial<CustomComponentPart>) => {
    setDraft((prev) => ({
      ...prev,
      spec: {
        ...prev.spec,
        parts: prev.spec.parts.map((part, idx) => {
          if (part.id !== partId) return part;
          const merged = { ...part, ...patch };
          return sanitizeCustomComponentPart(merged, idx, part.color) ?? merged;
        }),
      },
    }));
  };

  const handleDuplicatePart = (partId: string) => {
    setDraft((prev) => {
      const src = prev.spec.parts.find((p) => p.id === partId);
      if (!src || prev.spec.parts.length >= 32) return prev;
      const cloned: CustomComponentPart = {
        ...src,
        id: `part-${Date.now().toString(36)}-${prev.spec.parts.length + 1}`,
        name: `${src.name} 複製`.slice(0, 48),
        xCm: Math.round((src.xCm + 10) * 10) / 10,
      };
      setSelectedPartId(cloned.id);
      return {
        ...prev,
        spec: {
          ...prev.spec,
          parts: [...prev.spec.parts, cloned],
        },
      };
    });
  };

  const handleDeletePart = (partId: string) => {
    setDraft((prev) => {
      if (prev.spec.parts.length <= 1) return prev;
      const remaining = prev.spec.parts.filter((p) => p.id !== partId);
      if (selectedPartId === partId) {
        setSelectedPartId(remaining[0]?.id ?? null);
      }
      return {
        ...prev,
        spec: {
          ...prev.spec,
          parts: remaining,
        },
      };
    });
  };

  const draftSummary = useMemo(
    () => formatCustomComponentSummary(draft),
    [draft]
  );

  return (
    <div
      data-testid="ai-component-studio-view"
      className="w-full h-full flex flex-col lg:flex-row bg-slate-50 overflow-y-auto lg:overflow-hidden"
    >
      {/* Left Panel: AI Prompt + Dimensions + Parts Editor */}
      <section className="w-full lg:w-[430px] xl:w-[460px] shrink-0 bg-white border-b lg:border-b-0 lg:border-r border-slate-200 flex flex-col lg:min-h-0 lg:h-full">
        <div className="px-3 sm:px-4 py-2.5 border-b border-slate-200 flex items-center justify-between gap-2 shrink-0">
          <div className="min-w-0">
            <div className="flex items-center gap-1.5">
              <Sparkles className="w-4 h-4 text-indigo-600 shrink-0" />
              <h2 className="text-sm font-bold text-slate-900">AI 文字生成元件工作坊</h2>
            </div>
            <p className="text-[11px] text-slate-500 mt-0.5 truncate">{draftSummary}</p>
          </div>
          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={() => {
                document
                  .getElementById('ai-studio-preview-anchor')
                  ?.scrollIntoView({ behavior: 'smooth', block: 'start' });
              }}
              className="lg:hidden px-2.5 py-1 rounded-md text-[11px] font-semibold bg-indigo-50 text-indigo-700 border border-indigo-200 hover:bg-indigo-100 whitespace-nowrap"
            >
              跳至 3D 預覽
            </button>
            {editingElement && (
              <button
                type="button"
                onClick={onClearEditingElement}
                className="flex items-center gap-1 px-2 py-1 rounded text-[11px] font-medium bg-indigo-50 text-indigo-800 border border-indigo-200 hover:bg-indigo-100 whitespace-nowrap shrink-0"
              >
                <X className="w-3 h-3" />
                <span>結束編輯「{editingElement.name}」</span>
              </button>
            )}
          </div>
        </div>

        <div className="lg:flex-1 lg:overflow-y-auto p-3 space-y-2.5">
          {/* AI Text Prompt + Reference Image Section */}
          <div className="p-2.5 rounded-lg border border-indigo-200 bg-indigo-50/40 space-y-1.5">
            <div className="flex items-center justify-between gap-2">
              <label
                htmlFor="ai-component-prompt"
                className="text-xs font-bold text-indigo-950"
              >
                用文字描述或貼上參考圖生成元件
              </label>
              <select
                aria-label="指定元件分類提示"
                value={categoryHint}
                onChange={(e) => setCategoryHint(e.target.value)}
                className="px-2 py-0.5 text-[11px] bg-white border border-indigo-200 rounded text-slate-700"
              >
                <option value="">自動判斷類別</option>
                {ALLOWED_COMPONENT_CATEGORIES.map((cat) => (
                  <option key={cat} value={cat}>
                    {COMPONENT_CATEGORY_LABELS[cat]}
                  </option>
                ))}
              </select>
            </div>

            <textarea
              id="ai-component-prompt"
              data-testid="ai-component-prompt-input"
              rows={2}
              maxLength={1000}
              disabled={readOnly || isGenerating}
              value={promptInput}
              onChange={(e) => setPromptInput(e.target.value)}
              placeholder="輸入文字描述（例如：160x85cm 實木長餐桌），或直接按 Ctrl+V 貼上參考圖片／截圖（可搭配文字補充尺寸）..."
              className="w-full px-2.5 py-1.5 text-xs bg-white border border-indigo-200 rounded-md focus:outline-none focus:ring-2 focus:ring-indigo-500/30 focus:border-indigo-500 resize-y"
            />

            {/* Reference Image Paste / Upload / Preview */}
            {!readOnly && (
              <div>
                <input
                  ref={refImageInputRef}
                  data-testid="ai-reference-image-input"
                  type="file"
                  accept="image/jpeg,image/png,image/webp"
                  className="hidden"
                  onChange={(e) => {
                    const file = e.target.files?.[0];
                    if (file) {
                      void processReferenceImageFile(file);
                    }
                    e.target.value = '';
                  }}
                />
                {referenceImage ? (
                  <div
                    data-testid="ai-reference-image-preview"
                    className="flex items-center gap-2.5 p-1.5 rounded-md border border-indigo-300 bg-white"
                  >
                    <img
                      src={referenceImage.dataUrl}
                      alt="元件參考圖片預覽"
                      className="w-12 h-12 object-cover rounded border border-slate-200 shrink-0 bg-slate-50"
                    />
                    <div className="min-w-0 flex-1">
                      <div className="text-[11px] font-semibold text-indigo-950 truncate">
                        {referenceImage.label}
                      </div>
                      <div className="text-[10px] text-slate-500">
                        生成時將分析圖片輪廓、組件結構與色系
                      </div>
                    </div>
                    <button
                      type="button"
                      data-testid="remove-reference-image-btn"
                      aria-label="移除參考圖"
                      disabled={isGenerating}
                      onClick={() => setReferenceImage(null)}
                      className="p-1 rounded text-slate-400 hover:text-red-600 hover:bg-red-50 transition-colors shrink-0"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  </div>
                ) : (
                  <div
                    onDragOver={(e) => {
                      e.preventDefault();
                      setIsDraggingImage(true);
                    }}
                    onDragLeave={() => setIsDraggingImage(false)}
                    onDrop={(e) => {
                      e.preventDefault();
                      setIsDraggingImage(false);
                      const file = e.dataTransfer.files?.[0];
                      if (file) {
                        void processReferenceImageFile(file);
                      }
                    }}
                    className={`flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-md border border-dashed transition-colors ${
                      isDraggingImage
                        ? 'border-indigo-500 bg-indigo-100/70'
                        : 'border-indigo-300/90 bg-white/80 hover:border-indigo-400'
                    }`}
                  >
                    <span className="text-[11px] text-slate-600 truncate">
                      <span className="hidden sm:inline">支援 Ctrl+V 貼上截圖／拖曳參考圖</span>
                      <span className="sm:hidden">上傳或貼上參考圖片生成</span>
                    </span>
                    <button
                      type="button"
                      data-testid="upload-reference-image-btn"
                      disabled={isGenerating}
                      onClick={() => refImageInputRef.current?.click()}
                      className="flex items-center gap-1 px-2 py-1 rounded text-[11px] font-semibold bg-indigo-50 text-indigo-800 border border-indigo-200 hover:bg-indigo-100 transition-colors whitespace-nowrap shrink-0"
                    >
                      <ImagePlus className="w-3 h-3" />
                      <span>選擇參考圖</span>
                    </button>
                  </div>
                )}
              </div>
            )}

            {/* Quick Prompt Examples */}
            <div className="flex flex-wrap gap-1">
              {PROMPT_SUGGESTIONS.map((item) => (
                <button
                  key={item.label}
                  type="button"
                  disabled={readOnly || isGenerating}
                  onClick={() => setPromptInput(item.prompt)}
                  className="px-2 py-0.5 rounded border border-indigo-200 bg-white text-[10.5px] font-medium text-indigo-800 hover:bg-indigo-100/70 transition-colors whitespace-nowrap"
                >
                  {item.label}
                </button>
              ))}
            </div>

            {generateError && (
              <div
                role="alert"
                data-testid="ai-component-error"
                className="flex items-start gap-1.5 p-2 rounded-md bg-red-50 border border-red-200 text-[11px] text-red-700"
              >
                <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                <span>{generateError}</span>
              </div>
            )}

            {!readOnly && (
              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  data-testid="ai-generate-new-btn"
                  disabled={isGenerating}
                  onClick={() => void handleGenerate('new')}
                  className="flex items-center justify-center gap-1.5 py-1.5 px-2.5 rounded-md text-xs font-semibold bg-indigo-600 text-white hover:bg-indigo-700 disabled:opacity-55 transition-colors whitespace-nowrap"
                >
                  {isGenerating ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <Sparkles className="w-3.5 h-3.5" />
                  )}
                  <span>{isGenerating ? '生成模型中...' : 'AI 生成新元件'}</span>
                </button>
                <button
                  type="button"
                  data-testid="ai-refine-current-btn"
                  disabled={isGenerating}
                  onClick={() => void handleGenerate('refine')}
                  className="flex items-center justify-center gap-1.5 py-1.5 px-2.5 rounded-md text-xs font-semibold bg-white text-indigo-800 border border-indigo-300 hover:bg-indigo-50 disabled:opacity-55 transition-colors whitespace-nowrap"
                >
                  <Wand2 className="w-3.5 h-3.5" />
                  <span>AI 依圖文微調</span>
                </button>
              </div>
            )}
          </div>

          {/* Built-in Starter Presets (compact chip bar) */}
          <div className="space-y-1">
            <div className="text-[10.5px] font-semibold text-slate-500">
              內建範例起手式（載入後可編輯並儲存）
            </div>
            <div className="flex flex-wrap gap-1">
              {starterPresets.map((preset) => (
                <button
                  key={preset.id}
                  type="button"
                  data-testid={`starter-preset-${preset.id}`}
                  onClick={() => handleLoadTemplate(preset, true)}
                  title={`${preset.name} (${preset.widthCm}×${preset.depthCm}×${preset.heightCm} cm · ${preset.spec.parts.length} 件)`}
                  className="px-2 py-1 rounded border border-slate-200 bg-slate-50 hover:bg-slate-100 hover:border-slate-300 text-[11px] font-medium text-slate-800 transition-colors whitespace-nowrap"
                >
                  {preset.name}
                </button>
              ))}
            </div>
          </div>

          {/* Component Metadata & Bounding Box */}
          <div className="space-y-2 pt-2 border-t border-slate-100">
            <div className="grid grid-cols-2 gap-2">
              <div className="col-span-2">
                <label
                  htmlFor="comp-name-input"
                  className="block text-[11px] font-medium text-slate-600 mb-0.5"
                >
                  元件名稱
                </label>
                <input
                  id="comp-name-input"
                  data-testid="component-name-input"
                  type="text"
                  maxLength={60}
                  disabled={readOnly}
                  value={draft.name}
                  onChange={(e) => setDraft((prev) => ({ ...prev, name: e.target.value }))}
                  className="w-full px-2.5 py-1.5 text-xs font-medium border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-indigo-500/30 focus:border-indigo-500"
                />
              </div>

              <div>
                <label
                  htmlFor="comp-category-select"
                  className="block text-[11px] font-medium text-slate-600 mb-0.5"
                >
                  元件分類
                </label>
                <select
                  id="comp-category-select"
                  disabled={readOnly}
                  value={draft.category}
                  onChange={(e) =>
                    setDraft((prev) => ({
                      ...prev,
                      category: e.target.value as ElementCategoryId,
                    }))
                  }
                  className="w-full px-2 py-1.5 text-xs bg-white border border-slate-300 rounded-md"
                >
                  {ALLOWED_COMPONENT_CATEGORIES.map((cat) => (
                    <option key={cat} value={cat}>
                      {COMPONENT_CATEGORY_LABELS[cat]}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <span className="block text-[11px] font-medium text-slate-600 mb-0.5">
                  預設擺放方式
                </span>
                <div className="flex items-center gap-0.5 bg-slate-100 p-0.5 rounded-md">
                  <button
                    type="button"
                    disabled={readOnly}
                    onClick={() => setDraft((prev) => ({ ...prev, defaultPlacement: 'free' }))}
                    className={`flex-1 py-1 text-xs rounded transition-colors ${
                      draft.defaultPlacement === 'free'
                        ? 'bg-white text-slate-900 font-semibold shadow-xs'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    自由擺放
                  </button>
                  <button
                    type="button"
                    disabled={readOnly}
                    onClick={() => setDraft((prev) => ({ ...prev, defaultPlacement: 'wall' }))}
                    className={`flex-1 py-1 text-xs rounded transition-colors ${
                      draft.defaultPlacement === 'wall'
                        ? 'bg-white text-slate-900 font-semibold shadow-xs'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    貼牆定位
                  </button>
                </div>
              </div>
            </div>

            {/* Bounding Dimensions */}
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-1.5">
              <div>
                <label
                  htmlFor="comp-width-input"
                  className="block text-[10.5px] text-slate-500 mb-0.5"
                >
                  總寬 (cm)
                </label>
                <input
                  id="comp-width-input"
                  data-testid="component-width-input"
                  type="number"
                  min={8}
                  max={600}
                  disabled={readOnly}
                  value={draft.widthCm}
                  onChange={(e) =>
                    setDraft((prev) => ({
                      ...prev,
                      widthCm: Math.max(8, Math.min(600, Number(e.target.value) || 8)),
                    }))
                  }
                  className="w-full px-2 py-1 text-xs font-mono tabular-nums border border-slate-300 rounded"
                />
              </div>
              <div>
                <label
                  htmlFor="comp-depth-input"
                  className="block text-[10.5px] text-slate-500 mb-0.5"
                >
                  總深 (cm)
                </label>
                <input
                  id="comp-depth-input"
                  type="number"
                  min={6}
                  max={600}
                  disabled={readOnly}
                  value={draft.depthCm}
                  onChange={(e) =>
                    setDraft((prev) => ({
                      ...prev,
                      depthCm: Math.max(6, Math.min(600, Number(e.target.value) || 6)),
                    }))
                  }
                  className="w-full px-2 py-1 text-xs font-mono tabular-nums border border-slate-300 rounded"
                />
              </div>
              <div>
                <label
                  htmlFor="comp-height-input"
                  className="block text-[10.5px] text-slate-500 mb-0.5"
                >
                  總高 (cm)
                </label>
                <input
                  id="comp-height-input"
                  type="number"
                  min={4}
                  max={400}
                  disabled={readOnly}
                  value={draft.heightCm}
                  onChange={(e) =>
                    setDraft((prev) => ({
                      ...prev,
                      heightCm: Math.max(4, Math.min(400, Number(e.target.value) || 4)),
                    }))
                  }
                  className="w-full px-2 py-1 text-xs font-mono tabular-nums border border-slate-300 rounded"
                />
              </div>
              <div>
                <label
                  htmlFor="comp-elev-input"
                  className="block text-[10.5px] text-slate-500 mb-0.5"
                >
                  離地 (cm)
                </label>
                <input
                  id="comp-elev-input"
                  type="number"
                  min={0}
                  max={350}
                  disabled={readOnly}
                  value={draft.elevationCm}
                  onChange={(e) =>
                    setDraft((prev) => ({
                      ...prev,
                      elevationCm: Math.max(0, Math.min(350, Number(e.target.value) || 0)),
                    }))
                  }
                  className="w-full px-2 py-1 text-xs font-mono tabular-nums border border-slate-300 rounded"
                />
              </div>
            </div>

            {!readOnly && (
              <div className="flex items-center justify-between gap-2">
                <button
                  type="button"
                  onClick={handleRescalePartsToBox}
                  className="inline-flex items-center gap-1 px-2 py-1 rounded text-[11px] font-medium bg-slate-100 text-slate-700 hover:bg-slate-200 border border-slate-200 transition-colors"
                >
                  <Scaling className="w-3 h-3" />
                  <span>依總尺寸等比縮放組件</span>
                </button>
                <div className="flex items-center gap-1">
                  <span className="text-[10.5px] text-slate-500 mr-0.5">整體染彩</span>
                  {ELEMENT_COLOR_PRESETS.slice(0, 5).map((preset) => (
                    <button
                      key={preset.hex}
                      type="button"
                      aria-label={`整體色彩 ${preset.label}`}
                      onClick={() => setDraft((prev) => ({ ...prev, color: preset.hex }))}
                      className={`w-3.5 h-3.5 rounded border ${
                        sanitizeHexColor(draft.color) === preset.hex
                          ? 'border-indigo-600 ring-2 ring-indigo-500/40'
                          : 'border-slate-300'
                      }`}
                      style={{ backgroundColor: preset.hex }}
                    />
                  ))}
                  {draft.color && (
                    <button
                      type="button"
                      onClick={() => setDraft((prev) => ({ ...prev, color: undefined }))}
                      className="px-1.5 py-0.5 text-[10px] rounded border border-slate-200 text-slate-600 hover:bg-slate-100"
                    >
                      原色
                    </button>
                  )}
                </div>
              </div>
            )}
          </div>

          {/* Interactive Parts List & Part Property Inspector */}
          <div className="pt-2 border-t border-slate-100 space-y-2">
            <div className="flex items-center justify-between gap-2">
              <span className="text-[11px] font-bold text-slate-700">
                幾何結構組件清單 ({draft.spec.parts.length})
              </span>
              {!readOnly && (
                <div className="flex items-center gap-1 flex-wrap justify-end">
                  {(['box', 'cylinder', 'sphere', 'cone', 'torus'] as CustomComponentPartShape[]).map(
                    (shape) => (
                      <button
                        key={shape}
                        type="button"
                        disabled={draft.spec.parts.length >= 32}
                        onClick={() => handleAddPart(shape)}
                        className="px-1.5 py-0.5 rounded text-[10.5px] font-medium bg-slate-100 text-slate-700 hover:bg-indigo-50 hover:text-indigo-700 border border-slate-200 disabled:opacity-40 whitespace-nowrap"
                      >
                        + {COMPONENT_SHAPE_LABELS[shape].split(' ')[0]}
                      </button>
                    )
                  )}
                </div>
              )}
            </div>

            <div className="space-y-1 max-h-[168px] overflow-y-auto pr-0.5">
              {draft.spec.parts.map((part) => {
                const isSel = part.id === selectedPartId;
                return (
                  <div
                    key={part.id}
                    onClick={() => setSelectedPartId(part.id)}
                    className={`flex items-center justify-between gap-2 px-2 py-1.5 rounded-md border cursor-pointer transition-colors ${
                      isSel
                        ? 'border-indigo-500 bg-indigo-50/60'
                        : 'border-slate-200 bg-white hover:bg-slate-50'
                    }`}
                  >
                    <div className="flex items-center gap-2 min-w-0">
                      <span
                        className="w-3 h-3 rounded-xs border border-slate-300 shrink-0"
                        style={{ backgroundColor: part.color }}
                      />
                      <div className="min-w-0">
                        <div className="text-xs font-semibold text-slate-800 truncate">
                          {part.name}
                        </div>
                        <div className="text-[10px] text-slate-500 font-mono tabular-nums">
                          {COMPONENT_SHAPE_LABELS[part.shape].split(' ')[0]} · {part.wCm}×{part.dCm}×
                          {part.hCm} cm
                        </div>
                      </div>
                    </div>
                    {!readOnly && (
                      <div className="flex items-center gap-1 shrink-0">
                        <button
                          type="button"
                          aria-label={`複製組件 ${part.name}`}
                          onClick={(e) => {
                            e.stopPropagation();
                            handleDuplicatePart(part.id);
                          }}
                          className="p-1 text-slate-400 hover:text-indigo-600"
                        >
                          <CopyPlus className="w-3 h-3" />
                        </button>
                        {draft.spec.parts.length > 1 && (
                          <button
                            type="button"
                            aria-label={`刪除組件 ${part.name}`}
                            onClick={(e) => {
                              e.stopPropagation();
                              handleDeletePart(part.id);
                            }}
                            className="p-1 text-slate-400 hover:text-red-600"
                          >
                            <Trash2 className="w-3 h-3" />
                          </button>
                        )}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>

            {/* Selected Part Detail Editor */}
            {selectedPart && (
              <div
                data-testid="selected-part-editor"
                className="p-2.5 rounded-lg border border-indigo-200 bg-slate-50 space-y-2"
              >
                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <label className="block text-[10.5px] text-slate-500 mb-0.5">組件名稱</label>
                    <input
                      type="text"
                      maxLength={48}
                      disabled={readOnly}
                      value={selectedPart.name}
                      onChange={(e) => handleUpdatePart(selectedPart.id, { name: e.target.value })}
                      className="w-full px-2 py-1 text-xs bg-white border border-slate-300 rounded"
                    />
                  </div>
                  <div>
                    <label className="block text-[10.5px] text-slate-500 mb-0.5">幾何形狀</label>
                    <select
                      disabled={readOnly}
                      value={selectedPart.shape}
                      onChange={(e) =>
                        handleUpdatePart(selectedPart.id, {
                          shape: e.target.value as CustomComponentPartShape,
                        })
                      }
                      className="w-full px-2 py-1 text-xs bg-white border border-slate-300 rounded"
                    >
                      {ALLOWED_COMPONENT_SHAPES.map((s) => (
                        <option key={s} value={s}>
                          {COMPONENT_SHAPE_LABELS[s]}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>

                <div className="grid grid-cols-3 gap-1.5">
                  <div>
                    <label className="block text-[10px] text-slate-500">位置 X (cm)</label>
                    <input
                      type="number"
                      step={0.5}
                      disabled={readOnly}
                      value={selectedPart.xCm}
                      onChange={(e) =>
                        handleUpdatePart(selectedPart.id, { xCm: Number(e.target.value) || 0 })
                      }
                      className="w-full px-1.5 py-1 text-xs font-mono tabular-nums bg-white border border-slate-300 rounded"
                    />
                  </div>
                  <div>
                    <label className="block text-[10px] text-slate-500">高度 Y (cm)</label>
                    <input
                      type="number"
                      step={0.5}
                      disabled={readOnly}
                      value={selectedPart.yCm}
                      onChange={(e) =>
                        handleUpdatePart(selectedPart.id, { yCm: Number(e.target.value) || 0 })
                      }
                      className="w-full px-1.5 py-1 text-xs font-mono tabular-nums bg-white border border-slate-300 rounded"
                    />
                  </div>
                  <div>
                    <label className="block text-[10px] text-slate-500">前後 Z (cm)</label>
                    <input
                      type="number"
                      step={0.5}
                      disabled={readOnly}
                      value={selectedPart.zCm}
                      onChange={(e) =>
                        handleUpdatePart(selectedPart.id, { zCm: Number(e.target.value) || 0 })
                      }
                      className="w-full px-1.5 py-1 text-xs font-mono tabular-nums bg-white border border-slate-300 rounded"
                    />
                  </div>
                  <div>
                    <label className="block text-[10px] text-slate-500">寬度 W (cm)</label>
                    <input
                      type="number"
                      min={0.5}
                      step={0.5}
                      disabled={readOnly}
                      value={selectedPart.wCm}
                      onChange={(e) =>
                        handleUpdatePart(selectedPart.id, { wCm: Number(e.target.value) || 1 })
                      }
                      className="w-full px-1.5 py-1 text-xs font-mono tabular-nums bg-white border border-slate-300 rounded"
                    />
                  </div>
                  <div>
                    <label className="block text-[10px] text-slate-500">深度 D (cm)</label>
                    <input
                      type="number"
                      min={0.5}
                      step={0.5}
                      disabled={readOnly}
                      value={selectedPart.dCm}
                      onChange={(e) =>
                        handleUpdatePart(selectedPart.id, { dCm: Number(e.target.value) || 1 })
                      }
                      className="w-full px-1.5 py-1 text-xs font-mono tabular-nums bg-white border border-slate-300 rounded"
                    />
                  </div>
                  <div>
                    <label className="block text-[10px] text-slate-500">高度 H (cm)</label>
                    <input
                      type="number"
                      min={0.5}
                      step={0.5}
                      disabled={readOnly}
                      value={selectedPart.hCm}
                      onChange={(e) =>
                        handleUpdatePart(selectedPart.id, { hCm: Number(e.target.value) || 1 })
                      }
                      className="w-full px-1.5 py-1 text-xs font-mono tabular-nums bg-white border border-slate-300 rounded"
                    />
                  </div>
                </div>

                <div className="grid grid-cols-3 gap-1.5">
                  <div>
                    <label className="block text-[10px] text-slate-500">旋轉 X (°)</label>
                    <input
                      type="number"
                      step={5}
                      disabled={readOnly}
                      value={selectedPart.rotXDeg ?? 0}
                      onChange={(e) =>
                        handleUpdatePart(selectedPart.id, { rotXDeg: Number(e.target.value) || 0 })
                      }
                      className="w-full px-1.5 py-1 text-xs font-mono tabular-nums bg-white border border-slate-300 rounded"
                    />
                  </div>
                  <div>
                    <label className="block text-[10px] text-slate-500">旋轉 Y (°)</label>
                    <input
                      type="number"
                      step={5}
                      disabled={readOnly}
                      value={selectedPart.rotYDeg ?? 0}
                      onChange={(e) =>
                        handleUpdatePart(selectedPart.id, { rotYDeg: Number(e.target.value) || 0 })
                      }
                      className="w-full px-1.5 py-1 text-xs font-mono tabular-nums bg-white border border-slate-300 rounded"
                    />
                  </div>
                  <div>
                    <label className="block text-[10px] text-slate-500">旋轉 Z (°)</label>
                    <input
                      type="number"
                      step={5}
                      disabled={readOnly}
                      value={selectedPart.rotZDeg ?? 0}
                      onChange={(e) =>
                        handleUpdatePart(selectedPart.id, { rotZDeg: Number(e.target.value) || 0 })
                      }
                      className="w-full px-1.5 py-1 text-xs font-mono tabular-nums bg-white border border-slate-300 rounded"
                    />
                  </div>
                </div>

                <div className="flex items-center gap-2 pt-0.5">
                  <div className="flex items-center gap-1.5">
                    <label className="text-[10.5px] text-slate-500">顏色</label>
                    <input
                      type="color"
                      disabled={readOnly}
                      value={selectedPart.color}
                      onChange={(e) => handleUpdatePart(selectedPart.id, { color: e.target.value })}
                      className="w-6 h-6 p-0 border border-slate-300 rounded cursor-pointer bg-white"
                    />
                  </div>
                  <select
                    disabled={readOnly}
                    aria-label="材質質感"
                    value={selectedPart.finish}
                    onChange={(e) =>
                      handleUpdatePart(selectedPart.id, {
                        finish: e.target.value as CustomComponentMaterialFinish,
                      })
                    }
                    className="flex-1 px-2 py-1 text-xs bg-white border border-slate-300 rounded"
                  >
                    {ALLOWED_COMPONENT_FINISHES.map((fin) => (
                      <option key={fin} value={fin}>
                        {COMPONENT_FINISH_LABELS[fin]}
                      </option>
                    ))}
                  </select>
                </div>
              </div>
            )}
          </div>
        </div>

        {/* Sticky Footer Save / Insert Actions */}
        {!readOnly && (
          <div className="p-3 border-t border-slate-200 bg-slate-50 space-y-2 shrink-0">
            {editingElement && onApplyToFloorplanElement && (
              <button
                type="button"
                data-testid="apply-component-to-element-btn"
                onClick={() => onApplyToFloorplanElement(editingElement.id, buildTemplateFromDraft(false))}
                className="w-full flex items-center justify-center gap-1.5 py-2 px-3 rounded-lg text-xs font-semibold bg-amber-600 text-white hover:bg-amber-700 transition-colors"
              >
                <Check className="w-3.5 h-3.5" />
                <span>套用修改至空間元件「{editingElement.name}」</span>
              </button>
            )}

            <div className="flex items-center gap-2">
              <button
                type="button"
                data-testid="save-component-db-btn"
                disabled={isSaving}
                onClick={() => void handleSave(false)}
                className="flex-1 flex items-center justify-center gap-1.5 py-2 px-3 rounded-lg text-xs font-semibold bg-slate-900 text-white hover:bg-slate-800 disabled:opacity-50 transition-colors whitespace-nowrap"
              >
                <Save className="w-3.5 h-3.5" />
                <span>{activeSavedTemplate ? '更新元件資料庫' : '儲存至元件資料庫'}</span>
              </button>

              {activeSavedTemplate && (
                <button
                  type="button"
                  disabled={isSaving}
                  onClick={() => void handleSave(true)}
                  className="flex items-center justify-center gap-1 py-2 px-2.5 rounded-lg text-xs font-medium bg-white text-slate-700 border border-slate-300 hover:bg-slate-100 whitespace-nowrap shrink-0"
                >
                  <CopyPlus className="w-3.5 h-3.5" />
                  <span>另存新檔</span>
                </button>
              )}
            </div>

            <button
              type="button"
              data-testid="insert-draft-component-btn"
              onClick={() => onInsertTemplate(buildTemplateFromDraft(false))}
              className="w-full flex items-center justify-center gap-1.5 py-2 px-3 rounded-lg text-xs font-semibold bg-indigo-600 text-white hover:bg-indigo-700 transition-colors"
            >
              <FolderPlus className="w-3.5 h-3.5" />
              <span>立即加入目前平面圖</span>
            </button>
          </div>
        )}
      </section>

      {/* Right Workspace: Interactive 3D Preview + Persistent Component Database */}
      <section
        id="ai-studio-preview-anchor"
        className="w-full lg:flex-1 min-w-0 flex flex-col lg:min-h-0 lg:h-full"
      >
        <div className="h-[300px] sm:h-[360px] lg:h-auto lg:flex-1 lg:min-h-[280px] shrink-0 relative border-b border-slate-200">
          <CustomComponentPreview3D
            name={draft.name}
            widthCm={draft.widthCm}
            depthCm={draft.depthCm}
            heightCm={draft.heightCm}
            color={draft.color}
            spec={draft.spec}
            selectedPartId={selectedPartId}
            onSelectPart={setSelectedPartId}
          />
        </div>

        {/* Component Database Library */}
        <div
          data-testid="custom-component-database"
          className="h-auto lg:h-[245px] shrink-0 bg-white flex flex-col lg:min-h-0"
        >
          <div className="px-3 sm:px-4 py-2 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2 bg-slate-50/70 shrink-0">
            <div className="flex items-center gap-2">
              <Database className="w-3.5 h-3.5 text-indigo-600 shrink-0" />
              <h3 className="text-xs font-bold text-slate-900">
                元件資料庫 ({customComponents.length})
              </h3>
              <span className="hidden sm:inline text-[11px] text-slate-500">
                支援本機與雲端帳號自動同步，可重複載入編輯或插入任何平面圖
              </span>
            </div>

            <div className="w-full sm:w-auto flex flex-wrap items-center gap-1.5">
              <div className="relative flex-1 sm:flex-initial min-w-[140px]">
                <Search className="w-3 h-3 text-slate-400 absolute left-2 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="text"
                  value={dbSearch}
                  onChange={(e) => setDbSearch(e.target.value)}
                  placeholder="搜尋元件名稱或描述..."
                  className="pl-6 pr-2 py-1 text-[11px] bg-white border border-slate-200 rounded-md w-full sm:w-40 focus:outline-none focus:border-indigo-400"
                />
              </div>
              <select
                aria-label="依分類篩選元件資料庫"
                value={dbCategoryFilter}
                onChange={(e) =>
                  setDbCategoryFilter(e.target.value as 'all' | ElementCategoryId)
                }
                className="px-2 py-1 text-[11px] bg-white border border-slate-200 rounded-md text-slate-700"
              >
                <option value="all">全部分類</option>
                {ALLOWED_COMPONENT_CATEGORIES.map((cat) => (
                  <option key={cat} value={cat}>
                    {COMPONENT_CATEGORY_LABELS[cat]}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="p-3 lg:flex-1 lg:overflow-y-auto">
            {customComponents.length === 0 ? (
              <div className="h-full flex flex-col items-center justify-center text-center border border-dashed border-slate-200 rounded-lg px-4">
                <p className="text-xs font-medium text-slate-600">
                  元件資料庫目前尚無已儲存的自訂元件
                </p>
                <p className="text-[11px] text-slate-400 mt-1">
                  在左側輸入文字讓 AI 生成元件（或載入範例編輯細節），再點擊「儲存至元件資料庫」即可建立可重複取用的專屬元件庫。
                </p>
              </div>
            ) : filteredDatabase.length === 0 ? (
              <div className="h-full flex items-center justify-center text-xs text-slate-500">
                找不到符合「{dbSearch}」的元件。
              </div>
            ) : (
              <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-2.5">
                {filteredDatabase.map((tpl) => {
                  const isEditingThis = draft.editingTemplateId === tpl.id;
                  const swatchHex = tpl.color ?? tpl.spec.parts[0]?.color ?? '#d9b382';
                  return (
                    <div
                      key={tpl.id}
                      data-testid={`saved-component-card-${tpl.id}`}
                      className={`rounded-lg border p-2.5 flex flex-col justify-between gap-2 transition-colors ${
                        isEditingThis
                          ? 'border-indigo-500 bg-indigo-50/30'
                          : 'border-slate-200 bg-white hover:border-slate-300'
                      }`}
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="flex items-center gap-2 min-w-0">
                          <span
                            className="w-3 h-3 rounded-full border border-slate-300 shrink-0"
                            style={{ backgroundColor: swatchHex }}
                          />
                          <div className="min-w-0">
                            <div className="text-xs font-bold text-slate-900 truncate">
                              {tpl.name}
                            </div>
                            <div className="text-[10.5px] text-slate-500 font-mono tabular-nums">
                              {COMPONENT_CATEGORY_LABELS[tpl.category]} · {Math.round(tpl.widthCm)}×
                              {Math.round(tpl.depthCm)}×{Math.round(tpl.heightCm)} cm
                            </div>
                          </div>
                        </div>
                      </div>

                      <div className="text-[11px] text-slate-600 truncate" title={tpl.prompt}>
                        {tpl.spec.parts.length} 組件 · {tpl.prompt}
                      </div>

                      <div className="flex items-center gap-1.5 pt-1 border-t border-slate-100">
                        {!readOnly && (
                          <button
                            type="button"
                            aria-label={`將 ${tpl.name} 加入目前平面圖`}
                            onClick={() => onInsertTemplate(tpl)}
                            className="flex-1 flex items-center justify-center gap-1 py-1 px-2 rounded text-[11px] font-semibold bg-indigo-600 text-white hover:bg-indigo-700 transition-colors whitespace-nowrap"
                          >
                            <Plus className="w-3 h-3" />
                            <span>加入空間</span>
                          </button>
                        )}
                        <button
                          type="button"
                          aria-label={`載入編輯 ${tpl.name}`}
                          onClick={() => handleLoadTemplate(tpl, false)}
                          className="flex items-center justify-center gap-1 py-1 px-2 rounded text-[11px] font-medium bg-slate-100 text-slate-700 hover:bg-slate-200 transition-colors whitespace-nowrap shrink-0"
                        >
                          <Pencil className="w-3 h-3" />
                          <span>編輯</span>
                        </button>
                        {!readOnly && (
                          <button
                            type="button"
                            aria-label={`複製 ${tpl.name}`}
                            title="以此元件為基礎另建複本"
                            onClick={() =>
                              handleLoadTemplate(
                                { ...tpl, name: `${tpl.name} (複本)` },
                                true
                              )
                            }
                            className="p-1.5 rounded text-slate-500 hover:text-indigo-700 hover:bg-indigo-50 transition-colors shrink-0"
                          >
                            <CopyPlus className="w-3.5 h-3.5" />
                          </button>
                        )}
                        {!readOnly && (
                          <button
                            type="button"
                            aria-label={`刪除元件 ${tpl.name}`}
                            onClick={() => void onDeleteTemplate(tpl.id)}
                            className="p-1.5 rounded text-slate-400 hover:text-red-600 hover:bg-red-50 transition-colors shrink-0"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      </section>
    </div>
  );
};
