// Image map: loading, pan and zoom, scale calibration and map/source coordinates.

import { $, controls, DEFAULT_MAP, FALLBACK_PIXELS_PER_METER, getSelectedCamera, MAX_IMAGE_SCALE, MIN_IMAGE_SCALE, showToast, state, updateRangeFill } from "./state.js";
import { clamp, toRadians } from "./math.js";
import { previewRender, schedulePreviewRender } from "./preview.js";
import { updateCameraOverlayStyles } from "./cameras.js";
import { handleParkingPointerDown } from "./parking.js";
import { handleObstaclePointerDown, updateObstaclePanel } from "./obstacles.js";
import { resetHistory } from "./history.js";

// Metres per pixel of the original (natural-size) image; uncalibrated images use the same
// fallback scale as the coverage overlay on the aerial view.
export function getImageMetersPerSourcePixel() {
  const calibration = state.imageCalibration;
  if (calibration) {
    const first = calibration.points[0];
    const second = calibration.points[1];
    return calibration.distance / Math.hypot(second.x - first.x, second.y - first.y);
  }
  // The overlay draws FALLBACK_PIXELS_PER_METER screen pixels per metre; one image pixel is fitScale screen pixels.
  const fitScale = getImageFitScale();
  return fitScale ? fitScale / FALLBACK_PIXELS_PER_METER : null;
}

// ---- parking stalls ----
// Rows are stored in pixels of the current map's source image, so they stay attached to the
// photo when the view is panned, zoomed or resized. Stall sizes are in metres.
// Relation between the overlay box (parking layer / camera overlays, unscaled CSS px) and the
// source image of the current map.
export function getMapFrame() {
  const image = $("uploadedMapImage");
  const fitScale = getImageFitScale();
  const metersPerSourcePixel = getImageMetersPerSourcePixel();
  if (!image.naturalWidth || !fitScale || !metersPerSourcePixel) return null;
  return {
    key: "image",
    boxPerSource: fitScale,
    offsetX: 0,
    offsetY: 0,
    boxWidth: image.naturalWidth * fitScale,
    boxHeight: image.naturalHeight * fitScale,
    metersPerSourcePixel
  };
}

export function sourceToBox(frame, point) {
  return { x: frame.offsetX + point.x * frame.boxPerSource, y: frame.offsetY + point.y * frame.boxPerSource };
}

export function boxToSource(frame, point) {
  return { x: (point.x - frame.offsetX) / frame.boxPerSource, y: (point.y - frame.offsetY) / frame.boxPerSource };
}

// Undo the pan / rotation / zoom of the map scene to get overlay-box coordinates.
export function clientToBox(frame, clientX, clientY) {
  const viewport = $("aerialViewport");
  const rect = viewport.getBoundingClientRect();
  const dx = clientX - rect.left - viewport.clientLeft - viewport.clientWidth / 2 - state.mapPan.x;
  const dy = clientY - rect.top - viewport.clientTop - viewport.clientHeight / 2 - state.mapPan.y;
  const rotation = toRadians(state.imageRotation);
  const scale = getMapViewScale();
  return {
    x: frame.boxWidth / 2 + (dx * Math.cos(rotation) + dy * Math.sin(rotation)) / scale,
    y: frame.boxHeight / 2 + (-dx * Math.sin(rotation) + dy * Math.cos(rotation)) / scale
  };
}

export function cameraSourcePoint(frame, camera) {
  return boxToSource(frame, { x: (camera.demoX / 100) * frame.boxWidth, y: (camera.demoY / 100) * frame.boxHeight });
}

export function updateImageMapGeometry(imageWidth, imageHeight) {
  const image = $("uploadedMapImage");
  const width = imageWidth || image.naturalWidth;
  const height = imageHeight || image.naturalHeight;
  if (!width || !height) return;
  const fitScale = getImageFitScale(width, height);
  $("mapScene").style.setProperty("--image-width", `${width * fitScale}px`);
  $("mapScene").style.setProperty("--image-height", `${height * fitScale}px`);
  renderCalibrationMarkers();
}

// The map is hidden (size 0) while the camera view is enlarged; the stalls and the
// camera view still need its geometry, so the last measured size is kept.
const lastMapViewportSize = { width: 0, height: 0 };

function getMapViewportSize() {
  const viewport = $("aerialViewport");
  if (viewport.clientWidth && viewport.clientHeight) {
    lastMapViewportSize.width = viewport.clientWidth;
    lastMapViewportSize.height = viewport.clientHeight;
  }
  return lastMapViewportSize;
}

