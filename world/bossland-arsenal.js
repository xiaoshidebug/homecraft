// 军火库：礁石岛上的半围合堡垒场坪。北/西/东三面石墙双塔，南面敞开迎码头。
// 墙内沿墙 13 座武器架（十种射击武器 + 魔导杖 + 喷气背包 + 魔法扫把），
// 场坪上三只练习靶。所有模型与堡垒共用地形模块传进来的同一个 BoxBatch，
// 不新增绘制调用；招牌用 canvasTexture 平面。
import * as THREE from 'three';
import { canvasTexture } from '@engine/world/textures.js';
import { pixelText } from '@engine/world/pixel-text.js';
import { WEAPONS, GEAR, TARGETS, TANK, GEO } from './bossland-layout.js';

const PLASTER = { tex: 'plaster', tint: 0xd9d2c2 };
const BLACK = { tex: 'black_metal' };
const STONE = { tex: 'stone', tint: 0xa89e90 };
const GLOW = { tex: 'glow', tint: 0xffd9a0, emissive: 1.3 };
const YARD = GEO.arsenal.yard;

// 文字招牌：深底白字像素字（pixelText 只支持 A-Z 0-9 与少量符号）。
// 所有用字画进同一张纹理图集，所有招牌合并成一个网格（顶点直接用世界坐标），
// 只占 1 次绘制。entries: { text, w, h, x, y, z }
function signAtlas(entries) {
  const cw = Math.max(...entries.map(e => Math.ceil(e.text.length * 6 * 2 + 8))), ch = 24;
  const tex = canvasTexture(cw, ch * entries.length, ctx => {
    entries.forEach((e, row) => {
      ctx.fillStyle = '#1d1b1b';
      ctx.fillRect(0, row * ch, cw, ch);
      ctx.strokeStyle = '#c6c6c6';
      ctx.lineWidth = 2;
      ctx.strokeRect(1, row * ch + 1, cw - 2, ch - 2);
      pixelText(ctx, e.text, 4, row * ch + 5, 2, '#f2ead7');
    });
  });
  const pos = [], uv = [], idx = [];
  entries.forEach((e, row) => {
    const base = pos.length / 3;
    const u1 = Math.ceil(e.text.length * 6 * 2 + 8) / cw;
    const v1 = 1 - row / entries.length, v0 = 1 - (row + 1) / entries.length;
    const { x, y, z, w, h } = e;
    pos.push(x - w / 2, y - h / 2, z, x + w / 2, y - h / 2, z, x + w / 2, y + h / 2, z, x - w / 2, y + h / 2, z);
    uv.push(0, v0, u1, v0, u1, v1, 0, v1);
    idx.push(base, base + 1, base + 2, base, base + 2, base + 3);
  });
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  geo.setIndex(idx);
  const mesh = new THREE.Mesh(geo, new THREE.MeshBasicMaterial({ map: tex }));
  mesh.userData.group = 'bossland';
  mesh.matrixAutoUpdate = false;
  return mesh;
}

