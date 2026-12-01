// 纯几何构建：不依赖 three 与 DOM，可以在 node 里直接测试（tools/bossland-shapes.test.mjs）。
// 每个函数都往 mesh = { position, normal, uv, index }（普通数组）里追加数据，
// 由调用方（bossland-cactus.js）包成 BufferGeometry。坐标单位是米。
// 管体的截面标架用平行传输逐环推出来，竖直路径和拐角处都不会退化；
// 旋转体的 profile 约定「材料在行进方向的右手边」，法线由 profile 直接算出。

export const createMesh = () => ({ position: [], normal: [], uv: [], col: [], index: [] });

const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const add = (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const scale = (a, s) => [a[0] * s, a[1] * s, a[2] * s];
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const len = a => Math.hypot(a[0], a[1], a[2]);
const norm = a => { const l = len(a); return l > 1e-12 ? scale(a, 1 / l) : [0, 0, 0]; };
const clamp = (v, a, b) => v < a ? a : v > b ? b : v;
const WHITE = [1, 1, 1];

function vertex(mesh, p, n, u, v, col = WHITE) {
  mesh.position.push(p[0], p[1], p[2]);
  mesh.normal.push(n[0], n[1], n[2]);
  mesh.uv.push(u, v);
  mesh.col.push(col[0], col[1], col[2]);
  return mesh.position.length / 3 - 1;
}

// ---------- 路径 ----------
// 两点之间等分成 segments 段，返回 segments + 1 个点。
export const linePath = (a, b, segments) => Array.from({ length: segments + 1 }, (_, i) => {
  const t = i / segments;
  return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
});

// 把折线的每个拐角倒成圆弧，返回加密后的点列。
export function filletPath(points, radius, steps = 4) {
  const out = [points[0].slice()];
  for (let i = 1; i < points.length - 1; i++) {
    const a = points[i - 1], b = points[i], c = points[i + 1];
    const da = norm(sub(a, b)), dc = norm(sub(c, b));
    const theta = Math.acos(clamp(dot(da, dc), -1, 1));            // 拐角处两条边的夹角
    if (theta < 1e-3 || theta > Math.PI - 1e-3) { out.push(b.slice()); continue; }
    // 切点离拐角的距离；圆角不得吃掉相邻两条边的一半以上
    const reach = Math.min(radius / Math.tan(theta / 2), len(sub(a, b)) * .5, len(sub(c, b)) * .5);
    const r = reach * Math.tan(theta / 2);
    const pin = add(b, scale(da, reach)), pout = add(b, scale(dc, reach));
    const center = add(b, scale(norm(add(da, dc)), r / Math.sin(theta / 2)));
    const vin = norm(sub(pin, center)), vout = norm(sub(pout, center));
    const sweep = Math.acos(clamp(dot(vin, vout), -1, 1)), sn = Math.sin(sweep) || 1;
    for (let s = 0; s <= steps; s++) {
      const t = s / steps;
      out.push(add(center, scale(add(scale(vin, Math.sin((1 - t) * sweep) / sn), scale(vout, Math.sin(t * sweep) / sn)), r)));
    }
  }
  out.push(points[points.length - 1].slice());
  return out;
}

// 沿折线每隔 spacing 米取一个点（末点保留）。管体的路径先过这一遍：
// 截面环等距，切线不受原始点疏密影响，贴图的 v 也按真实弧长排布。
export function resamplePath(points, spacing) {
  const out = [points[0].slice()];
  let carry = 0;
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1], b = points[i], seg = len(sub(b, a));
    let d = spacing - carry;
    while (d < seg - 1e-9) {
      const t = d / seg;
      out.push([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t]);
      d += spacing;
    }
    carry = seg - (d - spacing);
  }
  const last = points[points.length - 1];
  if (len(sub(last, out[out.length - 1])) > 1e-6) out.push(last.slice());
  return out;
}

