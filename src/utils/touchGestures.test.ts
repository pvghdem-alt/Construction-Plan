import assert from 'node:assert/strict';
import test from 'node:test';
import {
  computePinchZoomTransform,
  computeVirtualJoystickState,
} from './touchGestures';

function clientToWorld(params: {
  clientX: number;
  clientY: number;
  zoom: number;
  pan: { x: number; y: number };
  rect: { left: number; top: number; width: number; height: number };
  baseW: number;
  baseH: number;
  centerX: number;
  centerY: number;
}) {
  const { clientX, clientY, zoom, pan, rect, baseW, baseH, centerX, centerY } = params;
  const baseCmPerPx = Math.max(baseW / rect.width, baseH / rect.height);
  return {
    x: centerX - pan.x + (clientX - (rect.left + rect.width * 0.5)) * (baseCmPerPx / zoom),
    y: centerY - pan.y + (clientY - (rect.top + rect.height * 0.5)) * (baseCmPerPx / zoom),
  };
}

test('computePinchZoomTransform doubles zoom and anchors off-center world point', () => {
  const rect = { left: 0, top: 0, width: 400, height: 600 };
  const baseW = 800;
  const baseH = 800;
  const centerX = 200;
  const centerY = 150;
  const startZoom = 1;
  const startPan = { x: 25, y: -15 };
  const startPoints = [
    { x: 240, y: 360 },
    { x: 320, y: 440 },
  ] as const;
  // Spread 2x distance while keeping midpoint at (280, 400)
  const currentPoints = [
    { x: 200, y: 320 },
    { x: 360, y: 480 },
  ] as const;

  const beforeWorld = clientToWorld({
    clientX: 280,
    clientY: 400,
    zoom: startZoom,
    pan: startPan,
    rect,
    baseW,
    baseH,
    centerX,
    centerY,
  });

  const res = computePinchZoomTransform({
    startZoom,
    startPan,
    startPoints,
    currentPoints,
    viewportRect: rect,
    baseViewWidthCm: baseW,
    baseViewHeightCm: baseH,
  });

  assert.ok(Math.abs(res.zoom - 2) < 1e-6);

  const afterWorld = clientToWorld({
    clientX: 280,
    clientY: 400,
    zoom: res.zoom,
    pan: res.pan,
    rect,
    baseW,
    baseH,
    centerX,
    centerY,
  });

  assert.ok(Math.abs(afterWorld.x - beforeWorld.x) < 1e-6);
  assert.ok(Math.abs(afterWorld.y - beforeWorld.y) < 1e-6);
});

test('computePinchZoomTransform combines two-finger zoom and pan cleanly', () => {
  const rect = { left: 10, top: 20, width: 380, height: 700 };
  const baseW = 760;
  const baseH = 700;
  const centerX = 300;
  const centerY = 250;
  const startZoom = 1.5;
  const startPan = { x: 0, y: 0 };
  const startPoints = [
    { x: 150, y: 300 },
    { x: 250, y: 300 },
  ] as const;
  // Half distance (zoom * 0.5) AND move midpoint right by 40px, up by 30px
  const currentPoints = [
    { x: 215, y: 270 },
    { x: 265, y: 270 },
  ] as const;

  const startWorld = clientToWorld({
    clientX: 200,
    clientY: 300,
    zoom: startZoom,
    pan: startPan,
    rect,
    baseW,
    baseH,
    centerX,
    centerY,
  });

  const res = computePinchZoomTransform({
    startZoom,
    startPan,
    startPoints,
    currentPoints,
    viewportRect: rect,
    baseViewWidthCm: baseW,
    baseViewHeightCm: baseH,
  });

  assert.ok(Math.abs(res.zoom - 0.75) < 1e-6);

  const curWorldAtNewMid = clientToWorld({
    clientX: 240,
    clientY: 270,
    zoom: res.zoom,
    pan: res.pan,
    rect,
    baseW,
    baseH,
    centerX,
    centerY,
  });

  assert.ok(Math.abs(curWorldAtNewMid.x - startWorld.x) < 1e-6);
  assert.ok(Math.abs(curWorldAtNewMid.y - startWorld.y) < 1e-6);
});

test('computePinchZoomTransform clamps zoom bounds to [0.35, 6]', () => {
  const rect = { left: 0, top: 0, width: 400, height: 400 };
  const zoomedOut = computePinchZoomTransform({
    startZoom: 0.5,
    startPan: { x: 0, y: 0 },
    startPoints: [
      { x: 100, y: 200 },
      { x: 300, y: 200 },
    ],
    currentPoints: [
      { x: 185, y: 200 },
      { x: 215, y: 200 },
    ],
    viewportRect: rect,
    baseViewWidthCm: 400,
    baseViewHeightCm: 400,
  });
  assert.equal(zoomedOut.zoom, 0.35);

  const zoomedIn = computePinchZoomTransform({
    startZoom: 4,
    startPan: { x: 0, y: 0 },
    startPoints: [
      { x: 180, y: 200 },
      { x: 220, y: 200 },
    ],
    currentPoints: [
      { x: 100, y: 200 },
      { x: 300, y: 200 },
    ],
    viewportRect: rect,
    baseViewWidthCm: 400,
    baseViewHeightCm: 400,
  });
  assert.equal(zoomedIn.zoom, 6);
});

test('computeVirtualJoystickState maps directional vectors, deadzone, and radius clamping', () => {
  const center = { x: 80, y: 700 };

  const insideDeadzone = computeVirtualJoystickState({
    centerClient: center,
    pointerClient: { x: 82, y: 698 },
    maxRadiusPx: 42,
  });
  assert.equal(insideDeadzone.forwardInput, 0);
  assert.equal(insideDeadzone.rightInput, 0);
  assert.equal(insideDeadzone.magnitude, 0);

  const fullForward = computeVirtualJoystickState({
    centerClient: center,
    pointerClient: { x: 80, y: 600 },
    maxRadiusPx: 42,
  });
  assert.ok(Math.abs(fullForward.forwardInput - 1) < 1e-6);
  assert.ok(Math.abs(fullForward.rightInput) < 1e-6);
  assert.ok(Math.abs(fullForward.magnitude - 1) < 1e-6);
  assert.equal(fullForward.knobOffsetX, 0);
  assert.equal(fullForward.knobOffsetY, -42);

  const backRight = computeVirtualJoystickState({
    centerClient: center,
    pointerClient: { x: 80 + 42, y: 700 + 42 },
    maxRadiusPx: 42,
  });
  assert.ok(backRight.forwardInput < -0.65);
  assert.ok(backRight.rightInput > 0.65);
  assert.ok(Math.abs(Math.hypot(backRight.knobOffsetX, backRight.knobOffsetY) - 42) < 1e-6);
});
