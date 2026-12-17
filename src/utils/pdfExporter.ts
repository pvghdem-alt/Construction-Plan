import { jsPDF } from 'jspdf';
import type {
  FloorplanProject,
  SolvedElementPlacement,
  SolvedFloorplan,
} from '../types/floorplan';
import {
  buildElevationSvgString,
  buildFloorplan2DSvgString,
} from './drawingSvgExport';
import { formatDimension } from './floorplanGeometry';
import { renderOffscreen3DViewsBatch } from './threeSceneBuilder';
import { MULTI_ANGLE_3D_VIEWS, type MultiAngle3DPreset } from './threeSectionCamera';

export interface PdfExportInput {
  project: FloorplanProject;
  solved: SolvedFloorplan;
  placements: SolvedElementPlacement[];
  selectedEdgeId: string | null;
  selectedElementId: string | null;
  showDimensions3D: boolean;
  /** Optional live 3D capture callback if 3D viewport is currently mounted */
  captureLive3DPng?: (() => string | null) | null;
}

const SHEET_W = 2480;
const SHEET_H = 1754;
const HEADER_H = 132;
const MARGIN = 56;

function loadImageFromSvg(svgString: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const blob = new Blob([svgString], { type: 'image/svg+xml;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const img = new Image();
    img.onload = () => {
      URL.revokeObjectURL(url);
      resolve(img);
    };
    img.onerror = (err) => {
      URL.revokeObjectURL(url);
      reject(err);
    };
    img.src = url;
  });
}

function loadImageFromDataUrl(dataUrl: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = (err) => reject(err);
    img.src = dataUrl;
  });
}

function drawSheetHeaderAndFrame(
  ctx: CanvasRenderingContext2D,
  options: {
    projectName: string;
    sheetTitle: string;
    sheetSubtitle: string;
    pageNumber: number;
    totalPages: number;
    metricsLine: string;
  }
) {
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, SHEET_W, SHEET_H);

  // Outer architectural frame
  ctx.strokeStyle = '#cbd5e1';
  ctx.lineWidth = 3;
  ctx.strokeRect(MARGIN, MARGIN, SHEET_W - MARGIN * 2, SHEET_H - MARGIN * 2);

  // Top title block bar
  ctx.fillStyle = '#f8fafc';
  ctx.fillRect(MARGIN, MARGIN, SHEET_W - MARGIN * 2, HEADER_H);
  ctx.strokeStyle = '#cbd5e1';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(MARGIN, MARGIN + HEADER_H);
  ctx.lineTo(SHEET_W - MARGIN, MARGIN + HEADER_H);
  ctx.stroke();

  // Left: Project & Sheet Title
  ctx.fillStyle = '#0f172a';
  ctx.font = '700 42px "Noto Sans TC", "PingFang TC", "Microsoft JhengHei", sans-serif';
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  ctx.fillText(options.sheetTitle, MARGIN + 34, MARGIN + 48);

  ctx.fillStyle = '#475569';
  ctx.font = '500 24px "Noto Sans TC", "PingFang TC", "Microsoft JhengHei", sans-serif';
  ctx.fillText(
    `${options.projectName} · ${options.sheetSubtitle}`,
    MARGIN + 34,
    MARGIN + 98
  );

  // Right: Architectural metadata & page number
  ctx.textAlign = 'right';
  ctx.fillStyle = '#1e293b';
  ctx.font = '700 28px "Noto Sans TC", monospace';
  ctx.fillText(
    `圖頁 ${options.pageNumber} / ${options.totalPages}`,
    SHEET_W - MARGIN - 34,
    MARGIN + 46
  );

  ctx.fillStyle = '#64748b';
  ctx.font = '500 22px "Noto Sans TC", monospace';
  ctx.fillText(options.metricsLine, SHEET_W - MARGIN - 34, MARGIN + 96);

  // Bottom-right subtle date stamp
  ctx.textAlign = 'right';
  ctx.fillStyle = '#94a3b8';
  ctx.font = '500 20px "Noto Sans TC", sans-serif';
  const dateStr = new Date().toLocaleDateString('zh-TW');
  ctx.fillText(`圖稿空間轉換器匯出 · ${dateStr}`, SHEET_W - MARGIN - 24, SHEET_H - MARGIN - 18);
}

