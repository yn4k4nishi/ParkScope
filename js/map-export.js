// Export the image map as a PNG: the aerial image at its full resolution with the stalls,
// obstacles, coverage areas and cameras drawn on top, plus a footer with the coverage summary.

import { $, cameraColor, showToast, state } from "./state.js";
import { toRadians } from "./math.js";
import { getObstacleCorners, OBSTACLE_COLOR } from "./coverage.js";
import { getConeShape } from "./cameras.js";
import { cameraSourcePoint, getMapFrame } from "./map-view.js";

// Browsers refuse (or silently blank) very large canvases; larger images are scaled down.
const MAX_SIDE = 8192;

const STALL_COLORS = { full: "#c4f06e", partial: "#ffb56d", none: "#ef6b6b" };

const STATUS_LABELS = { full: "OK", partial: "不足", none: "映らない" };

const SANS = '"DM Sans", "Noto Sans JP", sans-serif';

const MONO = '"DM Mono", "Noto Sans JP", monospace';

function tracePolygon(context, points) {
  context.beginPath();
  points.forEach((point, index) => {
    if (index === 0) context.moveTo(point.x, point.y);
    else context.lineTo(point.x, point.y);
  });
  context.closePath();
}

// Coverage outline of a camera in source pixels, as drawn on the map.
function coveragePolygon(frame, camera, center) {
  const pixelsPerMeter = 1 / frame.metersPerSourcePixel;
  const image = $("uploadedMapImage");
  const reach = Math.hypot(image.naturalWidth, image.naturalHeight);
  const { points } = getConeShape(camera, pixelsPerMeter, reach);
  // local x is to the camera's right, y forward; heading 0° is north (up), clockwise
  const heading = toRadians(camera.heading);
  const right = { x: Math.cos(heading), y: Math.sin(heading) };
  const forward = { x: Math.sin(heading), y: -Math.cos(heading) };
  return points.map((point) => ({
    x: center.x + right.x * point.x + forward.x * point.y,
    y: center.y + right.y * point.x + forward.y * point.y
  }));
}

function drawStalls(context, unit) {
  for (const stall of state.parkingStalls) {
    const color = STALL_COLORS[stall.status];
    tracePolygon(context, stall.corners);
    context.globalAlpha = 0.5;
    context.fillStyle = color;
    context.fill();
    context.globalAlpha = 1;
    context.lineWidth = 1.2 * unit;
    context.strokeStyle = color;
    context.stroke();
  }
}

function drawObstacles(context, frame, unit) {
  for (const obstacle of state.obstacles) {
    tracePolygon(context, getObstacleCorners(obstacle, frame));
    context.globalAlpha = 0.45;
    context.fillStyle = OBSTACLE_COLOR;
    context.fill();
    context.globalAlpha = 1;
    context.lineWidth = 1.5 * unit;
    context.strokeStyle = OBSTACLE_COLOR;
    context.stroke();
  }
}

function drawCoverage(context, frame, unit) {
  for (const camera of state.cameras) {
    const color = cameraColor(camera);
    const polygon = coveragePolygon(frame, camera, cameraSourcePoint(frame, camera));
    if (polygon.length < 3) continue;
    tracePolygon(context, polygon);
    context.globalAlpha = 0.06;
    context.fillStyle = color;
    context.fill();
    context.globalAlpha = 1;
    // dark outline under the dashed line, as on screen
    context.setLineDash([]);
    context.lineWidth = 3.5 * unit;
    context.strokeStyle = "rgba(11, 18, 20, 0.55)";
    context.stroke();
    context.setLineDash([7 * unit, 4 * unit]);
    context.lineWidth = 1.8 * unit;
    context.strokeStyle = color;
    context.stroke();
    context.setLineDash([]);
  }
}

function drawCameras(context, frame, unit) {
  context.textBaseline = "middle";
  context.font = `500 ${10 * unit}px ${MONO}`;
  for (const camera of state.cameras) {
    const color = cameraColor(camera);
    const { x, y } = cameraSourcePoint(frame, camera);
    context.beginPath();
    context.arc(x, y, 6 * unit, 0, Math.PI * 2);
    context.fillStyle = "#17231d";
    context.fill();
    context.lineWidth = 2.5 * unit;
    context.strokeStyle = color;
    context.stroke();
    context.beginPath();
    context.arc(x, y, 2.5 * unit, 0, Math.PI * 2);
    context.fillStyle = color;
    context.fill();
    // name tag to the right of the marker
    const label = camera.name;
    const padX = 5 * unit;
    const tagX = x + 11 * unit;
    const tagHeight = 16 * unit;
    const tagWidth = context.measureText(label).width + padX * 2;
    context.fillStyle = "rgba(23, 35, 29, 0.88)";
    context.beginPath();
    context.roundRect(tagX, y - tagHeight / 2, tagWidth, tagHeight, 3 * unit);
    context.fill();
    context.lineWidth = 1 * unit;
    context.strokeStyle = color;
    context.stroke();
    context.fillStyle = color;
    context.fillText(label, tagX + padX, y + 0.5 * unit);
  }
}

