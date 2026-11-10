// Boss 新大陆的地形：军火库走廊（栈桥 + 军火库岛 + 坦克桥，2 m 网格）与
// 沙漠岛（4 m 网格，中央龙巢土丘）。两个高度场合并进同一个 BufferGeometry，
// 复用引擎 voxel 材质着色，整片地形只占 1 次绘制。
// 引擎方块格 y 上限 +13、寻路网格只覆盖主岛，所以这里走 mountain.js 的
// site 模式：自带高度场 + levels/collides/pick 契约，供地面系统行走、
// 飞行降落（spots）与点击拾取（pick）。坐标为世界绝对坐标。
import * as THREE from 'three';
import { BoxBatch } from '@engine/world/blocks.js';
import { valueNoise } from '@engine/world/terrain.js';
import { GEO, SITE_NAME } from './bossland-layout.js';

const RADIUS = 0.3, BODY = 1.8, DEEP = -3, UP = [0, 1, 0];
const clamp = THREE.MathUtils.clamp;
const smooth = t => { t = clamp(t, 0, 1); return t * t * (3 - 2 * t); };
// 沙丘的脊线噪声与颗粒噪声（不同种子互不相关）
const ridge = valueNoise(71), grain = valueNoise(37);
const capsule = (x, z, ax, az, bx, bz, r) => {
  const dx = bx - ax, dz = bz - az, L2 = dx * dx + dz * dz;
  const t = L2 ? clamp(((x - ax) * dx + (z - az) * dz) / L2, 0, 1) : 0;
  return Math.hypot(x - (ax + dx * t), z - (az + dz * t)) <= r;
};

// ---------- 高度场 ----------
// natural(x, z) 返回 -Infinity 表示海。高度按 0.5 m 取整，与引擎方块的台阶感一致。
// 边界允许任意顺序传入（栈桥的 z 就是降序写的），内部统一成升序。
function makeField(x0, x1, z0, z1, cell, natural) {
  if (x1 < x0) [x0, x1] = [x1, x0];
  if (z1 < z0) [z0, z1] = [z1, z0];
  const cols = Math.ceil((x1 - x0) / cell), rows = Math.ceil((z1 - z0) / cell);
  const height = new Float32Array(cols * rows);
  for (let j = 0; j < rows; j++) for (let i = 0; i < cols; i++) {
    const g = natural(x0 + (i + .5) * cell, z0 + (j + .5) * cell);
    height[i + j * cols] = g === -Infinity ? -Infinity : Math.round(g * 2) / 2;
  }
  return {
    x0, z0, cell, cols, rows, height,
    at(x, z) {
      const i = Math.floor((x - x0) / cell), j = Math.floor((z - z0) / cell);
      return i < 0 || j < 0 || i >= cols || j >= rows ? -Infinity : height[i + j * cols];
    },
  };
}

// 走廊的陆地范围（栈桥/桥身胶囊 + 军火库岛椭圆）。沙漠岛在此范围内不生成，避免与桥面重叠。
function corridorLand(x, z) {
  const C = GEO.causeway, A = GEO.arsenal, B = GEO.tankBridge;
  if (capsule(x, z, C.x, C.z0, C.x, C.z1, C.w / 2)) return true;
  if (capsule(x, z, B.x, B.z0, B.x, B.z1, B.w / 2)) return true;
  const e = Math.hypot((x - A.x) / A.rx, (z - A.z) / A.rz);
  return e < 1;
}

function corridorNatural(x, z) {
  const C = GEO.causeway, A = GEO.arsenal, B = GEO.tankBridge;
  if (capsule(x, z, C.x, C.z0, C.x, C.z1, C.w / 2)) return C.y;
  if (capsule(x, z, B.x, B.z0, B.x, B.z1, B.w / 2)) return B.y;
  const e = Math.hypot((x - A.x) / A.rx, (z - A.z) / A.rz);
  if (e >= 1) return -Infinity;
  // 场坪 1.5，向外半环缓坡落到岸线 0
  return e < .5 ? A.yard : A.yard * (1 - (e - .5) / .5);
}

