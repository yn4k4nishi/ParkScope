// Camera list, map markers, coverage outlines and their drag interactions.

import { $, cameraColor, controls, escapeHtml, FALLBACK_PIXELS_PER_METER, frameTask, getSelectedCamera, rangeControls, state, updateRangeFill } from "./state.js";
import { clamp, toDegrees, toRadians } from "./math.js";
import { constrainCameraAngles, getMetrics } from "./camera-geometry.js";
import { schedulePreviewRender, updatePreviewFrameGeometry } from "./preview.js";
import { updateCameraProfile } from "./profile.js";
import { clientToBox, getImageMetersPerMapPixel, getMapFrame } from "./map-view.js";
import { renderParkingLayer } from "./parking.js";

function renderCameraList() {
  const list = $("cameraList");
  list.innerHTML = state.cameras.map((camera) => {
    const active = camera.id === state.selectedCameraId;
    const color = cameraColor(camera);
    return `<button class="camera-choice${active ? " active" : ""}" type="button" data-camera-id="${camera.id}" aria-pressed="${active}" style="--camera-color:${color}">
      <span class="camera-choice-name"><i></i>${escapeHtml(camera.name)}</span>
      <small>${camera.height.toFixed(1)} m · H ${camera.horizontalFov}° / V ${camera.verticalFov}°</small>
    </button>`;
  }).join("");
  $("cameraCount").textContent = `${state.cameras.length}台`;
  $("deleteCameraButton").disabled = state.cameras.length <= 1;
  $("panelCameraIndex").textContent =
    `${String(state.cameras.indexOf(getSelectedCamera()) + 1).padStart(2, "0")} / ${String(state.cameras.length).padStart(2, "0")}`;
}

export function renderCameraOverlays() {
  $("cameraOverlays").innerHTML = state.cameras.map((camera) => {
    const selected = camera.id === state.selectedCameraId;
    return `<div class="camera-overlay${selected ? " selected" : ""}" data-camera-id="${camera.id}" style="--camera-color:${cameraColor(camera)}">
      <div class="coverage-cone"><svg class="coverage-shape" viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true"><polygon class="cone-shadow" /><polygon class="cone-line" /></svg>${selected ? `<button class="heading-handle" type="button" data-heading-camera-id="${camera.id}" aria-label="${escapeHtml(camera.name)}のパン角をドラッグで変更" title="ドラッグしてパン角を変更"></button>` : ""}</div>
      <button class="camera-marker${selected ? " selected" : ""}" type="button" data-camera-id="${camera.id}" aria-label="${escapeHtml(camera.name)}を移動" aria-pressed="${selected}">
        <span>${escapeHtml(camera.name)}</span><i></i>
      </button>
    </div>`;
  }).join("");
  updateCameraOverlayStyles();
}

// Furthest the pan handle sits past the near edge of the coverage area, and from the camera
// itself, in screen pixels.
const HEADING_HANDLE_REACH = 70;

const HEADING_HANDLE_MAX_DISTANCE = 110;

// Keep only the part of a polygon with minimum <= x <= maximum (Sutherland–Hodgman, two edges).
function clipPolygonX(points, minimum, maximum) {
  let output = points;
  for (const [limit, keep] of [[minimum, (x) => x >= minimum], [maximum, (x) => x <= maximum]]) {
    const input = output;
    output = [];
    input.forEach((current, index) => {
      const next = input[(index + 1) % input.length];
      if (keep(current.x)) output.push(current);
      if (keep(current.x) !== keep(next.x)) {
        const t = (limit - current.x) / (next.x - current.x);
        output.push({ x: limit, y: current.y + (next.y - current.y) * t });
      }
    });
  }
  return output;
}

// The coverage outline in px around the camera (x right, y forward = up on screen). A nearly
// horizontal camera sees hundreds of metres, which made each cone element tens of thousands of
// pixels wide; Chrome could then run out of GPU memory and flash the screen black. Nothing past
// `reach` lies on the map, so the outline is cut there and the element is at most 2·reach wide.
export function getConeShape(camera, pixelsPerMeter, reach) {
  const { nearDistance, farDistance, nearWidth, farWidth } = getMetrics(camera);
  const near = nearDistance * pixelsPerMeter;
  const span = Math.max(1e-6, farDistance - nearDistance);
  // the footprint's side edges are straight, so its half width grows linearly with distance
  const halfWidthAt = (distance) => (nearWidth + ((farWidth - nearWidth) * (distance / pixelsPerMeter - nearDistance)) / span) / 2 * pixelsPerMeter;
  const far = Math.max(near, Math.min(farDistance * pixelsPerMeter, reach));
  const nearHalf = halfWidthAt(near);
  const farHalf = halfWidthAt(far);
  const points = clipPolygonX([
    { x: -farHalf, y: far }, { x: farHalf, y: far }, { x: nearHalf, y: near }, { x: -nearHalf, y: near }
  ], -reach, reach);
  return { points, near, far, halfWidth: Math.min(reach, Math.max(farHalf, nearHalf)) };
}

