// 军火库与巨龙 Boss 新大陆的全部常量。
// 地理在主岛以北：栈桥 → 军火库岛 → 坦克桥 → 沙漠岛（中央龙巢）。
// 1 block = 1 m，坐标为世界绝对坐标（x 东，z 南，y 上）。
// 引擎方块格 y 上限 +13、寻路网格只覆盖主岛，因此新大陆整体走 site 模式
// （见 bossland-terrain.js），不占用 ISLAND，也不改引擎。

// 地理布局
export const GEO = {
  // 栈桥 A：主岛北岸 → 军火库岛南码头（木栈桥，甲板高 0.5；z1 与军火库岛椭圆南缘 z=-62 相接）
  causeway: { x: 10, z0: -24.5, z1: -62, w: 4, y: 0.5 },
  // 军火库岛：岩岛椭圆，场坪高 1.5，码头朝南
  arsenal: { x: 10, z: -79, rx: 24, rz: 17, yard: 1.5 },
  // 坦克桥 B：军火库岛北缘 → 沙漠岛南岸（z1 与沙漠椭圆南缘 z=-135 相接）
  tankBridge: { x: 10, z0: -94, z1: -135, w: 5, y: 0.5 },
  // 沙漠岛：椭圆沙丘
  desert: { x: 10, z: -300, rx: 250, rz: 165 },
  // 龙巢：环状岩唇土丘，中央焦土凹地
  lair: { x: 10, z: -300, r: 80, rim: 13, craterR: 26, floor: 2.5 },
  // 绿洲：沙漠里的棕榈点（仅装饰，无水）
  oasis: { x: 70, z: -218, r: 16 },
};

// site 契约里上报的区域名（点击/落点判断都用它）
export const SITE_NAME = 'bossland';

// 拾取半径、落海救援线与救援落点（取最近的一个飞回）
export const PICKUP_RADIUS = 2;
export const RESCUE_Y = -1.6;
export const RESCUE_POINTS = [
  { x: 10, z: -61 },
  { x: 10, z: -70 },
  { x: 10, z: -116 },
  { x: 10, z: -139 },
  { x: 0.5, z: 18 },
];

// 玩家心血（Boss 命中扣 1，扣完回军火库复活）
export const PLAYER_HP = 5;

// 十种射击武器：同一弹道系统的参数变体。
// dmg 伤害 / cd 冷却秒 / speed 弹速 / pellets 一次几发 / spread 扇形散射（弧度）
// aoe 爆炸半径 / homing 追踪强度 / life 弹寿（秒，缺省 3）
export const WEAPONS = [
  { id: 'pistol',  name: '激光手枪', en: 'Laser Pistol',  dmg: 8,  cd: 0.35, speed: 60,  color: 0xffd27f, size: 0.16 },
  { id: 'rifle',   name: '突击步枪', en: 'Assault Rifle', dmg: 12, cd: 0.16, speed: 70,  color: 0xffe08a, size: 0.14, spread: 0.02 },
  { id: 'shotgun', name: '霰弹枪',   en: 'Scatter Gun',   dmg: 8,  cd: 0.9,  speed: 55,  color: 0xffb08a, size: 0.15, pellets: 5, spread: 0.12 },
  { id: 'sniper',  name: '狙击激光', en: 'Rail Sniper',   dmg: 60, cd: 1.4,  speed: 160, color: 0x9fd3ff, size: 0.12, beam: true },
  { id: 'rpg',     name: '火箭筒',   en: 'Rocket Tube',   dmg: 90, cd: 1.6,  speed: 40,  color: 0xff8a5a, size: 0.3,  aoe: 6 },
  { id: 'seeker',  name: '追踪飞弹', en: 'Seeker Pods',   dmg: 25, cd: 1.8,  speed: 35,  color: 0xc0ff9f, size: 0.22, pellets: 3, spread: 0.25, homing: 2.2, life: 5 },
  { id: 'frost',   name: '冰霜枪',   en: 'Frost Ray',     dmg: 6,  cd: 0.3,  speed: 50,  color: 0xaee6ff, size: 0.18, slow: 1 },
  { id: 'tesla',   name: '闪电链',   en: 'Arc Tesla',     dmg: 20, cd: 0.8,  speed: 90,  color: 0xd9c3ff, size: 0.16, chain: 3 },
  { id: 'minigun', name: '加特林',   en: 'Minigun',       dmg: 7,  cd: 0.09, speed: 80,  color: 0xffc4b8, size: 0.13, spread: 0.05 },
  { id: 'plasma',  name: '等离子炮', en: 'Plasma Cannon', dmg: 45, cd: 1.1,  speed: 45,  color: 0x8ad8ff, size: 0.34, aoe: 3.5 },
];

// 特殊装备：法杖按武器参与循环；飞行装备拿到即生效（飞行本身是引擎原生能力）
export const GEAR = [
  { id: 'staff',   name: '魔导杖',   en: 'Arcane Staff', kind: 'weapon', dmg: 30, cd: 0.5, speed: 42, color: 0xb48aff, size: 0.26, homing: 1.4 },
  { id: 'jetpack', name: '喷气背包', en: 'Jetpack',      kind: 'flight' },
  { id: 'broom',   name: '魔法扫把', en: 'Magic Broom',  kind: 'flight' },
];

// 坦克：G 键上/下车；行驶跟随玩家（沿用引擎步行碰撞），点击开炮
export const TANK = {
  x: 16, z: -84, dmg: 120, cd: 2.2, speed: 44, aoe: 8, color: 0x5a6b4a,
};

// 练习靶：军火库场坪上可击碎重生（避开大门走线与坦克位）
export const TARGETS = {
  hp: 40, respawn: 5, r: 1.1,
  points: [[4, -74], [10, -87], [18, -74]],
};

// 存档 key（拥有过的装备与拾取进度；URL 带 ?reset 可清空重来）
export const STORAGE_KEY = 'xiaoshi-bossland-v1';

// 巨龙 Boss（bossland-dragon.js，PR2 读取）
export const BOSS = {
  scale: 100,            // 人物身高（1.8 m）的倍数，100 ≈ 180 m 高
  hp: 1200,
  aggroRange: 120,       // 玩家进入巢穴多大范围被激怒
  fireball: { dmg: 1, cd: 4, speed: 26, count: 3, aoe: 5 },
  respawn: 300,          // 击败后多久复活（秒）
};