// 每个路径点的截面标架 { t, s, u }，(s, u, t) 成右手系。
// s 用平行传输得到：把上一环的 s 投到与当前切线垂直的平面上。
export function frames(path) {
  const seed = t => norm(cross(Math.abs(t[1]) < .9 ? [0, 1, 0] : [1, 0, 0], t));
  const out = [];
  let s = null;
  for (let i = 0; i < path.length; i++) {
    const t = norm(sub(path[Math.min(i + 1, path.length - 1)], path[Math.max(i - 1, 0)]));
    if (len(t) === 0) throw new Error('frames: path has two identical neighbouring points');
    s = i === 0 ? seed(t) : norm(sub(s, scale(t, dot(s, t))));
    if (len(s) === 0) s = seed(t);                // 掉头 180° 时上一环的 s 与 t 平行，重新取
    out.push({ t, s, u: cross(t, s) });
  }
  return out;
}

// 沿 path 扫出一个管体，返回 { rings, length }。
//   radius  一个数、每个路径点一个半径的数组，或 t => 半径（t 沿主路径从 0 到 1）
//   radial  (θ, t) => 半径倍率，用来做几何棱；缺省为 1
//   arc     [θ0, θ1]：只扫这一段弧（贴合曲面的贴花用）；缺省绕一整圈
//   cap     'none' | 'start' | 'end' | 'both'：端部半球形封口
//   uv      [一圈贴几块贴图, 沿路径每米贴几块]
// 路径弯得比管径还紧时内侧面会翻转，这里直接抛错——调用方应加大圆角半径。
export function addTube(mesh, path, opts = {}) {
  const { radius = 1, sides = 12, radial = null, arc = null, cap = 'none', capSteps = 4, capScale = 1, uv = [1, 1], color = null } = opts;
  const rAt = typeof radius === 'function' ? radius : Array.isArray(radius) ? t => radius[Math.round(t * (path.length - 1))] : () => radius;
  const n = path.length;
  const head = norm(sub(path[1], path[0])), tail = norm(sub(path[n - 1], path[n - 2]));
  const pts = [], rad = [], src = [];        // src[i]：这一环来自哪个原始路径点（取贴图参数用）
  if (cap === 'start' || cap === 'both') for (let j = capSteps; j >= 1; j--) {
    const phi = j / capSteps * Math.PI / 2, r = rAt(0);
    pts.push(add(path[0], scale(head, -r * capScale * Math.sin(phi)))); rad.push(j === capSteps ? 0 : r * Math.cos(phi)); src.push(0);
  }
  for (let i = 0; i < n; i++) { pts.push(path[i]); rad.push(rAt(i / (n - 1))); src.push(i); }
  if (cap === 'end' || cap === 'both') for (let j = 1; j <= capSteps; j++) {
    const phi = j / capSteps * Math.PI / 2, r = rAt(1);
    pts.push(add(path[n - 1], scale(tail, r * capScale * Math.sin(phi)))); rad.push(j === capSteps ? 0 : r * Math.cos(phi)); src.push(n - 1);
  }
  if (rad.some(r => !(r >= 0))) throw new Error('addTube: radius must not be negative');
  const F = frames(pts), arcLen = [0];
  for (let i = 1; i < pts.length; i++) arcLen.push(arcLen[i - 1] + len(sub(pts[i], pts[i - 1])));
  const radialAt = (θ, i) => radial ? radial(θ, src[i] / (n - 1)) : 1;
  const point = (i, θ) => add(pts[i], scale(add(scale(F[i].s, Math.cos(θ)), scale(F[i].u, Math.sin(θ))), rad[i] * radialAt(θ, i)));
  const rings = [];
  for (let i = 0; i < pts.length; i++) {
    const f = F[i], r = rad[i], v = arcLen[i] * uv[1];
    if (r === 0) { rings.push([vertex(mesh, pts[i], i === 0 ? scale(f.t, -1) : f.t, uv[0] * .5, v)]); continue; }
    const ring = [];
    for (let k = 0; k <= sides; k++) {
      const θ = arc ? arc[0] + (arc[1] - arc[0]) * k / sides : k / sides * Math.PI * 2;
      const cs = Math.cos(θ), sn = Math.sin(θ), dir = add(scale(f.s, cs), scale(f.u, sn));
      let dTheta = scale(add(scale(f.s, -sn), scale(f.u, cs)), r);        // ∂P/∂θ
      if (radial) {
        const e = 1e-3, rr = radialAt(θ, i), dr = (radialAt(θ + e, i) - radialAt(θ - e, i)) / (2 * e);
        dTheta = add(scale(dir, r * dr), scale(dTheta, rr));
      }
      const dAlong = sub(point(Math.min(i + 1, pts.length - 1), θ), point(Math.max(i - 1, 0), θ));   // ∂P/∂i
      const nrm = norm(cross(dTheta, dAlong));                        // 叉积朝外
      if (dot(nrm, dir) <= 1e-6) throw new Error('addTube: the path bends tighter than the tube radius');
      const col = color ? color(θ, src[i] / (n - 1)) : WHITE;
      ring.push(vertex(mesh, point(i, θ), nrm, k / sides * uv[0], v, col));
    }
    rings.push(ring);
  }
  for (let i = 0; i < rings.length - 1; i++) {
    const a = rings[i], b = rings[i + 1];
    if (a.length === 1 && b.length === 1) continue;
    for (let k = 0; k < sides; k++) {
      if (a.length === 1) mesh.index.push(a[0], b[k + 1], b[k]);
      else if (b.length === 1) mesh.index.push(a[k], a[k + 1], b[0]);
      else mesh.index.push(a[k], a[k + 1], b[k + 1], a[k], b[k + 1], b[k]);
    }
  }
  return { rings: pts.length, length: arcLen[arcLen.length - 1] };
}