function composeArchitecturalSheet(
  img: HTMLImageElement,
  options: {
    projectName: string;
    sheetTitle: string;
    sheetSubtitle: string;
    pageNumber: number;
    totalPages: number;
    metricsLine: string;
  }
): string {
  const canvas = document.createElement('canvas');
  canvas.width = SHEET_W;
  canvas.height = SHEET_H;
  const ctx = canvas.getContext('2d')!;

  drawSheetHeaderAndFrame(ctx, options);

  // Content viewport area (aspect-fit centered)
  const contentX = MARGIN + 24;
  const contentY = MARGIN + HEADER_H + 24;
  const contentW = SHEET_W - (MARGIN + 24) * 2;
  const contentH = SHEET_H - MARGIN - 38 - contentY;

  const imgW = img.naturalWidth || img.width || 1600;
  const imgH = img.naturalHeight || img.height || 1000;
  const scale = Math.min(contentW / imgW, contentH / imgH);
  const drawW = imgW * scale;
  const drawH = imgH * scale;
  const drawX = contentX + (contentW - drawW) * 0.5;
  const drawY = contentY + (contentH - drawH) * 0.5;

  ctx.drawImage(img, drawX, drawY, drawW, drawH);

  return canvas.toDataURL('image/jpeg', 0.92);
}

function composeMultiAngle3DSheet(
  panels: Array<{
    img: HTMLImageElement;
    title: string;
    shortTag: string;
  }>,
  options: {
    projectName: string;
    sheetTitle: string;
    sheetSubtitle: string;
    pageNumber: number;
    totalPages: number;
    metricsLine: string;
  }
): string {
  const canvas = document.createElement('canvas');
  canvas.width = SHEET_W;
  canvas.height = SHEET_H;
  const ctx = canvas.getContext('2d')!;

  drawSheetHeaderAndFrame(ctx, options);

  const contentX = MARGIN + 28;
  const contentY = MARGIN + HEADER_H + 24;
  const contentW = SHEET_W - (MARGIN + 28) * 2;
  const contentH = SHEET_H - MARGIN - 42 - contentY;

  const cols = 2;
  const rows = 2;
  const gapX = 28;
  const gapY = 24;
  const cellW = (contentW - gapX * (cols - 1)) / cols;
  const cellH = (contentH - gapY * (rows - 1)) / rows;
  const labelBarH = 48;

  panels.slice(0, 4).forEach((panel, idx) => {
    const col = idx % cols;
    const row = Math.floor(idx / cols);
    const x = contentX + col * (cellW + gapX);
    const y = contentY + row * (cellH + gapY);

    // Panel container background & frame
    ctx.fillStyle = '#eff3f8';
    ctx.fillRect(x, y, cellW, cellH);

    // Header strip per 3D view
    ctx.fillStyle = '#f8fafc';
    ctx.fillRect(x, y, cellW, labelBarH);
    ctx.strokeStyle = '#cbd5e1';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(x, y + labelBarH);
    ctx.lineTo(x + cellW, y + labelBarH);
    ctx.stroke();

    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = '#1d4ed8';
    ctx.font = '700 22px "Noto Sans TC", monospace';
    ctx.fillText(panel.shortTag, x + 18, y + labelBarH * 0.5);

    ctx.fillStyle = '#0f172a';
    ctx.font = '700 24px "Noto Sans TC", "PingFang TC", "Microsoft JhengHei", sans-serif';
    ctx.fillText(panel.title, x + 84, y + labelBarH * 0.5);

    const viewY = y + labelBarH + 4;
    const viewH = cellH - labelBarH - 8;
    const viewW = cellW - 8;
    const imgW = panel.img.naturalWidth || panel.img.width || 1600;
    const imgH = panel.img.naturalHeight || panel.img.height || 1080;
    const scale = Math.min(viewW / imgW, viewH / imgH);
    const drawW = imgW * scale;
    const drawH = imgH * scale;
    const drawX = x + 4 + (viewW - drawW) * 0.5;
    const drawY = viewY + (viewH - drawH) * 0.5;
    ctx.drawImage(panel.img, drawX, drawY, drawW, drawH);

    ctx.strokeStyle = '#cbd5e1';
    ctx.lineWidth = 2;
    ctx.strokeRect(x, y, cellW, cellH);
  });

  return canvas.toDataURL('image/jpeg', 0.92);
}