// 武器架的展示模型（全部指向 +z 即朝南，用 ry 转向院中）
function displayModel(B, item, x, y, z, ry) {
  const tint = item.color ?? 0x8a9098;
  const dark = tint && typeof tint === 'number' ? tint : 0x8a9098;
  const body = { tex: 'paint', tint: dark };
  const tip = { tex: 'paint', tint: dark, emissive: .8 };
  const put = (dx, dy, dz, w, h, d, look, opts = {}) => B.box(x + dx, y + dy, z + dz, w, h, d, look, { ry, ...opts });
  switch (item.id) {
    case 'pistol': put(0, .12, .18, .16, .2, .8, body); put(0, 0, -.18, .14, .3, .16, body); put(0, .16, .6, .1, .1, .16, tip, { shadow: false }); break;
    case 'rifle': put(0, .1, .3, .16, .18, 1.3, body); put(0, 0, -.22, .14, .34, .16, body); put(0, .28, .12, .12, .12, .4, body); put(0, .14, 1, .1, .1, .14, tip, { shadow: false }); break;
    case 'shotgun': put(0, .14, .3, .26, .2, 1.2, body); put(0, 0, -.2, .16, .3, .2, body); put(-.06, .14, .95, .1, .1, .2, tip, { shadow: false }); put(.06, .14, .95, .1, .1, .2, tip, { shadow: false }); break;
    case 'sniper': put(0, .1, .4, .14, .16, 1.9, body); put(0, .3, .2, .12, .12, .5, body); put(0, 0, -.3, .14, .3, .16, body); put(0, .12, 1.4, .08, .08, .2, tip, { shadow: false }); break;
    case 'rpg': put(0, .16, .3, .3, .3, 1.4, body); put(0, .16, 1.2, .42, .42, .5, { tex: 'paint', tint: 0xd23c3c }); put(0, -.06, -.1, .16, .34, .2, body); break;
    case 'seeker': for (const dx of [-.22, 0, .22]) put(dx, .16, .1, .18, .18, .8, body); for (const dx of [-.22, 0, .22]) put(dx, .16, .55, .12, .12, .2, tip, { shadow: false }); break;
    case 'frost': put(0, .14, .25, .3, .3, 1, body); put(0, .14, .85, .16, .16, .3, tip, { shadow: false }); put(0, -.04, -.2, .18, .26, .18, body); break;
    case 'tesla': put(0, .2, .2, .12, .6, .12, body); for (const dy of [.15, .32, .49]) put(0, dy, .2, .3, .08, .3, { tex: 'chrome' }); put(0, .62, .2, .16, .16, .16, tip, { shadow: false }); break;
    case 'minigun': for (const dx of [-.1, 0, .1]) put(dx, .16, .5, .12, .12, 1.1, body); put(0, .1, -.15, .4, .36, .5, body); break;
    case 'plasma': put(0, .16, .2, .26, .26, 1, body); put(0, .16, .85, .44, .44, .4, tip, { shadow: false }); put(0, -.02, -.25, .16, .3, .18, body); break;
    case 'staff': put(0, .55, 0, .1, 1.3, .1, { tex: 'walnut' }); put(0, 1.3, 0, .26, .26, .26, tip, { shadow: false }); break;
    case 'jetpack': put(-.18, .5, 0, .26, .8, .3, { tex: 'black_metal' }); put(.18, .5, 0, .26, .8, .3, { tex: 'black_metal' }); put(-.18, .04, 0, .18, .14, .18, tip, { shadow: false }); put(.18, .04, 0, .18, .14, .18, tip, { shadow: false }); break;
    case 'broom': put(0, .2, .1, .08, .08, 1.4, { tex: 'log' }); put(0, .16, -.75, .3, .22, .5, { tex: 'paint', tint: 0xc9a06a }, { rz: 0 }); put(0, .3, .85, .12, .12, .12, tip, { shadow: false }); break;
  }
}

// 拾取点：站立时走近即获得对应装备（悬浮光珠由 bossland-gear.js 渲染）
const RACKS = [
  ...WEAPONS.slice(0, 6).map((w, k) => ({ item: w, x: -4 + k * 6, z: -88.3, ry: 0 })),
  ...WEAPONS.slice(6).map((w, k) => ({ item: w, x: -6.6, z: -76.5 - k * 3, ry: Math.PI / 2 })),
  ...GEAR.map((g, k) => ({ item: g, x: 26.6, z: -78 - k * 4, ry: -Math.PI / 2 })),
];

