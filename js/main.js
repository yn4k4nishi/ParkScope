// Entry point: wires up every module and starts the app.

import { $, controls, getSelectedCamera, showToast, state } from "./state.js";
import { updatePreviewFrameGeometry } from "./preview.js";
import { attachMapViewEvents, loadDefaultMap, resetMapPan, updateImageMapGeometry, updateMapPan } from "./map-view.js";
import { attachCamerasEvents, renderCameraOverlays, updateCameraOverlayStyles, updateSelectedCameraView } from "./cameras.js";
import { attachParkingEvents, copySelectedParkingRow, deleteSelectedParkingRow, pasteParkingRow, setParkingDrawMode, setParkingVisible } from "./parking.js";
import { attachObstacleEvents, deleteSelectedObstacle, resetObstacles, setObstacleDrawMode } from "./obstacles.js";
import { attachMapExportEvents } from "./map-export.js";
import { attachHistoryEvents, redo, scheduleHistoryRecord, undo } from "./history.js";
import { attachProjectFileEvents, setProjectName } from "./project-file.js";
import { attachStartScreenEvents, isStartScreenOpen } from "./start-screen.js";

function start() {
  $("appShell").inert = true;
  $("startNewButton").focus();
  attachEvents();
  renderCameraOverlays();
  updateSelectedCameraView();
  loadDefaultMap();
  // Google Maps support was removed; drop any API key saved by earlier versions.
  localStorage.removeItem("parkscope-google-maps-key");
}

function attachGlobalEvents() {
  window.addEventListener("keydown", (event) => {
    if (isStartScreenOpen() || event.target.closest("input, textarea, select")) return;
    const modifier = (event.ctrlKey || event.metaKey) && !event.altKey;
    const shortcut = modifier && !event.shiftKey;
    const key = event.key.toLowerCase();
    if (modifier && (key === "z" || key === "y")) {
      event.preventDefault();
      if (key === "z" && !event.shiftKey) undo();
      else redo();
      return;
    }
    if (shortcut && event.key.toLowerCase() === "c" && !window.getSelection()?.toString()) {
      if (copySelectedParkingRow()) event.preventDefault();
      return;
    }
    if (shortcut && event.key.toLowerCase() === "v") {
      if (pasteParkingRow()) {
        event.preventDefault();
        scheduleHistoryRecord();
      }
      return;
    }
    if ((event.key === "Delete" || event.key === "Backspace") && state.selectedParkingRowId) {
      event.preventDefault();
      deleteSelectedParkingRow();
      scheduleHistoryRecord();
    } else if ((event.key === "Delete" || event.key === "Backspace") && state.selectedObstacleId) {
      event.preventDefault();
      deleteSelectedObstacle();
      scheduleHistoryRecord();
    } else if (event.key === "Escape" && state.parkingDrawMode) {
      setParkingDrawMode(false);
    } else if (event.key === "Escape" && state.obstacleDrawMode) {
      setObstacleDrawMode(false);
    }
  });
  $("resetButton").addEventListener("click", () => {
    state.cameras = [{
      id: "camera-1",
      name: "CAM 01",
      height: 6,
      horizontalFov: 90,
      verticalFov: 60,
      pitch: 45,
      heading: 180,
      demoX: 49,
      demoY: 56
    }];
    state.selectedCameraId = "camera-1";
    state.nextCameraNumber = 2;
    state.parkingRows = [];
    state.selectedParkingRowId = null;
    setParkingDrawMode(false);
    setParkingVisible(true);
    state.focusStall = null;
    resetObstacles();
    state.targetCar = { length: 3.4, width: 1.48, height: 1.28 };
    state.neighborVan = { length: 4.84, width: 1.88, height: 2.11 };
    document.querySelectorAll("[data-vehicle]").forEach((input) => {
      const vehicle = input.dataset.vehicle === "target" ? state.targetCar : state.neighborVan;
      input.value = vehicle[input.dataset.dimension].toFixed(2);
      input.classList.remove("invalid");
    });
    state.imageScale = 1;
    state.imageRotation = 0;
    controls.imageRotation.value = 0;
    resetMapPan();
    renderCameraOverlays();
    updateSelectedCameraView();
    setProjectName("");
    loadDefaultMap();
    showToast("初期設定に戻しました。");
  });
  window.addEventListener("resize", () => {
    updateImageMapGeometry();
    updateMapPan();
    updateCameraOverlayStyles();
    updatePreviewFrameGeometry(getSelectedCamera());
  });
}

function attachEvents() {
  attachHistoryEvents();
  attachProjectFileEvents();
  attachStartScreenEvents();
  attachMapViewEvents();
  attachCamerasEvents();
  attachParkingEvents();
  attachObstacleEvents();
  attachMapExportEvents();
  attachGlobalEvents();
}

start();