interface PendingPdfSheet {
  sheetTitle: string;
  sheetSubtitle: string;
  render: (pageNumber: number, totalPages: number) => string;
}

export async function renderFloorplanPdfSheets(
  input: PdfExportInput
): Promise<{ sheets: string[]; fileName: string }> {
  const {
    project,
    solved,
    placements,
    selectedEdgeId,
    selectedElementId,
    showDimensions3D,
    captureLive3DPng,
  } = input;

  const sectionLines = project.sectionLines ?? [];
  const metricsLine = `地板 ${solved.areaSqMeters.toFixed(2)} m² (${solved.areaPing.toFixed(2)} 坪) · 周長 ${formatDimension(solved.perimeterCm, project.unit)} · 天花 ${formatDimension(project.ceilingHeightCm, project.unit)}`;

  // Allow React to paint the "匯出中..." loading state before WebGL batch capture
  await new Promise<void>((resolve) => setTimeout(resolve, 16));

  const liveHero3D = captureLive3DPng?.() ?? null;
  const presetsToRender: Array<{ preset: MultiAngle3DPreset; showDimensions?: boolean }> = [
    ...(!liveHero3D ? [{ preset: 'se' as const, showDimensions: showDimensions3D }] : []),
    ...MULTI_ANGLE_3D_VIEWS.map((v) => ({ preset: v.preset, showDimensions: false })),
  ];

  const batch3D = renderOffscreen3DViewsBatch(
    {
      project,
      solved,
      placements,
      selectedEdgeId,
      selectedElementId,
      wallTransparent: false,
      showCeiling: false,
      showWireframe: true,
      showDimensions: showDimensions3D,
    },
    {
      presets: presetsToRender,
      sectionLines,
      width: 1600,
      height: 1080,
    }
  );

  const pending: PendingPdfSheet[] = [];

  // 1. 2D Floorplan
  const svg2D = buildFloorplan2DSvgString(project, solved, placements);
  const img2D = await loadImageFromSvg(svg2D);
  pending.push({
    sheetTitle: '2D 等比例空間平面圖',
    sheetSubtitle:
      sectionLines.length > 0
        ? `含 ${sectionLines.length} 道剖面線標示`
        : '建築牆線、門窗與家具配置',
    render: (pageNumber, totalPages) =>
      composeArchitecturalSheet(img2D, {
        projectName: project.projectName,
        sheetTitle: '2D 等比例空間平面圖',
        sheetSubtitle:
          sectionLines.length > 0
            ? `含 ${sectionLines.length} 道剖面線標示`
            : '建築牆線、門窗與家具配置',
        pageNumber,
        totalPages,
        metricsLine,
      }),
  });

  // 2. Hero 3D Perspective
  const heroPng = liveHero3D ?? batch3D.presetPngs.se ?? null;
  if (heroPng) {
    const imgHero = await loadImageFromDataUrl(heroPng);
    const subtitle = liveHero3D
      ? showDimensions3D
        ? '目前 3D 檢視視角（含尺寸標示）'
        : '目前 3D 檢視視角（純淨空間模型）'
      : showDimensions3D
        ? '東南角主鳥瞰透視（含 3D 尺寸標示）'
        : '東南角主鳥瞰透視（純淨空間模型）';
    pending.push({
      sheetTitle: '3D 立體空間主透視圖',
      sheetSubtitle: subtitle,
      render: (pageNumber, totalPages) =>
        composeArchitecturalSheet(imgHero, {
          projectName: project.projectName,
          sheetTitle: '3D 立體空間主透視圖',
          sheetSubtitle: subtitle,
          pageNumber,
          totalPages,
          metricsLine,
        }),
    });
  }

  // 3. Multi-Angle 3D Overview (NE, NW, SW, TOP)
  const multiPanels: Array<{ img: HTMLImageElement; title: string; shortTag: string }> = [];
  for (const view of MULTI_ANGLE_3D_VIEWS) {
    const png = batch3D.presetPngs[view.preset];
    if (!png) continue;
    const img = await loadImageFromDataUrl(png);
    multiPanels.push({ img, title: view.title, shortTag: view.shortTag });
  }
  if (multiPanels.length > 0) {
    pending.push({
      sheetTitle: '3D 多角度空間視角總覽',
      sheetSubtitle: '東北角、西北角、西南角鳥瞰與垂直俯視全景',
      render: (pageNumber, totalPages) =>
        composeMultiAngle3DSheet(multiPanels, {
          projectName: project.projectName,
          sheetTitle: '3D 多角度空間視角總覽',
          sheetSubtitle: '東北角、西北角、西南角鳥瞰與垂直俯視全景',
          pageNumber,
          totalPages,
          metricsLine,
        }),
    });
  }

  // 4..N. For each Section Line: 2D Architectural Elevation + 3D Section Cutaway View
  for (const sec of sectionLines) {
    const svgElev = buildElevationSvgString(project, solved, placements, sec);
    const imgElev = await loadImageFromSvg(svgElev);
    pending.push({
      sheetTitle: `空間剖面立面圖 (${sec.label})`,
      sheetSubtitle: '門窗尺寸、窗台高度與家具立面投影',
      render: (pageNumber, totalPages) =>
        composeArchitecturalSheet(imgElev, {
          projectName: project.projectName,
          sheetTitle: `空間剖面立面圖 (${sec.label})`,
          sheetSubtitle: '門窗尺寸、窗台高度與家具立面投影',
          pageNumber,
          totalPages,
          metricsLine,
        }),
    });

    const sec3DPng = batch3D.sectionPngs[sec.id];
    if (sec3DPng) {
      const imgSec3D = await loadImageFromDataUrl(sec3DPng);
      pending.push({
        sheetTitle: `3D 空間剖面透視圖 (${sec.label})`,
        sheetSubtitle: `沿剖面線 ${sec.label} 剖切 · 觀看方向 3D 立體實景`,
        render: (pageNumber, totalPages) =>
          composeArchitecturalSheet(imgSec3D, {
            projectName: project.projectName,
            sheetTitle: `3D 空間剖面透視圖 (${sec.label})`,
            sheetSubtitle: `沿剖面線 ${sec.label} 剖切 · 觀看方向 3D 立體實景`,
            pageNumber,
            totalPages,
            metricsLine,
          }),
      });
    }
  }

  const totalPages = pending.length;
  const sheets = pending.map((item, idx) => item.render(idx + 1, totalPages));
  const safeName = (project.projectName || 'floorplan').replace(/[\\/:*?"<>|]/g, '_');
  const fileName = `${safeName}-完整圖面.pdf`;

  return { sheets, fileName };
}

export async function exportFloorplanBundlePdf(
  input: PdfExportInput
): Promise<{ pageCount: number; fileName: string }> {
  const { sheets, fileName } = await renderFloorplanPdfSheets(input);

  const pdf = new jsPDF({
    orientation: 'landscape',
    unit: 'mm',
    format: 'a4',
    compress: true,
  });

  sheets.forEach((sheetDataUrl, idx) => {
    if (idx > 0) {
      pdf.addPage('a4', 'landscape');
    }
    pdf.addImage(sheetDataUrl, 'JPEG', 0, 0, 297, 210, undefined, 'FAST');
  });

  pdf.save(fileName);

  return { pageCount: sheets.length, fileName };
}