// 沙丘脊线：0..1 的山脊形噪声叠一层细颗粒，靠岸一圈压平成沙滩
function duneHeight(x, z) {
  const D = GEO.desert;
  const r = Math.hypot((x - D.x) / D.rx, (z - D.z) / D.rz);
  if (r >= 1) return -Infinity;
  if (r > .96) return .4;
  const peak = 1 - Math.abs(ridge(x * .045, z * .045) - .5) * 2;
  const fine = ridge(x * .11 + 40, z * .11 + 9);
  const h = .4 + peak * peak * 8 + fine * 2.4;
  return .4 + (h - .4) * smooth((r - .8) / .16);
}

function desertNatural(x, z) {
  const L = GEO.lair;
  const d = Math.hypot(x - L.x, z - L.z);
  let y;
  if (d < L.r) {
    // 龙巢：焦土凹地 → 环状岩唇 → 斜坡落回沙丘
    if (d < L.craterR) y = L.floor;
    else if (d < 50) y = L.floor + (L.rim - L.floor) * smooth((d - L.craterR) / (50 - L.craterR));
    else y = L.rim - (L.rim - 1) * smooth((d - 50) / (L.r - 50));
    const dunes = duneHeight(x, z);
    if (dunes > y) y = dunes;
  } else y = duneHeight(x, z);
  // 走廊（桥身）已占用的格子交由走廊高度场负责，沙漠侧让位，避免面片重叠
  if (y !== -Infinity && corridorLand(x, z)) return -Infinity;
  return y;
}

// ---------- 网格化与上色 ----------
const SCORCH = new THREE.Color(0x6b5a50), CRATER = new THREE.Color(0x474351), ROCK = new THREE.Color(0x8d7f72);
const SAND = new THREE.Color(0xe0cfa2), SAND_SIDE = new THREE.Color(0xbfa98a);
const DECK = new THREE.Color(0xc9a06a), PAVE = new THREE.Color(0xd8d2c4), STONE_SIDE = new THREE.Color(0x9a9188);

// 表面样式：返回 [tileLayer 序号, 颜色]
function topStyle(field, x, z, h, layer) {
  const C = GEO.causeway, A = GEO.arsenal, B = GEO.tankBridge, L = GEO.lair;
  const n = grain(x * .5, z * .5);
  if (field.cell < 3) {
    // 走廊：木栈桥甲板 / 军火库场坪石面 / 岛坡岩石
    const onDeck = capsule(x, z, C.x, C.z0, C.x, C.z1, C.w / 2) || capsule(x, z, B.x, B.z0, B.x, B.z1, B.w / 2);
    if (onDeck) return [layer.deck, DECK.clone().multiplyScalar(.92 + .16 * n)];
    const e = Math.hypot((x - A.x) / A.rx, (z - A.z) / A.rz);
    if (e < .52) return [layer.travertine, PAVE.clone().multiplyScalar(.92 + .14 * n)];
    return [layer.stone, STONE_SIDE.clone().multiplyScalar(.94 + .14 * n)];
  }
  const d = Math.hypot(x - L.x, z - L.z);
  if (d < L.craterR + 6) return [layer.deepslate, CRATER.clone().multiplyScalar(.9 + .2 * n)];
  if (d < L.r + 5) {
    // 焦土：沙色向焦黑过渡，岩唇一带露出岩石
    const f = smooth((d - L.craterR - 6) / 34);
    return [d < 60 ? layer.stone : layer.sand, ROCK.clone().lerp(SCORCH, f).multiplyScalar(.92 + .14 * n)];
  }
  return [layer.sand, SAND.clone().multiplyScalar(.9 + .18 * n)];
}