export function buildArsenal({ batch: B, addSolid }) {
  const A = GEO.arsenal;
  const planes = [];
  const y = YARD;

  // ---------- 堡垒：北/西/东三面石墙 + 双塔 + 南面门柱与横梁 ----------
  B.box(A.x, y, -90, 36, 5, 1, PLASTER);                    // 北墙
  B.box(A.x, y + 5, -90, 36.6, .4, 1.4, BLACK);             // 墙头压顶
  B.box(-8, y, -81, 1, 5, 18, PLASTER);                     // 西墙
  B.box(-8, y + 5, -81, 1.4, .4, 18.6, BLACK);
  B.box(28, y, -81, 1, 5, 18, PLASTER);                     // 东墙
  B.box(28, y + 5, -81, 1.4, .4, 18.6, BLACK);
  addSolid(A.x, -90, 36, 1, y, 5);
  addSolid(-8, -81, 1, 18, y, 5);
  addSolid(28, -81, 1, 18, y, 5);
  // 双塔（西北角、东北角）：塔身 + 三段收分塔顶 + 灯
  for (const tx of [-8, 28]) {
    B.box(tx, y, -90, 4.4, 9, 4.4, PLASTER);
    B.box(tx, y + 9, -90, 5, .5, 5, BLACK);
    B.box(tx, y + 9.5, -90, 3.8, 1.1, 3.8, BLACK);
    B.box(tx, y + 10.6, -90, 2.4, 1.2, 2.4, BLACK);
    B.box(tx, y + 11.8, -90, .9, .9, .9, GLOW, { shadow: false });
    addSolid(tx, -90, 4.4, 4.4, y, 9);
  }
  // 南面门柱与横梁（门洞 x 3.4..16.6，约 13 m 宽，可走坦克）
  for (const gx of [2, 18]) {
    B.box(gx, y, -72, 1.6, 5.6, 1.6, PLASTER);
    B.box(gx, y + 5.6, -72, 2, .4, 2, BLACK);
    addSolid(gx, -72, 1.6, 1.6, y, 5.6);
  }
  B.box(10, y + 5.2, -72, 17.6, 1.2, 1.3, PLASTER);
  B.box(10, y + 6.4, -72, 18.2, .35, 1.7, BLACK);

  // ---------- 武器架 ----------
  for (const rack of RACKS) {
    B.box(rack.x, y, rack.z, 1.1, .9, .7, STONE);
    B.box(rack.x, y + .9, rack.z, 1.2, .08, .8, BLACK);
    displayModel(B, rack.item, rack.x, y + .98, rack.z, rack.ry);
  }
  const pickups = RACKS.map(r => ({ id: r.item.id, x: r.x, y: y + 2.6, z: r.z }));

  // ---------- 练习靶：立柱 + 靶盘（靶盘由 gear 模块做成实例化网格，可击碎） ----------
  for (const [tx, tz] of TARGETS.points) {
    B.box(tx, y, tz, .3, 1.5, .3, BLACK);
    addSolid(tx, tz, .5, .5, y, 1.6);
  }
  const targets = TARGETS.points.map(([tx, tz]) => ({ x: tx, y: y + 2, z: tz }));

  // ---------- 路牌：坦克桥尽头指向龙巢（与门牌合并进同一张图集网格） ----------
  const post = { tex: 'log' };
  B.box(8.6, .5, -131, .3, 1.6, .3, post);
  B.box(11.4, .5, -131, .3, 1.6, .3, post);
  planes.push(signAtlas([
    { text: 'ARSENAL', w: 5.6, h: 1.4, x: 10, y: y + 5.8, z: -71.3 },
    { text: 'TO LAIR', w: 3.6, h: .9, x: 10, y: 2.6, z: -130.9 },
  ]));

  // ---------- 卡片热点：覆盖场坪，靠近即可按 F 打开军火库卡片 ----------
  const hotspot = {
    id: 'arsenal',
    box: new THREE.Box3(new THREE.Vector3(-10, y - 1, -92), new THREE.Vector3(30, y + 7, -70)),
  };

  // 坦克展示位标记（坦克本体模型见 bossland-tank.js）
  return { planes, hotspot, pickups, targets, tankAnchor: { x: TANK.x, z: TANK.z, y } };
}