// Footer: project name and date on the left, coverage summary and legend on the right.
function drawFooter(context, top, width, height, unit) {
  context.fillStyle = "#10191c";
  context.fillRect(0, top, width, height);
  const middle = top + height / 2;
  const pad = 16 * unit;
  context.textBaseline = "middle";

  context.fillStyle = "#eef3ee";
  context.font = `600 ${15 * unit}px ${SANS}`;
  context.fillText(state.projectName || "UNTITLED PROJECT", pad, middle - 9 * unit);
  context.fillStyle = "#8d9b99";
  context.font = `${10 * unit}px ${MONO}`;
  const date = new Date().toLocaleString("ja-JP", { dateStyle: "medium", timeStyle: "short" });
  const scale = state.imageCalibration ? "縮尺校正済み" : "縮尺未校正";
  context.fillText(`PARKSCOPE · ${date} · ${scale} · カメラ ${state.cameras.length}台`, pad, middle + 10 * unit);

  // right side, laid out from the right edge
  const counts = { full: 0, partial: 0, none: 0 };
  for (const stall of state.parkingStalls) counts[stall.status] += 1;
  const total = state.parkingStalls.length;
  let x = width - pad;
  const drawRight = (text, font, color) => {
    context.font = font;
    const textWidth = context.measureText(text).width;
    x -= textWidth;
    context.fillStyle = color;
    context.fillText(text, x, middle);
    return textWidth;
  };
  if (total) {
    for (const status of ["none", "partial", "full"]) {
      drawRight(`${STATUS_LABELS[status]} ${counts[status]}`, `${11 * unit}px ${SANS}`, "#dfe7df");
      x -= 6 * unit;
      const size = 10 * unit;
      x -= size;
      context.globalAlpha = 0.75;
      context.fillStyle = STALL_COLORS[status];
      context.fillRect(x, middle - size / 2, size, size);
      context.globalAlpha = 1;
      x -= 16 * unit;
    }
    const rate = Math.round((counts.full / total) * 100);
    drawRight(`${counts.full} / ${total} 枠`, `${11 * unit}px ${MONO}`, "#9aa8a5");
    x -= 8 * unit;
    drawRight(`${rate}%`, `500 ${20 * unit}px ${MONO}`, "#c4f06e");
    x -= 8 * unit;
    drawRight(`駐車枠カバー率（天井 ${state.roofThreshold}% 以上）`, `${11 * unit}px ${SANS}`, "#9aa8a5");
  } else {
    drawRight("駐車枠が未設定", `${11 * unit}px ${SANS}`, "#9aa8a5");
  }
}

function exportFileName() {
  // local time, matching the date printed in the footer
  const now = new Date();
  const two = (value) => String(value).padStart(2, "0");
  const stamp = `${now.getFullYear()}${two(now.getMonth() + 1)}${two(now.getDate())}-${two(now.getHours())}${two(now.getMinutes())}`;
  const base = (state.projectName || "parkscope").replace(/[\\/:*?"<>|]+/g, "_");
  return `${base}-map-${stamp}.png`;
}

function renderMapImage() {
  const image = $("uploadedMapImage");
  const frame = getMapFrame();
  if (!frame || !image.naturalWidth) throw new Error("画像マップが読み込まれていません");
  const scale = Math.min(1, MAX_SIDE / Math.max(image.naturalWidth, image.naturalHeight));
  const width = Math.round(image.naturalWidth * scale);
  const mapHeight = Math.round(image.naturalHeight * scale);
  // line widths and text follow the output size: about the on-screen look at 1600 px wide
  const unit = Math.max(1, width / 1600) * 1.4;
  const footerHeight = Math.round(52 * unit);
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = mapHeight + footerHeight;
  const context = canvas.getContext("2d");
  context.drawImage(image, 0, 0, width, mapHeight);

  // overlays are in source pixels; `unit` is in output pixels
  context.save();
  context.scale(scale, scale);
  context.lineJoin = "round";
  const sourceUnit = unit / scale;
  if (state.parkingVisible) drawStalls(context, sourceUnit);
  drawObstacles(context, frame, sourceUnit);
  drawCoverage(context, frame, sourceUnit);
  drawCameras(context, frame, sourceUnit);
  context.restore();

  drawFooter(context, mapHeight, width, footerHeight, unit);
  return canvas;
}

async function exportMapImage() {
  try {
    await document.fonts.ready;
    const canvas = renderMapImage();
    const blob = await new Promise((resolve, reject) =>
      canvas.toBlob((result) => (result ? resolve(result) : reject(new Error("PNG を作れませんでした"))), "image/png"));
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = exportFileName();
    document.body.append(link);
    link.click();
    link.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    showToast(`俯瞰画像を書き出しました: ${link.download}（${canvas.width} × ${canvas.height}）`);
  } catch (error) {
    showToast(`画像を書き出せませんでした: ${error.message}`);
  }
}

export function attachMapExportEvents() {
  $("exportMapImageButton").addEventListener("click", exportMapImage);
}