// 绕竖直轴的旋转体。profile 是 [r, y] 点列，必须让材料一直在行进方向的右手边
// （从顶极点出发、沿外侧向下走；闭合轮廓因此是顺时针），法线由段方向转 90° 得到。
// 相邻两段的法线夹角小于 crease 时共享顶点并平均法线，否则断开成硬边。
// 返回各 profile 点沿轮廓的累计长度，方便把贴图色带对到确切位置。
export function addRevolve(mesh, profile, opts = {}) {
  const { sides = 24, uv = [1, 1], center = [0, 0, 0], crease = Math.cos(50 * Math.PI / 180), color = null } = opts;
  const n = profile.length;
  // 把轮廓沿轴线闭合后的有向面积：材料在右手边时为顺时针，面积为负。
  const loop = [[0, profile[0][1]], ...profile, [0, profile[n - 1][1]]];
  let area = 0;
  for (let i = 0; i < loop.length; i++) {
    const p = loop[i], q = loop[(i + 1) % loop.length];
    area += p[0] * q[1] - q[0] * p[1];
  }
  if (area > 1e-9) throw new Error('addRevolve: profile must keep the material on its right (start at the top pole, go down the outside)');
  const seg = [], cum = [0];
  for (let i = 0; i < n - 1; i++) {
    const dr = profile[i + 1][0] - profile[i][0], dy = profile[i + 1][1] - profile[i][1], l = Math.hypot(dr, dy);
    if (l < 1e-9) throw new Error('addRevolve: profile has two identical neighbouring points');
    seg.push([-dy / l, dr / l]);
    cum.push(cum[i] + l);
  }
  const rings = [];
  for (let i = 0; i < n; i++) {
    const p = i > 0 ? seg[i - 1] : null, q = i < n - 1 ? seg[i] : null, [r, y] = profile[i];
    if (r < 1e-9) { rings.push({ r: 0, y, nr: 0, ny: (p || q)[1] >= 0 ? 1 : -1, v: cum[i] }); continue; }
    if (p && q && p[0] * q[0] + p[1] * q[1] > crease) rings.push({ r, y, nr: p[0] + q[0], ny: p[1] + q[1], v: cum[i] });
    else {
      if (p) rings.push({ r, y, nr: p[0], ny: p[1], v: cum[i] });
      if (q) rings.push({ r, y, nr: q[0], ny: q[1], v: cum[i] });
    }
  }
  const ids = rings.map(g => {
    if (g.r === 0) return [vertex(mesh, add(center, [0, g.y, 0]), [0, g.ny, 0], uv[0] * .5, g.v * uv[1], color ? color(g.y, g.v) : WHITE)];
    const l = Math.hypot(g.nr, g.ny), ring = [];
    for (let k = 0; k <= sides; k++) {
      const θ = k / sides * Math.PI * 2, cs = Math.cos(θ), sn = Math.sin(θ);
      ring.push(vertex(mesh, add(center, [g.r * cs, g.y, g.r * sn]), [g.nr / l * cs, g.ny / l, g.nr / l * sn], k / sides * uv[0], g.v * uv[1], color ? color(g.y, g.v) : WHITE));
    }
    return ring;
  });
  const P = i => [mesh.position[i * 3], mesh.position[i * 3 + 1], mesh.position[i * 3 + 2]];
  const N = i => [mesh.normal[i * 3], mesh.normal[i * 3 + 1], mesh.normal[i * 3 + 2]];
  // 每个三角形用自己的几何法线与三个顶点法线之和比方向，反了就交换后两个顶点。
  // 极点、硬边、环的对面都适用（只按第 0 列判断会在环的另一半翻转）。
  const tri = (x, y, z) => {
    const g = cross(sub(P(y), P(x)), sub(P(z), P(x)));
    const n = [0, 1, 2].map(a => N(x)[a] + N(y)[a] + N(z)[a]);
    if (dot(g, n) < 0) [y, z] = [z, y];
    mesh.index.push(x, y, z);
  };
  for (let i = 0; i < ids.length - 1; i++) {
    const a = ids[i], b = ids[i + 1];
    if (a.length === 1 && b.length === 1) continue;
    for (let k = 0; k < sides; k++) {
      if (a.length === 1) tri(a[0], b[k + 1], b[k]);
      else if (b.length === 1) tri(a[k], a[k + 1], b[0]);
      else { tri(a[k], a[k + 1], b[k + 1]); tri(a[k], b[k + 1], b[k]); }
    }
  }
  return cum;
}