function getImageFitScale(width = $("uploadedMapImage").naturalWidth, height = $("uploadedMapImage").naturalHeight) {
  const viewport = getMapViewportSize();
  if (!width || !height || !viewport.width || !viewport.height) return 0;
  return Math.min(viewport.width / width, viewport.height / height);
}

// Calibration points joined by a plain line with the entered distance as its label.
function renderCalibrationMarkers() {
  const markers = $("calibrationMarkers");
  const image = $("uploadedMapImage");
  const points = state.calibrationPoints;
  const fitScale = getImageFitScale();
  markers.hidden = !points.length || !fitScale;
  if (markers.hidden) {
    markers.replaceChildren();
    return;
  }
  const centerX = $("aerialViewport").clientWidth / 2;
  const centerY = $("aerialViewport").clientHeight / 2;
  const screen = points.map((point) => ({
    x: centerX + (point.x - image.naturalWidth / 2) * fitScale,
    y: centerY + (point.y - image.naturalHeight / 2) * fitScale
  }));
  let ruler = "";
  if (screen.length === 2) {
    const [a, b] = screen;
    const length = Math.hypot(b.x - a.x, b.y - a.y) || 1;
    // the label offset stays constant on screen while the map is zoomed
    const unit = 1 / state.imageScale;
    const nx = (-(b.y - a.y) / length) * unit;
    const ny = ((b.x - a.x) / length) * unit;
    const distance = Number(controls.calibrationDistance.value);
    const label = Number.isFinite(distance) && distance > 0 ? `${distance} m` : "距離を入力";
    ruler = `<svg class="calibration-ruler"><line class="ruler-shadow" x1="${a.x}" y1="${a.y}" x2="${b.x}" y2="${b.y}" />` +
      `<line class="ruler-line" x1="${a.x}" y1="${a.y}" x2="${b.x}" y2="${b.y}" /></svg>` +
      `<span class="calibration-label" style="left:${(a.x + b.x) / 2 + nx * 16}px;top:${(a.y + b.y) / 2 + ny * 16}px">${label}</span>`;
  }
  markers.innerHTML = ruler + screen.map((point, index) =>
    `<span class="calibration-point" style="left:${point.x}px;top:${point.y}px">${index + 1}</span>`).join("");
}

export function getImageMetersPerMapPixel() {
  const calibration = state.imageCalibration;
  if (!calibration) return null;
  const first = calibration.points[0];
  const second = calibration.points[1];
  const sourcePixelDistance = Math.hypot(second.x - first.x, second.y - first.y);
  const fitScale = getImageFitScale();
  if (!sourcePixelDistance || !fitScale) return null;
  return calibration.distance / (sourcePixelDistance * fitScale);
}

export function updateCalibrationUI() {
  const pointCount = state.calibrationPoints.length;
  const distance = Number(controls.calibrationDistance.value);
  $("startCalibrationButton").textContent = state.calibrationActive
    ? `点の指定を中止 (${pointCount}/2)`
    : "画像上の2点を指定";
  $("calibrationStatus").textContent = state.calibrationActive
    ? pointCount < 2 ? `画像上をクリックして基準点を指定してください (${pointCount}/2)` : "2点を指定しました。実距離を入力して校正してください。"
    : pointCount === 2 ? "2点を指定しました。実距離を入力して校正してください。"
      : state.imageCalibration ? "校正済みです。別の2点で再校正できます。" : "縮尺は未校正です";
  controls.calibrationDistance.disabled = pointCount < 2;
  $("applyCalibrationButton").disabled = pointCount < 2 || !Number.isFinite(distance) || distance <= 0;
  const metersPerImagePixel = state.imageCalibration
    ? state.imageCalibration.distance / Math.hypot(
      state.imageCalibration.points[1].x - state.imageCalibration.points[0].x,
      state.imageCalibration.points[1].y - state.imageCalibration.points[0].y
    )
    : null;
  $("calibrationResult").textContent = metersPerImagePixel
    ? `縮尺: ${metersPerImagePixel.toFixed(4)} m/画像px`
    : "";
}

export function getMapViewScale() {
  return state.imageScale;
}

// Keep at least MIN_VISIBLE px of the map inside the viewport.
function clampMapPan() {
  const MIN_VISIBLE = 60;
  const viewport = $("aerialViewport");
  const image = $("uploadedMapImage");
  const fitScale = getImageFitScale();
  const rotation = toRadians(state.imageRotation);
  const width = image.naturalWidth * fitScale * state.imageScale;
  const height = image.naturalHeight * fitScale * state.imageScale;
  const halfWidth = (Math.abs(width * Math.cos(rotation)) + Math.abs(height * Math.sin(rotation))) / 2;
  const halfHeight = (Math.abs(width * Math.sin(rotation)) + Math.abs(height * Math.cos(rotation))) / 2;
  const limitX = Math.max(0, viewport.clientWidth / 2 + halfWidth - MIN_VISIBLE);
  const limitY = Math.max(0, viewport.clientHeight / 2 + halfHeight - MIN_VISIBLE);
  state.mapPan.x = clamp(state.mapPan.x, -limitX, limitX);
  state.mapPan.y = clamp(state.mapPan.y, -limitY, limitY);
}