function sideStyle(field, x, z, h, layer) {
  const L = GEO.lair, d = Math.hypot(x - L.x, z - L.z);
  const n = grain(x * .5 + 7, z * .5 + 3);
  if (field.cell < 3) return [layer.stone, STONE_SIDE.clone().multiplyScalar(.8 + .12 * n)];
  if (d < L.r + 5) return [layer.stone, ROCK.clone().multiplyScalar(.78 + .14 * n)];
  return [layer.sand, SAND_SIDE.clone().multiplyScalar(.84 + .14 * n)];
}

// ---------- 一个高度场 → 一组面片（顶面 + 落差侧壁，海边裙墙到 DEEP） ----------
function emitField(field, geo, layer) {
  const { x0, z0, cell, cols, rows, height } = field;
  const half = cell / 2;
  const above = (i, j, h) => i >= 0 && j >= 0 && i < cols && j < rows && height[i + j * cols] > h + .01 ? 1 : 0;
  for (let j = 0; j < rows; j++) for (let i = 0; i < cols; i++) {
    const c = i + j * cols, h = height[c];
    if (h === -Infinity) continue;
    const x = x0 + i * cell, z = z0 + j * cell;
    // 角落遮蔽：更高的相邻格压暗这一角
    const ao = [[0, 0], [1, 0], [1, 1], [0, 1]].map(([cx, cz]) => {
      const di = cx ? 1 : -1, dj = cz ? 1 : -1, s1 = above(i + di, j, h), s2 = above(i, j + dj, h), cr = above(i + di, j + dj, h);
      return s1 && s2 ? .58 : 1 - .13 * (s1 + s2 + cr);
    });
    const [topLay, topTint] = topStyle(field, x + half, z + half, h, layer);
    quad(geo, [[x, h, z], [x + cell, h, z], [x + cell, h, z + cell], [x, h, z + cell]], UP,
      [[x, z], [x + cell, z], [x + cell, z + cell], [x, z + cell]], topLay, ao.map(a => topTint.clone().multiplyScalar(a)));
    for (const [di, dj] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const ni = i + di, nj = j + dj, inside = ni >= 0 && nj >= 0 && ni < cols && nj < rows;
      let low = inside ? height[ni + nj * cols] : -Infinity;
      if (low === -Infinity) low = DEEP;
      if (low >= h) continue;
      const n = [di, 0, dj], fx = di > 0 ? x + cell : x, fz = dj > 0 ? z + cell : z;
      const at = (t, y) => di ? [fx, y, z + t] : [x + t, y, fz];
      const u = t => (di ? z : x) + t;
      const [sideLay, tint] = sideStyle(field, x + half, z + half, h, layer);
      quad(geo, [at(0, h), at(cell, h), at(cell, low), at(0, low)], n,
        [[u(0), h], [u(cell), h], [u(cell), low], [u(0), low]], sideLay,
        [tint, tint, tint.clone().multiplyScalar(.82), tint.clone().multiplyScalar(.82)]);
    }
  }
}

// 山脉同款四边形写入：面朝 n，必要时翻转对角线
function quad(geo, p, n, uv, lay, col) {
  const ax = p[1][0] - p[0][0], ay = p[1][1] - p[0][1], az = p[1][2] - p[0][2];
  const bx = p[2][0] - p[0][0], by = p[2][1] - p[0][1], bz = p[2][2] - p[0][2];
  const cx = ay * bz - az * by, cy = az * bx - ax * bz, cz = ax * by - ay * bx;
  const base = geo.pos.length / 3, flip = cx * n[0] + cy * n[1] + cz * n[2] < 0;
  for (let k = 0; k < 4; k++) {
    geo.pos.push(...p[k]); geo.nor.push(...n); geo.uv.push(...uv[k]);
    geo.lay.push(lay); geo.col.push(col[k].r, col[k].g, col[k].b);
  }
  if (flip) geo.idx.push(base, base + 2, base + 1, base, base + 3, base + 2);
  else geo.idx.push(base, base + 1, base + 2, base, base + 2, base + 3);
}

