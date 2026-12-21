// Parking rows: drawing, selection, editing, copy/paste and the coverage summary.

import { $, frameTask, getSelectedCamera, showToast, state } from "./state.js";
import { isPointInQuad } from "./math.js";
import { getMetrics } from "./camera-geometry.js";
import { computeRoofVisibility, getRowOutline, getRowStalls, VEHICLE_LIMITS } from "./coverage.js";
import { schedulePreviewRender } from "./preview.js";
import { boxToSource, clientToBox, getMapFrame, getMapViewScale, sourceToBox } from "./map-view.js";
import { renderObstacleLayer, setObstacleDrawMode, updateObstaclePanel } from "./obstacles.js";

export function getFocusRecordIndex() {
  const focus = state.focusStall;
  if (!focus) return -1;
  return state.parkingStalls.findIndex((record) => record.rowId === focus.rowId && record.indexInRow === focus.index);
}

export function getSelectedParkingRow() {
  return state.parkingRows.find((row) => row.id === state.selectedParkingRowId) || null;
}

function polygonPoints(frame, corners) {
  return corners.map((corner) => {
    const point = sourceToBox(frame, corner);
    return `${point.x.toFixed(2)},${point.y.toFixed(2)}`;
  }).join(" ");
}

export function renderParkingLayer() {
  renderObstacleLayer();
  const svg = $("parkingLayer");
  const frame = getMapFrame();
  state.parkingStalls = [];
  if (!frame) {
    svg.innerHTML = "";
    $("stallAlertLayer").innerHTML = "";
    $("parkingDecorLayer").innerHTML = "";
    updateParkingSummary([]);
    return;
  }
  const rows = state.parkingRows.filter((row) => row.source === frame.key);
  const stallRecords = [];
  for (const row of rows) {
    getRowStalls(row, frame).forEach((corners, indexInRow) => stallRecords.push({ rowId: row.id, indexInRow, corners }));
  }
  computeRoofVisibility(frame, stallRecords);
  const statuses = stallRecords.map((record) => record.status);
  state.parkingStalls = stallRecords;
  const focusIndex = getFocusRecordIndex();
  if (state.focusStall && focusIndex < 0) state.focusStall = null;

  let markup = stallRecords.map((record) =>
    `<polygon class="stall ${record.status}" points="${polygonPoints(frame, record.corners)}" />`).join("");
  for (const row of rows) {
    const outline = getRowOutline(row, frame);
    if (!outline) continue;
    markup += `<polygon class="row-hit" data-row-id="${row.id}" points="${polygonPoints(frame, outline)}" />`;
  }
  // Selection, focus and the draft row go in a layer above the pulsing highlight, so it never
  // hides them.
  let decor = "";
  if (focusIndex >= 0) {
    decor += `<polygon class="stall-target" points="${polygonPoints(frame, stallRecords[focusIndex].corners)}" />`;
  }
  const selected = getSelectedParkingRow();
  if (selected && selected.source === frame.key) {
    const outline = getRowOutline(selected, frame);
    if (outline) {
      const start = sourceToBox(frame, selected.start);
      const end = sourceToBox(frame, selected.end);
      decor += `<polygon class="row-outline" points="${polygonPoints(frame, outline)}" />`;
      decor += `<line class="row-front" x1="${start.x}" y1="${start.y}" x2="${end.x}" y2="${end.y}" />`;
      const handleRadius = 6 / getMapViewScale();
      decor += `<circle class="row-handle" data-row-handle="start" data-row-id="${selected.id}" cx="${start.x}" cy="${start.y}" r="${handleRadius}" />`;
      decor += `<circle class="row-handle" data-row-handle="end" data-row-id="${selected.id}" cx="${end.x}" cy="${end.y}" r="${handleRadius}" />`;
    }
  }
  const drag = state.parkingDrag;
  if (drag?.type === "draw") {
    const outline = getRowOutline({ start: drag.start, end: drag.end, side: 1, width: state.stallWidth, depth: state.stallDepth }, frame);
    if (outline) decor += `<polygon class="row-draft" points="${polygonPoints(frame, outline)}" />`;
  }
  svg.innerHTML = markup;
  $("parkingDecorLayer").innerHTML = decor;
  // Stalls that fail the check (不足 / 映らない) again, in a layer of their own that pulses.
  $("stallAlertLayer").innerHTML = stallRecords
    .filter((record) => record.status !== "full")
    .map((record) => `<polygon class="stall-alert ${record.status}" points="${polygonPoints(frame, record.corners)}" />`).join("");
  updateParkingSummary(statuses);
}

