// Undo/redo: whole-document snapshots taken when an edit is committed.

import { $, controls, showToast, state } from "./state.js";
import { updateCalibrationUI, updateImageMapSettings } from "./map-view.js";
import { renderCameraOverlays, updateSelectedCameraView } from "./cameras.js";
import { getSelectedParkingRow, refreshParking } from "./parking.js";
import { updateObstaclePanel } from "./obstacles.js";

// Undo history: whole-document snapshots taken when an edit is committed
// (pointer released or value confirmed). Selection and map pan/zoom are not recorded.
const HISTORY_LIMIT = 100;

export const history = { stack: [], index: -1, restoring: false, timer: null };

export function captureDocument() {
  return JSON.stringify({
    cameras: state.cameras,
    nextCameraNumber: state.nextCameraNumber,
    parkingRows: state.parkingRows,
    nextParkingRowNumber: state.nextParkingRowNumber,
    obstacles: state.obstacles,
    nextObstacleNumber: state.nextObstacleNumber,
    stallWidth: state.stallWidth,
    stallDepth: state.stallDepth,
    roofThreshold: state.roofThreshold,
    targetCar: state.targetCar,
    neighborVan: state.neighborVan,
    imageCalibration: state.imageCalibration,
    imageRotation: state.imageRotation
  });
}

export function resetHistory() {
  history.stack = [captureDocument()];
  history.index = 0;
}

function recordHistory() {
  history.timer = null;
  if (history.restoring || history.index < 0) return;
  if (state.parkingDrag || state.obstacleDrag || state.dragging) return;
  const snapshot = captureDocument();
  if (snapshot === history.stack[history.index]) return;
  history.stack.length = history.index + 1;
  history.stack.push(snapshot);
  if (history.stack.length > HISTORY_LIMIT) history.stack.shift();
  history.index = history.stack.length - 1;
}

export function scheduleHistoryRecord() {
  if (history.timer !== null) return;
  history.timer = setTimeout(recordHistory, 0);
}

function syncDocumentControls() {
  const row = getSelectedParkingRow();
  $("stallWidthInput").value = row ? row.width : state.stallWidth;
  $("stallDepthInput").value = row ? row.depth : state.stallDepth;
  $("roofThresholdInput").value = state.roofThreshold;
  document.querySelectorAll("[data-vehicle]").forEach((input) => {
    const vehicle = input.dataset.vehicle === "target" ? state.targetCar : state.neighborVan;
    input.value = vehicle[input.dataset.dimension].toFixed(2);
    input.classList.remove("invalid");
  });
  controls.imageRotation.value = state.imageRotation;
  updateObstaclePanel();
}

export function restoreDocument(snapshot) {
  history.restoring = true;
  try {
    Object.assign(state, JSON.parse(snapshot));
    state.parkingDrag = null;
    state.dragging = null;
    state.obstacleDrag = null;
    if (!state.obstacles.some((obstacle) => obstacle.id === state.selectedObstacleId)) {
      state.selectedObstacleId = null;
    }
    if (!state.cameras.some((camera) => camera.id === state.selectedCameraId)) {
      state.selectedCameraId = state.cameras[0].id;
    }
    if (!state.parkingRows.some((row) => row.id === state.selectedParkingRowId)) {
      state.selectedParkingRowId = null;
    }
    state.focusStall = null;
    syncDocumentControls();
    updateImageMapSettings();
    renderCameraOverlays();
    updateSelectedCameraView();
    updateCalibrationUI();
    refreshParking();
  } finally {
    history.restoring = false;
  }
}

export function undo() {
  if (history.timer !== null) {
    clearTimeout(history.timer);
    recordHistory();
  }
  if (history.index <= 0) {
    showToast("これ以上元に戻せません");
    return;
  }
  history.index -= 1;
  restoreDocument(history.stack[history.index]);
  showToast("元に戻しました");
}

export function redo() {
  if (history.index < 0 || history.index >= history.stack.length - 1) {
    showToast("やり直す操作がありません");
    return;
  }
  history.index += 1;
  restoreDocument(history.stack[history.index]);
  showToast("やり直しました");
}

export function attachHistoryEvents() {
  document.addEventListener("change", scheduleHistoryRecord);
  document.addEventListener("click", scheduleHistoryRecord);
  window.addEventListener("pointerup", scheduleHistoryRecord);
}