// ---------- 装饰物（与地形同一个 BoxBatch，1 次绘制） ----------
function buildProps(B, random, layer) {
  const leaf = tint => ({ tex: 'foliage', tint });
  const STONE = { tex: 'stone', tint: 0xb5aa9c };
  const BONE = { tex: 'paint', tint: 0xe8e2d4 };
  const LAVA = { tex: 'glow', tint: 0xff6a3a, emissive: 1.2 };
  const DECKW = { tex: 'deck' };
  // 棕榈：三段微倾树干 + 五片压扁的叶
  const palm = (x, z, y, s) => {
    let px = x, pz = z, py = y;
    for (let k = 0; k < 3; k++) {
      B.box(px, py, pz, .5 * s, 2.2 * s, .5 * s, { tex: 'log' }, { rz: (random() - .5) * .16 });
      px += (random() - .5) * .5 * s; pz += (random() - .5) * .5 * s; py += 2.1 * s;
    }
    for (let k = 0; k < 5; k++) {
      const a = k / 5 * Math.PI * 2 + random();
      B.box(px + Math.cos(a) * 1.3 * s, py + .3 * s, pz + Math.sin(a) * 1.3 * s, 2.6 * s, .14 * s, .9 * s,
        leaf(0x4f8f4f + Math.floor(random() * 3) * 0x0a2015), { ry: -a, rz: .35 });
    }
  };
  const O = GEO.oasis;
  for (let k = 0; k < 9; k++) {
    const a = random() * Math.PI * 2, r = random() * O.r;
    const x = O.x + Math.cos(a) * r, z = O.z + Math.sin(a) * r, y = desertTopY(x, z);
    if (y > -Infinity) palm(x, z, y, .9 + random() * .5);
  }
  // 巨石
  for (let k = 0; k < 16; k++) {
    const D = GEO.desert, a = random() * Math.PI * 2, r = (.4 + random() * .5);
    const x = D.x + Math.cos(a) * D.rx * r, z = D.z + Math.sin(a) * D.rz * r, y = desertTopY(x, z);
    if (y === -Infinity) continue;
    const w = 1.4 + random() * 2.6;
    B.box(x, y - .3, z, w, w * (.5 + random() * .4), w * (.7 + random() * .5), STONE, { ry: random() * Math.PI });
  }
  // 龙巢四周的兽骨：半埋的肋骨与头骨
  const L = GEO.lair;
  for (let k = 0; k < 8; k++) {
    const a = k / 8 * Math.PI * 2 + .3, d = L.craterR + 8 + random() * 10;
    const x = L.x + Math.cos(a) * d, z = L.z + Math.sin(a) * d, y = desertTopY(x, z);
    B.box(x, y + .2, z, .4, .4, 3 + random() * 3, BONE, { ry: a + Math.PI / 2, rz: .5 + random() * .3 });
    B.box(x + Math.cos(a) * 2, y - .2, z + Math.sin(a) * 2, 1.6, 1.2, 1.4, BONE, { ry: random() * Math.PI });
  }
  // 巢底熔岩裂纹（夜间自发光）
  for (let k = 0; k < 8; k++) {
    const a = random() * Math.PI * 2, d = 4 + random() * 16;
    const x = L.x + Math.cos(a) * d, z = L.z + Math.sin(a) * d;
    B.box(x, L.floor + .02, z, .7 + random() * 1.6, .06, .5, LAVA, { ry: random() * Math.PI, shadow: false });
  }
  // 栈桥与坦克桥：护栏矮墙 + 入海木桩
  for (const [G, postEvery] of [[GEO.causeway, 8], [GEO.tankBridge, 9]]) {
    const len = G.z1 - G.z0, n = Math.floor(len / postEvery);
    for (const side of [-1, 1]) {
      const x = G.x + side * (G.w / 2 - .3);
      B.box(x, G.y, (G.z0 + G.z1) / 2, .28, .5, len, DECKW, { shadow: false });
      for (let k = 0; k <= n; k++) B.box(x, G.y - 3.4, G.z0 + k * postEvery, .4, 3.6, .4, { tex: 'log' });
    }
  }
  // 军火库岛码头：加宽平台（顶面 0.5，与甲板齐平）与系船柱
  B.box(GEO.causeway.x, .2, GEO.causeway.z1 - 2.5, 9, .3, 6, DECKW);
  for (const side of [-1, 1]) B.box(GEO.causeway.x + side * 3.6, .5, GEO.causeway.z1 - 4.5, .45, .9, .45, { tex: 'black_metal' });
}

