// Camera view rendering: the projected map image plus stalls and vehicles.

import { $, getSelectedCamera, state } from "./state.js";
import { clipPolygonToDepth, toRadians } from "./math.js";
import { getCameraGeometry, getViewCameras, worldToCamera } from "./camera-geometry.js";
import { boxPoint, findOccluders, getObstacleBoxes, getStallBasis, isCameraMountedOn, isRoofPointVisible, OBSTACLE_COLOR, ROOF_SAMPLES_ACROSS, ROOF_SAMPLES_ALONG, vehicleBox } from "./coverage.js";
import { getImageMetersPerSourcePixel, getMapFrame } from "./map-view.js";
import { getFocusRecordIndex } from "./parking.js";

const MAX_PREVIEW_PIXELS = 480000;

const MAX_SOURCE_IMAGE_SIDE = 4096;

export const previewRender = { frame: 0, sources: {} };

function getPreviewFrameSize(camera) {
  const viewport = $("previewViewport");
  const viewportWidth = viewport.clientWidth || 640;
  const viewportHeight = viewport.clientHeight || 360;
  const geometry = getCameraGeometry(camera);
  const aspectRatio = geometry.tanH / geometry.tanV;
  const width = Math.min(viewportWidth, viewportHeight * aspectRatio);
  return { width, height: width / aspectRatio };
}

export function updatePreviewFrameGeometry(camera) {
  const frameSize = getPreviewFrameSize(camera);
  for (const id of ["previewImageFrame"]) {
    const frame = $(id);
    frame.style.left = "50%";
    frame.style.top = "50%";
    frame.style.width = `${frameSize.width}px`;
    frame.style.height = `${frameSize.height}px`;
    frame.style.marginLeft = `${-frameSize.width / 2}px`;
    frame.style.marginTop = `${-frameSize.height / 2}px`;
  }
  schedulePreviewRender();
  return frameSize;
}

export function schedulePreviewRender() {
  if (previewRender.frame) return;
  previewRender.frame = window.requestAnimationFrame(() => {
    previewRender.frame = 0;
    renderPreview();
  });
}

function getImageSource(image) {
  if (!image.complete || !image.naturalWidth || !image.naturalHeight) return null;
  const cached = previewRender.sources[image.id];
  if (cached?.src === image.src) return cached;
  const scale = Math.min(1, MAX_SOURCE_IMAGE_SIDE / Math.max(image.naturalWidth, image.naturalHeight));
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(image.naturalWidth * scale));
  canvas.height = Math.max(1, Math.round(image.naturalHeight * scale));
  const context = canvas.getContext("2d", { willReadFrequently: true });
  context.drawImage(image, 0, 0, canvas.width, canvas.height);
  let pixels;
  try {
    pixels = context.getImageData(0, 0, canvas.width, canvas.height).data;
  } catch (error) {
    console.error("Failed to read map image pixels for the camera view", error);
    return null;
  }
  previewRender.sources[image.id] = {
    src: image.src,
    width: canvas.width,
    height: canvas.height,
    scale: canvas.width / image.naturalWidth,
    data: pixels
  };
  return previewRender.sources[image.id];
}

// Samples an image used as a top-down map. cameraX/cameraY: camera position in natural image pixels.
function createImageSampler(image, metersPerPixel, cameraX, cameraY) {
  const source = getImageSource(image);
  if (!source || !metersPerPixel) return null;
  const { width, height, data } = source;
  const pixelsPerMeter = source.scale / metersPerPixel;
  const originX = cameraX * source.scale - 0.5;
  const originY = cameraY * source.scale - 0.5;
  return (east, north, output, index) => {
    const x = originX + east * pixelsPerMeter;
    const y = originY - north * pixelsPerMeter;
    if (x < 0 || y < 0 || x > width - 1 || y > height - 1) {
      output[index] = 39; output[index + 1] = 57; output[index + 2] = 56;
      return;
    }
    const x0 = Math.floor(x);
    const y0 = Math.floor(y);
    const x1 = Math.min(width - 1, x0 + 1);
    const y1 = Math.min(height - 1, y0 + 1);
    const fx = x - x0;
    const fy = y - y0;
    const i00 = (y0 * width + x0) * 4;
    const i10 = (y0 * width + x1) * 4;
    const i01 = (y1 * width + x0) * 4;
    const i11 = (y1 * width + x1) * 4;
    for (let channel = 0; channel < 3; channel += 1) {
      const top = data[i00 + channel] + (data[i10 + channel] - data[i00 + channel]) * fx;
      const bottom = data[i01 + channel] + (data[i11 + channel] - data[i01 + channel]) * fx;
      output[index + channel] = top + (bottom - top) * fy;
    }
  };
}

