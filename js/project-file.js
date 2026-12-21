// Project file (JSON): export, validated import and the project name.

import { $, DEFAULT_MAP, showToast, state } from "./state.js";
import { OBSTACLE_LIMITS, VEHICLE_LIMITS } from "./coverage.js";
import { isSampleMapLoaded, loadMapImage, updateImageMapSettings } from "./map-view.js";
import { renderCameraOverlays, updateSelectedCameraView } from "./cameras.js";
import { setParkingDrawMode, setParkingVisible } from "./parking.js";
import { setObstacleDrawMode } from "./obstacles.js";
import { captureDocument, history, restoreDocument } from "./history.js";
import { hideStartScreen, isStartScreenOpen } from "./start-screen.js";

// ---- Project file (JSON) -------------------------------------------------
// The map image travels with the project: the sample image by reference,
// any other image embedded as a data URL so the file is self-contained.
const PROJECT_FORMAT = "parkscope-project";

const PROJECT_VERSION = 1;

function blobToDataUrl(blob) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result);
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(blob);
  });
}

async function buildProject() {
  const image = $("uploadedMapImage");
  let map;
  if (isSampleMapLoaded()) {
    map = { kind: "sample" };
  } else {
    const response = await fetch(image.getAttribute("src"));
    map = {
      kind: "embedded",
      name: state.mapImageName,
      width: image.naturalWidth,
      height: image.naturalHeight,
      dataUrl: await blobToDataUrl(await response.blob())
    };
  }
  return {
    format: PROJECT_FORMAT,
    version: PROJECT_VERSION,
    name: state.projectName,
    savedAt: new Date().toISOString(),
    map,
    view: { imageScale: state.imageScale, mapPan: state.mapPan, selectedCameraId: state.selectedCameraId, parkingVisible: state.parkingVisible },
    document: JSON.parse(captureDocument())
  };
}