// 任意点的沙漠地表高度（props 落地用；走廊区域内返回 -Infinity 跳过）
function desertTopY(x, z) {
  const v = desertField ? desertField.at(x, z) : duneHeight(x, z);
  return v;
}

// ---------- 对外构建 ----------
let desertField = null;

export function buildBossland({ layer, materials }) {
  const C = GEO.causeway, A = GEO.arsenal, B = GEO.tankBridge, D = GEO.desert;
  const corridor = makeField(A.x - A.rx - 4, A.x + A.rx + 4, C.z0 - 2, B.z1 + 2, 2, corridorNatural);
  desertField = makeField(D.x - D.rx - 4, D.x + D.rx + 4, D.z - D.rz - 4, D.z + D.rz + 4, 4, desertNatural);

  // 高度场 → 一张合并网格
  const geo = { pos: [], nor: [], uv: [], lay: [], col: [], idx: [] };
  emitField(corridor, geo, layer);
  emitField(desertField, geo, layer);
  const groundGeo = new THREE.BufferGeometry();
  groundGeo.setAttribute('position', new THREE.Float32BufferAttribute(geo.pos, 3));
  groundGeo.setAttribute('normal', new THREE.Float32BufferAttribute(geo.nor, 3));
  groundGeo.setAttribute('tileUv', new THREE.Float32BufferAttribute(geo.uv, 2));
  groundGeo.setAttribute('tileLayer', new THREE.Float32BufferAttribute(geo.lay, 1));
  groundGeo.setAttribute('color', new THREE.Float32BufferAttribute(geo.col, 3));
  groundGeo.setIndex(geo.idx);
  groundGeo.computeBoundingSphere();

  const root = new THREE.Group();
  root.name = 'bossland';
  const groundMesh = new THREE.Mesh(groundGeo, materials.voxel);
  groundMesh.name = 'bossland-ground';
  groundMesh.receiveShadow = true;
  groundMesh.matrixAutoUpdate = false;
  root.add(groundMesh);

  // 装饰与碰撞体登记
  const B2 = new BoxBatch(layer);
  const solids = [], solidIndex = new Map();
  const slot = (i, j) => i * 4096 + j;
  function addSolid(x, z, w, d, y0, h) {
    const b = { x0: x - w / 2, x1: x + w / 2, z0: z - d / 2, z1: z + d / 2, y0, y1: y0 + h };
    solids.push(b);
    for (let j = Math.floor((b.z0 - RADIUS) / 2); j <= Math.floor((b.z1 + RADIUS) / 2); j++)
      for (let i = Math.floor((b.x0 - RADIUS) / 2); i <= Math.floor((b.x1 + RADIUS) / 2); i++) {
        const k = slot(i, j);
        if (!solidIndex.has(k)) solidIndex.set(k, []);
        solidIndex.get(k).push(b);
      }
  }
  const random = (() => { // 轻量可复现随机（mulberry32）
    let s = 4711;
    return () => { s |= 0; s = s + 0x6D2B79F5 | 0; let t = Math.imul(s ^ s >>> 15, 1 | s); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; };
  })();
  buildProps(B2, random, layer);

  const heightAt = (x, z) => {
    const a = corridor.at(x, z);
    if (a > -Infinity) return a;
    return desertField.at(x, z);
  };
  const site = {
    group: root,
    levels(x, z, out) {
      const h = heightAt(x, z);
      if (h > -Infinity) out.push({ y: h, site: SITE_NAME });
    },
    obstructed(x, z, feet) {
      const list = solidIndex.get(slot(Math.floor(x / 2), Math.floor(z / 2)));
      return !!list && list.some(b => x >= b.x0 && x <= b.x1 && z >= b.z0 && z <= b.z1 && b.y0 < feet + BODY && b.y1 > feet + .05);
    },
    collides(x, feet, z) {
      for (const [ox, oz] of [[0, 0], [RADIUS, RADIUS], [RADIUS, -RADIUS], [-RADIUS, RADIUS], [-RADIUS, -RADIUS]]) {
        if (heightAt(x + ox, z + oz) > feet + .02) return true;
        const list = solidIndex.get(slot(Math.floor((x + ox) / 2), Math.floor((z + oz) / 2)));
        if (list && list.some(b => x + RADIUS > b.x0 && x - RADIUS < b.x1 && z + RADIUS > b.z0 && z - RADIUS < b.z1 && feet + BODY > b.y0 && feet < b.y1)) return true;
      }
      return false;
    },
    pick(ray) {
      const t = march(ray, .25, .02);
      return t === null ? null : { t, point: ray.at(t, new THREE.Vector3()), site: SITE_NAME };
    },
    viewBlock(origin, dir, length) {
      sight.set(origin, dir);
      const t = march(sight, 1.2, -.15, length);
      return t === null ? Infinity : t;
    },
    heightAt,
    spots: () => [
      { x: C.x, z: C.z0 + 3 },
      { x: A.x, z: A.z + 8 },
      { x: B.x, z: (B.z0 + B.z1) / 2 },
      { x: B.x, z: B.z1 - 3 },
      { x: GEO.lair.x, z: GEO.lair.z + GEO.lair.craterR + 6 },
    ],
  };

  // 射线步进：命中任一高度场或碰撞体即停（点击拾取 / 相机遮挡）
  const bounds = new THREE.Box3(
    new THREE.Vector3(A.x - A.rx - 4, DEEP, C.z0 - 2),
    new THREE.Vector3(Math.max(A.x + A.rx + 4, D.x + D.rx + 4), 60, D.z + D.rz + 4));
  const entry = new THREE.Vector3(), point = new THREE.Vector3();
  const inside = (x, y, z, pad) => y <= heightAt(x, z) + pad;
  function march(ray, step, pad, to = 160) {
    const start = bounds.containsPoint(ray.origin) ? 0 : ray.intersectBox(bounds, entry) ? ray.origin.distanceTo(entry) : -1;
    if (start < 0) return null;
    for (let t = start; t < start + to; t += step) {
      ray.at(t, point);
      if (point.y < DEEP) return null;
      if (inside(point.x, point.y, point.z, pad)) {
        let lo = t - step, hi = t;
        for (let n = 0; n < 7; n++) { const mid = (lo + hi) / 2; ray.at(mid, point); if (inside(point.x, point.y, point.z, pad)) hi = mid; else lo = mid; }
        return hi;
      }
    }
    return null;
  }
  const sight = new THREE.Ray();

  return {
    site, group: root, batch: B2, addSolid, heightAt,
    // 弹道碰撞：点是否落在某块碰撞体内（军火库墙、护栏等）
    hitSolid(x, y, z) {
      const list = solidIndex.get(slot(Math.floor(x / 2), Math.floor(z / 2)));
      return !!list && list.some(b => x >= b.x0 && x <= b.x1 && z >= b.z0 && z <= b.z1 && y >= b.y0 && y <= b.y1);
    },
    build() { for (const m of B2.build(materials)) root.add(m); },
  };
}