function renderPreview() {
  const camera = getSelectedCamera();
  const frame = getPreviewFrameSize(camera);
  const uploadedImage = $("uploadedMapImage");
  const sampler = createImageSampler(
    uploadedImage,
    getImageMetersPerSourcePixel(),
    (camera.demoX / 100) * uploadedImage.naturalWidth,
    (camera.demoY / 100) * uploadedImage.naturalHeight
  );
  if (!sampler || frame.width < 1 || frame.height < 1) return;
  const resolution = Math.min(window.devicePixelRatio || 1, 2, Math.sqrt(MAX_PREVIEW_PIXELS / (frame.width * frame.height)));
  const width = Math.max(1, Math.round(frame.width * resolution));
  const height = Math.max(1, Math.round(frame.height * resolution));
  const canvas = $("previewImageCanvas");
  if (canvas.width !== width) canvas.width = width;
  if (canvas.height !== height) canvas.height = height;
  const context = canvas.getContext("2d");
  const imageData = context.createImageData(width, height);
  const output = imageData.data;
  const { sinP, cosP, tanH, tanV } = getCameraGeometry(camera);
  const heading = toRadians(camera.heading);
  const sinHeading = Math.sin(heading);
  const cosHeading = Math.cos(heading);
  for (let row = 0; row < height; row += 1) {
    const sy = 1 - (2 * row + 1) / height;
    const down = sinP - sy * tanV * cosP;
    const distance = down > 1e-6 ? camera.height / down : Infinity;
    const forward = distance * (cosP + sy * tanV * sinP);
    for (let column = 0; column < width; column += 1) {
      const index = (row * width + column) * 4;
      output[index + 3] = 255;
      if (!Number.isFinite(distance)) {
        output[index] = 160; output[index + 1] = 178; output[index + 2] = 180;
        continue;
      }
      const sx = (2 * column + 1) / width - 1;
      const right = distance * sx * tanH;
      sampler(right * cosHeading + forward * sinHeading, -right * sinHeading + forward * cosHeading, output, index);
    }
  }
  context.putImageData(imageData, 0, 0);
  drawSceneInPreview(context, camera, width, height, Math.max(1, 1.5 * resolution));
}

const STALL_PREVIEW_COLORS = {
  full: ["rgba(196, 240, 110, 0.22)", "#c4f06e"],
  partial: ["rgba(255, 181, 109, 0.22)", "#ffb56d"],
  none: ["rgba(239, 107, 107, 0.2)", "#ef6b6b"]
};

const VAN_COLOR = [222, 226, 224];

const TARGET_CAR_COLOR = [244, 197, 66];

const LIGHT_DIRECTION = { x: -0.45, y: 0.35, z: 0.82 };

// Project a world polygon (clipped at the near plane) to canvas pixels.
function traceWorldPolygon(context, view, points, width, height) {
  const clipped = clipPolygonToDepth(points.map((point) => worldToCamera(view, point)), 0.05);
  if (clipped.length < 3) return false;
  context.beginPath();
  clipped.forEach((point, index) => {
    const px = ((point.x / (point.z * view.tanH)) + 1) / 2 * width;
    const py = (1 - point.y / (point.z * view.tanV)) / 2 * height;
    if (index === 0) context.moveTo(px, py);
    else context.lineTo(px, py);
  });
  context.closePath();
  return true;
}