export function updateCameraOverlayStyles() {
  const metersPerMapPixel = getImageMetersPerMapPixel();
  const pixelsPerMeter = metersPerMapPixel ? 1 / metersPerMapPixel : FALLBACK_PIXELS_PER_METER;
  const frame = getMapFrame();
  const reach = frame ? Math.hypot(frame.boxWidth, frame.boxHeight) : 2000;
  for (const camera of state.cameras) {
    const overlay = $("cameraOverlays").querySelector(`[data-camera-id="${camera.id}"].camera-overlay`);
    if (!overlay) continue;
    const selected = camera.id === state.selectedCameraId;
    const { points, near, far, halfWidth } = getConeShape(camera, pixelsPerMeter, reach);
    const cone = overlay.querySelector(".coverage-cone");
    overlay.style.left = `${camera.demoX}%`;
    overlay.style.top = `${camera.demoY}%`;
    overlay.classList.toggle("selected", selected);
    // the element's bottom centre is the camera (the rotation origin)
    cone.style.width = `${2 * halfWidth}px`;
    cone.style.height = `${far}px`;
    cone.style.left = `${-halfWidth}px`;
    cone.style.top = `${-far}px`;
    // Outline only (dashed), so the filled stall colours underneath stay readable.
    const shape = points.map((point) =>
      `${(((point.x + halfWidth) / (2 * halfWidth)) * 100).toFixed(3)},${(((far - point.y) / far) * 100).toFixed(3)}`).join(" ");
    for (const polygon of cone.querySelectorAll("polygon")) polygon.setAttribute("points", shape);
    const headingHandle = cone.querySelector(".heading-handle");
    // Halfway into the coverage area, but kept near the camera on screen: a camera looking
    // almost at the horizon would put the midpoint off the map, and zooming in would push it
    // off screen. A high camera whose area starts far away gets the handle before the area,
    // still on the pan direction. --marker-scale is 1 / zoom, set on the map scene.
    if (headingHandle) {
      const middle = (near + far) / 2;
      const distance = `min(${middle}px, ${near}px + ${HEADING_HANDLE_REACH}px * var(--marker-scale, 1), ${HEADING_HANDLE_MAX_DISTANCE}px * var(--marker-scale, 1))`;
      headingHandle.style.top = `calc(100% - ${distance})`;
    }
    cone.style.transform = `rotate(${camera.heading}deg)`;
    overlay.querySelector(".camera-marker").classList.toggle("selected", selected);
  }
  renderParkingLayer();
}

// Number fields next to the sliders. A typed value applies on Enter or when the field loses
// focus (the "change" event), not on every keystroke: "1" on the way to "15" would briefly
// clamp the other angle. Arrow keys fire "change" at once, so they apply as they step.
const NUMBER_FIELDS = [
  { key: "height", id: "heightNumber", control: controls.height, digits: 1 },
  { key: "horizontalFov", id: "horizontalFovNumber", control: controls.horizontalFov, digits: 0 },
  { key: "verticalFov", id: "verticalFovNumber", control: controls.verticalFov, digits: 0 },
  { key: "heading", id: "headingNumber", control: controls.heading, digits: 0, wrap: true },
  { key: "pitch", id: "pitchNumber", control: controls.pitch, digits: 0 }
];

function formatField(field, camera) {
  return camera[field.key].toFixed(field.digits);
}

function commitNumberField(field) {
  const input = $(field.id);
  const camera = getSelectedCamera();
  const typed = Number(input.value);
  if (input.value.trim() !== "" && Number.isFinite(typed)) {
    const factor = 10 ** field.digits;
    let value = Math.round(typed * factor) / factor;
    // pan wraps around (370 → 10, -10 → 350); the others stay within their slider's range
    value = field.wrap ? ((value % 360) + 360) % 360 : clamp(value, Number(field.control.min), Number(field.control.max));
    camera[field.key] = value;
    updateSelectedCameraView(field.control);
  }
  // show the value actually applied (clamped, rounded, or the old one for an empty field)
  input.value = formatField(field, getSelectedCamera());
}

