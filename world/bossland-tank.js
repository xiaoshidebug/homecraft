// 坦克：G 键上/下车的载具。
// 行驶不另写物理——玩家照常走路（引擎步行碰撞在 site 上天然可用），坦克网格
// 每帧平滑追随玩家、朝向对齐移动方向；上车后隐藏角色。炮击复用 gear 的
// 弹药池（大口径爆炸弹），瞄准与武器一致（屏幕中心射线）；点按地面的同时
// 开炮，所以「边开边打」——射速由冷却限制。
import * as THREE from 'three';
import { BoxBatch } from '@engine/world/blocks.js';
import { TANK } from './bossland-layout.js';

const V = new THREE.Vector3(), V2 = new THREE.Vector3();


// 坦克静态模型：独立 Group（可整体移动），独立 BoxBatch（1 次绘制）
export function createTankMesh({ layer, materials }) {
  const group = new THREE.Group();
  group.name = 'bossland-tank';
  const B = new BoxBatch(layer);
  const BODY = { tex: 'paint', tint: TANK.color };
  const DARK = { tex: 'paint', tint: 0x3a4034 };
  const TRACK = { tex: 'rubber' };
  B.box(0, .55, 0, 2.4, .75, 4.2, BODY);                    // 车体
  B.box(0, .3, 0, 2.6, .55, 4.4, DARK);
  for (const side of [-1, 1]) B.box(side * 1.25, .18, 0, .5, .8, 4.5, TRACK);
  B.box(0, 1.3, -.4, 1.8, .6, 2, BODY);                     // 炮塔（炮口朝 +z）
  B.box(0, 1.45, 1.6, .22, .22, 2.6, DARK);                 // 炮管
  B.box(0, 1.3, .75, .62, .38, .6, DARK);                   // 炮盾
  B.box(.4, 1.68, -.9, .5, .14, .5, DARK);                  // 舱盖
  B.box(-.6, 1.7, -1.2, .05, .7, .05, DARK);                // 天线
  for (const m of B.build(materials)) group.add(m);
  return group;
}

export function createTank({ stage, player, avatar, gear, group, heightAt }) {
  const canvas = stage.renderer.domElement;
  const lang = document.documentElement.lang || 'en';
  const zh = () => /^zh/i.test(lang);
  const spec = { id: 'tank', dmg: TANK.dmg, speed: TANK.speed, aoe: TANK.aoe, color: 0xffd090, size: .3, life: 3 };
  const pos = { x: TANK.x, z: TANK.z };
  let heading = Math.PI, mounted = false, cdT = 0;

  // 上/下车提示
  const hint = document.createElement('div');
  hint.id = 'bx-tankhint';
  hint.style.cssText = 'position:fixed;left:50%;bottom:64px;transform:translateX(-50%);' +
    'pointer-events:none;z-index:40;display:none;background:rgba(24,24,28,.72);color:#f2ead7;' +
    'border:2px solid #c6c6c6;padding:5px 12px;font:12px ui-monospace,monospace;';
  document.body.appendChild(hint);

  const lerpAngle = (a, b, k) => {
    let d = (b - a) % (Math.PI * 2);
    if (d > Math.PI) d -= Math.PI * 2;
    if (d < -Math.PI) d += Math.PI * 2;
    return a + d * k;
  };

  function setMounted(v) {
    mounted = v;
    avatar.root.visible = !v;
    hint.textContent = v ? (zh() ? 'G 下车 · Exit' : 'G · Exit') : (zh() ? 'G 上车 · Drive' : 'G · Drive');
    hint.style.display = v ? 'block' : 'none';
    if (v) gear.toast(zh() ? '点按地面行驶并开炮' : 'Tap the ground to drive and fire');
  }

  function toggle() {
    if (mounted) { setMounted(false); return; }
    if (player.flying) return;
    const d = Math.hypot(player.pos.x - pos.x, player.pos.z - pos.z);
    if (d > 5) { gear.toast(zh() ? '走近坦克再按 G' : 'Walk closer, then press G'); return; }
    setMounted(true);
  }

  function fire() {
    if (!mounted || cdT > 0) return;
    cdT = TANK.cd;
    const aim = gear.aimAt();
    const mx = pos.x + Math.sin(heading) * 3, mz = pos.z + Math.cos(heading) * 3;
    V.set(mx, group.position.y + 1.5, mz);
    V2.copy(aim.point).sub(V).normalize();
    gear.fireSpec(spec, V, V2);
  }

  window.addEventListener('keydown', e => {
    if (e.repeat || e.metaKey || e.altKey) return;
    if (e.key === 'g' || e.key === 'G') toggle();
  });
  // 点按 = 行驶（引擎走路）+ 开炮（这里），两边都不打断
  let press = null;
  window.addEventListener('pointerdown', e => {
    if (e.target !== canvas) return;
    press = { id: e.pointerId, x: e.clientX, y: e.clientY, moved: false };
  }, true);
  window.addEventListener('pointermove', e => {
    if (press && e.pointerId === press.id && Math.hypot(e.clientX - press.x, e.clientY - press.y) > 8) press.moved = true;
  }, true);
  window.addEventListener('pointerup', e => {
    if (!press || e.pointerId !== press.id) return;
    if (!press.moved) fire();
    press = null;
  }, true);

  function update(dt) {
    cdT -= dt;
    if (mounted) {
      // 起飞或离车太远 → 自动下车
      const dx = player.pos.x - pos.x, dz = player.pos.z - pos.z;
      if (player.flying || dx * dx + dz * dz > 14 * 14) { setMounted(false); }
      else {
        const k = Math.min(1, dt * 6);
        pos.x += dx * k;
        pos.z += dz * k;
        heading = lerpAngle(heading, player.heading, Math.min(1, dt * 8));
      }
    } else {
      // 未上车时：只在玩家走近时显示提示
      const d = Math.hypot(player.pos.x - pos.x, player.pos.z - pos.z);
      const near = d < 5;
      if (near !== (hint.style.display === 'block')) {
        hint.textContent = zh() ? 'G 上车 · Drive' : 'G · Drive';
        hint.style.display = near ? 'block' : 'none';
      }
    }
    const y = heightAt(pos.x, pos.z);
    group.position.set(pos.x, y > -Infinity ? y : 0, pos.z);
    group.rotation.y = heading;
  }

  return { update, mounted: () => mounted, fire };
}