export function updateMapPan() {
  clampMapPan();
  const scene = $("mapScene");
  const scale = getMapViewScale();
  scene.style.setProperty("--map-pan-x", `${state.mapPan.x}px`);
  scene.style.setProperty("--map-pan-y", `${state.mapPan.y}px`);
  scene.style.setProperty("--map-scale", scale);
  // Camera markers keep their on-screen size while the map is zoomed.
  scene.style.setProperty("--marker-scale", 1 / scale);
  $("imageScaleOutput").textContent = `${state.imageScale.toFixed(2)}×`;
}

export function resetMapPan() {
  state.mapPan = { x: 0, y: 0 };
  updateMapPan();
}

// Zoom the image map or demo photo so the point under (clientX, clientY) stays fixed on screen.
function zoomMapView(factor, clientX, clientY) {
  const rect = $("aerialViewport").getBoundingClientRect();
  const anchorX = clientX === undefined ? 0 : clientX - rect.left - rect.width / 2;
  const anchorY = clientY === undefined ? 0 : clientY - rect.top - rect.height / 2;
  const currentScale = state.imageScale;
  const nextScale = clamp(currentScale * factor, MIN_IMAGE_SCALE, MAX_IMAGE_SCALE);
  const ratio = nextScale / currentScale;
  state.mapPan.x = anchorX - (anchorX - state.mapPan.x) * ratio;
  state.mapPan.y = anchorY - (anchorY - state.mapPan.y) * ratio;
  state.imageScale = nextScale;
  updateMapPan();
  if (state.calibrationPoints.length) renderCalibrationMarkers();
}

function centerSelectedCamera() {
  const camera = getSelectedCamera();
  const overlays = $("cameraOverlays");
  const localX = (camera.demoX / 100 - 0.5) * overlays.clientWidth * state.imageScale;
  const localY = (camera.demoY / 100 - 0.5) * overlays.clientHeight * state.imageScale;
  const rotation = toRadians(state.imageRotation);
  state.mapPan = {
    x: -(localX * Math.cos(rotation) - localY * Math.sin(rotation)),
    y: -(localX * Math.sin(rotation) + localY * Math.cos(rotation))
  };
  updateMapPan();
}

function handleMapPanStart(event) {
  if (handleObstaclePointerDown(event) || handleParkingPointerDown(event)) return;
  if (event.button !== 0 || event.target.closest("button, .camera-marker")) return;
  const viewport = $("aerialViewport");
  state.panning = {
    pointerId: event.pointerId,
    startX: event.clientX,
    startY: event.clientY,
    startPanX: state.mapPan.x,
    startPanY: state.mapPan.y,
    moved: false
  };
  viewport.setPointerCapture(event.pointerId);
  viewport.classList.add("panning");
}

function handleMapPanMove(event) {
  const pan = state.panning;
  if (!pan || event.pointerId !== pan.pointerId) return;
  const deltaX = event.clientX - pan.startX;
  const deltaY = event.clientY - pan.startY;
  if (!pan.moved && Math.hypot(deltaX, deltaY) < 4) return;
  pan.moved = true;
  state.mapPan.x = pan.startPanX + deltaX;
  state.mapPan.y = pan.startPanY + deltaY;
  updateMapPan();
  renderCalibrationMarkers();
}

function finishMapPan(event) {
  const pan = state.panning;
  if (!pan || event.pointerId !== pan.pointerId) return;
  state.panning = null;
  $("aerialViewport").classList.remove("panning");
  if (pan.moved) {
    // The click that follows a drag must not place a calibration point.
    state.suppressMapClick = true;
    window.setTimeout(() => { state.suppressMapClick = false; }, 0);
  }
}

export function updateImageMapSettings() {
  $("imageRotationOutput").innerHTML = `${state.imageRotation} <small>°</small>`;
  updateRangeFill(controls.imageRotation);
  $("mapScene").style.setProperty("--map-rotation", `${state.imageRotation}deg`);
  updateMapPan();
}

