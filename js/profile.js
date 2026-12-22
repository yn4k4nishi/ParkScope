// Vertical cross-section chart of the selected camera.

import { $ } from "./state.js";
import { toRadians } from "./math.js";

function niceTickStep(maximum, targetCount = 4) {
  const roughStep = maximum / targetCount;
  const magnitude = 10 ** Math.floor(Math.log10(roughStep));
  const normalized = roughStep / magnitude;
  const multiplier = normalized <= 1 ? 1 : normalized <= 2 ? 2 : normalized <= 5 ? 5 : 10;
  return multiplier * magnitude;
}

// Ground distance shown for low cameras (m), and the tallest the plot area gets (px).
const BASE_DISTANCE = 20;

const MAX_PLOT_HEIGHT = 280;

export function updateCameraProfile(camera) {
  const height = camera.height;
  const tilt = toRadians(camera.pitch);
  const halfVerticalFov = toRadians(camera.verticalFov / 2);
  const upperAngle = tilt - halfVerticalFov;
  const lowerAngle = tilt + halfVerticalFov;
  const plot = { left: 48, right: 346, top: 20 };
  const plotWidth = plot.right - plot.left;
  const heightRangeFor = (distance) => {
    const upperHeight = upperAngle < 0 ? height + Math.tan(-upperAngle) * distance : height;
    return Math.max(height * 1.25, upperHeight * 1.1);
  };
  // Both axes share one scale. The chart shows 20 m of ground and grows taller with the camera,
  // up to MAX_PLOT_HEIGHT (a 15 m camera); higher cameras widen the ground range instead, so a
  // 50 m camera does not make the chart several screens tall.
  const scale = Math.min(plotWidth / BASE_DISTANCE, MAX_PLOT_HEIGHT / heightRangeFor(BASE_DISTANCE));
  const maxDistance = plotWidth / scale;
  const heightRange = heightRangeFor(maxDistance);
  const plotHeight = Math.max(146, heightRange * scale);
  plot.bottom = plot.top + plotHeight;
  const maxHeight = plotHeight / scale;
  const svgHeight = plot.bottom + 39;
  const cameraX = plot.left;
  const cameraY = plot.bottom - height * scale;
  const clipRay = (angle) => {
    const horizontal = Math.cos(angle);
    const vertical = -Math.sin(angle);
    const limits = [];
    if (horizontal > 0) limits.push(maxDistance / horizontal);
    else if (horizontal < 0) limits.push(0);
    if (vertical > 0) limits.push((maxHeight - height) / vertical);
    else if (vertical < 0) limits.push(-height / vertical);
    const distance = Math.max(0, Math.min(...limits));
    const altitude = Math.max(0, Math.min(maxHeight, height - Math.sin(angle) * distance));
    return {
      x: cameraX + horizontal * distance * scale,
      y: plot.bottom - altitude * scale
    };
  };
  const upperPoint = clipRay(upperAngle);
  const lowerPoint = clipRay(lowerAngle);
  const centerPoint = clipRay(tilt);
  const xStep = niceTickStep(maxDistance);
  const yStep = niceTickStep(maxHeight);
  const xDecimals = xStep < 1 ? 1 : 0;
  const yDecimals = yStep < 1 ? 1 : 0;
  let grid = "";

  for (let distance = 0; distance <= maxDistance; distance += xStep) {
    const x = cameraX + distance * scale;
    grid += `<line class="profile-gridline" x1="${x}" y1="${plot.top}" x2="${x}" y2="${plot.bottom}" />
      <text class="profile-tick" x="${x}" y="${plot.bottom + 13}">${distance.toFixed(xDecimals)}</text>`;
  }
  for (let altitude = 0; altitude <= maxHeight + yStep * 0.1; altitude += yStep) {
    const y = plot.bottom - altitude * scale;
    grid += `<line class="profile-gridline" x1="${plot.left}" y1="${y}" x2="${plot.right}" y2="${y}" />
      <text class="profile-tick profile-tick-y" x="${plot.left - 5}" y="${y + 3}">${altitude.toFixed(yDecimals)}</text>`;
  }

  const arcPoint = (angle, radius) => ({
    x: cameraX + Math.cos(angle) * radius,
    y: cameraY + Math.sin(angle) * radius
  });
  const tiltArcStart = arcPoint(0, 17);
  const tiltArcEnd = arcPoint(tilt, 17);
  const fovArcStart = arcPoint(upperAngle, 26);
  const fovArcEnd = arcPoint(lowerAngle, 26);
  const cameraProfile = $("cameraProfileGraphic");
  cameraProfile.setAttribute(
    "aria-label",
    `設置高さ${height}メートル、垂直画角${camera.verticalFov}度、チルト角${camera.pitch}度、パン角${camera.heading}度の垂直断面図`
  );
  $("profileVerticalFov").textContent = `${camera.verticalFov}°`;
  $("profileTilt").textContent = `${camera.pitch}°`;
  $("profilePan").textContent = `${camera.heading}°`;
  cameraProfile.innerHTML = `
    <svg class="camera-profile-svg" viewBox="0 0 360 ${svgHeight}" role="presentation">
      <title>高さと水平距離で表したカメラ視野</title>
      <g>${grid}</g>
      <path class="profile-coverage" d="M ${cameraX} ${cameraY} L ${upperPoint.x} ${upperPoint.y} L ${lowerPoint.x} ${lowerPoint.y} L ${cameraX} ${plot.bottom} Z" />
      <line class="profile-ray" x1="${cameraX}" y1="${cameraY}" x2="${upperPoint.x}" y2="${upperPoint.y}" />
      <line class="profile-ray" x1="${cameraX}" y1="${cameraY}" x2="${lowerPoint.x}" y2="${lowerPoint.y}" />
      <line class="profile-center-ray" x1="${cameraX}" y1="${cameraY}" x2="${centerPoint.x}" y2="${centerPoint.y}" />
      <path class="profile-angle-arc" d="M ${tiltArcStart.x} ${tiltArcStart.y} A 17 17 0 0 1 ${tiltArcEnd.x} ${tiltArcEnd.y}" />
      <path class="profile-angle-arc" d="M ${fovArcStart.x} ${fovArcStart.y} A 26 26 0 0 1 ${fovArcEnd.x} ${fovArcEnd.y}" />
      <line class="profile-axis" x1="${plot.left}" y1="${plot.top}" x2="${plot.left}" y2="${plot.bottom}" />
      <line class="profile-axis" x1="${plot.left}" y1="${plot.bottom}" x2="${plot.right}" y2="${plot.bottom}" />
      <rect class="profile-camera-body" x="${cameraX - 8}" y="${cameraY - 5}" width="13" height="9" rx="2" />
      <circle class="profile-lens" cx="${cameraX + 5}" cy="${cameraY - 0.5}" r="2" />
      <text class="profile-axis-label" x="10" y="95" transform="rotate(-90 10 95)">高さ (m)</text>
      <text class="profile-axis-label" x="197" y="${plot.bottom + 35}" text-anchor="middle">水平距離 (m)</text>
      ${upperAngle <= 0 ? `<text class="profile-warning" x="${plot.right}" y="${plot.top - 6}" text-anchor="end">上側境界は地平線を越えます</text>` : ""}
      ${lowerAngle >= Math.PI / 2 ? `<text class="profile-warning" x="${plot.right}" y="${plot.top + 8}" text-anchor="end">下側境界はカメラ背後です</text>` : ""}
    </svg>`;
}
