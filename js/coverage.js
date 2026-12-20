// Parking stall geometry and the worst-case roof visibility check.

import { state } from "./state.js";
import { distanceToSegment2D, segmentHitsBox } from "./math.js";
import { getViewCameras, isInView } from "./camera-geometry.js";

function getRowCorners(row, frame) {
  const dx = row.end.x - row.start.x;
  const dy = row.end.y - row.start.y;
  const lengthPx = Math.hypot(dx, dy);
  if (lengthPx < 1e-6) return null;
  const ux = dx / lengthPx;
  const uy = dy / lengthPx;
  const stallWidth = row.width / frame.metersPerSourcePixel;
  const stallDepth = row.depth / frame.metersPerSourcePixel;
  const count = Math.max(1, Math.floor((lengthPx * frame.metersPerSourcePixel) / row.width + 1e-6));
  return {
    ux, uy,
    vx: -uy * row.side,
    vy: ux * row.side,
    stallWidth,
    stallDepth,
    count
  };
}

// Stalls of a row as quads in source pixels: [front start, front end, back end, back start].
export function getRowStalls(row, frame) {
  const basis = getRowCorners(row, frame);
  if (!basis) return [];
  const { ux, uy, vx, vy, stallWidth, stallDepth, count } = basis;
  const stalls = [];
  for (let index = 0; index < count; index += 1) {
    const p0 = { x: row.start.x + ux * stallWidth * index, y: row.start.y + uy * stallWidth * index };
    const p1 = { x: p0.x + ux * stallWidth, y: p0.y + uy * stallWidth };
    stalls.push([p0, p1, { x: p1.x + vx * stallDepth, y: p1.y + vy * stallDepth }, { x: p0.x + vx * stallDepth, y: p0.y + vy * stallDepth }]);
  }
  return stalls;
}

export function getRowOutline(row, frame) {
  const stalls = getRowStalls(row, frame);
  if (!stalls.length) return null;
  const last = stalls[stalls.length - 1];
  return [stalls[0][0], last[1], last[2], stalls[0][3]];
}

// Coverage check: the stall being judged holds state.targetCar, every other stall state.neighborVan.
export const VEHICLE_LIMITS = { length: [1, 12], width: [0.5, 3], height: [0.5, 4] };

export const ROOF_SAMPLES_ACROSS = 6;

export const ROOF_SAMPLES_ALONG = 10;

const OCCLUDER_SEARCH_RADIUS = 5;

// Stall axes in world metres (x east / y south of the source image): u along the row, v towards the back.
export function getStallBasis(frame, corners) {
  const m = frame.metersPerSourcePixel;
  const ux = corners[1].x - corners[0].x;
  const uy = corners[1].y - corners[0].y;
  const vx = corners[3].x - corners[0].x;
  const vy = corners[3].y - corners[0].y;
  const widthPx = Math.hypot(ux, uy) || 1;
  const depthPx = Math.hypot(vx, vy) || 1;
  return {
    cx: ((corners[0].x + corners[1].x + corners[2].x + corners[3].x) / 4) * m,
    cy: ((corners[0].y + corners[1].y + corners[2].y + corners[3].y) / 4) * m,
    ux: ux / widthPx, uy: uy / widthPx,
    vx: vx / depthPx, vy: vy / depthPx
  };
}

export function vehicleBox(basis, vehicle) {
  return { ...basis, halfW: vehicle.width / 2, halfL: vehicle.length / 2, height: vehicle.height };
}

export function boxPoint(box, across, along, z) {
  return { x: box.cx + box.ux * across + box.vx * along, y: box.cy + box.uy * across + box.vy * along, z };
}

function roofSamples(box) {
  const samples = [];
  for (let i = 0; i < ROOF_SAMPLES_ACROSS; i += 1) {
    for (let j = 0; j < ROOF_SAMPLES_ALONG; j += 1) {
      samples.push(boxPoint(
        box,
        ((i + 0.5) / ROOF_SAMPLES_ACROSS - 0.5) * 2 * box.halfW,
        ((j + 0.5) / ROOF_SAMPLES_ALONG - 0.5) * 2 * box.halfL,
        box.height
      ));
    }
  }
  return samples;
}

export function findOccluders(view, target, boxes, targetIndex) {
  const end = { x: target.cx, y: target.cy };
  return boxes.filter((box, index) =>
    index !== targetIndex && distanceToSegment2D({ x: box.cx, y: box.cy }, view.pos, end) < OCCLUDER_SEARCH_RADIUS);
}

export function isRoofPointVisible(view, point, occluders) {
  return isInView(view, point) && !occluders.some((box) => segmentHitsBox(view.pos, point, box));
}

// For each stall: share of the small car's roof seen by the best camera, with vans everywhere else.
export function computeRoofVisibility(frame, records) {
  const views = getViewCameras(frame);
  const bases = records.map((record) => getStallBasis(frame, record.corners));
  const vans = bases.map((basis) => vehicleBox(basis, state.neighborVan));
  records.forEach((record, index) => {
    const car = vehicleBox(bases[index], state.targetCar);
    const samples = roofSamples(car);
    let best = 0;
    let bestCamera = null;
    for (const view of views) {
      const occluders = findOccluders(view, car, vans, index);
      const visible = samples.filter((point) => isRoofPointVisible(view, point, occluders)).length;
      const ratio = visible / samples.length;
      if (ratio > best) {
        best = ratio;
        bestCamera = view.camera;
      }
    }
    record.ratio = best;
    record.bestCameraName = bestCamera?.name || null;
    record.status = best * 100 >= state.roofThreshold - 1e-9 ? "full" : best > 0 ? "partial" : "none";
  });
}
