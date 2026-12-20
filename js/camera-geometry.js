// Pinhole camera model: field of view limits, ground projection and coverage metrics.

import { $, controls, getSelectedCamera, state } from "./state.js";
import { clamp, toRadians } from "./math.js";
import { cameraSourcePoint } from "./map-view.js";

function getPitchLimits(verticalFov) {
  const halfFov = verticalFov / 2;
  return {
    minimum: Math.max(20, Math.floor(halfFov) + 1),
    maximum: Math.min(75, Math.ceil(90 - halfFov) - 1)
  };
}

function getMaxVerticalFov(pitch) {
  return Math.min(120, Math.ceil(2 * Math.min(pitch, 90 - pitch)) - 1);
}

export function constrainCameraAngles(camera, changedControl) {
  if (changedControl === controls.pitch) {
    const pitchLimits = getPitchLimits(camera.verticalFov);
    camera.pitch = clamp(camera.pitch, pitchLimits.minimum, pitchLimits.maximum);
    camera.verticalFov = clamp(camera.verticalFov, 10, getMaxVerticalFov(camera.pitch));
  } else {
    camera.pitch = clamp(camera.pitch, 20, 75);
    camera.verticalFov = clamp(camera.verticalFov, 10, getMaxVerticalFov(camera.pitch));
    const pitchLimits = getPitchLimits(camera.verticalFov);
    camera.pitch = clamp(camera.pitch, pitchLimits.minimum, pitchLimits.maximum);
  }

  const pitchLimits = getPitchLimits(camera.verticalFov);
  controls.verticalFov.min = "10";
  controls.verticalFov.max = String(getMaxVerticalFov(camera.pitch));
  controls.pitch.min = String(pitchLimits.minimum);
  controls.pitch.max = String(pitchLimits.maximum);
  $("verticalFovMinLabel").textContent = "10°";
  $("verticalFovMaxLabel").textContent = `${controls.verticalFov.max}°`;
  $("pitchMinLabel").textContent = `水平から下向き ${pitchLimits.minimum}°`;
  $("pitchMaxLabel").textContent = `${pitchLimits.maximum}°`;
}

export function getCameraGeometry(camera) {
  const pitch = toRadians(camera.pitch);
  return {
    pitch,
    sinP: Math.sin(pitch),
    cosP: Math.cos(pitch),
    tanH: Math.tan(toRadians(camera.horizontalFov / 2)),
    tanV: Math.tan(toRadians(camera.verticalFov / 2)),
    height: camera.height
  };
}

// Pinhole projection of a normalized image point (sx: right, sy: up, both -1..1) onto the ground.
// Returns metres in the camera's ground frame: x to the right of the pan direction, y along it.
function projectImageToGround(geometry, sx, sy) {
  const { sinP, cosP, tanH, tanV, height } = geometry;
  const down = sinP - sy * tanV * cosP;
  if (down <= 1e-6) return null;
  const distance = height / down;
  return { x: distance * sx * tanH, y: distance * (cosP + sy * tanV * sinP) };
}

export function getMetrics(camera = getSelectedCamera()) {
  const geometry = getCameraGeometry(camera);
  const nearLeft = projectImageToGround(geometry, -1, -1);
  const farLeft = projectImageToGround(geometry, -1, 1);
  const centerDistance = camera.height / Math.tan(geometry.pitch);
  const width = (2 * camera.height * geometry.tanH) / geometry.sinP;
  const nearDistance = nearLeft.y;
  const farDistance = farLeft ? farLeft.y : Infinity;
  const nearWidth = -2 * nearLeft.x;
  const farWidth = farLeft ? -2 * farLeft.x : Infinity;
  const depth = farDistance - nearDistance;
  const area = ((nearWidth + farWidth) / 2) * depth;
  return {
    width, depth, area, centerDistance, nearDistance, farDistance, nearWidth, farWidth,
    spaces: Math.max(1, Math.floor(width / 2.5))
  };
}

export function getViewCameras(frame) {
  return state.cameras.map((camera) => {
    const point = cameraSourcePoint(frame, camera);
    const heading = toRadians(camera.heading);
    return {
      camera,
      ...getCameraGeometry(camera),
      pos: { x: point.x * frame.metersPerSourcePixel, y: point.y * frame.metersPerSourcePixel, z: camera.height },
      sinHeading: Math.sin(heading),
      cosHeading: Math.cos(heading)
    };
  });
}

// World point (metres, z up) to camera space: x right, y up, z forward (depth).
export function worldToCamera(view, point) {
  const dx = point.x - view.pos.x;
  const dy = point.y - view.pos.y;
  const right = dx * view.cosHeading + dy * view.sinHeading;
  const forward = dx * view.sinHeading - dy * view.cosHeading;
  const up = point.z - view.pos.z;
  return { x: right, y: forward * view.sinP + up * view.cosP, z: forward * view.cosP - up * view.sinP };
}

export function isInView(view, point) {
  const c = worldToCamera(view, point);
  return c.z > 1e-6 && Math.abs(c.x / (c.z * view.tanH)) <= 1 && Math.abs(c.y / (c.z * view.tanV)) <= 1;
}