// 单位球轮廓（顶极点 → 外侧 → 底极点，符合 addRevolve 的约定）。
export const sphereProfile = (steps = 8) => Array.from({ length: steps + 1 }, (_, i) => [Math.sin(i / steps * Math.PI), Math.cos(i / steps * Math.PI)]);

// 椭球：radii = [rx, ry, rz]。
export function addEllipsoid(mesh, center, radii, opts = {}) {
  const part = createMesh();
  addRevolve(part, sphereProfile(opts.steps ?? 8), { sides: opts.sides ?? 16 });
  return merge(mesh, transform(part, { scale: radii, translate: center }));
}

// 锥刺：从 base（底面圆心）到 tip，侧面平直着色（每面独立顶点）。color = [r,g,b]。
export function addSpike(mesh, base, tip, radius, sides = 6, col = WHITE) {
  const axis = norm(sub(tip, base));
  if (len(axis) === 0) throw new Error('addSpike: base and tip coincide');
  const e1 = norm(cross(Math.abs(axis[1]) < .9 ? [0, 1, 0] : [1, 0, 0], axis)), e2 = cross(axis, e1);
  const ring = Array.from({ length: sides }, (_, k) => {
    const θ = k / sides * Math.PI * 2;
    return add(base, add(scale(e1, Math.cos(θ) * radius), scale(e2, Math.sin(θ) * radius)));
  });
  for (let k = 0; k < sides; k++) {
    let a = ring[k], b = ring[(k + 1) % sides];
    let n = norm(cross(sub(b, a), sub(tip, a)));
    if (dot(n, sub(scale(add(a, b), .5), base)) < 0) { [a, b] = [b, a]; n = scale(n, -1); }
    const i0 = vertex(mesh, a, n, k / sides, 0, col), i1 = vertex(mesh, b, n, (k + 1) / sides, 0, col), i2 = vertex(mesh, tip, n, (k + .5) / sides, 1, col);
    const c = vertex(mesh, base, scale(axis, -1), .5, .5, col), d0 = vertex(mesh, ring[(k + 1) % sides], scale(axis, -1), 0, 0, col), d1 = vertex(mesh, ring[k], scale(axis, -1), 0, 0, col);
    mesh.index.push(i0, i1, i2, c, d0, d1);
  }
}

