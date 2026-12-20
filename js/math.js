// Small math and geometry helpers with no DOM or state access.

export function toDegrees(radians) {
  return (radians * 180) / Math.PI;
}

export function toRadians(degrees) {
  return (degrees * Math.PI) / 180;
}

export function clamp(value, minimum, maximum) {
  return Math.max(minimum, Math.min(maximum, value));
}

// Slab test: does the segment start→end (excluding its end point) pass through the box?
export function segmentHitsBox(start, end, box) {
  const ox = start.x - box.cx;
  const oy = start.y - box.cy;
  const dx = end.x - start.x;
  const dy = end.y - start.y;
  const origin = [ox * box.ux + oy * box.uy, ox * box.vx + oy * box.vy, start.z - box.height / 2];
  const direction = [dx * box.ux + dy * box.uy, dx * box.vx + dy * box.vy, end.z - start.z];
  const half = [box.halfW, box.halfL, box.height / 2];
  let near = 0;
  let far = 1 - 1e-4;
  for (let axis = 0; axis < 3; axis += 1) {
    if (Math.abs(direction[axis]) < 1e-9) {
      if (Math.abs(origin[axis]) > half[axis]) return false;
      continue;
    }
    let t0 = (-half[axis] - origin[axis]) / direction[axis];
    let t1 = (half[axis] - origin[axis]) / direction[axis];
    if (t0 > t1) [t0, t1] = [t1, t0];
    near = Math.max(near, t0);
    far = Math.min(far, t1);
    if (near > far) return false;
  }
  return true;
}

export function distanceToSegment2D(point, start, end) {
  const dx = end.x - start.x;
  const dy = end.y - start.y;
  const lengthSquared = dx * dx + dy * dy || 1;
  const t = clamp(((point.x - start.x) * dx + (point.y - start.y) * dy) / lengthSquared, 0, 1);
  return Math.hypot(point.x - (start.x + dx * t), point.y - (start.y + dy * t));
}

export function isPointInQuad(point, corners) {
  let sign = 0;
  for (let index = 0; index < 4; index += 1) {
    const a = corners[index];
    const b = corners[(index + 1) % 4];
    const cross = (b.x - a.x) * (point.y - a.y) - (b.y - a.y) * (point.x - a.x);
    if (Math.abs(cross) < 1e-9) continue;
    if (sign === 0) sign = Math.sign(cross);
    else if (Math.sign(cross) !== sign) return false;
  }
  return true;
}

// Sutherland–Hodgman clip of a camera-space polygon against the plane depth >= near.
export function clipPolygonToDepth(points, near) {
  const output = [];
  for (let index = 0; index < points.length; index += 1) {
    const current = points[index];
    const next = points[(index + 1) % points.length];
    const currentInside = current.z >= near;
    const nextInside = next.z >= near;
    if (currentInside) output.push(current);
    if (currentInside !== nextInside) {
      const t = (near - current.z) / (next.z - current.z);
      output.push({ x: current.x + (next.x - current.x) * t, y: current.y + (next.y - current.y) * t, z: near });
    }
  }
  return output;
}