function updateParkingSummary(statuses) {
  const total = statuses.length;
  const full = statuses.filter((status) => status === "full").length;
  const partial = statuses.filter((status) => status === "partial").length;
  const rate = total ? Math.round((full / total) * 100) : 0;
  $("parkingSummary").hidden = total === 0;
  $("parkingCoverageRate").textContent = `${rate}%`;
  $("parkingCoverageCount").textContent = `${full} / ${total} 枠で天井が ${state.roofThreshold}% 以上映る`;
  $("parkingFullCount").textContent = full;
  $("parkingPartialCount").textContent = partial;
  $("parkingNoneCount").textContent = total - full - partial;
  $("topCoverageValue").textContent = total ? `${rate}%` : "—";
  $("topCoverageValue").classList.toggle("empty", !total);
  $("topStatus").textContent = total ? `${full} / ${total} 枠` : "駐車枠が未設定";
  for (const prefix of ["top", "parking"]) {
    const fullShare = total ? (full / total) * 100 : 0;
    const partialShare = total ? (partial / total) * 100 : 0;
    $(`${prefix}GaugeFull`).style.width = `${fullShare}%`;
    $(`${prefix}GaugePartial`).style.width = `${partialShare}%`;
    $(`${prefix}GaugeNone`).style.width = total ? `${100 - fullShare - partialShare}%` : "0%";
    $(`${prefix}Gauge`).setAttribute("aria-valuenow", String(rate));
    $(`${prefix}Gauge`).title = total ? `OK ${full} · 不足 ${partial} · 映らない ${total - full - partial}` : "駐車枠が未設定";
  }
  const focusIndex = getFocusRecordIndex();
  const focusInfo = $("parkingFocus");
  if (focusIndex >= 0) {
    const record = state.parkingStalls[focusIndex];
    const rowLabel = record.rowId.replace("row-", "列");
    const cameraText = record.bestCameraName ? `（${record.bestCameraName}）` : "";
    focusInfo.textContent = `注目枠: ${rowLabel} の ${record.indexInRow + 1} 番目 · 天井 ${Math.round(record.ratio * 100)}% 映る${cameraText}`;
  } else {
    focusInfo.textContent = "枠をクリックすると注目枠になり、カメラ視点でその枠に小型車を置いた様子を表示します。";
  }
  const selected = getSelectedParkingRow();
  const hasRows = state.parkingRows.length > 0;
  $("flipParkingRowButton").disabled = !selected;
  $("deleteParkingRowButton").disabled = !selected;
  $("clearParkingRowsButton").disabled = !hasRows;
  if (total) {
    $("spacesLabel").textContent = "駐車枠カバー率";
    $("spacesMetric").innerHTML = `${rate}<small>%</small> <small>${full}/${total}枠</small>`;
    $("spacesNote").textContent = `天井${state.roofThreshold}%以上`;
  } else {
    const { spaces } = getMetrics(getSelectedCamera());
    $("spacesLabel").textContent = "駐車マスの目安";
    $("spacesMetric").innerHTML = `約 ${spaces} <small>台分</small>`;
    $("spacesNote").textContent = "幅2.5m換算";
  }
}

export function refreshParking() {
  renderParkingLayer();
  schedulePreviewRender();
}