function refreshMapView() {
  const isDefault = $("uploadedMapImage").getAttribute("src") === DEFAULT_MAP.src;
  $("demoHint").hidden = !isDefault;
  $("imagerySource").textContent = isDefault ? "SAMPLE IMAGE" : "CUSTOM IMAGE";
  updateImageMapGeometry();
  updateImageMapSettings();
  renderCalibrationMarkers();
  updateCalibrationUI();
  updateCameraOverlayStyles();
  schedulePreviewRender();
}

// calibration: optional preset { points, distance } for images with a known scale.
export function loadMapImage(source, fileName, objectUrl = null, calibration = null, onLoaded = null) {
  const requestId = ++state.imageLoadToken;
  const candidate = new Image();
  candidate.onload = () => {
    if (requestId !== state.imageLoadToken) {
      if (objectUrl) URL.revokeObjectURL(objectUrl);
      return;
    }
    const previousObjectUrl = state.mapImageObjectUrl;
    state.mapImageObjectUrl = objectUrl;
    state.mapImageName = fileName;
    state.imageCalibration = calibration;
    state.parkingRows = [];
    state.selectedParkingRowId = null;
    state.focusStall = null;
    state.obstacles = [];
    state.selectedObstacleId = null;
    updateObstaclePanel();
    state.mapPan = { x: 0, y: 0 };
    state.calibrationPoints = [];
    state.calibrationActive = false;
    controls.calibrationDistance.value = "";
    $("imageMapName").textContent = `${fileName} · ${candidate.naturalWidth} × ${candidate.naturalHeight}`;
    $("uploadedMapImage").src = source;
    delete previewRender.sources.uploadedMapImage;
    updateImageMapGeometry(candidate.naturalWidth, candidate.naturalHeight);
    refreshMapView();
    if (onLoaded) onLoaded();
    resetHistory();
    if (previousObjectUrl && previousObjectUrl !== objectUrl) URL.revokeObjectURL(previousObjectUrl);
  };
  candidate.onerror = () => {
    if (requestId !== state.imageLoadToken) return;
    if (objectUrl) URL.revokeObjectURL(objectUrl);
    showToast(`画像を読み込めませんでした: ${fileName}`);
  };
  candidate.src = source;
}

export function loadDefaultMap() {
  loadMapImage(DEFAULT_MAP.src, DEFAULT_MAP.name, null, {
    points: [{ x: 0, y: 0 }, { x: DEFAULT_MAP.width, y: 0 }],
    distance: DEFAULT_MAP.width * DEFAULT_MAP.metersPerPixel
  });
}

function loadMapImageFile(file) {
  if (!file) return;
  if (!file.type.startsWith("image/")) {
    showToast("画像ファイルを選択してください。");
    return;
  }
  const objectUrl = URL.createObjectURL(file);
  loadMapImage(objectUrl, file.name, objectUrl);
}

function startImageCalibration() {
  if (!state.mapImageName) {
    showToast("先に画像マップを読み込んでください。");
    return;
  }
  if (state.calibrationActive) {
    state.calibrationActive = false;
    state.calibrationPoints = [];
    $("mapScene").classList.remove("calibrating");
  } else {
    state.calibrationPoints = [];
    state.calibrationActive = true;
    $("mapScene").classList.add("calibrating");
  }
  renderCalibrationMarkers();
  updateCalibrationUI();
}

function handleImageCalibrationClick(event) {
  if (state.suppressMapClick || !state.calibrationActive || event.target.closest("button")) return;
  const image = $("uploadedMapImage");
  const viewport = $("aerialViewport");
  const rect = viewport.getBoundingClientRect();
  const fitScale = getImageFitScale();
  if (!image.naturalWidth || !fitScale) return;

  const centerX = rect.width / 2;
  const centerY = rect.height / 2;
  const screenX = event.clientX - rect.left - centerX - state.mapPan.x;
  const screenY = event.clientY - rect.top - centerY - state.mapPan.y;
  const rotation = toRadians(state.imageRotation);
  const imageX = (screenX * Math.cos(rotation) + screenY * Math.sin(rotation)) / state.imageScale + centerX;
  const imageY = (-screenX * Math.sin(rotation) + screenY * Math.cos(rotation)) / state.imageScale + centerY;
  const point = {
    x: (imageX - centerX) / fitScale + image.naturalWidth / 2,
    y: (imageY - centerY) / fitScale + image.naturalHeight / 2
  };
  if (point.x < 0 || point.x > image.naturalWidth || point.y < 0 || point.y > image.naturalHeight) {
    $("calibrationStatus").textContent = "画像の範囲内をクリックしてください。";
    return;
  }

  state.calibrationPoints.push(point);
  if (state.calibrationPoints.length === 2) {
    state.calibrationActive = false;
    $("mapScene").classList.remove("calibrating");
  }
  renderCalibrationMarkers();
  updateCalibrationUI();
  if (state.calibrationPoints.length === 2) {
    controls.calibrationDistance.focus();
    controls.calibrationDistance.select();
  }
}