function shadeColor(color, normal) {
  const light = Math.max(0, normal.x * LIGHT_DIRECTION.x + normal.y * LIGHT_DIRECTION.y + normal.z * LIGHT_DIRECTION.z);
  const factor = 0.55 + 0.45 * light;
  return `rgb(${Math.round(color[0] * factor)}, ${Math.round(color[1] * factor)}, ${Math.round(color[2] * factor)})`;
}

// Faces of a vehicle box with outward normals (bottom omitted).
function vehicleFaces(box) {
  const { halfW: w, halfL: l, height: h } = box;
  const p = (a, b, z) => boxPoint(box, a, b, z);
  return [
    { normal: { x: 0, y: 0, z: 1 }, points: [p(-w, -l, h), p(w, -l, h), p(w, l, h), p(-w, l, h)], roof: true },
    { normal: { x: box.ux, y: box.uy, z: 0 }, points: [p(w, -l, 0), p(w, l, 0), p(w, l, h), p(w, -l, h)], side: true },
    { normal: { x: -box.ux, y: -box.uy, z: 0 }, points: [p(-w, l, 0), p(-w, -l, 0), p(-w, -l, h), p(-w, l, h)], side: true },
    { normal: { x: -box.vx, y: -box.vy, z: 0 }, points: [p(-w, -l, 0), p(w, -l, 0), p(w, -l, h), p(-w, -l, h)], end: true },
    { normal: { x: box.vx, y: box.vy, z: 0 }, points: [p(w, l, 0), p(-w, l, 0), p(-w, l, h), p(w, l, h)], end: true }
  ];
}

const hexToRgb = (hex) => [1, 3, 5].map((offset) => parseInt(hex.slice(offset, offset + 2), 16));

const OBSTACLE_PREVIEW_COLOR = hexToRgb(OBSTACLE_COLOR);

// Horizontal distance from the camera to the nearest point of a box footprint: a painter's
// order that also works for a large building next to small cars.
function footprintDistance(view, box) {
  const dx = view.pos.x - box.cx;
  const dy = view.pos.y - box.cy;
  const across = Math.max(0, Math.abs(dx * box.ux + dy * box.uy) - box.halfW);
  const along = Math.max(0, Math.abs(dx * box.vx + dy * box.vy) - box.halfL);
  return Math.hypot(across, along);
}

function drawVehicle(context, view, box, color, width, height, roofCells, windows = true) {
  for (const face of vehicleFaces(box)) {
    const a = face.points[0];
    const toCamera = { x: view.pos.x - a.x, y: view.pos.y - a.y, z: view.pos.z - a.z };
    if (face.normal.x * toCamera.x + face.normal.y * toCamera.y + face.normal.z * toCamera.z <= 0) continue;
    if (!traceWorldPolygon(context, view, face.points, width, height)) continue;
    context.fillStyle = shadeColor(face.roof ? color.map((c) => Math.min(255, c * 1.08)) : color, face.normal);
    context.fill();
    context.strokeStyle = "rgba(20, 24, 26, 0.55)";
    context.stroke();
    if (windows && !face.roof) {
      // window band in the upper part of the body
      const [b0, b1, , ] = face.points;
      const glassBottom = box.height * 0.58;
      const glassTop = box.height * 0.9;
      const inset = 0.12;
      const along = { x: b1.x - b0.x, y: b1.y - b0.y };
      const len = Math.hypot(along.x, along.y) || 1;
      const ix = (along.x / len) * inset;
      const iy = (along.y / len) * inset;
      const glass = [
        { x: b0.x + ix, y: b0.y + iy, z: glassBottom },
        { x: b1.x - ix, y: b1.y - iy, z: glassBottom },
        { x: b1.x - ix, y: b1.y - iy, z: glassTop },
        { x: b0.x + ix, y: b0.y + iy, z: glassTop }
      ];
      if (traceWorldPolygon(context, view, glass, width, height)) {
        context.fillStyle = "rgba(28, 36, 42, 0.85)";
        context.fill();
      }
    }
  }
  if (roofCells) {
    for (const cell of roofCells) {
      if (!traceWorldPolygon(context, view, cell.points, width, height)) continue;
      context.fillStyle = cell.visible ? "rgba(110, 220, 90, 0.85)" : "rgba(235, 80, 80, 0.85)";
      context.fill();
    }
  }
}