// For pointer drags: redraw (and recompute coverage) at most once per frame.
export const parkingRefreshTask = frameTask(refreshParking);

// Show or hide the stalls on the map and in the camera view (coverage is computed either way).
// Hidden rows cannot be clicked, so the selection is dropped: Delete must not remove a row
// nobody can see.
export function setParkingVisible(visible) {
  state.parkingVisible = visible;
  const button = $("toggleParkingButton");
  button.classList.toggle("active", visible);
  button.setAttribute("aria-pressed", String(visible));
  $("mapScene").classList.toggle("parking-hidden", !visible);
  if (!visible && state.selectedParkingRowId) {
    state.selectedParkingRowId = null;
    renderParkingLayer();
  }
  schedulePreviewRender();
}

export function setParkingDrawMode(active) {
  if (active) setObstacleDrawMode(false);
  if (active && !state.parkingVisible) setParkingVisible(true);
  state.parkingDrawMode = active;
  const button = $("drawParkingRowButton");
  button.classList.toggle("active", active);
  button.setAttribute("aria-pressed", String(active));
  button.textContent = active ? "描画をやめる" : "＋ 列を描く";
  $("aerialViewport").classList.toggle("drawing-parking", active);
}

function selectParkingRow(rowId) {
  state.selectedParkingRowId = rowId;
  if (rowId && state.selectedObstacleId) {
    state.selectedObstacleId = null;
    updateObstaclePanel();
  }
  const row = getSelectedParkingRow();
  if (row) {
    $("stallWidthInput").value = row.width;
    $("stallDepthInput").value = row.depth;
  }
  renderParkingLayer();
}

const PARKING_DRAG_THRESHOLD = 4;

// Returns true when the pointer interaction belongs to the parking layer (no map panning).
export function handleParkingPointerDown(event) {
  if (event.button !== 0 || event.target.closest("button, .camera-marker") || state.calibrationActive) return false;
  const frame = getMapFrame();
  if (!frame) return false;
  const point = boxToSource(frame, clientToBox(frame, event.clientX, event.clientY));
  const handle = event.target.closest("[data-row-handle]");
  const hit = event.target.closest("[data-row-id]");
  const pointer = { pointerId: event.pointerId, clientX: event.clientX, clientY: event.clientY, moved: false };
  if (handle) {
    const row = state.parkingRows.find((item) => item.id === handle.dataset.rowId);
    if (!row) return false;
    const which = handle.dataset.rowHandle;
    // keep the grab offset so the end point does not jump to the cursor
    state.parkingDrag = {
      ...pointer, type: "handle", rowId: row.id, which,
      offset: { x: row[which].x - point.x, y: row[which].y - point.y }
    };
  } else if (state.parkingDrawMode) {
    state.parkingDrag = { ...pointer, type: "draw", start: point, end: point, frameKey: frame.key };
  } else if (hit) {
    const row = state.parkingRows.find((item) => item.id === hit.dataset.rowId);
    if (!row) return false;
    const wasSelected = state.selectedParkingRowId === row.id;
    const record = state.parkingStalls.find((item) => item.rowId === row.id && isPointInQuad(point, item.corners));
    state.focusStall = record ? { rowId: row.id, index: record.indexInRow } : state.focusStall;
    selectParkingRow(row.id);
    schedulePreviewRender();
    // The first click on a row only selects it; an already selected row can be dragged.
    state.parkingDrag = wasSelected
      ? { ...pointer, type: "move", rowId: row.id, origin: point, start: { ...row.start }, end: { ...row.end } }
      : { ...pointer, type: "select" };
  } else {
    if (state.selectedParkingRowId) selectParkingRow(null);
    return false;
  }
  $("aerialViewport").setPointerCapture(event.pointerId);
  event.preventDefault();
  return true;
}

