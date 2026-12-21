// Parking stall and obstacle geometry, and the worst-case roof visibility check.

import { state } from "./state.js";
import { distanceToSegment2D, segmentHitsBox, toRadians } from "./math.js";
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

// ---- obstacles ----
// Anything that blocks the view (buildings, walls, poles, trees) modelled as a box standing on
// the ground. Like parking rows, the centre is stored in source pixels and the sizes in metres;
// angle is in degrees, clockwise from the image's x axis (width runs along it, depth across it).
export const OBSTACLE_DEFAULTS = { width: 5, depth: 5, height: 3 };

export const OBSTACLE_COLOR = "#c9b48f";

export const OBSTACLE_LIMITS = { width: [0.1, 300], depth: [0.1, 300], height: [0.1, 100], angle: [-180, 180] };

export function getObstacleAxes(obstacle) {
  const angle = toRadians(obstacle.angle);
  return { ux: Math.cos(angle), uy: Math.sin(angle), vx: -Math.sin(angle), vy: Math.cos(angle) };
}

// Footprint corners in source pixels: [-u-v, +u-v, +u+v, -u+v] (the first edge is the front).
export const OBSTACLE_CORNER_SIGNS = [[-1, -1], [1, -1], [1, 1], [-1, 1]];

export function getObstacleCorners(obstacle, frame) {
  const { ux, uy, vx, vy } = getObstacleAxes(obstacle);
  const halfW = obstacle.width / 2 / frame.metersPerSourcePixel;
  const halfD = obstacle.depth / 2 / frame.metersPerSourcePixel;
  return OBSTACLE_CORNER_SIGNS.map(([su, sv]) => ({
    x: obstacle.center.x + ux * halfW * su + vx * halfD * sv,
    y: obstacle.center.y + uy * halfW * su + vy * halfD * sv
  }));
}

// Obstacle as a box in world metres, the same shape vehicleBox() returns.
export function obstacleBox(obstacle, frame) {
  const m = frame.metersPerSourcePixel;
  return {
    ...getObstacleAxes(obstacle),
    cx: obstacle.center.x * m,
    cy: obstacle.center.y * m,
    halfW: obstacle.width / 2,
    halfL: obstacle.depth / 2,
    height: obstacle.height,
    obstacle
  };
}

export function getObstacleBoxes(frame) {
  return state.obstacles.map((obstacle) => obstacleBox(obstacle, frame));
}

function boxContainsPoint2D(box, point) {
  const dx = point.x - box.cx;
  const dy = point.y - box.cy;
  return Math.abs(dx * box.ux + dy * box.uy) <= box.halfW && Math.abs(dx * box.vx + dy * box.vy) <= box.halfL;
}

// A camera inside an obstacle and below its top is mounted on it (a pole, a wall): the obstacle
// does not hide anything from that camera. A camera above the top still looks over its edge.
export function isCameraMountedOn(view, box) {
  return view.pos.z <= box.height + 1e-6 && boxContainsPoint2D(box, view.pos);
}

export function findOccluders(view, target, boxes, targetIndex, obstacles = []) {
  const end = { x: target.cx, y: target.cy };
  const vans = boxes.filter((box, index) =>
    index !== targetIndex && distanceToSegment2D({ x: box.cx, y: box.cy }, view.pos, end) < OCCLUDER_SEARCH_RADIUS);
  return vans.concat(obstacles.filter((box) => !isCameraMountedOn(view, box)));
}

export function isRoofPointVisible(view, point, occluders) {
  return isInView(view, point) && !occluders.some((box) => segmentHitsBox(view.pos, point, box));
}

// For each stall: share of the small car's roof seen by the best camera, with vans everywhere else.
export function computeRoofVisibility(frame, records) {
  const views = getViewCameras(frame);
  const bases = records.map((record) => getStallBasis(frame, record.corners));
  const vans = bases.map((basis) => vehicleBox(basis, state.neighborVan));
  const obstacles = getObstacleBoxes(frame);
  records.forEach((record, index) => {
    const car = vehicleBox(bases[index], state.targetCar);
    const samples = roofSamples(car);
    let best = 0;
    let bestCamera = null;
    for (const view of views) {
      // The field-of-view test is cheap; the occluder search (every other stall) is not, so it
      // only runs when enough roof points are in view to beat the best camera so far.
      const inView = samples.filter((point) => isInView(view, point));
      if (inView.length <= best * samples.length) continue;
      const occluders = findOccluders(view, car, vans, index, obstacles);
      const visible = inView.filter((point) => !occluders.some((box) => segmentHitsBox(view.pos, point, box))).length;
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
