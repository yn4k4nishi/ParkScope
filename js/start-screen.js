// Start screen, settings panel pages and the map/camera view tabs.

import { $, getSelectedCamera } from "./state.js";
import { updatePreviewFrameGeometry } from "./preview.js";
import { updateImageMapGeometry, updateMapPan } from "./map-view.js";
import { updateCameraOverlayStyles } from "./cameras.js";

export function isStartScreenOpen() {
  return !$("startScreen").hidden;
}

export function hideStartScreen() {
  $("startScreen").hidden = true;
  $("appShell").inert = false;
}

function setPanelPage(page) {
  document.querySelectorAll("[data-panel-tab]").forEach((tab) => {
    const active = tab.dataset.panelTab === page;
    tab.classList.toggle("active", active);
    tab.setAttribute("aria-selected", String(active));
  });
  document.querySelectorAll("[data-panel-page]").forEach((panel) => {
    panel.hidden = panel.dataset.panelPage !== page;
  });
  document.querySelector(".control-panel").scrollTop = 0;
}

function setActiveTab(tab) {
  const cameraFocus = tab === "camera";
  document.body.classList.toggle("camera-focus", cameraFocus);
  $("satelliteTab").classList.toggle("active", !cameraFocus);
  $("cameraTab").classList.toggle("active", cameraFocus);
  $("satelliteTab").setAttribute("aria-selected", String(!cameraFocus));
  $("cameraTab").setAttribute("aria-selected", String(cameraFocus));
  if (!cameraFocus) {
    // the window may have been resized while the map was hidden
    updateImageMapGeometry();
    updateMapPan();
    updateCameraOverlayStyles();
  }
  updatePreviewFrameGeometry(getSelectedCamera());
}

export function attachStartScreenEvents() {
  $("startNewButton").addEventListener("click", hideStartScreen);
  $("startOpenButton").addEventListener("click", () => $("projectFileInput").click());
  document.querySelectorAll("[data-panel-tab]").forEach((tab) => {
    tab.addEventListener("click", () => setPanelPage(tab.dataset.panelTab));
  });
  $("satelliteTab").addEventListener("click", () => setActiveTab("satellite"));
  $("cameraTab").addEventListener("click", () => setActiveTab("camera"));
}
