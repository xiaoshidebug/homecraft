import test from 'node:test';
import assert from 'node:assert/strict';
import { addEllipsoid, addRevolve, addSpike, addTube, bounds, createMesh, filletPath, frames, linePath, merge, resamplePath, sphereProfile, transform } from '../world/bossland-shapes.js';

const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const len = a => Math.hypot(...a);
const position = (mesh, i) => [mesh.position[i * 3], mesh.position[i * 3 + 1], mesh.position[i * 3 + 2]];
const normal = (mesh, i) => [mesh.normal[i * 3], mesh.normal[i * 3 + 1], mesh.normal[i * 3 + 2]];

// 不带封口的管体：第 i 环占第 i·(sides+1) 起的 sides+1 个顶点。
function ringsOf(mesh, sides) {
  const out = [];
  for (let i = 0; i < mesh.position.length / 3; i += sides + 1) out.push(Array.from({ length: sides + 1 }, (_, k) => i + k));
  return out;
}

function assertOutward(mesh, path, sides) {
  const F = frames(path), rings = ringsOf(mesh, sides);
  assert.equal(rings.length, path.length);
  rings.forEach((ring, i) => {
    // 每一环都是真正的圆：各顶点到环心的距离相同，且环上最远的两点相距约等于直径
    const radii = ring.map(v => len(sub(position(mesh, v), path[i])));
    radii.forEach(r => assert.ok(Math.abs(r - radii[0]) < 1e-9, `ring ${i} is not circular`));
    assert.ok(len(sub(position(mesh, ring[0]), position(mesh, ring[Math.floor(sides / 2)]))) > radii[0] * 1.9, `ring ${i} collapsed to a point`);
    ring.forEach(v => {
      const n = normal(mesh, v);
      assert.ok(Math.abs(len(n) - 1) < 1e-9, `vertex ${v} normal is not unit length`);
      assert.ok(dot(n, sub(position(mesh, v), path[i])) > .5, `vertex ${v} normal does not point away from ring ${i}`);
      assert.ok(dot(n, F[i].t) < .95, `vertex ${v} normal points along the tube`);
    });
  });
}

function assertWinding(mesh) {
  let faces = 0;
  for (let t = 0; t < mesh.index.length / 3; t++) {
    const [a, b, c] = [0, 1, 2].map(k => mesh.index[t * 3 + k]);
    const g = cross(sub(position(mesh, b), position(mesh, a)), sub(position(mesh, c), position(mesh, a)));
    if (len(g) < 1e-9) continue;
    faces++;
    const n = [0, 1, 2].map(x => normal(mesh, a)[x] + normal(mesh, b)[x] + normal(mesh, c)[x]);
    assert.ok(dot(g, n) > 0, `triangle ${t} faces inward`);
  }
  assert.ok(faces > 0, 'mesh has no faces');
  return faces;
}

const BODY_PATH = [[0, 12, 0], [0, 30, 0], [0, 48, 0], [0, 60, 1], [0, 74, 1]];

test('a vertical tube keeps every ring open (rings used to collapse to a point)', () => {
  const mesh = createMesh();
  addTube(mesh, BODY_PATH, { radius: 10, sides: 16 });
  assertOutward(mesh, BODY_PATH, 16);
  const { min, max } = bounds(mesh);
  assert.ok(Math.abs(min[0] + 10) < 1e-9 && Math.abs(max[0] - 10) < 1e-9, 'the foot of the tube is as wide as its radius');
  assert.ok(Math.abs(min[1] - 12) < 1e-9 && Math.abs(max[1] - 74) < 1e-9, 'the tube spans exactly its path');
});

test('a tube keeps its radius and outward normals around a rounded corner', () => {
  const corner = filletPath([[2, 54, 0], [12, 54, 0], [15, 64, 0]], 3.2, 6);
  const path = resamplePath(corner, .8);
  const mesh = createMesh();
  addTube(mesh, path, { radius: 2.4, sides: 12 });
  assertOutward(mesh, path, 12);
  assertWinding(mesh);
});

test('every triangle faces the outside and every normal is a unit vector', () => {
  const limb = resamplePath(filletPath([[0, 13, 2], [0, 8.5, 9.5], [0, 2.2, 9.8], [0, 1.9, 14]], 3.4, 5), .9);   // 圆角半径必须大于管径
  const straight = createMesh(), bent = createMesh();
  addTube(straight, linePath([0, 16.5, 0], [0, 71.5, 0], 24), { radius: t => 7 - t, sides: 14, radial: θ => 1 + .07 * Math.cos(14 * θ), cap: 'both' });
  addTube(bent, limb, { radius: 2.4, sides: 10, cap: 'start' });
  assert.equal(assertWinding(straight), (2 + 30 * 2) * 14);          // 两对极点环各 14 个三角形，其余 30 对环各 28 个
  assert.equal(assertWinding(bent), 10 + 20 * (limb.length + 2));  // 只有起点一对极点环
});

