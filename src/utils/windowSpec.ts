import type { WindowSpec, WindowStyle } from '../types/floorplan';

export const ALL_WINDOW_STYLES: readonly WindowStyle[] = [
  'sliding',
  'fixed',
  'awning',
  'split_fixed_top_sliding',
];

export const WINDOW_STYLE_META: Record<
  WindowStyle,
  {
    label: string;
    shortLabel: string;
    interactable: boolean;
    description: string;
  }
> = {
  sliding: {
    label: '左右推拉窗',
    shortLabel: '左右推拉',
    interactable: true,
    description: '雙軌水平橫向推拉開關，可於 3D 點擊推開',
  },
  fixed: {
    label: '單一固定窗',
    shortLabel: '單一固定',
    interactable: false,
    description: '整片固定式採光玻璃，不可開啟',
  },
  awning: {
    label: '外推窗',
    shortLabel: '外推窗',
    interactable: true,
    description: '上懸鉸鏈向外側推開，可於 3D 點擊推開',
  },
  split_fixed_top_sliding: {
    label: '上固定下推拉窗',
    shortLabel: '上固下推拉',
    interactable: true,
    description: '上層固定氣窗（可調高度）＋下層左右推拉窗',
  },
};

export function isValidWindowStyle(val: unknown): val is WindowStyle {
  return (
    val === 'sliding' ||
    val === 'fixed' ||
    val === 'awning' ||
    val === 'split_fixed_top_sliding'
  );
}

/**
 * Computes valid upper-fixed-pane bounds and clamps requested height in cm
 * so both upper fixed glazing and lower sliding sashes remain structurally valid.
 */
export function getFixedTopHeightBoundsCm(totalWindowHeightCm: number): {
  minCm: number;
  maxCm: number;
  defaultCm: number;
} {
  const safeTotal = Math.max(30, Number.isFinite(totalWindowHeightCm) ? totalWindowHeightCm : 130);
  const minCm = Math.round(Math.min(15, Math.max(8, safeTotal * 0.15)) * 10) / 10;
  const maxCm =
    Math.round(
      Math.max(minCm, safeTotal - Math.min(25, Math.max(12, safeTotal * 0.25))) * 10
    ) / 10;
  const defaultCm =
    Math.round(Math.min(maxCm, Math.max(minCm, Math.round(safeTotal * 0.32))) * 10) / 10;
  return { minCm, maxCm, defaultCm };
}

export function clampFixedTopHeightCm(
  rawHeightCm: unknown,
  totalWindowHeightCm: number
): number {
  const { minCm, maxCm, defaultCm } = getFixedTopHeightBoundsCm(totalWindowHeightCm);
  if (typeof rawHeightCm !== 'number' || !Number.isFinite(rawHeightCm)) {
    return defaultCm;
  }
  const rounded = Math.round(rawHeightCm * 10) / 10;
  return Math.max(minCm, Math.min(maxCm, rounded));
}

export function sanitizeWindowSpec(
  raw: unknown,
  totalWindowHeightCm = 130
): WindowSpec {
  if (!raw || typeof raw !== 'object') {
    return { style: 'sliding' };
  }
  const rec = raw as Record<string, unknown>;
  const style: WindowStyle = isValidWindowStyle(rec.style) ? rec.style : 'sliding';
  if (style === 'split_fixed_top_sliding') {
    return {
      style,
      fixedTopHeightCm: clampFixedTopHeightCm(rec.fixedTopHeightCm, totalWindowHeightCm),
    };
  }
  return { style };
}

export function resolveWindowSpec(el: {
  windowSpec?: WindowSpec;
  heightCm: number;
}): { style: WindowStyle; fixedTopHeightCm: number } {
  const clean = sanitizeWindowSpec(el.windowSpec, el.heightCm);
  return {
    style: clean.style,
    fixedTopHeightCm: clampFixedTopHeightCm(
      el.windowSpec?.fixedTopHeightCm ?? clean.fixedTopHeightCm,
      el.heightCm
    ),
  };
}

export function computeWindowSplitHeightsCm(
  totalWindowHeightCm: number,
  fixedTopHeightCm?: number
): { topFixedCm: number; bottomSlidingCm: number } {
  const safeTotal = Math.max(30, Number.isFinite(totalWindowHeightCm) ? totalWindowHeightCm : 130);
  const topFixedCm = clampFixedTopHeightCm(fixedTopHeightCm, safeTotal);
  const bottomSlidingCm = Math.max(10, Math.round((safeTotal - topFixedCm) * 10) / 10);
  return { topFixedCm, bottomSlidingCm };
}

export function getWindowStyleLabel(
  spec?: WindowSpec,
  options?: { short?: boolean; totalHeightCm?: number }
): string {
  const style: WindowStyle = spec && isValidWindowStyle(spec.style) ? spec.style : 'sliding';
  const meta = WINDOW_STYLE_META[style];
  if (
    style === 'split_fixed_top_sliding' &&
    typeof spec?.fixedTopHeightCm === 'number' &&
    Number.isFinite(spec.fixedTopHeightCm)
  ) {
    const topH =
      options?.totalHeightCm !== undefined
        ? clampFixedTopHeightCm(spec.fixedTopHeightCm, options.totalHeightCm)
        : Math.round(spec.fixedTopHeightCm * 10) / 10;
    return options?.short ? `上固${topH}cm/下推拉` : `上固定(${topH}cm)＋下推拉窗`;
  }
  return options?.short ? meta.shortLabel : meta.label;
}

export function isWindowInteractable(spec?: WindowSpec): boolean {
  const style: WindowStyle = spec && isValidWindowStyle(spec.style) ? spec.style : 'sliding';
  return WINDOW_STYLE_META[style].interactable;
}