function applyImageCalibration() {
  if (state.calibrationPoints.length !== 2) return;
  const sourcePixelDistance = Math.hypot(
    state.calibrationPoints[1].x - state.calibrationPoints[0].x,
    state.calibrationPoints[1].y - state.calibrationPoints[0].y
  );
  const distance = Number(controls.calibrationDistance.value);
  if (sourcePixelDistance < 1 || !Number.isFinite(distance) || distance <= 0) {
    showToast("2点間の距離を正しく入力してください。");
    return;
  }

  state.imageCalibration = {
    points: state.calibrationPoints.map((point) => ({ ...point })),
    distance
  };
  // The ruler is only a placement aid: hide it once the scale is set.
  state.calibrationPoints = [];
  controls.calibrationDistance.value = "";
  renderCalibrationMarkers();
  updateCalibrationUI();
  updateCameraOverlayStyles();
  schedulePreviewRender();
}

export function isSampleMapLoaded() {
  return $("uploadedMapImage").getAttribute("src") === DEFAULT_MAP.src;
}

export function attachMapViewEvents() {
  $("uploadedMapImage").addEventListener("load", () => {
    delete previewRender.sources.uploadedMapImage;
    // Setting src restarts the load even for the same image (e.g. a project on the sample map
    // opened over the sample map). Until it completes, naturalWidth is 0 and there is no map
    // frame, so stalls drawn meanwhile come out empty: draw the overlays again now.
    updateCameraOverlayStyles();
    schedulePreviewRender();
  });
  $("aerialViewport").addEventListener("wheel", (event) => {
    event.preventDefault();
    const pixels = event.deltaMode === 1 ? event.deltaY * 16 : event.deltaMode === 2 ? event.deltaY * 400 : event.deltaY;
    zoomMapView(Math.exp(-pixels * 0.0015), event.clientX, event.clientY);
  }, { passive: false });
  controls.imageRotation.addEventListener("input", () => {
    state.imageRotation = Number(controls.imageRotation.value);
    updateImageMapSettings();
  });
  $("startCalibrationButton").addEventListener("click", startImageCalibration);
  controls.calibrationDistance.addEventListener("input", () => {
    updateCalibrationUI();
    renderCalibrationMarkers();
  });
  controls.calibrationDistance.addEventListener("keydown", (event) => {
    if (event.key === "Enter") applyImageCalibration();
  });
  $("applyCalibrationButton").addEventListener("click", applyImageCalibration);
  $("aerialViewport").addEventListener("click", handleImageCalibrationClick);
  $("uploadMapImageButton").addEventListener("click", () => $("mapImageInput").click());
  $("mapImageInput").addEventListener("change", (event) => {
    const [file] = event.target.files;
    loadMapImageFile(file);
    event.target.value = "";
  });
  $("loadSampleImageButton").addEventListener("click", loadDefaultMap);
  $("loadDefaultMapButton").addEventListener("click", loadDefaultMap);
  $("resetImageView").addEventListener("click", () => {
    state.imageScale = 1;
    state.imageRotation = 0;
    state.mapPan = { x: 0, y: 0 };
    controls.imageRotation.value = state.imageRotation;
    updateImageMapSettings();
  });
  // A selection that reaches the map (Ctrl+A, a triple click elsewhere) makes the browser drag
  // the map image instead of panning: it cancels the pointer and the map stops moving.
  $("aerialViewport").addEventListener("dragstart", (event) => event.preventDefault());
  $("aerialViewport").addEventListener("selectstart", (event) => event.preventDefault());
  $("aerialViewport").addEventListener("pointerdown", handleMapPanStart);
  $("aerialViewport").addEventListener("pointermove", handleMapPanMove);
  $("aerialViewport").addEventListener("pointerup", finishMapPan);
  $("aerialViewport").addEventListener("pointercancel", finishMapPan);
  $("locateButton").addEventListener("click", centerSelectedCamera);
  document.querySelectorAll(".map-zoom-controls button").forEach((button) => {
    button.addEventListener("click", () => {
      const zoomDirection = button.dataset.zoom === "in" ? 1 : -1;
      zoomMapView(zoomDirection > 0 ? 1.2 : 1 / 1.2);
    });
  });
  window.addEventListener("beforeunload", () => {
    if (state.mapImageObjectUrl) URL.revokeObjectURL(state.mapImageObjectUrl);
  });
}
