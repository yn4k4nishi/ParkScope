// Obstacles: placing, selecting, moving, resizing and rotating, plus the settings panel.

import { $, escapeHtml, frameTask, state } from "./state.js";
import { clamp, toDegrees } from "./math.js";
import { getObstacleAxes, getObstacleCorners, OBSTACLE_CORNER_SIGNS, OBSTACLE_COLOR, OBSTACLE_DEFAULTS, OBSTACLE_LIMITS } from "./coverage.js";
import { boxToSource, clientToBox, getMapFrame, getMapViewScale, sourceToBox } from "./map-view.js";
import { refreshParking, setParkingDrawMode } from "./parking.js";

const DRAG_THRESHOLD = 4;

// Screen distance (px) between the front edge and the rotation handle.
const ROTATE_HANDLE_OFFSET = 20;

const ROTATE_SNAP_DEGREES = 15;

export function getSelectedObstacle() {
  return state.obstacles.find((obstacle) => obstacle.id === state.selectedObstacleId) || null;
}

function obstacleName(obstacle) {
  return `障害物 ${obstacle.id.replace("obstacle-", "")}`;
}

const round2 = (value) => Math.round(value * 100) / 100;

function normalizeAngle(degrees) {
  const angle = ((((degrees + 180) % 360) + 360) % 360) - 180;
  return Math.round(angle * 10) / 10;
}

function pointsAttribute(frame, corners) {
  return corners.map((corner) => {
    const point = sourceToBox(frame, corner);
    return `${point.x.toFixed(2)},${point.y.toFixed(2)}`;
  }).join(" ");
}

// ---- map layer ----

export function renderObstacleLayer() {
  const svg = $("obstacleLayer");
  const frame = getMapFrame();
  if (!frame) {
    svg.innerHTML = "";
    return;
  }
  const scale = getMapViewScale();
  let markup = "";
  for (const obstacle of state.obstacles) {
    const points = pointsAttribute(frame, getObstacleCorners(obstacle, frame));
    const selected = obstacle.id === state.selectedObstacleId;
    markup += `<polygon class="obstacle${selected ? " selected" : ""}" points="${points}" />`;
    // a wider invisible outline keeps thin walls and poles easy to click
    markup += `<polygon class="obstacle-hit" data-obstacle-id="${obstacle.id}" points="${points}" />`;
  }
  const selected = getSelectedObstacle();
  if (selected) {
    const corners = getObstacleCorners(selected, frame).map((corner) => sourceToBox(frame, corner));
    const { vx, vy } = getObstacleAxes(selected);
    const frontMid = { x: (corners[0].x + corners[1].x) / 2, y: (corners[0].y + corners[1].y) / 2 };
    const rotate = { x: frontMid.x - vx * (ROTATE_HANDLE_OFFSET / scale), y: frontMid.y - vy * (ROTATE_HANDLE_OFFSET / scale) };
    const center = sourceToBox(frame, selected.center);
    const radius = 6 / scale;
    markup += `<line class="obstacle-rotate-line" x1="${frontMid.x}" y1="${frontMid.y}" x2="${rotate.x}" y2="${rotate.y}" />`;
    markup += `<circle class="obstacle-rotate-handle" data-obstacle-handle="rotate" cx="${rotate.x}" cy="${rotate.y}" r="${radius}" />`;
    corners.forEach((corner, index) => {
      markup += `<circle class="obstacle-handle" data-obstacle-handle="corner" data-corner="${index}" cx="${corner.x}" cy="${corner.y}" r="${radius}" />`;
    });
    markup += `<text class="obstacle-label" x="${center.x}" y="${center.y}" font-size="${11 / scale}">${selected.height.toFixed(1)} m</text>`;
  }
  const drag = state.obstacleDrag;
  if (drag?.type === "draw") {
    markup += `<polygon class="obstacle-draft" points="${pointsAttribute(frame, getObstacleCorners(draftObstacle(drag, frame), frame))}" />`;
  }
  svg.innerHTML = markup;
}