export function updateSelectedCameraView(changedControl) {
  const camera = getSelectedCamera();
  constrainCameraAngles(camera, changedControl);
  const { width, depth, area, spaces } = getMetrics(camera);
  updateCameraProfile(camera);

  controls.height.value = camera.height;
  controls.horizontalFov.value = camera.horizontalFov;
  controls.verticalFov.value = camera.verticalFov;
  controls.pitch.value = camera.pitch;
  controls.heading.value = camera.heading;
  for (const field of NUMBER_FIELDS) {
    const input = $(field.id);
    // the vertical FOV and tilt limits move with each other
    input.min = field.wrap ? "-1" : field.control.min;
    input.max = field.wrap ? "360" : field.control.max;
    // leave the field being typed into alone
    if (input !== document.activeElement) input.value = formatField(field, camera);
  }
  $("previewFov").textContent = `H ${camera.horizontalFov}° / V ${camera.verticalFov}°`;
  $("previewHeight").textContent = `${camera.height.toFixed(1)} m`;
  $("previewPitch").textContent = `${camera.pitch}°`;
  $("previewHeading").textContent = `パン ${camera.heading}°`;
  $("previewCameraName").textContent = camera.name;
  if (document.activeElement !== $("cameraNameInput")) $("cameraNameInput").value = camera.name;
  $("widthMetric").innerHTML = `${width.toFixed(1)} <small>m</small>`;
  $("depthMetric").innerHTML = `${depth.toFixed(1)} <small>m</small>`;
  $("areaMetric").innerHTML = `${Math.round(area)} <small>m²</small>`;
  $("spacesMetric").innerHTML = `約 ${spaces} <small>台分</small>`;
  $("coverageLabel").textContent = `約 ${width.toFixed(1)} m 幅`;
  $("compass").querySelector(".compass-needle").style.transform = `rotate(${camera.heading}deg)`;
  $("mapCompass").style.transform = `rotate(${camera.heading - 180}deg)`;
  updatePreviewFrameGeometry(camera);
  for (const input of rangeControls) updateRangeFill(input);
  updateCameraOverlayStyles();
  renderCameraList();
}

function selectCamera(cameraId) {
  if (!state.cameras.some((camera) => camera.id === cameraId)) return;
  state.selectedCameraId = cameraId;
  renderCameraOverlays();
  updateSelectedCameraView();
}

function addCamera() {
  const source = getSelectedCamera();
  const number = state.nextCameraNumber++;
  const camera = {
    id: `camera-${number}`,
    name: `CAM ${String(number).padStart(2, "0")}`,
    height: source.height,
    horizontalFov: source.horizontalFov,
    verticalFov: source.verticalFov,
    pitch: source.pitch,
    heading: source.heading,
    demoX: Math.max(8, Math.min(92, source.demoX + 10)),
    demoY: Math.max(8, Math.min(92, source.demoY + 8))
  };
  state.cameras.push(camera);
  state.selectedCameraId = camera.id;
  renderCameraOverlays();
  updateSelectedCameraView();
}

function deleteSelectedCamera() {
  if (state.cameras.length <= 1) return;
  const camera = getSelectedCamera();
  state.cameras = state.cameras.filter((item) => item.id !== camera.id);
  state.selectedCameraId = state.cameras[0].id;
  renderCameraOverlays();
  updateSelectedCameraView();
}

function handleDemoPointerDown(event) {
  const headingHandle = event.target.closest(".heading-handle");
  if (headingHandle && event.button === 0) {
    event.preventDefault();
    state.dragging = { cameraId: headingHandle.dataset.headingCameraId, mode: "heading" };
    document.body.classList.add("dragging-heading");
    return;
  }
  const marker = event.target.closest(".camera-marker");
  if (!marker || event.button !== 0) return;
  event.preventDefault();
  const cameraId = marker.dataset.cameraId;
  const camera = state.cameras.find((item) => item.id === cameraId);
  if (!camera) return;
  state.dragging = {
    cameraId,
    startX: event.clientX,
    startY: event.clientY,
    startDemoX: camera.demoX,
    startDemoY: camera.demoY
  };
  selectCamera(cameraId);
}

// Latest pointer position of a camera drag, applied once per frame.
let pendingPointer = null;

const cameraDragTask = frameTask(() => {
  const event = pendingPointer;
  pendingPointer = null;
  if (event) applyCameraDrag(event);
});

function handleDemoPointerMove(event) {
  if (!state.dragging || (event.buttons !== undefined && event.buttons === 0)) return;
  pendingPointer = { clientX: event.clientX, clientY: event.clientY };
  cameraDragTask.schedule();
}