function projectFileName() {
  const stamp = new Date().toISOString().slice(0, 16).replace(/[-:]/g, "").replace("T", "-");
  const base = (state.projectName || `parkscope-${stamp}`).replace(/[\\/:*?"<>|]+/g, "_");
  return `${base}.json`;
}

async function exportProject() {
  try {
    const project = await buildProject();
    const blob = new Blob([JSON.stringify(project, null, 2)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = projectFileName();
    document.body.append(link);
    link.click();
    link.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    showToast(`プロジェクトを書き出しました: ${link.download}`);
  } catch (error) {
    showToast(`書き出しに失敗しました: ${error.message}`);
  }
}

const isFiniteNumber = (value) => typeof value === "number" && Number.isFinite(value);

const isPoint = (value) => value && isFiniteNumber(value.x) && isFiniteNumber(value.y);

function inRange(value, minimum, maximum, label) {
  if (!isFiniteNumber(value) || value < minimum || value > maximum) {
    throw new Error(`${label} の値が不正です`);
  }
  return value;
}

// Validates and normalises the document part of a project; throws with a readable message.
function readProjectDocument(source) {
  if (!source || typeof source !== "object") throw new Error("document がありません");
  if (!Array.isArray(source.cameras) || !source.cameras.length) throw new Error("カメラがありません");
  const ids = new Set();
  const cameras = source.cameras.map((camera, index) => {
    const label = `カメラ ${index + 1}`;
    if (!camera || typeof camera.id !== "string" || ids.has(camera.id)) throw new Error(`${label} の id が不正です`);
    ids.add(camera.id);
    return {
      id: camera.id,
      name: String(camera.name || camera.id).trim().slice(0, 24) || camera.id,
      height: inRange(camera.height, 0.5, 50, `${label} の高さ`),
      horizontalFov: inRange(camera.horizontalFov, 1, 179, `${label} の水平画角`),
      verticalFov: inRange(camera.verticalFov, 1, 179, `${label} の垂直画角`),
      pitch: inRange(camera.pitch, 0, 90, `${label} のチルト角`),
      heading: inRange(camera.heading, -360, 360, `${label} のパン角`),
      demoX: inRange(camera.demoX, -1000, 1000, `${label} の位置`),
      demoY: inRange(camera.demoY, -1000, 1000, `${label} の位置`)
    };
  });
  const rows = Array.isArray(source.parkingRows) ? source.parkingRows : [];
  const rowIds = new Set();
  const parkingRows = rows.map((row, index) => {
    const label = `駐車枠の列 ${index + 1}`;
    if (!row || typeof row.id !== "string" || rowIds.has(row.id) || !isPoint(row.start) || !isPoint(row.end)) {
      throw new Error(`${label} が不正です`);
    }
    rowIds.add(row.id);
    return {
      id: row.id,
      source: "image",
      start: { x: row.start.x, y: row.start.y },
      end: { x: row.end.x, y: row.end.y },
      side: row.side === -1 ? -1 : 1,
      width: inRange(row.width, 1, 10, `${label} の幅`),
      depth: inRange(row.depth, 1, 20, `${label} の奥行`)
    };
  });
  const obstacleItems = Array.isArray(source.obstacles) ? source.obstacles : [];
  const obstacleIds = new Set();
  const obstacles = obstacleItems.map((obstacle, index) => {
    const label = `障害物 ${index + 1}`;
    if (!obstacle || typeof obstacle.id !== "string" || obstacleIds.has(obstacle.id) || !isPoint(obstacle.center)) {
      throw new Error(`${label} が不正です`);
    }
    obstacleIds.add(obstacle.id);
    return {
      id: obstacle.id,
      center: { x: obstacle.center.x, y: obstacle.center.y },
      width: inRange(obstacle.width, ...OBSTACLE_LIMITS.width, `${label} の幅`),
      depth: inRange(obstacle.depth, ...OBSTACLE_LIMITS.depth, `${label} の奥行`),
      height: inRange(obstacle.height, ...OBSTACLE_LIMITS.height, `${label} の高さ`),
      angle: inRange(obstacle.angle, ...OBSTACLE_LIMITS.angle, `${label} の角度`)
    };
  });
  const vehicle = (value, fallback, label) => {
    if (!value) return { ...fallback };
    const result = {};
    for (const [dimension, [minimum, maximum]] of Object.entries(VEHICLE_LIMITS)) {
      result[dimension] = inRange(value[dimension], minimum, maximum, `${label} の${dimension}`);
    }
    return result;
  };
  const highest = (items, prefix) => items.reduce((max, item) => {
    const number = Number(item.id.slice(prefix.length));
    return item.id.startsWith(prefix) && Number.isInteger(number) ? Math.max(max, number) : max;
  }, 0);
  let imageCalibration = null;
  const calibration = source.imageCalibration;
  if (calibration) {
    if (!Array.isArray(calibration.points) || calibration.points.length !== 2 || !calibration.points.every(isPoint)) {
      throw new Error("縮尺の校正値が不正です");
    }
    imageCalibration = {
      points: calibration.points.map((point) => ({ x: point.x, y: point.y })),
      distance: inRange(calibration.distance, 0.001, 1e6, "校正の距離")
    };
  }
  return {
    cameras,
    nextCameraNumber: Math.max(Number(source.nextCameraNumber) || 0, highest(cameras, "camera-") + 1),
    parkingRows,
    nextParkingRowNumber: Math.max(Number(source.nextParkingRowNumber) || 0, highest(parkingRows, "row-") + 1),
    obstacles,
    nextObstacleNumber: Math.max(Number(source.nextObstacleNumber) || 0, highest(obstacles, "obstacle-") + 1),
    stallWidth: source.stallWidth === undefined ? 2.5 : inRange(source.stallWidth, 1, 10, "枠の幅"),
    stallDepth: source.stallDepth === undefined ? 5 : inRange(source.stallDepth, 1, 20, "枠の奥行"),
    roofThreshold: source.roofThreshold === undefined ? 50 : inRange(source.roofThreshold, 1, 100, "判定しきい値"),
    targetCar: vehicle(source.targetCar, { length: 3.4, width: 1.48, height: 1.28 }, "対象の枠の車"),
    neighborVan: vehicle(source.neighborVan, { length: 4.84, width: 1.88, height: 2.11 }, "周りの枠の車"),
    imageCalibration,
    imageRotation: source.imageRotation === undefined ? 0 : inRange(source.imageRotation, -180, 180, "画像の角度")
  };
}

function readProject(text) {
  let project;
  try {
    project = JSON.parse(text);
  } catch {
    throw new Error("JSON として読み込めません");
  }
  if (!project || project.format !== PROJECT_FORMAT) throw new Error("ParkScope のプロジェクトファイルではありません");
  if (project.version !== PROJECT_VERSION) throw new Error(`対応していないバージョンです (${project.version})`);
  const map = project.map || {};
  if (map.kind === "embedded") {
    if (typeof map.dataUrl !== "string" || !/^data:image\/[a-z0-9.+-]+;base64,/i.test(map.dataUrl)) {
      throw new Error("埋め込まれた画像が不正です");
    }
  } else if (map.kind !== "sample") {
    throw new Error("画像マップの情報がありません");
  }
  const view = project.view || {};
  return {
    name: typeof project.name === "string" ? project.name.slice(0, 80) : "",
    map,
    view: {
      imageScale: isFiniteNumber(view.imageScale) && view.imageScale > 0 ? view.imageScale : 1,
      parkingVisible: view.parkingVisible !== false,
      mapPan: isPoint(view.mapPan) ? { x: view.mapPan.x, y: view.mapPan.y } : { x: 0, y: 0 },
      selectedCameraId: typeof view.selectedCameraId === "string" ? view.selectedCameraId : null
    },
    document: readProjectDocument(project.document)
  };
}

export function setProjectName(name) {
  state.projectName = name;
  $("projectNameInput").value = name;
  $("projectNameInput").title = name;
}

function applyProject(project, fileName) {
  const projectName = project.name || fileName.replace(/\.json$/i, "");
  const finish = () => {
    restoreDocument(JSON.stringify(project.document));
    const selected = state.cameras.find((camera) => camera.id === project.view.selectedCameraId);
    state.selectedCameraId = (selected || state.cameras[0]).id;
    state.imageScale = project.view.imageScale;
    state.mapPan = project.view.mapPan;
    setParkingVisible(project.view.parkingVisible);
    renderCameraOverlays();
    updateSelectedCameraView();
    updateImageMapSettings();
    setProjectName(projectName);
    setParkingDrawMode(false);
    setObstacleDrawMode(false);
    hideStartScreen();
    showToast(`プロジェクトを読み込みました: ${fileName}`);
  };
  const calibration = project.document.imageCalibration;
  if (project.map.kind === "sample") {
    loadMapImage(DEFAULT_MAP.src, DEFAULT_MAP.name, null, calibration, finish);
  } else {
    loadMapImage(project.map.dataUrl, project.map.name || "読み込んだ画像", null, calibration, finish);
  }
}

function importProjectFile(file) {
  if (!file) return;
  if (!isStartScreenOpen() && history.index > 0 && !window.confirm("現在の内容をプロジェクトファイルの内容で置き換えます。よろしいですか？")) return;
  file.text().then((text) => {
    applyProject(readProject(text), file.name);
  }).catch((error) => {
    showToast(`読み込めませんでした: ${error.message}`);
  });
}

export function attachProjectFileEvents() {
  $("projectNameInput").addEventListener("input", (event) => {
    state.projectName = event.target.value.trim();
    event.target.title = state.projectName;
  });
  $("projectNameInput").addEventListener("keydown", (event) => {
    if (event.key === "Enter" || event.key === "Escape") event.target.blur();
  });
  $("exportProjectButton").addEventListener("click", exportProject);
  $("importProjectButton").addEventListener("click", () => $("projectFileInput").click());
  $("projectFileInput").addEventListener("change", (event) => {
    const [file] = event.target.files;
    importProjectFile(file);
    event.target.value = "";
  });
}