function handleParkingPointerMove(event) {
  const drag = state.parkingDrag;
  if (!drag || event.pointerId !== drag.pointerId || drag.type === "select") return;
  // ignore hand jitter: nothing moves until the pointer has travelled a few pixels
  if (!drag.moved && Math.hypot(event.clientX - drag.clientX, event.clientY - drag.clientY) < PARKING_DRAG_THRESHOLD) return;
  const frame = getMapFrame();
  if (!frame) return;
  const point = boxToSource(frame, clientToBox(frame, event.clientX, event.clientY));
  if (drag.type === "draw") {
    drag.end = point;
  } else {
    const row = state.parkingRows.find((item) => item.id === drag.rowId);
    if (!row) return;
    if (drag.type === "handle") {
      row[drag.which] = { x: point.x + drag.offset.x, y: point.y + drag.offset.y };
    } else {
      const dx = point.x - drag.origin.x;
      const dy = point.y - drag.origin.y;
      row.start = { x: drag.start.x + dx, y: drag.start.y + dy };
      row.end = { x: drag.end.x + dx, y: drag.end.y + dy };
    }
  }
  drag.moved = true;
  parkingRefreshTask.schedule();
}

function finishParkingPointer(event) {
  const drag = state.parkingDrag;
  if (!drag || event.pointerId !== drag.pointerId) return;
  state.parkingDrag = null;
  if (drag.type === "draw") {
    const frame = getMapFrame();
    const lengthMeters = frame ? Math.hypot(drag.end.x - drag.start.x, drag.end.y - drag.start.y) * frame.metersPerSourcePixel : 0;
    if (frame && frame.key === drag.frameKey && lengthMeters >= state.stallWidth * 0.5) {
      const row = {
        id: `row-${state.nextParkingRowNumber++}`,
        source: frame.key,
        start: drag.start,
        end: drag.end,
        side: 1,
        width: state.stallWidth,
        depth: state.stallDepth
      };
      state.parkingRows.push(row);
      state.selectedParkingRowId = row.id;
      setParkingDrawMode(false);
    } else {
      showToast("列の始点から終点までドラッグしてください。");
    }
  }
  if (drag.moved) {
    state.suppressMapClick = true;
    window.setTimeout(() => { state.suppressMapClick = false; }, 0);
  }
  refreshParking();
}

function updateStallSize() {
  const width = Number($("stallWidthInput").value);
  const depth = Number($("stallDepthInput").value);
  if (!(width >= 1 && width <= 10) || !(depth >= 1 && depth <= 20)) return;
  state.stallWidth = width;
  state.stallDepth = depth;
  const row = getSelectedParkingRow();
  if (row) {
    row.width = width;
    row.depth = depth;
  }
  refreshParking();
}

// The clipboard keeps the row in metres, so it can be pasted onto another map source too.
export function copySelectedParkingRow() {
  const row = getSelectedParkingRow();
  const frame = getMapFrame();
  if (!row || !frame || row.source !== frame.key) return false;
  const mpp = frame.metersPerSourcePixel;
  state.parkingClipboard = {
    source: row.source,
    rowId: row.id,
    start: { ...row.start },
    vector: { x: (row.end.x - row.start.x) * mpp, y: (row.end.y - row.start.y) * mpp },
    side: row.side,
    width: row.width,
    depth: row.depth
  };
  showToast("駐車枠の列をコピーしました。Ctrl+V で貼り付けます。");
  return true;
}

