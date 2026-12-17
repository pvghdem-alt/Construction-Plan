import type { Point2D } from '../types/floorplan';

export interface ViewportRectLike {
  left: number;
  top: number;
  width: number;
  height: number;
}

export interface PinchZoomParams {
  startZoom: number;
  startPan: Point2D;
  startPoints: readonly [Point2D, Point2D];
  currentPoints: readonly [Point2D, Point2D];
  viewportRect: ViewportRectLike;
  baseViewWidthCm: number;
  baseViewHeightCm: number;
  minZoom?: number;
  maxZoom?: number;
}

export interface PinchZoomResult {
  zoom: number;
  pan: Point2D;
}

/**
 * Compute new 2D SVG zoom and pan from a two-finger pinch gesture.
 * Keeps the world coordinate initially under the finger midpoint anchored
 * beneath the current finger midpoint while respecting preserveAspectRatio="xMidYMid meet".
 */
export function computePinchZoomTransform(params: PinchZoomParams): PinchZoomResult {
  const {
    startZoom,
    startPan,
    startPoints,
    currentPoints,
    viewportRect,
    baseViewWidthCm,
    baseViewHeightCm,
    minZoom = 0.35,
    maxZoom = 6,
  } = params;

  const startDist = Math.hypot(
    startPoints[1].x - startPoints[0].x,
    startPoints[1].y - startPoints[0].y
  );
  const currentDist = Math.hypot(
    currentPoints[1].x - currentPoints[0].x,
    currentPoints[1].y - currentPoints[0].y
  );

  if (
    startDist < 4 ||
    currentDist < 4 ||
    viewportRect.width <= 0 ||
    viewportRect.height <= 0 ||
    startZoom <= 0
  ) {
    return {
      zoom: startZoom,
      pan: { x: startPan.x, y: startPan.y },
    };
  }

  const nextZoom = Math.min(
    maxZoom,
    Math.max(minZoom, startZoom * (currentDist / startDist))
  );

  const startMidX = (startPoints[0].x + startPoints[1].x) * 0.5;
  const startMidY = (startPoints[0].y + startPoints[1].y) * 0.5;
  const curMidX = (currentPoints[0].x + currentPoints[1].x) * 0.5;
  const curMidY = (currentPoints[0].y + currentPoints[1].y) * 0.5;

  const rectCenterX = viewportRect.left + viewportRect.width * 0.5;
  const rectCenterY = viewportRect.top + viewportRect.height * 0.5;

  const baseCmPerPx = Math.max(
    baseViewWidthCm / viewportRect.width,
    baseViewHeightCm / viewportRect.height
  );

  const nextPanX =
    startPan.x +
    (curMidX - rectCenterX) * (baseCmPerPx / nextZoom) -
    (startMidX - rectCenterX) * (baseCmPerPx / startZoom);
  const nextPanY =
    startPan.y +
    (curMidY - rectCenterY) * (baseCmPerPx / nextZoom) -
    (startMidY - rectCenterY) * (baseCmPerPx / startZoom);

  return {
    zoom: nextZoom,
    pan: { x: nextPanX, y: nextPanY },
  };
}

export interface VirtualJoystickParams {
  centerClient: Point2D;
  pointerClient: Point2D;
  maxRadiusPx: number;
  deadzoneRatio?: number;
}

export interface VirtualJoystickResult {
  forwardInput: number;
  rightInput: number;
  magnitude: number;
  knobOffsetX: number;
  knobOffsetY: number;
}

/**
 * Convert pointer position relative to a virtual joystick pad center
 * into normalized first-person movement axes and clamped visual knob offsets.
 */
export function computeVirtualJoystickState(
  params: VirtualJoystickParams
): VirtualJoystickResult {
  const { centerClient, pointerClient, maxRadiusPx, deadzoneRatio = 0.12 } = params;
  if (maxRadiusPx <= 0) {
    return {
      forwardInput: 0,
      rightInput: 0,
      magnitude: 0,
      knobOffsetX: 0,
      knobOffsetY: 0,
    };
  }

  let dx = pointerClient.x - centerClient.x;
  let dy = pointerClient.y - centerClient.y;
  const dist = Math.hypot(dx, dy);

  if (dist > maxRadiusPx) {
    const clampScale = maxRadiusPx / dist;
    dx *= clampScale;
    dy *= clampScale;
  }

  const rawMag = Math.min(1, dist / maxRadiusPx);
  if (rawMag <= deadzoneRatio || dist < 1e-6) {
    return {
      forwardInput: 0,
      rightInput: 0,
      magnitude: 0,
      knobOffsetX: dx,
      knobOffsetY: dy,
    };
  }

  const effectiveMag = (rawMag - deadzoneRatio) / Math.max(1e-6, 1 - deadzoneRatio);
  const unitX = dx / Math.min(dist, maxRadiusPx);
  const unitY = dy / Math.min(dist, maxRadiusPx);

  return {
    forwardInput: -unitY * effectiveMag,
    rightInput: unitX * effectiveMag,
    magnitude: effectiveMag,
    knobOffsetX: dx,
    knobOffsetY: dy,
  };
}