test('a tube that bends tighter than its own radius, or has a negative radius, is rejected', () => {
  const kink = resamplePath(filletPath([[0, 13, 2], [0, 8.5, 9.5], [0, 2.2, 9.8], [0, 1.9, 14]], 1.2, 4), .9);
  assert.throws(() => addTube(createMesh(), kink, { radius: 2.4, sides: 10 }), /bends tighter than the tube radius/);
  assert.throws(() => addTube(createMesh(), linePath([0, 0, 0], [0, 10, 0], 4), { radius: t => 1 - 3 * t }), /radius must not be negative/);
});

test('resampling spaces the rings evenly and keeps both ends', () => {
  const path = resamplePath([[0, 0, 0], [10, 0, 0], [10, 0, 10.3]], 2);
  assert.deepEqual([path[0], path[path.length - 1]], [[0, 0, 0], [10, 0, 10.3]]);
  for (let i = 1; i < path.length - 1; i++) assert.ok(Math.abs(len(sub(path[i], path[i - 1])) - 2) < 1e-9);
  assert.ok(len(sub(path[path.length - 1], path[path.length - 2])) > .3);
  frames(path);
});

test('round caps close a tube at single poles and add the expected height', () => {
  const mesh = createMesh();
  const { rings, length } = addTube(mesh, [[0, 16.5, 0], [0, 71.5, 0]], { radius: [7, 6], sides: 12, cap: 'both', capSteps: 4, capScale: .95 });
  assert.equal(rings, 2 + 8);
  assert.ok(Math.abs(length - (55 + 13 * .95)) < 1e-9);
  const { min, max } = bounds(mesh);
  assert.ok(Math.abs(min[1] - (16.5 - 7 * .95)) < 1e-9 && Math.abs(max[1] - (71.5 + 6 * .95)) < 1e-9);
  // 两端各只有一个极点顶点，法线沿轴向
  assert.equal(position(mesh, 0)[0], 0);
  assert.deepEqual(normal(mesh, 0).map(x => x + 0), [0, -1, 0]);          // +0 去掉负零
  const last = mesh.position.length / 3 - 1;
  assert.deepEqual(normal(mesh, last).map(x => x + 0), [0, 1, 0]);
  assertWinding(mesh);
});

test('an arc tube covers only the requested arc, with u running from 0 to 1', () => {
  const mesh = createMesh();
  addTube(mesh, linePath([0, 54, 0], [0, 72, 0], 6), { radius: 6.3, sides: 20, arc: [-1.1, 1.1], uv: [1, 1 / 18] });
  const xs = [];
  for (let i = 0; i < mesh.position.length / 3; i++) {
    const p = position(mesh, i);
    assert.ok(p[2] > 0, 'arc vertices stay on the front of the trunk');
    xs.push(p[0]);
  }
  assert.ok(Math.abs(Math.max(...xs) + Math.min(...xs)) < 1e-9, 'the arc is symmetric about the front');
  assert.ok(Math.abs(mesh.uv[0]) < 1e-12 && Math.abs(mesh.uv[2 * 20] - 1) < 1e-12, 'u spans 0..1 across the arc');
  assert.ok(Math.abs(mesh.uv[1] - 0) < 1e-12 && Math.abs(mesh.uv[mesh.uv.length - 1] - 1) < 1e-9, 'v spans 0..1 up the arc');
  assertWinding(mesh);
});

const HAT = [[0, 8.5], [1.6, 8.2], [3, 7.4], [4, 6.2], [4.5, 4.6], [4.9, 2.6], [5.3, .9],
  [7.5, .75], [10.5, .85], [13.2, 1.25], [14.2, 1.9], [14.4, 1.5], [13.3, .55], [10.5, .1], [7, -.15], [3.5, -.25], [0, -.3]];