export function pasteParkingRow() {
  const clip = state.parkingClipboard;
  const frame = getMapFrame();
  if (!clip || !frame) return false;
  const mpp = frame.metersPerSourcePixel;
  const vector = { x: clip.vector.x / mpp, y: clip.vector.y / mpp };
  let start;
  if (state.lastMapPointer) {
    // Centre the pasted row on the cursor.
    const cursor = boxToSource(frame, clientToBox(frame, state.lastMapPointer.clientX, state.lastMapPointer.clientY));
    const length = Math.hypot(vector.x, vector.y) || 1;
    const halfDepth = clip.depth / mpp / 2;
    start = {
      x: cursor.x - vector.x / 2 - (-vector.y / length) * clip.side * halfDepth,
      y: cursor.y - vector.y / 2 - (vector.x / length) * clip.side * halfDepth
    };
  } else if (clip.source === frame.key) {
    // Next to the copied row, one stall depth further on its stall side.
    const length = Math.hypot(vector.x, vector.y) || 1;
    const offset = clip.depth / mpp;
    start = {
      x: clip.start.x + (-vector.y / length) * clip.side * offset,
      y: clip.start.y + (vector.x / length) * clip.side * offset
    };
  } else {
    const center = boxToSource(frame, { x: frame.boxWidth / 2, y: frame.boxHeight / 2 });
    start = { x: center.x - vector.x / 2, y: center.y - vector.y / 2 };
  }
  if (!state.parkingVisible) setParkingVisible(true);
  const row = {
    id: `row-${state.nextParkingRowNumber++}`,
    source: frame.key,
    start,
    end: { x: start.x + vector.x, y: start.y + vector.y },
    side: clip.side,
    width: clip.width,
    depth: clip.depth
  };
  state.parkingRows.push(row);
  // Repeated pastes without a cursor keep stacking rows side by side.
  state.parkingClipboard = { ...clip, source: frame.key, start: { ...row.start } };
  selectParkingRow(row.id);
  schedulePreviewRender();
  return true;
}

export function deleteSelectedParkingRow() {
  const row = getSelectedParkingRow();
  if (!row) return;
  state.parkingRows = state.parkingRows.filter((item) => item.id !== row.id);
  state.selectedParkingRowId = null;
  refreshParking();
}

export function attachParkingEvents() {
  $("aerialViewport").addEventListener("pointermove", handleParkingPointerMove);
  $("aerialViewport").addEventListener("pointermove", (event) => {
    state.lastMapPointer = { clientX: event.clientX, clientY: event.clientY };
  });
  $("aerialViewport").addEventListener("pointerleave", () => { state.lastMapPointer = null; });
  $("aerialViewport").addEventListener("pointerup", finishParkingPointer);
  $("aerialViewport").addEventListener("pointercancel", finishParkingPointer);
  $("drawParkingRowButton").addEventListener("click", () => setParkingDrawMode(!state.parkingDrawMode));
  $("toggleParkingButton").addEventListener("click", () => setParkingVisible(!state.parkingVisible));
  $("flipParkingRowButton").addEventListener("click", () => {
    const row = getSelectedParkingRow();
    if (!row) return;
    row.side *= -1;
    refreshParking();
  });
  $("deleteParkingRowButton").addEventListener("click", deleteSelectedParkingRow);
  $("clearParkingRowsButton").addEventListener("click", () => {
    if (!state.parkingRows.length || !window.confirm("すべての駐車枠を削除しますか？")) return;
    state.parkingRows = [];
    state.selectedParkingRowId = null;
    refreshParking();
  });
  $("stallWidthInput").addEventListener("input", updateStallSize);
  $("stallDepthInput").addEventListener("input", updateStallSize);
  document.querySelectorAll("[data-vehicle]").forEach((input) => {
    input.addEventListener("input", () => {
      const vehicle = input.dataset.vehicle === "target" ? state.targetCar : state.neighborVan;
      const dimension = input.dataset.dimension;
      const [minimum, maximum] = VEHICLE_LIMITS[dimension];
      const value = Number(input.value);
      const valid = input.value !== "" && value >= minimum && value <= maximum;
      input.classList.toggle("invalid", !valid);
      if (!valid) return;
      vehicle[dimension] = value;
      refreshParking();
    });
  });
  $("roofThresholdInput").addEventListener("input", () => {
    const value = Number($("roofThresholdInput").value);
    if (!(value >= 1 && value <= 100)) return;
    state.roofThreshold = value;
    refreshParking();
  });
}