// Roof grid of the focused small car, coloured by visibility from this camera.
function roofCellsFor(view, box, occluders) {
  const cells = [];
  const cellW = (2 * box.halfW) / ROOF_SAMPLES_ACROSS;
  const cellL = (2 * box.halfL) / ROOF_SAMPLES_ALONG;
  for (let i = 0; i < ROOF_SAMPLES_ACROSS; i += 1) {
    for (let j = 0; j < ROOF_SAMPLES_ALONG; j += 1) {
      const a = -box.halfW + i * cellW;
      const b = -box.halfL + j * cellL;
      const center = boxPoint(box, a + cellW / 2, b + cellL / 2, box.height);
      const g = 0.06;
      cells.push({
        visible: isRoofPointVisible(view, center, occluders),
        points: [
          boxPoint(box, a + g, b + g, box.height + 0.005),
          boxPoint(box, a + cellW - g, b + g, box.height + 0.005),
          boxPoint(box, a + cellW - g, b + cellL - g, box.height + 0.005),
          boxPoint(box, a + g, b + cellL - g, box.height + 0.005)
        ]
      });
    }
  }
  return cells;
}

function drawSceneInPreview(context, camera, width, height, lineWidth) {
  const frame = getMapFrame();
  const stalls = state.parkingVisible ? state.parkingStalls : [];
  if (!frame || (!stalls.length && !state.obstacles.length)) return;
  const view = getViewCameras(frame).find((item) => item.camera === camera);
  if (!view) return;
  const m = frame.metersPerSourcePixel;
  context.save();
  context.lineWidth = lineWidth;
  context.lineJoin = "round";
  // stall outlines on the ground
  for (const stall of stalls) {
    const ground = stall.corners.map((corner) => ({ x: corner.x * m, y: corner.y * m, z: 0 }));
    if (!traceWorldPolygon(context, view, ground, width, height)) continue;
    const [fill, stroke] = STALL_PREVIEW_COLORS[stall.status];
    context.fillStyle = fill;
    context.strokeStyle = stroke;
    context.fill();
    context.stroke();
  }
  // vehicles (the focused stall holds the small car, every other stall a van: worst case) and obstacles
  const focusIndex = getFocusRecordIndex();
  const bases = stalls.map((stall) => getStallBasis(frame, stall.corners));
  const vans = bases.map((basis) => vehicleBox(basis, state.neighborVan));
  const obstacles = getObstacleBoxes(frame);
  const solids = bases.map((basis, index) => ({
    index,
    box: index === focusIndex ? vehicleBox(basis, state.targetCar) : vans[index]
  }));
  // an obstacle the camera is mounted on would fill the whole view
  for (const box of obstacles) {
    if (!isCameraMountedOn(view, box)) solids.push({ index: -1, box, obstacle: box.obstacle });
  }
  solids.forEach((solid) => { solid.distance = footprintDistance(view, solid.box); });
  solids.sort((a, b) => b.distance - a.distance);
  context.lineWidth = Math.max(1, lineWidth * 0.6);
  for (const solid of solids) {
    if (solid.obstacle) {
      drawVehicle(context, view, solid.box, OBSTACLE_PREVIEW_COLOR, width, height, null, false);
      continue;
    }
    const isFocus = solid.index === focusIndex;
    const cells = isFocus ? roofCellsFor(view, solid.box, findOccluders(view, solid.box, vans, solid.index, obstacles)) : null;
    drawVehicle(context, view, solid.box, isFocus ? TARGET_CAR_COLOR : VAN_COLOR, width, height, cells);
  }
  context.restore();
}