// The obstacle a placement drag describes. A click places one of the default size; a drag spans
// a rectangle kept square to the screen.
function draftObstacle(drag, frame) {
  const defaults = state.obstacleDefaults;
  const m = frame.metersPerSourcePixel;
  const dx = drag.end.x - drag.start.x;
  const dy = drag.end.y - drag.start.y;
  const minimum = OBSTACLE_LIMITS.width[0];
  const base = { height: defaults.height };
  const screenAngle = normalizeAngle(-state.imageRotation);
  if (!drag.moved) {
    return { ...base, center: { ...drag.start }, width: defaults.width, depth: defaults.depth, angle: screenAngle };
  }
  const center = { x: (drag.start.x + drag.end.x) / 2, y: (drag.start.y + drag.end.y) / 2 };
  const { ux, uy, vx, vy } = getObstacleAxes({ angle: screenAngle });
  return {
    ...base, center,
    width: Math.max(minimum, round2(Math.abs(dx * ux + dy * uy) * m)),
    depth: Math.max(minimum, round2(Math.abs(dx * vx + dy * vy) * m)),
    angle: screenAngle
  };
}

// ---- pointer interaction ----

function eventToSource(frame, event) {
  return boxToSource(frame, clientToBox(frame, event.clientX, event.clientY));
}

function pointerAngle(obstacle, point) {
  // Angle of the obstacle's front direction (-v) when it points at `point`.
  return toDegrees(Math.atan2(point.x - obstacle.center.x, -(point.y - obstacle.center.y)));
}

// Returns true when the pointer interaction belongs to the obstacle layer (no map panning).
export function handleObstaclePointerDown(event) {
  if (event.button !== 0 || event.target.closest("button, .camera-marker") || state.calibrationActive || state.parkingDrawMode) return false;
  const frame = getMapFrame();
  if (!frame) return false;
  const point = eventToSource(frame, event);
  const pointer = { pointerId: event.pointerId, clientX: event.clientX, clientY: event.clientY, moved: false };
  const handle = event.target.closest("[data-obstacle-handle]");
  const hit = event.target.closest("[data-obstacle-id]");
  const selected = getSelectedObstacle();
  if (handle && selected) {
    if (handle.dataset.obstacleHandle === "rotate") {
      state.obstacleDrag = {
        ...pointer, type: "rotate", id: selected.id,
        startAngle: selected.angle, startPointer: pointerAngle(selected, point)
      };
    } else {
      // the corner opposite the grabbed one stays where it is
      const [su, sv] = OBSTACLE_CORNER_SIGNS[Number(handle.dataset.corner)];
      const opposite = getObstacleCorners(selected, frame)[(Number(handle.dataset.corner) + 2) % 4];
      state.obstacleDrag = { ...pointer, type: "resize", id: selected.id, su, sv, opposite };
    }
  } else if (state.obstacleDrawMode) {
    state.obstacleDrag = { ...pointer, type: "draw", start: point, end: point };
  } else if (hit) {
    const obstacle = state.obstacles.find((item) => item.id === hit.dataset.obstacleId);
    if (!obstacle) return false;
    const wasSelected = state.selectedObstacleId === obstacle.id;
    selectObstacle(obstacle.id);
    // The first click on an obstacle only selects it; an already selected one can be dragged.
    state.obstacleDrag = wasSelected
      ? { ...pointer, type: "move", id: obstacle.id, origin: point, center: { ...obstacle.center } }
      : { ...pointer, type: "select" };
  } else {
    if (state.selectedObstacleId) selectObstacle(null);
    return false;
  }
  $("aerialViewport").setPointerCapture(event.pointerId);
  event.preventDefault();
  return true;
}

// While dragging, the panel and the coverage follow once per frame.
const obstacleDragTask = frameTask(() => {
  updateObstaclePanel();
  refreshParking();
});