function applyCameraDrag(event) {
  const drag = state.dragging;
  if (!drag) return;
  const camera = state.cameras.find((item) => item.id === drag.cameraId);
  if (!camera) return;
  if (drag.mode === "heading") {
    // Point the camera at the pointer: heading 0° is north (up in the image), clockwise.
    const frame = getMapFrame();
    if (!frame) return;
    const pointer = clientToBox(frame, event.clientX, event.clientY);
    const dx = pointer.x - (camera.demoX / 100) * frame.boxWidth;
    const dy = pointer.y - (camera.demoY / 100) * frame.boxHeight;
    if (Math.hypot(dx, dy) < 1e-6) return;
    const heading = Math.round(toDegrees(Math.atan2(dx, -dy)));
    camera.heading = ((heading % 360) + 360) % 360;
    updateSelectedCameraView(controls.heading);
    return;
  }
  const rect = $("aerialViewport").getBoundingClientRect();
  const deltaX = event.clientX - drag.startX;
  const deltaY = event.clientY - drag.startY;
  const rotation = toRadians(state.imageRotation);
  const localDeltaX = (deltaX * Math.cos(rotation) + deltaY * Math.sin(rotation)) / state.imageScale;
  const localDeltaY = (-deltaX * Math.sin(rotation) + deltaY * Math.cos(rotation)) / state.imageScale;
  const overlayWidth = $("cameraOverlays").clientWidth || rect.width;
  const overlayHeight = $("cameraOverlays").clientHeight || rect.height;
  camera.demoX = clamp(drag.startDemoX + (localDeltaX / overlayWidth) * 100, 0, 100);
  camera.demoY = clamp(drag.startDemoY + (localDeltaY / overlayHeight) * 100, 0, 100);
  updateCameraOverlayStyles();
  renderCameraList();
  schedulePreviewRender();
}

function finishDemoDrag() {
  if (!state.dragging) return;
  cameraDragTask.flush();
  state.dragging = null;
  document.body.classList.remove("dragging-heading");
  renderCameraList();
}

export function attachCamerasEvents() {
  // Slider values are stored at once; the views follow once per frame.
  let changedSlider = null;
  const sliderTask = frameTask(() => {
    const input = changedSlider;
    changedSlider = null;
    updateSelectedCameraView(input);
  });
  for (const input of rangeControls) {
    input.addEventListener("input", () => {
      const camera = getSelectedCamera();
      if (input === controls.height) camera.height = Number(input.value);
      else if (input === controls.horizontalFov) camera.horizontalFov = Number(input.value);
      else if (input === controls.verticalFov) camera.verticalFov = Number(input.value);
      else if (input === controls.pitch) camera.pitch = Number(input.value);
      else camera.heading = Number(input.value);
      changedSlider = input;
      sliderTask.schedule();
    });
    input.addEventListener("change", () => sliderTask.flush());
  }
  $("cameraList").addEventListener("click", (event) => {
    const button = event.target.closest("[data-camera-id]");
    if (!button) return;
    selectCamera(button.dataset.cameraId);
    // the list is re-rendered on every click, so a double-click shows up as a click with detail 2
    if (event.detail === 2) {
      $("cameraNameInput").focus();
      $("cameraNameInput").select();
    }
  });
  $("cameraNameInput").addEventListener("input", () => {
    const name = $("cameraNameInput").value.trim();
    if (!name) return;
    getSelectedCamera().name = name;
    renderCameraOverlays();
    updateSelectedCameraView();
  });
  $("cameraNameInput").addEventListener("change", () => {
    // an empty name is not kept: fall back to the last valid one
    $("cameraNameInput").value = getSelectedCamera().name;
  });
  $("cameraNameInput").addEventListener("keydown", (event) => {
    if (event.key === "Enter" || event.key === "Escape") $("cameraNameInput").blur();
  });
  for (const field of NUMBER_FIELDS) {
    const input = $(field.id);
    input.addEventListener("change", () => commitNumberField(field));
    input.addEventListener("keydown", (event) => {
      if (event.key === "Escape") {
        input.value = formatField(field, getSelectedCamera());
        input.blur();
      }
    });
    input.addEventListener("blur", () => { input.value = formatField(field, getSelectedCamera()); });
  }
  $("addCameraButton").addEventListener("click", addCamera);
  $("deleteCameraButton").addEventListener("click", deleteSelectedCamera);
  $("cameraOverlays").addEventListener("pointerdown", handleDemoPointerDown);
  window.addEventListener("pointermove", handleDemoPointerMove);
  window.addEventListener("pointerup", finishDemoDrag);
  window.addEventListener("pointercancel", finishDemoDrag);
}