// 把若干 part 追加到 target 上。
export function merge(target, ...parts) {
  for (const part of parts) {
    const offset = target.position.length / 3;
    for (let i = 0; i < part.position.length; i++) {
      target.position.push(part.position[i]);
      target.normal.push(part.normal[i]);
      target.uv.push(part.uv[i]);
    }
    for (const i of part.index) target.index.push(i + offset);
  }
  return target;
}

// 先非均匀缩放、再绕 z 轴旋转、最后平移；法线按逆转置变换。
export function transform(mesh, { scale: s = [1, 1, 1], rz = 0, translate: t = [0, 0, 0] } = {}) {
  const cs = Math.cos(rz), sn = Math.sin(rz);
  for (let i = 0; i < mesh.position.length; i += 3) {
    const p = [mesh.position[i] * s[0], mesh.position[i + 1] * s[1], mesh.position[i + 2] * s[2]];
    mesh.position[i] = p[0] * cs - p[1] * sn + t[0];
    mesh.position[i + 1] = p[0] * sn + p[1] * cs + t[1];
    mesh.position[i + 2] = p[2] + t[2];
    const q = [mesh.normal[i] / s[0], mesh.normal[i + 1] / s[1], mesh.normal[i + 2] / s[2]];
    const n = norm([q[0] * cs - q[1] * sn, q[0] * sn + q[1] * cs, q[2]]);
    mesh.normal[i] = n[0]; mesh.normal[i + 1] = n[1]; mesh.normal[i + 2] = n[2];
  }
  return mesh;
}

export function bounds(mesh) {
  const min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < mesh.position.length; i += 3) for (let a = 0; a < 3; a++) {
    min[a] = Math.min(min[a], mesh.position[i + a]);
    max[a] = Math.max(max[a], mesh.position[i + a]);
  }
  return { min, max };
}

// 仙人掌躯干的几何棱：14 条，脊线在 θ = 0（正面），与皮肤贴图的脊线对齐。
export const RIBS = 14;
export const ribbed = θ => 1 + .07 * Math.cos(RIBS * θ);

// 仙人掌皮肤贴图：一块贴图 = 两条棱（32 像素宽 → 环向贴 7 块盖满 14 条棱）。
// 脊亮、沟暗、脊侧略亮，另撒米黄色的刺点。与 ribbed() 的脊线相位对齐。
export function paintSkin(ctx, w, h, rand) {
  for (let x = 0; x < w; x++) {
    const p = x % 16;
    ctx.fillStyle = p === 0 || p === 15 ? '#8bd86c' : p >= 6 && p <= 9 ? '#2f7a33' : p <= 3 ? '#68bd59' : p <= 5 ? '#4f9c43' : p <= 11 ? '#4f9c43' : '#63b455';
    ctx.fillRect(x, 0, 1, h);
  }
  ctx.fillStyle = '#f4ecb0';
  for (let y = 0; y < h; y += 4) for (const x of [0, 16]) ctx.fillRect(x + (y % 8 ? 1 : 0), y + (rand() * 2 | 0), 1, 2);
}

export function skinTexture(canvasTexture) {
  let seed = 7;
  const rand = () => { seed = seed + 0x6D2B79F5 | 0; let t = Math.imul(seed ^ seed >>> 15, 1 | seed); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; };
  return canvasTexture(32, 32, (ctx, w, h) => paintSkin(ctx, w, h, rand));
}