function handleObstaclePointerMove(event) {
  const drag = state.obstacleDrag;
  if (!drag || event.pointerId !== drag.pointerId || drag.type === "select") return;
  if (!drag.moved && Math.hypot(event.clientX - drag.clientX, event.clientY - drag.clientY) < DRAG_THRESHOLD) return;
  const frame = getMapFrame();
  if (!frame) return;
  const point = eventToSource(frame, event);
  drag.moved = true;
  if (drag.type === "draw") {
    drag.end = point;
    renderObstacleLayer();
    return;
  }
  const obstacle = state.obstacles.find((item) => item.id === drag.id);
  if (!obstacle) return;
  if (drag.type === "move") {
    obstacle.center = { x: drag.center.x + point.x - drag.origin.x, y: drag.center.y + point.y - drag.origin.y };
  } else if (drag.type === "rotate") {
    let angle = drag.startAngle + pointerAngle(obstacle, point) - drag.startPointer;
    if (event.shiftKey) angle = Math.round(angle / ROTATE_SNAP_DEGREES) * ROTATE_SNAP_DEGREES;
    obstacle.angle = normalizeAngle(angle);
  } else if (drag.type === "resize") {
    const m = frame.metersPerSourcePixel;
    const { ux, uy, vx, vy } = getObstacleAxes(obstacle);
    const dx = point.x - drag.opposite.x;
    const dy = point.y - drag.opposite.y;
    const [minW, maxW] = OBSTACLE_LIMITS.width;
    const [minD, maxD] = OBSTACLE_LIMITS.depth;
    obstacle.width = round2(clamp((dx * ux + dy * uy) * drag.su * m, minW, maxW));
    obstacle.depth = round2(clamp((dx * vx + dy * vy) * drag.sv * m, minD, maxD));
    const halfW = obstacle.width / 2 / m;
    const halfD = obstacle.depth / 2 / m;
    obstacle.center = {
      x: drag.opposite.x + ux * halfW * drag.su + vx * halfD * drag.sv,
      y: drag.opposite.y + uy * halfW * drag.su + vy * halfD * drag.sv
    };
  }
  obstacleDragTask.schedule();
}

function finishObstaclePointer(event) {
  const drag = state.obstacleDrag;
  if (!drag || event.pointerId !== drag.pointerId) return;
  state.obstacleDrag = null;
  if (drag.type === "draw") {
    const frame = getMapFrame();
    if (frame) {
      const obstacle = { id: `obstacle-${state.nextObstacleNumber++}`, ...draftObstacle(drag, frame) };
      state.obstacles.push(obstacle);
      state.selectedObstacleId = obstacle.id;
      state.selectedParkingRowId = null;
      setObstacleDrawMode(false);
    }
  }
  if (drag.moved) {
    state.suppressMapClick = true;
    window.setTimeout(() => { state.suppressMapClick = false; }, 0);
  }
  updateObstaclePanel();
  refreshParking();
}

// ---- selection and editing ----

export function selectObstacle(id) {
  state.selectedObstacleId = id;
  if (id) state.selectedParkingRowId = null;
  updateObstaclePanel();
  refreshParking();
}

export function setObstacleDrawMode(active) {
  if (active) setParkingDrawMode(false);
  state.obstacleDrawMode = active;
  const button = $("drawObstacleButton");
  button.classList.toggle("active", active);
  button.setAttribute("aria-pressed", String(active));
  button.textContent = active ? "配置をやめる" : "＋ 障害物を置く";
  $("aerialViewport").classList.toggle("drawing-obstacle", active);
}

export function deleteSelectedObstacle() {
  const obstacle = getSelectedObstacle();
  if (!obstacle) return;
  state.obstacles = state.obstacles.filter((item) => item.id !== obstacle.id);
  state.selectedObstacleId = null;
  updateObstaclePanel();
  refreshParking();
}

