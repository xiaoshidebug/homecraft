// 仙人掌先生的模型与表现层。决策在 bossland-boss-ai.js（纯状态机，已单测），
// 几何在 bossland-shapes.js（纯函数，已单测）。这一层只做三件事：
// 1) 按 bodyOf(H) 的尺寸把曲面几何组装成 90 m 的模型并挂到场景；
// 2) 每帧把 AI 的状态快照映射成姿态（腿的反向运动学、臂、脸、帽）；
// 3) 把 AI 的事件队列播放成特效（集气光、落点标记、冲击环、荆棘、尘土）与音效。
// 伤害判定全部在 AI 层完成，这里不再判血。
import * as THREE from 'three';
import { canvasTexture } from '@engine/world/textures.js';
import { BOSS, GEO } from './bossland-layout.js';
import { bodyOf, createBossAI } from './bossland-boss-ai.js';
import {
  addEllipsoid, addRevolve, addSpike, addTube, createMesh, filletPath,
  linePath, resamplePath, ribbed, skinTexture,
} from './bossland-shapes.js';

// 把 shapes 的纯网格转成 BufferGeometry。
const toGeometry = mesh => {
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(mesh.position, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(mesh.normal, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(mesh.uv, 2));
  if (mesh.col.length) g.setAttribute('color', new THREE.Float32BufferAttribute(mesh.col, 3));
  g.setIndex(mesh.index);
  g.computeBoundingSphere();
  return g;
};

// 五种表情画在 192×240 的画布上，换表情 = 换材质贴图。
function drawFace(mode) {
  return canvasTexture(192, 240, ctx => {
    ctx.clearRect(0, 0, 192, 240);
    ctx.lineCap = 'round';
    const dead = mode === 'xeyes', pain = mode === 'pain', angry = mode === 'angry';
    ctx.strokeStyle = '#2a2018';
    ctx.lineWidth = pain ? 12 : angry ? 14 : 9;
    ctx.beginPath();
    if (angry) { ctx.moveTo(28, 52); ctx.lineTo(78, 82); ctx.moveTo(164, 52); ctx.lineTo(114, 82); }
    else if (pain) { ctx.moveTo(28, 78); ctx.lineTo(80, 66); ctx.moveTo(164, 78); ctx.lineTo(112, 66); }
    else { ctx.moveTo(30, 62); ctx.lineTo(80, 56); ctx.moveTo(162, 62); ctx.lineTo(112, 56); }
    ctx.stroke();
    if (mode === 'xeyes') {
      ctx.lineWidth = 10;
      for (const cx of [56, 136]) {
        ctx.beginPath(); ctx.moveTo(cx - 18, 74); ctx.lineTo(cx + 18, 110); ctx.stroke();
        ctx.beginPath(); ctx.moveTo(cx + 18, 74); ctx.lineTo(cx - 18, 110); ctx.stroke();
      }
    } else if (mode === 'blink') {
      ctx.lineWidth = 10;
      ctx.beginPath(); ctx.moveTo(36, 92); ctx.lineTo(76, 92); ctx.stroke();
      ctx.beginPath(); ctx.moveTo(116, 92); ctx.lineTo(156, 92); ctx.stroke();
    } else {
      const eh = angry ? 20 : pain ? 24 : 34;
      ctx.fillStyle = '#f4f4ec';
      ctx.beginPath(); ctx.ellipse(56, 92, 21, eh / 2, 0, 0, 7); ctx.fill();
      ctx.beginPath(); ctx.ellipse(136, 92, 21, eh / 2, 0, 0, 7); ctx.fill();
      ctx.fillStyle = '#1d1b1b';
      ctx.beginPath(); ctx.arc(56, 92, 9, 0, 7); ctx.fill();
      ctx.beginPath(); ctx.arc(136, 92, 9, 0, 7); ctx.fill();
    }
    ctx.strokeStyle = '#3a2a1e';
    ctx.lineWidth = 15;
    ctx.beginPath(); ctx.moveTo(96, 128); ctx.quadraticCurveTo(56, 120, 40, 138); ctx.stroke();
    ctx.beginPath(); ctx.moveTo(96, 128); ctx.quadraticCurveTo(136, 120, 152, 138); ctx.stroke();
    ctx.fillStyle = '#5c1a14';
    const my = angry ? 186 : pain ? 184 : 182, mw = angry ? 62 : pain ? 52 : 40, mh = angry ? 30 : pain ? 16 : 22;
    ctx.beginPath(); ctx.ellipse(96, my, mw, mh, 0, 0, 7); ctx.fill();
    if (!angry && !pain) { ctx.fillStyle = '#d46a5a'; ctx.beginPath(); ctx.ellipse(96, my + mh * .45, mw * .55, mh * .34, 0, 0, 7); ctx.fill(); }
  }, { pixelated: false });
}

export function createCactus({ stage, world, player, combat, sound }) {
  const L = GEO.lair;
  const ai = createBossAI({ home: { x: L.x, z: L.z } });
  const body = ai.body, S = body.H / 90 * BOSS.scale / 50;   // 模型按 90 m 基准建，再乘 scale/50
  const root = new THREE.Group();
  root.name = 'bossland-cactus';
  root.position.set(L.x, L.floor, L.z);
  root.scale.setScalar(S);
  stage.scene.add(root);

  // ---------- 跨段共享的状态与部件 ----------
  const G = {};                                              // 可动画分组：body/face/hat/legL/legR/armL/armR
  const faceTexes = Object.fromEntries(['calm', 'blink', 'angry', 'pain', 'xeyes'].map(m => [m, drawFace(m)]));
  let facePlane = null, faceMat = null, sombrero = null, mouthGlow = null, hopMark = null;
  let thornWave = null;
  let bodyMat = null, hatMat = null;
  const ringFxState = [];
  let dustMesh = null, dustN = 0;
  const DUST = 48;
  const dust = Array.from({ length: DUST }, () => ({ life: 0, x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0, size: 1 }));
  const dustM = new THREE.Matrix4(), dustQ = new THREE.Quaternion(), dustS = new THREE.Vector3(), dustT = new THREE.Vector3();
  let dryLerp = 0, blinkT = 2.5, faceMode = 'calm';
  const ENRAGE = new THREE.Color(0xff9a70), DRY = new THREE.Color(0x8a7a5a), WHITEC = new THREE.Color(0xffffff);
  const HAT_BRIM = [.85, .63, .24], HAT_CROWN = [.85, .63, .24], HAT_BAND = [.88, .44, .19];

  // ---------- 模型组装 ----------
  function assemble() {
    const skin = skinTexture(canvasTexture);
    // 背光面补一点自发光（引擎的方块材质带环境项，自建 Lambert 不加会纯黑剪影）
    bodyMat = new THREE.MeshLambertMaterial({ map: skin, vertexColors: true, emissive: 0x1e3d1c, emissiveIntensity: .8 });
    hatMat = new THREE.MeshLambertMaterial({ vertexColors: true, side: THREE.DoubleSide, emissive: 0x3d2c10, emissiveIntensity: .8 });

    // 躯干：竖直主管（棱纹皮肤）+ 顶部圆帽收口 + 三根王冠深刺
    const trunk = createMesh();
    addTube(trunk, linePath([0, 10, 0], [0, body.trunkTop, 0], 10), {
      radius: t => 7.6 - 1.9 * t * t, sides: 28, radial: ribbed, cap: 'end', capScale: .85, uv: [7, 1 / 3],
      color: θ => { const s = .82 + .5 * (ribbed(θ) - .93) / .14; return [s, s, s]; },
    });
    for (let k = 0; k < 3; k++) addSpike(trunk, [-2.2 + k * 2.2, body.trunkTop - 1.4, 1.6], [-1.4 + k * 1.4, body.trunkTop + 6.5 - Math.abs(k - 1) * 1.8, 1.9], .9, 5);
    G.body = new THREE.Group();
    G.body.add(new THREE.Mesh(toGeometry(trunk), bodyMat));
    root.add(G.body);

    // 脸：贴合躯干正面的弧面贴花（随表情换贴图）
    const facePath = linePath([0, 44, 0], [0, 73, 0], 6);
    const faceR = t => 7.6 - 1.9 * (t * .78 + .46) ** 2 + .22;
    const face = createMesh();
    addTube(face, facePath, { radius: faceR, sides: 10, arc: [-1.18, 1.18], uv: [1, 1 / 9] });
    faceMat = new THREE.MeshBasicMaterial({ map: faceTexes.calm, transparent: true });
    G.face = new THREE.Mesh(toGeometry(face), faceMat);
    root.add(G.face);

    // 草帽：帽冠锥 + 上翘宽檐（旋转体），挂在自己组上便于摘帽
    const hat = createMesh();
    addRevolve(hat, [
      [0, 9.2], [1.6, 8.9], [2.8, 8], [3.4, 6.6], [3.6, 5.2], [3.4, 4.4], [4.2, 4.3], [5, 4.1],
      [8, 3.2], [11, 2.6], [13.2, 2.2], [14.2, 1.5], [14.4, .9], [13.4, .2], [10.5, -.4], [6, -.8], [0, -.9],
    ], { sides: 22, color: y => y > 4.5 ? HAT_CROWN : HAT_BRIM });
    const brimRing = createMesh();
    addRevolve(brimRing, [[3.3, 4.6], [4.3, 4.4], [4.4, 3.9], [3.3, 4.1]], { sides: 22, color: () => HAT_BAND });   // 檐上橙绿饰带
    G.hat = new THREE.Group();
    G.hat.add(new THREE.Mesh(toGeometry(hat), hatMat), new THREE.Mesh(toGeometry(brimRing), new THREE.MeshLambertMaterial({ vertexColors: true, color: 0xe07030 })));
    G.hat.position.set(0, body.trunkTop + 3.4, 1);
    root.add(G.hat);

    // 双腿：两段式（大腿组里套小腿组），走路时反算出的髋/膝角直接驱动
    for (const side of [-1, 1]) {
      const hip = new THREE.Group();
      hip.position.set(side * body.hipX, body.hipY, body.hipZ);
      const thigh = createMesh();
      addTube(thigh, linePath([0, 0, 0], [0, body.kneeY - body.hipY, body.kneeZ - body.hipZ], 4),
        { radius: t => body.legR * (1.25 - .45 * t), sides: 12, cap: 'start', uv: [1, 1 / 2], color: () => [.82, .82, .82] });
      const thighG = new THREE.Group();
      thighG.add(new THREE.Mesh(toGeometry(thigh), bodyMat));
      const shin = createMesh();
      addTube(shin, linePath([0, 0, 0], [0, body.ankleY - body.kneeY, body.ankleZ - body.kneeZ], 3),
        { radius: t => body.legR * (.9 - .25 * t), sides: 10, cap: 'none', uv: [1, 1 / 2], color: () => [.8, .8, .8] });
      const foot = createMesh();
      addEllipsoid(foot, [0, -.6, 2.6], [2.7, 1.5, 4.6], { steps: 6, sides: 10 });
      const shinG = new THREE.Group();
      shinG.position.set(0, body.kneeY - body.hipY, body.kneeZ - body.hipZ);
      shinG.add(new THREE.Mesh(toGeometry(shin), bodyMat), new THREE.Mesh(toGeometry(foot), bodyMat));
      thighG.add(shinG);
      hip.add(thighG);
      root.add(hip);
      if (side === 1) { G.legR = hip; G.shinR = shinG; } else { G.legL = hip; G.shinL = shinG; }
    }

    // 双臂：L 形圆肘，右臂上举托一朵花
    for (const side of [-1, 1]) {
      const up = side === 1;
      const arm = createMesh();
      const path = resamplePath(filletPath(
        up ? [[0, 0, 0], [side * 12, -1, 2], [side * 13, 10, 4]] : [[0, 0, 0], [side * 12, -1, 2], [side * 13, -14, 2]], 2.4, 5), 1);
      addTube(arm, path, { radius: t => body.armR * (1.15 - .35 * t), sides: 10, cap: 'start', uv: [1, 1 / 2], color: () => [.82, .82, .82] });
      if (up) {   // 手上的花：五瓣 + 黄芯
        const tip = path[path.length - 1];
        for (let p = 0; p < 5; p++) {
          const a = p / 5 * Math.PI * 2;
          addSpike(arm, [tip[0], tip[1] + 1.2, tip[2]], [tip[0] + Math.cos(a) * 1.6, tip[1] + 3, tip[2] + Math.sin(a) * 1.6], .9, 4, [1, .48, .66]);
        }
        addEllipsoid(arm, [tip[0], tip[1] + 1.6, tip[2]], [1.2, 1.2, 1.2], { steps: 5, sides: 8 });
      }
      const g = new THREE.Group();
      g.position.set(side * body.shoulderX, body.shoulderY, 0);
      g.add(new THREE.Mesh(toGeometry(arm), bodyMat));
      root.add(g);
      if (side === 1) G.armR = g; else G.armL = g;
    }

    // 贴地暗影
    const blobTex = canvasTexture(64, 64, ctx => {
      const g = ctx.createRadialGradient(32, 32, 4, 32, 32, 31);
      g.addColorStop(0, 'rgba(8,6,6,.42)');
      g.addColorStop(1, 'rgba(8,6,6,0)');
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, 64, 64);
    }, { pixelated: false });
    const blob = new THREE.Mesh(new THREE.PlaneGeometry(120, 120),
      new THREE.MeshBasicMaterial({ map: blobTex, transparent: true, depthWrite: false }));
    blob.rotation.x = -Math.PI / 2;
    blob.position.y = .15;
    root.add(blob);

    // 集气预警光（针叶齐射前出现在脸前）
    const glowTex = canvasTexture(32, 32, ctx => {
      const g = ctx.createRadialGradient(16, 16, 2, 16, 16, 15);
      g.addColorStop(0, 'rgba(255,150,60,.95)');
      g.addColorStop(1, 'rgba(255,90,30,0)');
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, 32, 32);
    }, { pixelated: false });
    mouthGlow = new THREE.Mesh(new THREE.PlaneGeometry(30, 30),
      new THREE.MeshBasicMaterial({ map: glowTex, transparent: true, depthWrite: false, side: THREE.DoubleSide }));
    mouthGlow.visible = false;
    root.add(mouthGlow);
  }

  // ---------- 特效系统（都在外层作用域） ----------
  // 跳砸落点标记（呼吸的圆环）
  const markTex = canvasTexture(32, 32, ctx => {
    ctx.strokeStyle = 'rgba(240,200,90,.95)';
    ctx.lineWidth = 4;
    ctx.beginPath(); ctx.arc(16, 16, 12, 0, 7); ctx.stroke();
  }, { pixelated: false });
  hopMark = new THREE.Mesh(new THREE.PlaneGeometry(44, 44),
    new THREE.MeshBasicMaterial({ map: markTex, transparent: true, depthWrite: false }));
  hopMark.rotation.x = -Math.PI / 2;
  hopMark.visible = false;
  stage.scene.add(hopMark);

  // 冲击环视觉（两道复用）
  const ringMeshes = [0, 1].map(() => {
    const m = new THREE.Mesh(new THREE.RingGeometry(.92, 1, 40),
      new THREE.MeshBasicMaterial({ color: 0xf0d890, transparent: true, opacity: .9, depthWrite: false, side: THREE.DoubleSide }));
    m.rotation.x = -Math.PI / 2;
    m.visible = false;
    stage.scene.add(m);
    return m;
  });

  // 荆棘列（二阶段）：12 根锥刺预建，事件来了按序弹出
  const thornMeshes = Array.from({ length: BOSS.thorns.count }, () => {
    const m = createMesh();
    addSpike(m, [0, -6, 0], [0, 7, 0], 1.8, 5);
    const mesh = new THREE.Mesh(toGeometry(m), new THREE.MeshLambertMaterial({ vertexColors: true, color: 0x6b4a2a }));
    mesh.visible = false;
    stage.scene.add(mesh);
    return { mesh, age: -1 };
  });

  // 尘土池：落地、跺脚、脚步共用
  dustMesh = new THREE.InstancedMesh(new THREE.BoxGeometry(1, 1, 1),
    new THREE.MeshLambertMaterial({ color: 0xc9b088 }), DUST);
  dustMesh.frustumCulled = false;
  dustMesh.visible = false;
  stage.scene.add(dustMesh);
  function puff(x, y, z, count, spread = 6, size = 1.4) {
    for (let k = 0; k < count && dustN < DUST; k++) {
      const d = dust[dustN++];
      d.life = .5 + Math.random() * .4;
      d.x = x + (Math.random() - .5) * spread; d.y = y + Math.random() * 1.5; d.z = z + (Math.random() - .5) * spread;
      const a = Math.random() * Math.PI * 2;
      d.vx = Math.cos(a) * (2 + Math.random() * 4); d.vz = Math.sin(a) * (2 + Math.random() * 4); d.vy = 1 + Math.random() * 3;
      d.size = size * (.6 + Math.random() * .8);
    }
  }
  function updateDust(dt) {
    for (let k = 0; k < dustN; k++) {
      const d = dust[k];
      d.life -= dt;
      d.x += d.vx * dt; d.z += d.vz * dt; d.y += d.vy * dt; d.vy -= 2 * dt;
      if (d.life <= 0) { const last = dust[--dustN]; dust[dustN] = d; dust[k] = last; k--; }
    }
    dustMesh.visible = dustN > 0;
    for (let k = 0; k < dustN; k++) {
      const d = dust[k];
      dustM.compose(dustT.set(d.x, d.y, d.z), dustQ, dustS.setScalar(d.size * Math.min(1, d.life * 2.5)));
      dustMesh.setMatrixAt(k, dustM);
    }
    dustMesh.count = dustN;
    dustMesh.instanceMatrix.needsUpdate = true;
  }

  // ---------- Boss 血条 ----------
  const bar = document.createElement('div');
  bar.id = 'bx-bosshud';
  bar.style.cssText = 'position:fixed;top:14px;left:50%;transform:translateX(-50%);z-index:40;display:none;' +
    'pointer-events:none;text-align:center;font:12px ui-monospace,monospace;color:#f2ead7;';
  bar.innerHTML = `<div style="background:rgba(24,24,28,.72);border:2px solid #c6c6c6;display:inline-block;padding:4px 12px 8px;min-width:280px;">
    <div style="margin-bottom:4px;letter-spacing:1px;">仙人掌先生 · MR. CACTUS</div>
    <div style="height:10px;border:1px solid #c6c6c6;background:#2a3a26;"><i id="bx-bossfill" style="display:block;height:100%;background:#d23c3c;width:100%;"></i></div>
  </div>`;
  document.body.appendChild(bar);
  let barFill = null;
  const showBar = v => { bar.style.display = v ? 'block' : 'none'; };
  const setBar = p => { (barFill ||= bar.querySelector('#bx-bossfill')).style.width = (p * 100).toFixed(1) + '%'; };

  // ---------- 命中体：躯干多球 + 头帽 + 双臂，随姿态更新 ----------
  const hitSpheres = [
    { ox: 0, oy: 24, oz: 0, r: 12 },
    { ox: 0, oy: 44, oz: 0, r: 13 },
    { ox: 0, oy: 62, oz: 0, r: 11.5 },
    { ox: 0, oy: 74, oz: 0, r: 9 },
    { ox: 0, oy: 84, oz: 0, r: 8 },    // 头与帽
    { ox: 12, oy: 48, oz: 2, r: 5 },
    { ox: -12, oy: 48, oz: 2, r: 5 },
  ].map(h => ({ ...h, x: L.x, y: L.floor + h.oy, z: L.z, hurt: ai.hurt, alive: ai.alive }));
  function syncHitSpheres() {
    const cs = Math.cos(ai.state.facing), sn = Math.sin(ai.state.facing);
    for (const h of hitSpheres) {
      h.x = root.position.x + h.ox * cs + h.oz * sn;
      h.z = root.position.z - h.ox * sn + h.oz * cs;
      h.y = root.position.y + h.oy;
    }
  }

  // ---------- 事件 → 特效 / 音效 ----------
  const V = new THREE.Vector3(), V2 = new THREE.Vector3();
  function handleEvent(e) {
    switch (e.type) {
      case 'wake':
        sound.play('thunder');
        combat.toast('仙人掌先生从沙里醒来！ · Mr. Cactus awakens!');
        break;
      case 'needles': {
        // 从嘴部按弹道解算喷五发针叶（速度 55、微重力，落点在玩家附近）
        V.set(root.position.x, root.position.y + body.mouthY * S, root.position.z);
        for (let k = 0; k < BOSS.needles.count; k++) {
          V2.set(e.tx - V.x + (Math.random() - .5) * 10, e.ty - V.y + (Math.random() - .5) * 6, e.tz - V.z + (Math.random() - .5) * 10);
          const t = Math.min(3, Math.max(.7, V2.length() / BOSS.needles.speed));
          V2.multiplyScalar(1 / t); V2.y += 2.4 * t;
          combat.shoot(V, V2, { id: 'needle', dmg: 1, aoe: BOSS.needles.aoe, color: 0xd8e8b0, size: .6, speed: BOSS.needles.speed, grav: 4.9, life: 3 });
        }
        sound.play('web');
        break;
      }
      case 'hopStart':
        hopMark.position.set(e.x, e.y + .3, e.z);
        hopMark.visible = true;
        break;
      case 'hopLand':
        combat.blast(e.x, e.y + 1, e.z, BOSS.hop.radius);
        puff(e.x, e.y + 1, e.z, 14, 16, 2);
        ringFx(e.x, e.y + .6, e.z, BOSS.hop.radius, BOSS.hop.ringTime);
        hopMark.visible = false;
        break;
      case 'stomp': {
        const fy = world.bossTerrain.heightAt(e.x, e.z);
        combat.blast(e.x, fy + 1, e.z, 6);
        puff(e.x, fy + 1, e.z, 10, 10, 1.6);
        ringFx(e.x, fy + .5, e.z, BOSS.stomp.radius, BOSS.stomp.ringTime);
        break;
      }
      case 'swat':
        sound.play('web');
        break;
      case 'hatThrow':
        sound.play('web');
        break;
      case 'stormWave': {
        // 自转三波：每波 13 发径向针叶 + 1 发瞄准玩家
        V.set(root.position.x, root.position.y + 62 * S, root.position.z);
        for (let k = 0; k < 13; k++) {
          const a = e.wave * 2.1 + k / 13 * Math.PI * 2;
          V2.set(Math.sin(a) * 46, (e.ty - V.y) * .3 + 4, Math.cos(a) * 46);
          combat.shoot(V, V2, { id: 'needle', dmg: 1, aoe: BOSS.needles.aoe, color: 0xd8e8b0, size: .6, speed: 42, grav: 4.9, life: 3 });
        }
        V2.set(e.tx - V.x, e.ty - V.y, e.tz - V.z);
        combat.shoot(V, V2, { id: 'needle', dmg: 1, aoe: BOSS.needles.aoe, color: 0xd8e8b0, size: .6, speed: 42, grav: 4.9, life: 3 });
        sound.play('web');
        break;
      }
      case 'thorns':
        thornWave = { x: e.x, z: e.z, dx: e.dx, dz: e.dz, t: 0 };
        sound.play('thunder');
        break;
      case 'enrage':
        setFace('angry');
        bodyMat.color.lerp(ENRAGE, 1);
        combat.toast('仙人掌先生狂暴了！ · Mr. Cactus enrages!');
        sound.play('thunder');
        break;
      case 'wilt':
        setFace('xeyes');
        break;
      case 'regrow':
        setFace('calm');
        bodyMat.color.setHex(0xffffff);
        break;
      case 'step':
        if (distP() < 90) puff(...footWorld(e.leg), 2, 3, .9);
        break;
    }
  }
  const distP = () => Math.hypot(player.pos.x - root.position.x, player.pos.z - root.position.z);
  function footWorld(leg) {
    const s = ai.state, side = leg === 0 ? 1 : -1;
    const lx = side * body.hipX + Math.sin(s.facing) * 10, lz = Math.cos(s.facing) * 10;
    return [s.x + lx, s.y + 1, s.z + lz];
  }
  // 冲击环视觉：两道复用，age/time 推半径与透明度
  function ringFx(x, y, z, maxR, time) {
    const slot = ringMeshes.findIndex(m => !m.visible);
    const m = ringMeshes[slot < 0 ? 0 : slot];
    m.position.set(x, y, z);
    m.visible = true;
    ringFxState[slot < 0 ? 0 : slot] = { maxR, time, age: 0 };
  }
  function updateRingFx(dt) {
    ringMeshes.forEach((m, i) => {
      const st = ringFxState[i];
      if (!m.visible || !st) return;
      st.age += dt;
      if (st.age >= st.time) { m.visible = false; ringFxState[i] = null; return; }
      const p = st.age / st.time;
      m.scale.setScalar(Math.max(.05, st.maxR * p));
      m.material.opacity = .9 * (1 - p);
    });
  }
  // 荆棘列动画
  function updateThorns(dt) {
    if (!thornWave) return;
    thornWave.t += dt;
    const A = BOSS.thorns;
    for (let k = 0; k < thornMeshes.length; k++) {
      const th = thornMeshes[k], age = thornWave.t - (A.windup + k * A.delay);
      const show = age > 0 && age < A.life;
      th.mesh.visible = show;
      if (!show) continue;
      const pop = Math.sin(Math.min(1, age / .25) * Math.PI / 2) * (age < A.life * .6 ? 1 : Math.max(0, 1 - (age - A.life * .6) / (A.life * .4)));
      const x = thornWave.x + thornWave.dx * (A.start + k * A.spacing), z = thornWave.z + thornWave.dz * (A.start + k * A.spacing);
      const gy = world.bossTerrain.heightAt(x, z);
      th.mesh.position.set(x, gy - 6 + 9 * pop, z);
      th.mesh.rotation.y = Math.atan2(thornWave.dx, thornWave.dz);
    }
    if (thornWave.t > A.windup + thornMeshes.length * A.delay + A.life) { for (const th of thornMeshes) th.mesh.visible = false; thornWave = null; }
  }

  // ---------- 命中体已声明在上方；这里只做姿态 ----------
  function setFace(mode) { if (faceMode !== mode) { faceMode = mode; faceMat.map = faceTexes[mode]; } }
  function applyPose(dt, elapsed) {
    const s = ai.state;
    root.position.set(s.x, s.y, s.z);
    root.rotation.y = s.facing;
    // 腿：IK 角直接驱动；跳跃/枯萎时蜷腿
    const tuck = s.airborne ? .9 : s.mode === 'wilt' || s.mode === 'regrow' ? .5 : 0;
    for (let i = 0; i < 2; i++) {
      const leg = i === 0 ? G.legR : G.legL, shin = i === 0 ? G.shinR : G.shinL, pose = s.legs[i];
      leg.rotation.x = pose.hip - tuck;
      shin.rotation.x = pose.knee + tuck * .9;
    }
    // 身体：呼吸与受击抖动
    G.body.position.y = Math.sin(elapsed * 1.3) * .7;
    const punch = s.flash > 0 ? 1.05 : 1;
    G.body.scale.set(punch, punch, punch);
    // 脸
    if (s.mode === 'wilt') setFace('xeyes');
    else if (s.phase === 2) setFace('angry');
    else {
      blinkT -= dt;
      if (blinkT <= 0) { setFace('blink'); if (blinkT < -.16) { setFace('calm'); blinkT = 2.8 + Math.random() * 2.5; } }
      else if (s.flash > .1) setFace('pain');
      else setFace('calm');
    }
    // 手臂：走路摆臂；对空拍击时双臂前抡
    const swing = s.moving ? Math.sin(s.gait) * .5 : Math.sin(elapsed * .9) * .06;
    if (s.mode === 'swat') {
      const t = Math.min(1, s.stateTime / (BOSS.swat.windup + BOSS.swat.recover));
      const arc = Math.sin(t * Math.PI);
      G.armL.rotation.x = -arc * 1.2;
      G.armR.rotation.x = -arc * 1.2;
      G.armL.rotation.z = arc * .3;
      G.armR.rotation.z = -arc * .3;
    } else {
      G.armL.rotation.x = -swing * .7;
      G.armR.rotation.x = swing * .7;
      G.armL.rotation.z = 0;
      G.armR.rotation.z = 0;
    }
    // 集气光斑
    mouthGlow.visible = s.mode === 'needles' && s.stateTime > BOSS.needles.charge - .6;
    mouthGlow.quaternion.copy(stage.camera.quaternion);
    mouthGlow.position.set(Math.sin(s.facing) * 10 * S, body.mouthY * S, (13 + Math.cos(s.facing) * 10) * S);
    // 枯萎时帽子滑落到脚边
    G.hat.position.y = body.trunkTop + 3.4 - (s.mode === 'wilt' || s.mode === 'regrow' ? 10 : 0);
    G.hat.rotation.z = s.mode === 'wilt' ? .5 : 0;
    // 血条
    showBar(s.aggro || s.mode === 'wilt');
    setBar(s.hp / s.maxHp);
  }

  // ---------- 战利品：仙人掌花 ----------
  const loot = new THREE.Group();
  const petals = new THREE.Mesh(new THREE.BoxGeometry(4.2, 1.2, 1.2), new THREE.MeshBasicMaterial({ color: 0xe07aa8 }));
  loot.add(petals);
  const petals2 = new THREE.Mesh(new THREE.BoxGeometry(1.2, 1.2, 4.2), new THREE.MeshBasicMaterial({ color: 0xe07aa8 }));
  loot.add(petals2);
  const heart = new THREE.Mesh(new THREE.BoxGeometry(1.6, 1.6, 1.6), new THREE.MeshBasicMaterial({ color: 0xffd27f }));
  loot.add(heart);
  loot.position.set(L.x + 8, L.floor + 5, L.z + 8);
  loot.visible = false;
  root.add(loot);


  // ---------- 每帧 ----------
  function update(dt, elapsed) {
    const s = ai.state;
    root.visible = Math.hypot(player.pos.x - s.x, player.pos.z - s.z) < 300;
    // 推进 AI 并取事件
    ai.step(dt, { px: player.pos.x, py: player.y, pz: player.pos.z, groundY: world.bossTerrain.heightAt });
    const evs = ai.drain();
    for (const e of evs) handleEvent(e);
    // 姿态与表情
    applyPose(dt, elapsed);
    // 狂暴泛红 / 枯萎变褐
    if (s.enraged) bodyMat.color.lerp(ENRAGE, dt * 2);
    else if (s.mode === 'wilt') { dryLerp = Math.min(1, dryLerp + dt * .5); bodyMat.color.lerpColors(WHITEC, DRY, dryLerp); }
    else { dryLerp = Math.max(0, dryLerp - dt); bodyMat.color.lerp(WHITEC, dt * 2); }
    updateRingFx(dt);
    updateThorns(dt);
    updateDust(dt);
    syncHitSpheres();
    // 仙人掌花拾取
    if (loot.visible) {
      loot.rotation.y += dt * 1.2;
      const dx = player.pos.x - loot.position.x, dz = player.pos.z - loot.position.z;
      if (dx * dx + dz * dz < 30 * S) {
        loot.visible = false;
        ai.state.lootTaken = true;
        combat.toast('获得 仙人掌花 · Cactus Bloom acquired!');
        sound.play('phone');
      }
    }
  }

  // 组装模型；玩家倒下时 Boss 收手回巢重置
  assemble();
  syncHitSpheres();
  combat.onPlayerDown.push(() => ai.playerDown());
  world.bossland.debugCactus = ai.state;   // ?debug 排查用：仙人掌内部状态
  world.bossland.debugCd = ai.cooldowns;   // ?debug 排查用：招式冷却

  return { group: root, update, hitSpheres, resetToPerch: () => ai.playerDown() };
}