test('a revolved hat has an upward brim top, a downward underside and an outward crown', () => {
  const mesh = createMesh();
  const marks = addRevolve(mesh, HAT, { sides: 24 });
  assert.equal(marks.length, HAT.length);
  assert.ok(marks.every((m, i) => i === 0 || m > marks[i - 1]), 'profile lengths grow monotonically');
  let up = 0, down = 0, out = 0;
  for (let i = 0; i < mesh.position.length / 3; i++) {
    const p = position(mesh, i), n = normal(mesh, i), r = Math.hypot(p[0], p[2]);
    assert.ok(Math.abs(len(n) - 1) < 1e-9);
    if (r > 9 && r < 13.1 && p[1] > .4) { up++; assert.ok(n[1] > .9, `brim top vertex ${i} does not face up`); }
    if (r > 9 && p[1] < .3) { down++; assert.ok(n[1] < -.9, `brim underside vertex ${i} does not face down`); }
    // 檐口上翘处：朝上（略向内），最外一圈竖直边缘朝外
    if (r > 13.5 && r < 14.3 && p[1] > 1.4) assert.ok(n[1] > .35, `curled brim edge vertex ${i} does not face up`);
    if (r > 14.3) assert.ok(dot(n, [p[0], 0, p[2]]) > .5 * r, `brim rim vertex ${i} does not face outward`);
    if (r > 4 && r < 5.5 && p[1] > 1 && p[1] < 7) { out++; assert.ok(dot(n, [p[0], 0, p[2]]) > .8, `crown vertex ${i} does not face away from the axis`); }
  }
  assert.ok(up > 20 && down > 20 && out > 40, 'the test reached the brim top, the underside and the crown');
  const { min, max } = bounds(mesh);
  assert.ok(Math.abs(min[1] + .3) < 1e-9 && Math.abs(max[1] - 8.5) < 1e-9 && Math.abs(max[0] - 14.4) < 1e-9);
  assertWinding(mesh);
});

test('a profile walked with the material on its left is rejected', () => {
  assert.throws(() => addRevolve(createMesh(), HAT.slice().reverse()), /material on its right/);
  assert.throws(() => addRevolve(createMesh(), sphereProfile(6).reverse()), /material on its right/);
  addRevolve(createMesh(), sphereProfile(6));               // 顶极点出发沿外侧向下：合法
});

test('ellipsoids, spikes, fillets and transforms behave', () => {
  const blob = createMesh();
  addEllipsoid(blob, [3, 4, 5], [2, 1, .5], { steps: 8 });
  const { min, max } = bounds(blob);
  assert.deepEqual([min, max].map(b => b.map(v => Math.round(v * 1e6) / 1e6)), [[1, 3, 4.5], [5, 5, 5.5]]);
  assertWinding(blob);

  const spike = createMesh();
  addSpike(spike, [0, 75, 1.5], [0, 82, 2.5], 1, 6);
  const tips = [];
  for (let i = 0; i < spike.position.length / 3; i++) if (Math.abs(position(spike, i)[1] - 82) < 1e-9) tips.push(normal(spike, i));
  assert.equal(tips.length, 6);
  tips.forEach(n => assert.ok(Math.abs(len(n) - 1) < 1e-9));
  assertWinding(spike);

  const path = filletPath([[0, 0, 0], [10, 0, 0], [10, 0, 10]], 3, 5);
  assert.deepEqual([path[0], path[path.length - 1]], [[0, 0, 0], [10, 0, 10]]);
  assert.ok(!path.some(p => p[0] > 10 + 1e-9 || p[2] > 10 + 1e-9), 'the fillet stays inside the corner');
  assert.ok(path.some(p => p[0] > 6.9 && p[0] < 7.1 && Math.abs(p[2]) < 1e-9), 'the arc leaves the straight leg at the tangent point');
  // 圆角上的每一点到圆心 (7, 0, 3) 的距离都等于圆角半径 3（曾漏乘半径，实际只有 1）
  for (const p of path.slice(1, -1)) assert.ok(Math.abs(Math.hypot(p[0] - 7, p[2] - 3) - 3) < 1e-9, `fillet point ${p} is not on the arc`);
  frames(path);                                              // 圆角路径的标架不退化

  const petal = createMesh();
  addRevolve(petal, sphereProfile(6), { sides: 8 });               // 8 边：顶点正好落在坐标轴上，包围盒可以精确断言
  transform(petal, { scale: [1, 2, .5], rz: Math.PI / 2, translate: [1, 1, 1] });
  const b = bounds(petal);
  assert.ok(Math.abs(b.max[0] - 3) < 1e-9 && Math.abs(b.max[1] - 2) < 1e-9 && Math.abs(b.max[2] - 1.5) < 1e-9);
  for (let i = 0; i < petal.position.length / 3; i++) assert.ok(Math.abs(len(normal(petal, i)) - 1) < 1e-9, `normal ${i} stays unit length after transform`);

  const both = merge(createMesh(), blob, spike);
  assert.equal(both.position.length, blob.position.length + spike.position.length);
  assert.equal(both.index.at(-1), spike.index.at(-1) + blob.position.length / 3);
});