export function resetObstacles() {
  state.obstacles = [];
  state.selectedObstacleId = null;
  state.obstacleDrag = null;
  state.obstacleDefaults = { ...OBSTACLE_DEFAULTS };
  setObstacleDrawMode(false);
  updateObstaclePanel();
}

const FIELD_INPUTS = { width: "obstacleWidthInput", depth: "obstacleDepthInput", height: "obstacleHeightInput", angle: "obstacleAngleInput" };

// Panel values: the selected obstacle, or the defaults for the next one placed.
export function updateObstaclePanel() {
  const list = $("obstacleList");
  list.innerHTML = state.obstacles.length
    ? state.obstacles.map((obstacle) => {
      const active = obstacle.id === state.selectedObstacleId;
      return `<button class="camera-choice${active ? " active" : ""}" type="button" data-obstacle-choice="${obstacle.id}" aria-pressed="${active}" style="--camera-color:${OBSTACLE_COLOR}">
        <span class="camera-choice-name"><i></i>${escapeHtml(obstacleName(obstacle))}</span>
        <small>${obstacle.width.toFixed(1)} × ${obstacle.depth.toFixed(1)} m · 高さ ${obstacle.height.toFixed(1)} m</small>
      </button>`;
    }).join("")
    : `<p class="obstacle-empty">障害物はまだありません</p>`;
  $("obstacleCount").textContent = `${state.obstacles.length}個`;

  const selected = getSelectedObstacle();
  const values = selected || state.obstacleDefaults;
  $("obstacleEditorTitle").textContent = selected ? `選択中: ${obstacleName(selected)}` : "次に置く障害物";
  for (const [field, id] of Object.entries(FIELD_INPUTS)) {
    const input = $(id);
    // leave the field being typed into alone
    if (input === document.activeElement && !input.classList.contains("invalid")) continue;
    input.classList.remove("invalid");
    if (field === "angle") {
      input.disabled = !selected;
      input.value = selected ? selected.angle : "";
    } else {
      input.value = round2(values[field]);
    }
  }
  $("deleteObstacleButton").disabled = !selected;
  $("clearObstaclesButton").disabled = !state.obstacles.length;
}

function handleFieldInput(field) {
  const input = $(FIELD_INPUTS[field]);
  const [minimum, maximum] = OBSTACLE_LIMITS[field];
  const value = Number(input.value);
  const valid = input.value !== "" && value >= minimum && value <= maximum;
  input.classList.toggle("invalid", !valid);
  if (!valid) return;
  const selected = getSelectedObstacle();
  if (selected) selected[field] = value;
  else if (field !== "angle") state.obstacleDefaults[field] = value;
  updateObstaclePanel();
  refreshParking();
}

export function attachObstacleEvents() {
  $("aerialViewport").addEventListener("pointermove", handleObstaclePointerMove);
  $("aerialViewport").addEventListener("pointerup", finishObstaclePointer);
  $("aerialViewport").addEventListener("pointercancel", finishObstaclePointer);
  $("drawObstacleButton").addEventListener("click", () => setObstacleDrawMode(!state.obstacleDrawMode));
  $("deleteObstacleButton").addEventListener("click", deleteSelectedObstacle);
  $("clearObstaclesButton").addEventListener("click", () => {
    if (!state.obstacles.length || !window.confirm("すべての障害物を削除しますか？")) return;
    state.obstacles = [];
    state.selectedObstacleId = null;
    updateObstaclePanel();
    refreshParking();
  });
  $("obstacleList").addEventListener("click", (event) => {
    const choice = event.target.closest("[data-obstacle-choice]");
    if (choice) selectObstacle(choice.dataset.obstacleChoice);
  });
  for (const field of Object.keys(FIELD_INPUTS)) {
    $(FIELD_INPUTS[field]).addEventListener("input", () => handleFieldInput(field));
    $(FIELD_INPUTS[field]).addEventListener("blur", updateObstaclePanel);
  }
  updateObstaclePanel();
}

