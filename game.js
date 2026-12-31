import * as THREE from 'three';
import { mergeGeometries } from './vendor/BufferGeometryUtils.js';

const ZCOUNT = 100;
const MAG_SIZE = 5;
const RESERVE0 = 55;
const TOWER = new THREE.Vector3(0, 0, 58);
const PLAT_Y = 46.8;
const CAM_H = PLAT_Y + 1.56;
const FOV_HIP = 64;
const FOV_ADS = 17.5;
const CAM_HIP = new THREE.Vector3(0.28, 4.55, 6.35);
const BOLT_TIME = 1.05;
const RELOAD_TIME = 2.6;
const MOVE_SPEED = 4.2;
const MOVE_ADS = 2.1;
const PLAT_R = 3.15;
const ZOMBIE_KEEP = 112;
const MAP_LIM = 210;
const GRAVITY = 26;
const JUMP_V = 8.6;
const LADDER = { x: 0, z: 61.42 };
const CLIMB_N = 22;
const BOW_N = 22;
const ARROW_MAX = 40;
const BOW_KEEP_MIN = 104;
const BOW_KEEP_MAX = 136;
const WALK_KEEP = 96;
const SQUAD_N = 20;
const FORM = [
  [0, 0],
  [5.8, 3.6],
  [-5.8, 3.6],
  [4.4, -5.2],
  [-4.4, -5.2],
  [7.4, -1.0],
];

const $ = (id) => document.getElementById(id);
const canvas = $('c');
const el = {
  kills: $('kills'),
  mag: $('mag'),
  reserve: $('reserve'),
  state: $('state'),
  hpFill: $('hpFill'),
  scope: $('scope'),
  reticle: $('reticle'),
  rangeTag: $('rangeTag'),
  toast: $('toast'),
  hurt: $('hurt'),
  hitmark: $('hitmark'),
  start: $('start'),
  end: $('end'),
  endTitle: $('endTitle'),
  endDesc: $('endDesc'),
  btnScope: $('btnScope'),
};

let renderer, scene, camera, yawObj, pitchObj;
let weapon, muzzleFlash, tracerLine, hero, heroShadow, shadowMesh, fireflies, titan;
let zombieMesh, eyeMesh, arrowMesh, bowMesh, quiverMesh;
let clock = new THREE.Clock();
let playing = false;
let ended = false;

const look = { yaw: 0, pitch: -0.62, ads: false, fov: FOV_HIP };
const gun = {
  mag: MAG_SIZE,
  reserve: RESERVE0,
  busy: 0,
  mode: 'ready',
  recoil: 0,
};
const player = { hp: 100, kills: 0, x: 0, y: 46.8, z: 58, vy: 0, onGround: true, spawnProt: 0 };
const arrows = [];
const input = {
  look: false,
  pid: null,
  lx: 0,
  ly: 0,
  sens: 0.00235,
  jx: 0,
  jz: 0,
  stickId: null,
  moving: false,
  keys: Object.create(null),
};

const dummy = new THREE.Object3D();
const _v = new THREE.Vector3();
const _v2 = new THREE.Vector3();
const _ray = new THREE.Ray();
const _hit = new THREE.Vector3();
const _sphere = new THREE.Sphere();
const _color = new THREE.Color();

const zombies = [];
const squads = [];
let assaultSquad = -1;
let assaultWait = 11;

function noiseTex(size, fn) {
  const c = document.createElement('canvas');
  c.width = c.height = size;
  const g = c.getContext('2d');
  const img = g.createImageData(size, size);
  for (let i = 0; i < size * size; i++) {
    const x = i % size;
    const y = (i / size) | 0;
    const v = fn(x, y);
    img.data[i * 4] = v[0];
    img.data[i * 4 + 1] = v[1];
    img.data[i * 4 + 2] = v[2];
    img.data[i * 4 + 3] = 255;
  }
  g.putImageData(img, 0, 0);
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  return t;
}

function hash(x, y) {
  const s = Math.sin(x * 127.1 + y * 311.7) * 43758.5453;
  return s - Math.floor(s);
}

function stdMat(color, rough, metal, extra) {
  return new THREE.MeshStandardMaterial({
    color,
    roughness: rough == null ? 0.72 : rough,
    metalness: metal == null ? 0.08 : metal,
    ...(extra || {}),
  });
}

function markShadow(obj, cast, receive) {
  obj.castShadow = !!cast;
  obj.receiveShadow = !!receive;
  return obj;
}

const audio = {
  ctx: null,
  master: null,
  unlock() {
    try {
      const Ctx = window.AudioContext || window.webkitAudioContext;
      if (!Ctx) return;
      if (!this.ctx) {
        this.ctx = new Ctx();
        this.master = this.ctx.createGain();
        this.master.gain.value = 1.15;
        this.comp = this.ctx.createDynamicsCompressor();
        this.comp.threshold.value = -18;
        this.comp.knee.value = 12;
        this.comp.ratio.value = 3.2;
        this.comp.attack.value = 0.003;
        this.comp.release.value = 0.18;
        this.master.connect(this.comp);
        this.comp.connect(this.ctx.destination);
        this._silentKick();
        this.ambience();
        this.loadShots();
      }
      if (this.ctx.state === 'suspended') this.ctx.resume();
    } catch (e) {
      /* 个别浏览器禁用音频时忽略 */
    }
  },
  _silentKick() {
    if (!this.ctx) return;
    const t = this.ctx.currentTime;
    const o = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    o.connect(g);
    g.connect(this.master);
    g.gain.setValueAtTime(0.0001, t);
    o.start(t);
    o.stop(t + 0.04);
  },
  envGain(t, a, d) {
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(a, t);
    g.gain.exponentialRampToValueAtTime(0.0008, t + d);
    g.connect(this.master);
    return g;
  },
  noiseBuf(sec, power) {
    const n = Math.floor(this.ctx.sampleRate * sec);
    const buf = this.ctx.createBuffer(1, n, this.ctx.sampleRate);
    const d = buf.getChannelData(0);
    for (let i = 0; i < n; i++) {
      const e = Math.pow(1 - i / n, power);
      d[i] = (Math.random() * 2 - 1) * e;
    }
    return buf;
  },
  loadShots() {
    if (!this.ctx || this._shotLoading || (this.shotBufs && this.shotBufs.length)) return;
    this._shotLoading = true;
    this.shotBufs = this.shotBufs || [];
    const urls = ['./sfx/bang.wav'];
    Promise.all(
      urls.map((u) =>
        fetch(u)
          .then((r) => r.arrayBuffer())
          .then((b) => this.ctx.decodeAudioData(b.slice(0))),
      ),
    )
      .then((bufs) => {
        this.shotBufs = bufs;
      })
      .catch(() => {
        this._shotLoading = false;
      });
  },
  gunshot() {
    this.unlock();
    if (!this.ctx) return;
    this.loadShots();
    if (this.shotBufs && this.shotBufs.length) {
      const src = this.ctx.createBufferSource();
      src.buffer = this.shotBufs[(Math.random() * this.shotBufs.length) | 0];
      const g = this.ctx.createGain();
      g.gain.value = 1.45;
      src.connect(g);
      g.connect(this.master);
      src.start();
      if (navigator.vibrate) navigator.vibrate([30, 20, 50]);
      return;
    }
    const t = this.ctx.currentTime;
    const crack = this.ctx.createBufferSource();
    crack.buffer = this.noiseBuf(0.09, 18);
    const hp = this.ctx.createBiquadFilter();
    hp.type = 'highpass';
    hp.frequency.value = 900;
    crack.connect(hp);
    hp.connect(this.envGain(t, 2.4, 0.08));
    crack.start(t);

    const blast = this.ctx.createBufferSource();
    blast.buffer = this.noiseBuf(0.42, 6);
    const bp = this.ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.value = 780;
    bp.Q.value = 0.45;
    blast.connect(bp);
    bp.connect(this.envGain(t, 2.1, 0.34));
    blast.start(t);

    const boom = this.ctx.createOscillator();
    boom.type = 'sine';
    boom.frequency.setValueAtTime(95, t);
    boom.frequency.exponentialRampToValueAtTime(28, t + 0.38);
    boom.connect(this.envGain(t, 2.0, 0.42));
    boom.start(t);
    boom.stop(t + 0.44);

    const body = this.ctx.createOscillator();
    body.type = 'triangle';
    body.frequency.setValueAtTime(180, t);
    body.frequency.exponentialRampToValueAtTime(48, t + 0.2);
    body.connect(this.envGain(t, 1.15, 0.22));
    body.start(t);
    body.stop(t + 0.24);

    const echo = this.ctx.createBufferSource();
    echo.buffer = this.noiseBuf(0.7, 4);
    const lp = this.ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.value = 480;
    echo.connect(lp);
    lp.connect(this.envGain(t + 0.09, 0.7, 0.62));
    echo.start(t + 0.09);

    if (navigator.vibrate) navigator.vibrate([30, 20, 50]);
  },
  bow() {
    this.unlock();
    if (!this.ctx) return;
    const t = this.ctx.currentTime;
    const o = this.ctx.createOscillator();
    o.type = 'triangle';
    o.frequency.setValueAtTime(420, t);
    o.frequency.exponentialRampToValueAtTime(140, t + 0.16);
    o.connect(this.envGain(t, 0.28, 0.18));
    o.start(t);
    o.stop(t + 0.2);
  },
  arrowHit() {
    this.unlock();
    if (!this.ctx) return;
    const t = this.ctx.currentTime;
    const o = this.ctx.createOscillator();
    o.type = 'square';
    o.frequency.value = 160;
    o.connect(this.envGain(t, 0.22, 0.1));
    o.start(t);
    o.stop(t + 0.12);
  },
  startCue() {
    this.unlock();
    if (!this.ctx) return;
    const t = this.ctx.currentTime;
    const o = this.ctx.createOscillator();
    o.type = 'sawtooth';
    o.frequency.setValueAtTime(180, t);
    o.frequency.exponentialRampToValueAtTime(420, t + 0.18);
    o.connect(this.envGain(t, 0.28, 0.22));
    o.start(t);
    o.stop(t + 0.24);
  },
  step() {
    if (!this.ctx) return;
    const t = this.ctx.currentTime;
    const o = this.ctx.createOscillator();
    o.type = 'triangle';
    o.frequency.value = 70 + Math.random() * 25;
    o.connect(this.envGain(t, 0.16, 0.08));
    o.start(t);
    o.stop(t + 0.09);
  },
  bolt() {
    this.unlock();
    if (!this.ctx) return;
    const t = this.ctx.currentTime;
    const click = (when, f, g) => {
      const o = this.ctx.createOscillator();
      o.type = 'square';
      o.frequency.value = f;
      o.connect(this.envGain(when, g, 0.06));
      o.start(when);
      o.stop(when + 0.07);
    };
    click(t, 180, 0.18);
    click(t + 0.09, 90, 0.12);
    click(t + 0.42, 220, 0.2);
  },
  empty() {
    this.unlock();
    if (!this.ctx) return;
    const t = this.ctx.currentTime;
    const o = this.ctx.createOscillator();
    o.type = 'square';
    o.frequency.value = 90;
    o.connect(this.envGain(t, 0.12, 0.08));
    o.start(t);
    o.stop(t + 0.09);
  },
  hit(head) {
    this.unlock();
    if (!this.ctx) return;
    const t = this.ctx.currentTime;
    const src = this.ctx.createBufferSource();
    src.buffer = this.noiseBuf(0.16, 5);
    const lp = this.ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.value = head ? 1400 : 500;
    src.connect(lp);
    lp.connect(this.envGain(t, head ? 0.55 : 0.4, 0.14));
    src.start(t);
    if (head) {
      const o = this.ctx.createOscillator();
      o.frequency.setValueAtTime(520, t);
      o.frequency.exponentialRampToValueAtTime(180, t + 0.1);
      o.connect(this.envGain(t, 0.2, 0.1));
      o.start(t);
      o.stop(t + 0.12);
    }
  },
  moan() {
    if (!this.ctx) return;
    const t = this.ctx.currentTime;
    const o = this.ctx.createOscillator();
    o.type = 'sawtooth';
    const f = 70 + Math.random() * 50;
    o.frequency.setValueAtTime(f, t);
    o.frequency.linearRampToValueAtTime(f * (0.7 + Math.random() * 0.2), t + 0.8);
    const ftr = this.ctx.createBiquadFilter();
    ftr.type = 'lowpass';
    ftr.frequency.value = 280;
    o.connect(ftr);
    ftr.connect(this.envGain(t, 0.07, 1.1));
    o.start(t);
    o.stop(t + 1.2);
  },
  wind() {
    if (!this.ctx) return;
    const t = this.ctx.currentTime;
    const src = this.ctx.createBufferSource();
    src.buffer = this.noiseBuf(1.4, 1.2);
    const bp = this.ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.value = 400;
    src.connect(bp);
    bp.connect(this.envGain(t, 0.045, 1.4));
    src.start(t);
  },
  ambience() {
    const loop = () => {
      if (!playing) return;
      this.wind();
      if (Math.random() < 0.45) this.moan();
      setTimeout(loop, 2200 + Math.random() * 2800);
    };
    setTimeout(loop, 600);
  },
};

function toast(msg) {
  el.toast.textContent = msg;
  el.toast.classList.add('show');
  clearTimeout(toast._t);
  toast._t = setTimeout(() => el.toast.classList.remove('show'), 900);
}

function makeZombieGeometry() {
  const skin = new THREE.Color(0x6a7a48);
  const dark = new THREE.Color(0x3d4630);
  const cloth = new THREE.Color(0x4a4034);
  const eye = new THREE.Color(0xff2a14);
  const parts = [];
  const box = (w, h, d, x, y, z, col) => {
    const g = new THREE.BoxGeometry(w, h, d);
    g.translate(x, y, z);
    const n = g.attributes.position.count;
    const c = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) {
      c[i * 3] = col.r;
      c[i * 3 + 1] = col.g;
      c[i * 3 + 2] = col.b;
    }
    g.setAttribute('color', new THREE.BufferAttribute(c, 3));
    return g;
  };
  parts.push(box(0.44, 0.62, 0.26, 0, 1.16, 0.02, cloth));
  parts.push(box(0.36, 0.22, 0.22, 0, 1.42, 0.04, dark));
  parts.push(box(0.26, 0.28, 0.24, 0, 1.64, 0.04, skin));
  parts.push(box(0.08, 0.05, 0.04, -0.07, 1.67, -0.12, eye));
  parts.push(box(0.08, 0.05, 0.04, 0.07, 1.67, -0.12, eye));
  parts.push(box(0.11, 0.58, 0.11, -0.32, 1.08, 0.08, dark));
  parts.push(box(0.11, 0.58, 0.11, 0.32, 1.08, 0.08, dark));
  parts.push(box(0.1, 0.22, 0.1, -0.34, 0.72, 0.16, skin));
  parts.push(box(0.1, 0.22, 0.1, 0.34, 0.72, 0.16, skin));
  parts.push(box(0.15, 0.72, 0.15, -0.12, 0.38, 0.02, cloth));
  parts.push(box(0.15, 0.72, 0.15, 0.12, 0.38, 0.02, cloth));
  parts.push(box(0.16, 0.08, 0.22, -0.12, 0.04, 0.04, dark));
  parts.push(box(0.16, 0.08, 0.22, 0.12, 0.04, 0.04, dark));
  return mergeGeometries(parts, false);
}

function paintGeo(geo, col) {
  const n = geo.attributes.position.count;
  const c = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) {
    c[i * 3] = col.r;
    c[i * 3 + 1] = col.g;
    c[i * 3 + 2] = col.b;
  }
  geo.setAttribute('color', new THREE.BufferAttribute(c, 3));
  return geo;
}

function makeBowGeometry() {
  const wood = new THREE.Color(0xe09432);
  const dark = new THREE.Color(0x7a4214);
  const strc = new THREE.Color(0xfff4d8);
  const shaft = new THREE.Color(0xf0d8a0);
  const parts = [];
  const grip = new THREE.BoxGeometry(0.09, 0.24, 0.09);
  parts.push(paintGeo(grip, dark));
  const up = new THREE.BoxGeometry(0.075, 0.58, 0.075);
  up.rotateX(-0.58);
  up.translate(0, 0.34, -0.14);
  parts.push(paintGeo(up, wood));
  const dn = new THREE.BoxGeometry(0.075, 0.58, 0.075);
  dn.rotateX(0.58);
  dn.translate(0, -0.34, -0.14);
  parts.push(paintGeo(dn, wood));
  const tipU = new THREE.BoxGeometry(0.1, 0.09, 0.1);
  tipU.translate(0, 0.6, -0.3);
  parts.push(paintGeo(tipU, wood));
  const tipD = new THREE.BoxGeometry(0.1, 0.09, 0.1);
  tipD.translate(0, -0.6, -0.3);
  parts.push(paintGeo(tipD, wood));
  const string = new THREE.BoxGeometry(0.02, 1.2, 0.02);
  string.translate(0, 0, -0.3);
  parts.push(paintGeo(string, strc));
  const nocked = new THREE.BoxGeometry(0.035, 0.035, 0.78);
  nocked.translate(0, 0, -0.02);
  parts.push(paintGeo(nocked, shaft));
  return mergeGeometries(parts, false);
}

function makeQuiverGeometry() {
  const leather = new THREE.Color(0x3a2818);
  const shaft = new THREE.Color(0xc8b07a);
  const parts = [];
  const tube = new THREE.CylinderGeometry(0.07, 0.08, 0.42, 6);
  tube.rotateX(0.35);
  tube.translate(0.16, 1.22, 0.18);
  parts.push(paintGeo(tube, leather));
  for (let i = 0; i < 3; i++) {
    const a = new THREE.CylinderGeometry(0.012, 0.012, 0.38, 4);
    a.rotateX(0.35);
    a.translate(0.13 + i * 0.03, 1.42, 0.16);
    parts.push(paintGeo(a, shaft));
  }
  return mergeGeometries(parts, false);
}

function makeArrowGeometry() {
  const wood = new THREE.Color(0xe8d2a0);
  const tip = new THREE.Color(0xcfd4d8);
  const flet = new THREE.Color(0xc43a22);
  const parts = [];
  const shaft = new THREE.CylinderGeometry(0.018, 0.018, 0.95, 5);
  shaft.rotateX(Math.PI / 2);
  parts.push(paintGeo(shaft, wood));
  const head = new THREE.ConeGeometry(0.045, 0.14, 6);
  head.rotateX(Math.PI / 2);
  head.translate(0, 0, 0.54);
  parts.push(paintGeo(head, tip));
  const wing = new THREE.BoxGeometry(0.08, 0.01, 0.16);
  wing.translate(0, 0, -0.4);
  parts.push(paintGeo(wing, flet));
  const wing2 = new THREE.BoxGeometry(0.01, 0.08, 0.16);
  wing2.translate(0, 0, -0.4);
  parts.push(paintGeo(wing2, flet));
  return mergeGeometries(parts, false);
}

function makeWeapon() {
  const g = new THREE.Group();
    const wood = stdMat(0x8a4a22, 0.55, 0.05);
    const metal = stdMat(0x6e7378, 0.32, 0.78);
    const dark = stdMat(0x1c1e22, 0.4, 0.45);
  const stock = new THREE.Mesh(new THREE.BoxGeometry(0.07, 0.12, 0.46), wood);
  stock.position.set(0.18, -0.16, -0.42);
  stock.rotation.x = 0.12;
  const grip = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.14, 0.08), wood);
  grip.position.set(0.18, -0.22, -0.22);
  grip.rotation.x = 0.5;
  const rec = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.07, 0.22), metal);
  rec.position.set(0.18, -0.12, -0.12);
  const barrel = new THREE.Mesh(new THREE.CylinderGeometry(0.012, 0.014, 0.72, 8), metal);
  barrel.rotation.x = Math.PI / 2;
  barrel.position.set(0.18, -0.105, -0.58);
  const sc = new THREE.Mesh(new THREE.CylinderGeometry(0.022, 0.022, 0.18, 10), dark);
  sc.rotation.x = Math.PI / 2;
  sc.position.set(0.18, -0.07, -0.18);
  const bolt = new THREE.Mesh(new THREE.CylinderGeometry(0.01, 0.01, 0.08, 6), metal);
  bolt.rotation.z = Math.PI / 2;
  bolt.position.set(0.23, -0.1, -0.08);
  g.add(stock, grip, rec, barrel, sc, bolt);
  g.position.set(0, -0.02, -0.12);
  g.rotation.y = 0.04;
  g.userData.bolt = bolt;
  return g;
}

function makeHero() {
  const g = new THREE.Group();
  const skin = stdMat(0xd2b08a, 0.62, 0.04);
  const cloth = stdMat(0x3f4c36, 0.78, 0.06);
  const vest = stdMat(0x2a3028, 0.7, 0.12);
  const dark = stdMat(0x1a1c20, 0.55, 0.18);
  const wood = stdMat(0x8a4e22, 0.5, 0.05);
  const metal = stdMat(0x8a9098, 0.28, 0.82);
  const helm = stdMat(0x3a4034, 0.45, 0.25);
  const head = new THREE.Mesh(new THREE.SphereGeometry(0.16, 12, 10), skin);
  head.position.set(0, 1.64, 0);
  const cap = new THREE.Mesh(new THREE.SphereGeometry(0.175, 12, 8, 0, Math.PI * 2, 0, Math.PI * 0.55), helm);
  cap.position.set(0, 1.68, 0.01);
  const brim = new THREE.Mesh(new THREE.BoxGeometry(0.22, 0.03, 0.1), helm);
  brim.position.set(0, 1.62, -0.16);
  const body = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.52, 0.24), cloth);
  body.position.set(0, 1.16, 0);
  const plate = new THREE.Mesh(new THREE.BoxGeometry(0.36, 0.34, 0.1), vest);
  plate.position.set(0, 1.2, -0.12);
  const pack = new THREE.Mesh(new THREE.BoxGeometry(0.26, 0.32, 0.16), vest);
  pack.position.set(0, 1.22, 0.2);
  const lArm = new THREE.Mesh(new THREE.CapsuleGeometry(0.055, 0.42, 4, 8), cloth);
  lArm.position.set(-0.3, 1.12, 0.02);
  const rArm = new THREE.Mesh(new THREE.CapsuleGeometry(0.055, 0.42, 4, 8), cloth);
  rArm.position.set(0.3, 1.12, 0.02);
  const lLeg = new THREE.Mesh(new THREE.CapsuleGeometry(0.07, 0.52, 4, 8), dark);
  lLeg.position.set(-0.12, 0.42, 0);
  const rLeg = new THREE.Mesh(new THREE.CapsuleGeometry(0.07, 0.52, 4, 8), dark);
  rLeg.position.set(0.12, 0.42, 0);
  const rifle = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.06, 0.78), wood);
  rifle.position.set(0.22, 1.18, -0.28);
  rifle.rotation.x = 0.18;
  const barrel = new THREE.Mesh(new THREE.CylinderGeometry(0.012, 0.014, 0.42, 8), metal);
  barrel.rotation.x = Math.PI / 2;
  barrel.position.set(0.22, 1.22, -0.72);
  g.add(head, cap, brim, body, plate, pack, lArm, rArm, lLeg, rLeg, rifle, barrel);
  g.traverse((o) => {
    if (o.isMesh) {
      o.castShadow = true;
      o.receiveShadow = true;
    }
  });
  g.userData.lArm = lArm;
  g.userData.rArm = rArm;
  g.userData.lLeg = lLeg;
  g.userData.rLeg = rLeg;
  return g;
}

function resetStickKnob() {
  const knob = $('stickKnob');
  if (knob) knob.style.transform = 'translate(0px, 0px)';
  input.jx = 0;
  input.jz = 0;
  input.stickId = null;
}

function applyStick(e) {
  const base = $('stickBase');
  if (!base) return;
  const rect = base.getBoundingClientRect();
  const cx = rect.left + rect.width / 2;
  const cy = rect.top + rect.height / 2;
  let dx = e.clientX - cx;
  let dy = e.clientY - cy;
  const max = rect.width * 0.38;
  const len = Math.hypot(dx, dy);
  if (len > max && len > 0) {
    dx *= max / len;
    dy *= max / len;
  }
  input.jx = max > 0 ? dx / max : 0;
  input.jz = max > 0 ? -dy / max : 0;
  const knob = $('stickKnob');
  if (knob) knob.style.transform = `translate(${dx}px, ${dy}px)`;
}

function nearLadder(x, z) {
  return Math.hypot(x - LADDER.x, z - LADDER.z) < 1.15;
}

function onPlatform(x, z) {
  return Math.hypot(x - TOWER.x, z - TOWER.z) <= PLAT_R + 0.15;
}

function collidePlayer(x, z) {
  x = THREE.MathUtils.clamp(x, -MAP_LIM, MAP_LIM);
  z = THREE.MathUtils.clamp(z, -180, 150);
  if (player.y < 2.2) {
    const td = Math.hypot(x - TOWER.x, z - TOWER.z);
    if (td < 3.55 && td > 1e-4 && !nearLadder(x, z)) {
      const n = 3.55 / td;
      x = TOWER.x + (x - TOWER.x) * n;
      z = TOWER.z + (z - TOWER.z) * n;
    }
  }
  return { x, z };
}

function tryJump() {
  if (!playing || ended) return;
  if (player.onGround || nearLadder(player.x, player.z)) {
    player.vy = JUMP_V;
    player.onGround = false;
    audio.step();
  }
}

function placeFarZombie() {
  for (let n = 0; n < 24; n++) {
    const lane = Math.random();
    let x;
    let z;
    if (lane < 0.62) {
      x = -48 + Math.random() * 96;
      z = -46 - Math.random() * 58;
    } else if (lane < 0.86) {
      x = (Math.random() < 0.5 ? -1 : 1) * (52 + Math.random() * 70);
      z = -38 - Math.random() * 70;
    } else {
      x = -90 + Math.random() * 180;
      z = -88 - Math.random() * 70;
    }
    if (Math.hypot(x - TOWER.x, z - TOWER.z) >= ZOMBIE_KEEP + 8) return { x, z };
  }
  return { x: (Math.random() - 0.5) * 100, z: -88 - Math.random() * 50 };
}

function squadHome(id) {
  const col = id % 5;
  const row = Math.floor(id / 5);
  const x = -120 + col * 60 + (row % 2) * 12;
  const z = -44 - row * 24;
  return { x, z };
}

function squadIdForIndex(i) {
  if (i < CLIMB_N) return Math.min(4, Math.floor(i / 5));
  if (i < CLIMB_N + BOW_N) return 5 + Math.min(4, Math.floor((i - CLIMB_N) / 5));
  return 10 + Math.min(9, Math.floor((i - CLIMB_N - BOW_N) / 6));
}

function setupSquads() {
  squads.length = 0;
  assaultSquad = -1;
  assaultWait = 11;
  for (let s = 0; s < SQUAD_N; s++) {
    const home = squadHome(s);
    squads.push({
      id: s,
      role: s < 5 ? 'climb' : s < 10 ? 'bow' : 'walk',
      x: home.x,
      z: home.z,
      homeX: home.x,
      homeZ: home.z,
    });
  }
}

function placeSquadMember(z) {
  const sq = squads[z.squad];
  z.x = sq.homeX + z.formX + (Math.random() - 0.5) * 1.1;
  z.z = sq.homeZ + z.formZ + (Math.random() - 0.5) * 1.1;
  sq.x = sq.homeX;
  sq.z = sq.homeZ;
}

function moveToward(z, tx, tz, spd, dt) {
  const dx = tx - z.x;
  const dz = tz - z.z;
  const dist = Math.hypot(dx, dz);
  if (dist > 0.35) {
    z.x += (dx / dist) * spd * dt;
    z.z += (dz / dist) * spd * dt;
  }
  return dist;
}

function separateZombie(z, dt) {
  let px = 0;
  let pz = 0;
  for (let i = 0; i < ZCOUNT; i++) {
    const o = zombies[i];
    if (o === z || o.dead) continue;
    const dx = z.x - o.x;
    const dz = z.z - o.z;
    const d = Math.hypot(dx, dz);
    if (d > 0.001 && d < 5.2) {
      const w = (5.2 - d) / 5.2;
      px += (dx / d) * w;
      pz += (dz / d) * w;
    }
  }
  z.x += px * 7.5 * dt;
  z.z += pz * 7.5 * dt;
}

function squadAlive(id) {
  let n = 0;
  for (let i = 0; i < ZCOUNT; i++) {
    if (zombies[i].squad === id && !zombies[i].dead) n += 1;
  }
  return n;
}

function updateSquads(dt, t) {
  if (assaultSquad >= 0 && squadAlive(assaultSquad) <= 0) assaultSquad = -1;
  if (assaultSquad < 0) {
    assaultWait -= dt;
    if (assaultWait <= 0) {
      for (let s = 0; s < 5; s++) {
        if (squadAlive(s) > 0) {
          assaultSquad = s;
          assaultWait = 16;
          break;
        }
      }
    }
  }
  for (let s = 0; s < squads.length; s++) {
    const sq = squads[s];
    if (sq.role === 'climb') {
      if (s === assaultSquad) {
        sq.x = LADDER.x;
        sq.z = LADDER.z - 1.4;
      } else {
        sq.x = sq.homeX + Math.sin(t * 0.18 + s) * 3.5;
        sq.z = sq.homeZ + Math.cos(t * 0.15 + s) * 2.4;
      }
    } else if (sq.role === 'bow') {
      sq.x = sq.homeX + Math.sin(t * 0.22 + s * 0.7) * 4.2;
      sq.z = sq.homeZ + Math.cos(t * 0.18 + s) * 2.8;
    } else if (player.y < 10) {
      sq.x = player.x + (sq.homeX > 0 ? 6 : -6);
      sq.z = player.z + (s % 2 === 0 ? 5 : -5);
    } else {
      sq.x = sq.homeX + Math.cos(t * 0.2 + s) * 9;
      sq.z = sq.homeZ + Math.sin(t * 0.16 + s * 0.8) * 6.5;
    }
  }
}

function resolveHipCamera() {
  camera.position.copy(CAM_HIP);
  camera.updateMatrixWorld(true);
  camera.getWorldPosition(_v);
  const hx = player.x;
  const hz = player.z;
  let dx = _v.x - hx;
  let dz = _v.z - hz;
  let dist = Math.hypot(dx, dz);
  if (dist < 2.4 && dist > 1e-4) {
    const n = 2.4 / dist;
    _v.x = hx + dx * n;
    _v.z = hz + dz * n;
  }
  const minCamY = player.y + 2.4;
  if (_v.y < minCamY) _v.y = minCamY;
  const onPlat = Math.abs(_v.x - TOWER.x) < 4.35 && Math.abs(_v.z - TOWER.z) < 4.35;
  if (onPlat && player.y > 20 && _v.y < PLAT_Y + 3.4) _v.y = PLAT_Y + 3.4;
  const shaft = Math.hypot(_v.x - TOWER.x, _v.z - TOWER.z);
  if (shaft < 3.55 && _v.y < PLAT_Y + 0.2) {
    const n = 3.65 / Math.max(shaft, 1e-4);
    _v.x = TOWER.x + (_v.x - TOWER.x) * n;
    _v.z = TOWER.z + (_v.z - TOWER.z) * n;
  }
  camera.parent.worldToLocal(_v);
  camera.position.copy(_v);
}

function keyAxis(pos, neg) {
  return (input.keys[pos] ? 1 : 0) - (input.keys[neg] ? 1 : 0);
}

function updatePlayer(dt, t) {
  const kx = keyAxis('KeyD', 'KeyA') + keyAxis('ArrowRight', 'ArrowLeft');
  const kz = keyAxis('KeyW', 'KeyS') + keyAxis('ArrowUp', 'ArrowDown');
  let jx = input.jx + kx;
  let jz = input.jz + kz;
  const mag = Math.hypot(jx, jz);
  if (mag > 1) {
    jx /= mag;
    jz /= mag;
  }
  input.moving = mag > 0.08;
  const climbing = nearLadder(player.x, player.z) && player.y < PLAT_Y - 0.05;
  if (input.moving) {
    const speed = look.ads ? MOVE_ADS : MOVE_SPEED;
    const sy = Math.sin(look.yaw);
    const cy = Math.cos(look.yaw);
    const fx = -sy;
    const fz = -cy;
    const rx = cy;
    const rz = -sy;
    const nx = player.x + (fx * jz + rx * jx) * speed * dt;
    const nz = player.z + (fz * jz + rz * jx) * speed * dt;
    const p = collidePlayer(nx, nz);
    player.x = p.x;
    player.z = p.z;
    if (!updatePlayer._acc) updatePlayer._acc = 0;
    updatePlayer._acc += dt;
    if (updatePlayer._acc > 0.34) {
      updatePlayer._acc = 0;
      audio.step();
    }
  }
  if (climbing && (input.moving || input.keys.Space)) {
    player.vy = 5.2;
    player.onGround = false;
  } else {
    player.vy -= GRAVITY * dt;
  }
  player.y += player.vy * dt;
  let floor = 0;
  if (onPlatform(player.x, player.z) && player.y >= PLAT_Y - 1.4) floor = PLAT_Y;
  if (climbing) floor = -1;
  if (player.y <= floor) {
    if (!player.onGround && player.vy < -18) {
      player.hp -= Math.min(16, (-player.vy - 18) * 1.1);
      el.hurt.style.opacity = '0.55';
      if (player.hp <= 0) {
        player.hp = 0;
        win(false);
      }
    }
    player.y = floor;
    player.vy = 0;
    player.onGround = true;
  } else {
    player.onGround = false;
  }
  if (nearLadder(player.x, player.z) && player.y >= PLAT_Y - 0.2) {
    player.y = PLAT_Y;
    player.vy = 0;
    player.onGround = true;
  }
  yawObj.position.set(player.x, player.y + 1.56, player.z);
  if (look.ads) {
    camera.position.set(0, 0, 0);
    if (hero) hero.visible = false;
    if (heroShadow) heroShadow.visible = false;
    if (weapon) weapon.visible = true;
  } else {
    camera.position.lerp(CAM_HIP, Math.min(1, dt * 7));
    resolveHipCamera();
    if (hero) {
      hero.visible = true;
      hero.position.set(player.x, player.y, player.z);
      hero.rotation.y = look.yaw;
      const swing = input.moving ? Math.sin(t * 9.5) * 0.42 : 0;
      hero.userData.lArm.rotation.x = swing;
      hero.userData.rArm.rotation.x = -swing;
      hero.userData.lLeg.rotation.x = -swing * 0.7;
      hero.userData.rLeg.rotation.x = swing * 0.7;
    }
    if (heroShadow) {
      heroShadow.visible = player.y < 1.2 || onPlatform(player.x, player.z);
      heroShadow.position.set(player.x, player.y + 0.03, player.z);
    }
    if (weapon) weapon.visible = false;
  }
}

function addSky() {
  const geo = new THREE.SphereGeometry(420, 48, 24);
  const mat = new THREE.ShaderMaterial({
    side: THREE.BackSide,
    depthWrite: false,
    uniforms: {},
    vertexShader: `
      varying vec3 vP;
      void main() {
        vP = position;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: `
      varying vec3 vP;
      void main() {
        vec3 n = normalize(vP);
        float h = n.y;
        vec3 zenith = vec3(0.035, 0.04, 0.12);
        vec3 mid = vec3(0.55, 0.18, 0.22);
        vec3 horizon = vec3(1.0, 0.48, 0.16);
        vec3 down = vec3(0.06, 0.04, 0.03);
        vec3 col = mix(horizon, mid, smoothstep(-0.02, 0.22, h));
        col = mix(col, zenith, smoothstep(0.18, 0.72, h));
        col = mix(down, col, smoothstep(-0.22, 0.02, h));
        vec3 sunDir = normalize(vec3(0.52, 0.14, -0.84));
        float sun = pow(max(dot(n, sunDir), 0.0), 220.0);
        float glow = pow(max(dot(n, sunDir), 0.0), 8.0);
        float haze = pow(max(dot(n, sunDir), 0.0), 2.2);
        col += vec3(1.0, 0.82, 0.45) * sun * 2.4;
        col += vec3(1.0, 0.42, 0.12) * glow * 0.55;
        col += vec3(0.85, 0.22, 0.05) * haze * 0.22;
        float band = smoothstep(0.02, 0.0, abs(h - 0.04));
        col += vec3(1.0, 0.35, 0.12) * band * 0.18;
        gl_FragColor = vec4(col, 1.0);
      }
    `,
  });
  scene.add(new THREE.Mesh(geo, mat));

  const starPos = new Float32Array(700 * 3);
  for (let i = 0; i < 700; i++) {
    const th = Math.random() * Math.PI * 2;
    const ph = Math.random() * 0.9;
    const r = 390;
    starPos[i * 3] = r * Math.sin(ph) * Math.cos(th);
    starPos[i * 3 + 1] = r * Math.cos(ph) * 0.55 + 80;
    starPos[i * 3 + 2] = r * Math.sin(ph) * Math.sin(th);
  }
  const sg = new THREE.BufferGeometry();
  sg.setAttribute('position', new THREE.BufferAttribute(starPos, 3));
  scene.add(new THREE.Points(sg, new THREE.PointsMaterial({ color: 0xfff4d8, size: 1.1, sizeAttenuation: false })));

  const sun = new THREE.Mesh(
    new THREE.SphereGeometry(14, 24, 16),
    new THREE.MeshBasicMaterial({ color: 0xffe0a0 }),
  );
  sun.position.set(96, 22, -148);
  scene.add(sun);
  const halo = new THREE.Mesh(
    new THREE.SphereGeometry(34, 24, 16),
    new THREE.MeshBasicMaterial({ color: 0xff6a20, transparent: true, opacity: 0.22, depthWrite: false }),
  );
  halo.position.copy(sun.position);
  scene.add(halo);
  const haze = new THREE.Mesh(
    new THREE.SphereGeometry(70, 24, 16),
    new THREE.MeshBasicMaterial({ color: 0xff4a10, transparent: true, opacity: 0.08, depthWrite: false }),
  );
  haze.position.copy(sun.position);
  scene.add(haze);
}

function addGround() {
  const grass = noiseTex(256, (x, y) => {
    const n = hash(x, y);
    const n2 = hash(x * 0.17, y * 0.17);
    const n3 = hash(x * 0.05, y * 0.05);
    const dirt = n3 > 0.62 ? 1 : 0;
    const g = 42 + n * 36 + n2 * 22;
    if (dirt) return [88 + n * 28, 68 + n * 16, 38 + n * 10];
    return [g * 0.58, g * 1.12, g * 0.4];
  });
  grass.repeat.set(36, 36);
  const ground = new THREE.Mesh(
    new THREE.PlaneGeometry(560, 560, 1, 1),
    stdMat(0x86a852, 0.9, 0.02, { map: grass }),
  );
  ground.rotation.x = -Math.PI / 2;
  ground.receiveShadow = true;
  scene.add(ground);

  const asphalt = noiseTex(128, (x, y) => {
    const n = hash(x, y) * 22;
    const v = 22 + n;
    return [v + 6, v, v - 2];
  });
  asphalt.repeat.set(22, 1.4);
  const road = new THREE.Mesh(
    new THREE.PlaneGeometry(420, 16.5),
    stdMat(0x2a282c, 0.78, 0.12, { map: asphalt }),
  );
  road.rotation.x = -Math.PI / 2;
  road.position.y = 0.03;
  road.receiveShadow = true;
  scene.add(road);

  const shoulderMat = stdMat(0x6a5a40, 0.9, 0.02);
  for (const z of [-9.2, 9.2]) {
    const sh = new THREE.Mesh(new THREE.PlaneGeometry(420, 2.4), shoulderMat);
    sh.rotation.x = -Math.PI / 2;
    sh.position.set(0, 0.02, z);
    scene.add(sh);
  }

  const lineMat = new THREE.MeshBasicMaterial({ color: 0xd8c27a });
  const dashMat = new THREE.MeshBasicMaterial({ color: 0xe8e4d8 });
  for (let x = -200; x < 200; x += 9) {
    const dash = new THREE.Mesh(new THREE.PlaneGeometry(4.2, 0.16), dashMat);
    dash.rotation.x = -Math.PI / 2;
    dash.position.set(x, 0.05, 0);
    scene.add(dash);
  }
  for (const z of [-7.9, 7.9]) {
    const edge = new THREE.Mesh(new THREE.PlaneGeometry(420, 0.12), lineMat);
    edge.rotation.x = -Math.PI / 2;
    edge.position.set(0, 0.05, z);
    scene.add(edge);
  }

  const hill = new THREE.Mesh(
    new THREE.CylinderGeometry(11, 18, 9, 18),
    stdMat(0x3a4a30, 0.88, 0.02),
  );
  hill.position.set(TOWER.x, 4.4, TOWER.z);
  scene.add(hill);

  const farMat = stdMat(0x1c140e, 0.95, 0.0);
  for (let i = 0; i < 10; i++) {
    const a = (i / 10) * Math.PI * 2 + 0.2;
    const r = 210 + hash(i, 9) * 40;
    const h = 18 + hash(i, 4) * 28;
    const far = new THREE.Mesh(new THREE.ConeGeometry(28 + hash(i, 2) * 18, h, 6), farMat);
    far.position.set(Math.cos(a) * r, h * 0.28, Math.sin(a) * r);
    scene.add(far);
  }
}

function addForest() {
  const trunkGeo = new THREE.CylinderGeometry(0.22, 0.34, 4.4, 6);
  const crownGeo = new THREE.ConeGeometry(2.45, 8.6, 8);
  const crown2Geo = new THREE.ConeGeometry(1.7, 5.4, 8);
  const trunkMat = stdMat(0x3a2818, 0.9, 0.02);
  const crownMat = stdMat(0x1c4a2a, 0.86, 0.02);
  const crown2Mat = stdMat(0x2a6236, 0.82, 0.02);
  const N = 180;
  const trunks = new THREE.InstancedMesh(trunkGeo, trunkMat, N);
  const crowns = new THREE.InstancedMesh(crownGeo, crownMat, N);
  const crowns2 = new THREE.InstancedMesh(crown2Geo, crown2Mat, N);
  trunks.frustumCulled = false;
  crowns.frustumCulled = false;
  crowns2.frustumCulled = false;
  trunks.castShadow = true;
  crowns.castShadow = true;
  crowns2.castShadow = true;
  let placed = 0;
  let k = 0;
  while (placed < N && k < 4000) {
    k += 1;
    const x = (hash(k, 2) - 0.5) * 380;
    const z = (hash(k, 7) - 0.5) * 380;
    if (Math.abs(z) < 14 && Math.abs(x) < 210) continue;
    const ddx = x - TOWER.x;
    const ddz = z - TOWER.z;
    if (ddx * ddx + ddz * ddz < 38 * 38) continue;
    const s = 0.78 + hash(k, 11) * 1.15;
    dummy.position.set(x, 2.1 * s, z);
    dummy.rotation.set(0, hash(k, 3) * 6.28, 0);
    dummy.scale.set(s, s, s);
    dummy.updateMatrix();
    trunks.setMatrixAt(placed, dummy.matrix);
    dummy.position.y = 6.0 * s;
    dummy.updateMatrix();
    crowns.setMatrixAt(placed, dummy.matrix);
    dummy.position.y = 8.6 * s;
    dummy.scale.set(s * 0.85, s * 0.85, s * 0.85);
    dummy.updateMatrix();
    crowns2.setMatrixAt(placed, dummy.matrix);
    placed += 1;
  }
  scene.add(trunks, crowns, crowns2);

  const bushGeo = new THREE.SphereGeometry(1.1, 6, 5);
  const bushMat = stdMat(0x1a3a22, 0.88, 0.02);
  const bushes = new THREE.InstancedMesh(bushGeo, bushMat, 70);
  bushes.frustumCulled = false;
  for (let i = 0; i < 70; i++) {
    let x = (hash(i + 40, 5) - 0.5) * 300;
    let z = (hash(i + 40, 8) - 0.5) * 300;
    if (Math.abs(z) < 12) z = (z >= 0 ? 1 : -1) * (16 + hash(i, 6) * 40);
    dummy.position.set(x, 0.55, z);
    dummy.rotation.set(0, 0, 0);
    dummy.scale.set(0.7 + hash(i, 2), 0.45 + hash(i, 3) * 0.4, 0.7 + hash(i, 4));
    dummy.updateMatrix();
    bushes.setMatrixAt(i, dummy.matrix);
  }
  scene.add(bushes);
}

function addTower() {
  const conc = stdMat(0x8a847c, 0.78, 0.06);
  const rust = stdMat(0x5a534c, 0.7, 0.18);
  const shaftH = PLAT_Y - 4.4;
  const shaft = markShadow(new THREE.Mesh(new THREE.CylinderGeometry(2.55, 3.35, shaftH, 18), conc), true, true);
  shaft.position.set(TOWER.x, shaftH * 0.5 + 2.2, TOWER.z);
  const plat = markShadow(new THREE.Mesh(new THREE.BoxGeometry(9.2, 0.46, 9.2), conc), true, true);
  plat.position.set(TOWER.x, PLAT_Y - 0.22, TOWER.z);
  scene.add(shaft, plat);
  const railMat = stdMat(0x2e3236, 0.4, 0.55);
  const rails = [
    { x: 0, z: 4.45, ry: 0 },
    { x: 4.45, z: 0, ry: Math.PI / 2 },
    { x: -4.45, z: 0, ry: Math.PI / 2 },
  ];
  rails.forEach((r) => {
    const rail = new THREE.Mesh(new THREE.BoxGeometry(6.8, 0.09, 0.09), railMat);
    rail.position.set(TOWER.x + r.x, PLAT_Y + 0.72, TOWER.z + r.z);
    rail.rotation.y = r.ry;
    scene.add(rail);
  });
  for (let i = 0; i < 16; i++) {
    const a = (i / 16) * Math.PI * 2;
    const pz = Math.sin(a) * 4.45;
    if (pz < -1.6) continue;
    const post = new THREE.Mesh(new THREE.BoxGeometry(0.08, 1.05, 0.08), railMat);
    post.position.set(TOWER.x + Math.cos(a) * 4.45, PLAT_Y + 0.36, TOWER.z + pz);
    scene.add(post);
  }
  const crate = new THREE.Mesh(new THREE.BoxGeometry(0.9, 0.5, 0.6), rust);
  crate.position.set(TOWER.x + 2.6, PLAT_Y + 0.16, TOWER.z + 2.4);
  scene.add(crate);
  const bagMat = stdMat(0x6b5a3a, 0.86, 0.04);
  for (let k = 0; k < 6; k++) {
    const bag = new THREE.Mesh(new THREE.BoxGeometry(0.7, 0.28, 0.38), bagMat);
    bag.position.set(TOWER.x - 2.8 + (k % 3) * 0.62, PLAT_Y + 0.08, TOWER.z - 3.2 + Math.floor(k / 3) * 0.4);
    bag.rotation.y = 0.1 * k;
    scene.add(bag);
  }
  const lamp = new THREE.Mesh(
    new THREE.SphereGeometry(0.2, 10, 10),
    new THREE.MeshBasicMaterial({ color: 0xffe6b0 }),
  );
  lamp.position.set(TOWER.x, PLAT_Y + 1.15, TOWER.z);
  scene.add(lamp);
  const ladMat = stdMat(0x4a4034, 0.55, 0.35);
  const rungN = Math.floor((PLAT_Y - 0.6) / 1.25);
  for (let i = 0; i < rungN; i++) {
    const rung = new THREE.Mesh(new THREE.BoxGeometry(0.78, 0.06, 0.08), ladMat);
    rung.position.set(TOWER.x, 0.7 + i * 1.25, TOWER.z + 3.42);
    scene.add(rung);
  }
  for (const sx of [-0.4, 0.4]) {
    const pole = new THREE.Mesh(new THREE.BoxGeometry(0.08, PLAT_Y, 0.08), ladMat);
    pole.position.set(TOWER.x + sx, PLAT_Y * 0.5, TOWER.z + 3.42);
    scene.add(pole);
  }
  const winMat = new THREE.MeshBasicMaterial({ color: 0xffb060 });
  for (let i = 0; i < 12; i++) {
    const a = (i / 12) * Math.PI * 2;
    const y = 9 + (i % 6) * 5.4;
    const win = new THREE.Mesh(new THREE.BoxGeometry(0.4, 0.82, 0.08), winMat);
    win.position.set(TOWER.x + Math.cos(a) * 2.55, y, TOWER.z + Math.sin(a) * 2.55);
    win.lookAt(TOWER.x, y, TOWER.z);
    scene.add(win);
  }
}

function makeTitan() {
  const g = new THREE.Group();
  const skin = stdMat(0xc9a07e, 0.68, 0.03);
  const dark = stdMat(0x8d5c44, 0.74, 0.04);
  const eye = new THREE.MeshBasicMaterial({ color: 0x2a1810 });
  const add = (mesh, x, y, z) => {
    mesh.position.set(x, y, z);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    g.add(mesh);
    return mesh;
  };
  add(new THREE.Mesh(new THREE.SphereGeometry(1.55, 14, 12), skin), 0, 19.4, 0.15);
  add(new THREE.Mesh(new THREE.SphereGeometry(0.22, 8, 8), eye), -0.48, 19.55, 1.28);
  add(new THREE.Mesh(new THREE.SphereGeometry(0.22, 8, 8), eye), 0.48, 19.55, 1.28);
  add(new THREE.Mesh(new THREE.BoxGeometry(0.7, 0.18, 0.2), dark), 0, 18.85, 1.35);
  add(new THREE.Mesh(new THREE.CylinderGeometry(0.7, 0.85, 1.6, 10), skin), 0, 17.7, 0);
  add(new THREE.Mesh(new THREE.BoxGeometry(4.6, 6.4, 2.5), skin), 0, 13.6, 0);
  add(new THREE.Mesh(new THREE.BoxGeometry(3.6, 1.4, 2.2), dark), 0, 10.1, 0.1);
  const lArm = add(new THREE.Mesh(new THREE.CapsuleGeometry(0.62, 6.4, 4, 8), skin), -3.05, 13.4, 0.2);
  const rArm = add(new THREE.Mesh(new THREE.CapsuleGeometry(0.62, 6.4, 4, 8), skin), 3.05, 13.4, 0.2);
  const lLeg = add(new THREE.Mesh(new THREE.CapsuleGeometry(0.78, 7.4, 4, 8), skin), -1.15, 5.1, 0);
  const rLeg = add(new THREE.Mesh(new THREE.CapsuleGeometry(0.78, 7.4, 4, 8), skin), 1.15, 5.1, 0);
  add(new THREE.Mesh(new THREE.BoxGeometry(1.3, 0.45, 2.1), dark), -1.15, 0.28, 0.35);
  add(new THREE.Mesh(new THREE.BoxGeometry(1.3, 0.45, 2.1), dark), 1.15, 0.28, 0.35);
  g.userData.lArm = lArm;
  g.userData.rArm = rArm;
  g.userData.lLeg = lLeg;
  g.userData.rLeg = rLeg;
  g.position.set(38, 0, -138);
  g.rotation.y = 0.18;
  g.scale.setScalar(1.42);
  return g;
}

function updateTitan(t) {
  if (!titan) return;
  const swing = Math.sin(t * 1.15) * 0.28;
  titan.userData.lArm.rotation.x = swing;
  titan.userData.rArm.rotation.x = -swing;
  titan.userData.lLeg.rotation.x = -swing * 0.7;
  titan.userData.rLeg.rotation.x = swing * 0.7;
  titan.position.x = 38 + Math.sin(t * 0.12) * 10;
  titan.position.z = -138 + Math.cos(t * 0.1) * 6;
  titan.rotation.y = 0.12 + Math.sin(t * 0.08) * 0.08;
}

function addCars() {
  const spots = [
    [-42, 2.2, 0.2],
    [-18, -3.4, 2.9],
    [12, 3.1, 0.4],
    [38, -2.6, 3.4],
    [67, 1.8, 0.1],
    [-78, -2.1, 3.05],
  ];
  spots.forEach((s, idx) => {
    const g = new THREE.Group();
    const body = new THREE.Mesh(
      new THREE.BoxGeometry(4.4, 1.1, 1.8),
      stdMat(idx % 2 ? 0x3a4450 : 0x5a4034, 0.45, 0.35),
    );
    body.position.y = 0.85;
    const cab = new THREE.Mesh(
      new THREE.BoxGeometry(2.0, 0.8, 1.7),
      stdMat(0x6a7a88, 0.18, 0.55),
    );
    cab.position.set(-0.4, 1.7, 0);
    g.add(body, cab);
    for (const wx of [-1.4, 1.4]) {
      for (const wz of [-0.95, 0.95]) {
        const w = new THREE.Mesh(
          new THREE.CylinderGeometry(0.38, 0.38, 0.22, 8),
          stdMat(0x111111, 0.7, 0.2),
        );
        w.rotation.z = Math.PI / 2;
        w.position.set(wx, 0.38, wz);
        g.add(w);
      }
    }
    g.position.set(s[0], 0, s[1]);
    g.rotation.y = s[2];
    scene.add(g);
    if (idx === 1 || idx === 4) {
      const fire = new THREE.Mesh(
        new THREE.SphereGeometry(0.55, 10, 10),
        new THREE.MeshBasicMaterial({ color: 0xff7a28, transparent: true, opacity: 0.9 }),
      );
      fire.position.set(s[0], 1.5, s[1]);
      fire.userData.fire = true;
      scene.add(fire);
      const glow = new THREE.PointLight(0xff6a22, 2.2, 16);
      glow.position.set(s[0], 1.6, s[1]);
      scene.add(glow);
    }
  });

  const poleMat = stdMat(0x333333, 0.45, 0.5);
  const lightMat = new THREE.MeshBasicMaterial({ color: 0xffe1a8 });
  for (let x = -90; x <= 90; x += 36) {
    for (const z of [-9.5, 9.5]) {
      const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.1, 7.2, 6), poleMat);
      pole.position.set(x, 3.6, z);
      const bulb = new THREE.Mesh(new THREE.SphereGeometry(0.2, 8, 8), lightMat);
      bulb.position.set(x, 7.1, z + (z > 0 ? -0.4 : 0.4));
      scene.add(pole, bulb);
      if (Math.abs(x) <= 36) {
        const pl = new THREE.PointLight(0xffd9a0, 1.4, 18);
        pl.position.copy(bulb.position);
        scene.add(pl);
      }
    }
  }
}

function addAtmosphere() {
  const n = 90;
  const pos = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) {
    pos[i * 3] = (Math.random() - 0.5) * 140;
    pos[i * 3 + 1] = 0.5 + Math.random() * 5.5;
    pos[i * 3 + 2] = (Math.random() - 0.5) * 90;
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  fireflies = new THREE.Points(
    g,
    new THREE.PointsMaterial({
      color: 0xffcc66,
      size: 0.22,
      transparent: true,
      opacity: 0.85,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      sizeAttenuation: true,
    }),
  );
  fireflies.userData.base = pos.slice();
  scene.add(fireflies);

  const cloudMat = new THREE.MeshBasicMaterial({
    color: 0xff8a50,
    transparent: true,
    opacity: 0.08,
    depthWrite: false,
  });
  for (let i = 0; i < 6; i++) {
    const c = new THREE.Mesh(new THREE.SphereGeometry(22 + i * 4, 10, 8), cloudMat);
    c.scale.set(2.6, 0.28, 1.4);
    c.position.set(-70 + i * 32, 38 + (i % 2) * 6, -90 - (i % 3) * 12);
    scene.add(c);
  }
}

function spawnZombies() {
  const geo = makeZombieGeometry();
  const mat = new THREE.MeshStandardMaterial({
    vertexColors: true,
    roughness: 0.78,
    metalness: 0.04,
    emissive: 0x6a3c12,
    emissiveIntensity: 0.72,
  });
  zombieMesh = new THREE.InstancedMesh(geo, mat, ZCOUNT);
  zombieMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  zombieMesh.frustumCulled = false;
  zombieMesh.castShadow = true;
  zombieMesh.receiveShadow = true;
  zombieMesh.material.vertexColors = true;
  scene.add(zombieMesh);

  const blobGeo = new THREE.CircleGeometry(0.55, 10);
  blobGeo.rotateX(-Math.PI / 2);
  shadowMesh = new THREE.InstancedMesh(
    blobGeo,
    new THREE.MeshBasicMaterial({ color: 0x000000, transparent: true, opacity: 0.32, depthWrite: false }),
    ZCOUNT,
  );
  shadowMesh.frustumCulled = false;
  shadowMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  scene.add(shadowMesh);

  const eyeGeo = new THREE.SphereGeometry(0.2, 8, 6);
  const eyeMat = new THREE.MeshBasicMaterial({ color: 0xff6622 });
  eyeMesh = new THREE.InstancedMesh(eyeGeo, eyeMat, ZCOUNT * 2);
  eyeMesh.frustumCulled = false;
  eyeMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  scene.add(eyeMesh);

  setupSquads();
  for (let i = 0; i < ZCOUNT; i++) {
    const squad = squadIdForIndex(i);
    const slot = i < CLIMB_N ? i % 5 : i < CLIMB_N + BOW_N ? (i - CLIMB_N) % 5 : (i - CLIMB_N - BOW_N) % 6;
    const form = FORM[slot] || FORM[0];
    const zomb = {
      x: 0,
      z: 0,
      rot: 0,
      y: 0,
      speed: 0.72 + Math.random() * 0.55,
      scale: (i >= CLIMB_N && i < CLIMB_N + BOW_N ? 1.78 : 1.55) + Math.random() * 0.4,
      phase: Math.random() * 6.28,
      dead: false,
      sink: 0,
      hp: 1,
      kind: i < CLIMB_N ? 'climb' : i < CLIMB_N + BOW_N ? 'bow' : 'walk',
      shotCd: 2.8 + Math.random() * 3.2,
      wander: Math.random() * 6.28,
      squad,
      formX: form[0],
      formZ: form[1],
    };
    placeSquadMember(zomb);
    zomb.rot = Math.atan2(TOWER.x - zomb.x, TOWER.z - zomb.z);
    zombies.push(zomb);
    if (i < CLIMB_N) _color.setHSL(0.02, 0.55, 0.42);
    else if (i < CLIMB_N + BOW_N) _color.setHSL(0.07, 0.62, 0.46);
    else _color.setHSL(0.16 + Math.random() * 0.08, 0.5, 0.52 + Math.random() * 0.12);
    zombieMesh.setColorAt(i, _color);
  }
  zombieMesh.instanceColor.needsUpdate = true;

  const gearMat = new THREE.MeshStandardMaterial({
    vertexColors: true,
    roughness: 0.55,
    metalness: 0.08,
    emissive: 0x8a4a12,
    emissiveIntensity: 0.72,
  });
  bowMesh = new THREE.InstancedMesh(makeBowGeometry(), gearMat, BOW_N);
  bowMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  bowMesh.frustumCulled = false;
  bowMesh.castShadow = true;
  scene.add(bowMesh);
  quiverMesh = new THREE.InstancedMesh(makeQuiverGeometry(), gearMat.clone(), BOW_N);
  quiverMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  quiverMesh.frustumCulled = false;
  quiverMesh.castShadow = true;
  scene.add(quiverMesh);
}

function updateZombieVisual(i, t) {
  const z = zombies[i];
  const bob = z.dead ? 0 : Math.sin(t * 2.6 + z.phase) * 0.05;
  const y = z.dead ? (z.y || 0) + 0.22 - z.sink : (z.y || 0) + bob;
  const bodyRot = z.rot + Math.PI;
  dummy.position.set(z.x, y, z.z);
  dummy.rotation.set(z.dead ? -Math.PI / 2 : 0.1, bodyRot, 0);
  dummy.scale.setScalar(z.scale);
  dummy.updateMatrix();
  zombieMesh.setMatrixAt(i, dummy.matrix);

  const ca = Math.cos(bodyRot);
  const sa = Math.sin(bodyRot);
  const face = -0.14;
  const hy = z.dead ? (z.y || 0) + 0.2 : (z.y || 0) + 1.66 * z.scale + bob;
  for (let e = 0; e < 2; e++) {
    const lx = e === 0 ? -0.07 : 0.07;
    const wx = z.x + ca * lx + sa * face;
    const wz = z.z - sa * lx + ca * face;
    dummy.position.set(wx, hy, wz);
    dummy.rotation.set(0, 0, 0);
    dummy.scale.setScalar(z.dead ? 0.001 : z.scale);
    dummy.updateMatrix();
    eyeMesh.setMatrixAt(i * 2 + e, dummy.matrix);
  }
  if (shadowMesh) {
    dummy.position.set(z.x, (z.y || 0) + 0.04, z.z);
    dummy.rotation.set(0, 0, 0);
    dummy.scale.set(z.dead ? 0.001 : z.scale * 1.15, 1, z.dead ? 0.001 : z.scale * 0.7);
    dummy.updateMatrix();
    shadowMesh.setMatrixAt(i, dummy.matrix);
  }
  if (z.kind === 'bow' && bowMesh && quiverMesh) {
    const bi = i - CLIMB_N;
    if (z.dead) {
      dummy.position.set(0, -30, 0);
      dummy.rotation.set(0, 0, 0);
      dummy.scale.setScalar(0.001);
      dummy.updateMatrix();
      bowMesh.setMatrixAt(bi, dummy.matrix);
      quiverMesh.setMatrixAt(bi, dummy.matrix);
    } else {
      dummy.position.set(z.x, y, z.z);
      dummy.rotation.set(0.1, bodyRot, 0);
      dummy.scale.setScalar(z.scale);
      dummy.updateMatrix();
      quiverMesh.setMatrixAt(bi, dummy.matrix);
      const fwdX = Math.sin(z.rot);
      const fwdZ = Math.cos(z.rot);
      dummy.position.set(z.x + fwdX * 0.42 * z.scale, y + 1.2 * z.scale, z.z + fwdZ * 0.42 * z.scale);
      dummy.rotation.set(0.04, bodyRot, 0);
      dummy.scale.setScalar(z.scale * 1.58);
      dummy.updateMatrix();
      bowMesh.setMatrixAt(bi, dummy.matrix);
    }
  }
}

function killZombie(i, head) {
  const z = zombies[i];
  if (z.dead) return;
  z.dead = true;
  player.kills += 1;
  audio.hit(head);
  el.kills.textContent = String(player.kills);
  showHitmark(head);
  if (player.kills >= ZCOUNT) win(true);
}

function showHitmark(head) {
  el.hitmark.style.opacity = '1';
  el.hitmark.style.transform = head ? 'scale(1.4)' : 'scale(1)';
  clearTimeout(showHitmark._t);
  showHitmark._t = setTimeout(() => {
    el.hitmark.style.opacity = '0';
  }, 120);
}

function shoot() {
  if (!playing || ended) return;
  if (gun.busy > 0) return;
  if (gun.mag <= 0) {
    audio.empty();
    toast('空仓 · 换弹');
    return;
  }
  gun.mag -= 1;
  gun.recoil = 0.085;
  gun.mode = 'bolt';
  gun.busy = BOLT_TIME;
  audio.gunshot();
  setTimeout(() => audio.bolt(), 180);
  flashMuzzle();
  hud();

  camera.getWorldPosition(_v);
  camera.getWorldDirection(_v2);
  _ray.set(_v, _v2);

  let best = null;
  let bestDist = 1e9;
  let part = 'body';
  for (let i = 0; i < ZCOUNT; i++) {
    const z = zombies[i];
    if (z.dead) continue;
    const s = z.scale;
    _sphere.center.set(z.x, (z.y || 0) + 1.64 * s, z.z);
    _sphere.radius = 0.17 * s;
    if (_ray.intersectSphere(_sphere, _hit)) {
      const d = _hit.distanceTo(_v);
      if (d < bestDist) {
        bestDist = d;
        best = i;
        part = 'head';
      }
    }
    _sphere.center.set(z.x, (z.y || 0) + 1.05 * s, z.z);
    _sphere.radius = 0.34 * s;
    if (_ray.intersectSphere(_sphere, _hit)) {
      const d = _hit.distanceTo(_v);
      if (d < bestDist) {
        bestDist = d;
        best = i;
        part = 'body';
      }
    }
  }

  let end = _v.clone().addScaledVector(_v2, 220);
  if (best !== null) {
    end = _v.clone().addScaledVector(_v2, bestDist);
    killZombie(best, part === 'head');
    if (part === 'head') toast('爆头');
  } else {
    const plane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);
    if (_ray.intersectPlane(plane, _hit)) end.copy(_hit);
  }
  drawTracer(_v.clone().addScaledVector(_v2, 1.2), end);

  if (gun.mag <= 0 && gun.reserve > 0) {
    setTimeout(() => {
      if (gun.mag <= 0) reload();
    }, BOLT_TIME * 1000 + 80);
  }
}

function reload() {
  if (!playing || gun.busy > 0) return;
  if (gun.mag >= MAG_SIZE || gun.reserve <= 0) return;
  gun.mode = 'reload';
  gun.busy = RELOAD_TIME;
  toast('装填弹夹');
  audio.bolt();
  hud();
  setTimeout(() => {
    const need = MAG_SIZE - gun.mag;
    const take = Math.min(need, gun.reserve);
    gun.mag += take;
    gun.reserve -= take;
    gun.mode = 'ready';
    hud();
  }, RELOAD_TIME * 1000 - 50);
}

function flashMuzzle() {
  muzzleFlash.visible = true;
  muzzleFlash.scale.setScalar(0.8 + Math.random() * 0.5);
  setTimeout(() => {
    muzzleFlash.visible = false;
  }, 45);
}

function drawTracer(a, b) {
  const pos = tracerLine.geometry.attributes.position;
  pos.setXYZ(0, a.x, a.y, a.z);
  pos.setXYZ(1, b.x, b.y, b.z);
  pos.needsUpdate = true;
  tracerLine.visible = true;
  clearTimeout(drawTracer._t);
  drawTracer._t = setTimeout(() => {
    tracerLine.visible = false;
  }, 70);
}

function setAds(on) {
  if (on && !look.ads) {
    look.hipPitch = look.pitch;
    look.pitch = -0.42;
  } else if (!on && look.ads && look.hipPitch != null) {
    look.pitch = look.hipPitch;
  }
  look.ads = on;
  el.scope.classList.toggle('on', on);
  el.reticle.style.display = on ? 'block' : 'none';
  el.btnScope.classList.toggle('on', on);
  document.body.classList.toggle('ads', on);
}

function hud() {
  el.mag.textContent = String(gun.mag);
  el.reserve.textContent = String(gun.reserve);
  el.hpFill.style.width = `${Math.max(0, player.hp)}%`;
  const st = {
    ready: '待击发',
    bolt: '上膛…',
    reload: '换弹…',
  };
  el.state.textContent = gun.mag === 0 && gun.mode === 'ready' ? '空仓' : st[gun.mode] || '待击发';
}

function win(ok) {
  if (ended) return;
  ended = true;
  playing = false;
  el.end.style.display = 'flex';
  el.endTitle.textContent = ok ? '全歼' : '失守';
  el.endDesc.textContent = ok
    ? `100 只丧尸已清空。剩余弹药 ${gun.mag + gun.reserve} 发。`
    : `你被丧尸打倒了。击杀 ${player.kills} / 100。`;
}

function hurtPlayer(amount) {
  if (player.spawnProt > 0 || ended) return;
  player.hp -= amount;
  el.hurt.style.opacity = '0.6';
  if (player.hp <= 0) {
    player.hp = 0;
    hud();
    win(false);
  }
}

function fireArrow(z) {
  if (arrows.length >= ARROW_MAX) return;
  const fwdX = Math.sin(z.rot);
  const fwdZ = Math.cos(z.rot);
  const sx = z.x + fwdX * 0.78 * z.scale;
  const sy = (z.y || 0) + 1.28 * z.scale;
  const sz = z.z + fwdZ * 0.78 * z.scale;
  const tx = player.x + (Math.random() - 0.5) * 3.4;
  const ty = player.y + 1.2 + (Math.random() - 0.5) * 1.1;
  const tz = player.z + (Math.random() - 0.5) * 3.4;
  const dx = tx - sx;
  const dy = ty - sy;
  const dz = tz - sz;
  const dist = Math.hypot(dx, dz);
  const speed = 26;
  const flight = Math.max(0.45, dist / speed);
  const g = 16;
  arrows.push({
    x: sx,
    y: sy,
    z: sz,
    vx: dx / flight,
    vy: dy / flight + 0.5 * g * flight,
    vz: dz / flight,
    life: 7.4,
  });
  audio.bow();
}

function updateArrows(dt) {
  const g = 16;
  for (let i = arrows.length - 1; i >= 0; i--) {
    const a = arrows[i];
    a.vy -= g * dt;
    a.x += a.vx * dt;
    a.y += a.vy * dt;
    a.z += a.vz * dt;
    a.life -= dt;
    const hit = Math.hypot(a.x - player.x, a.z - player.z) < 0.7 && Math.abs(a.y - (player.y + 1.1)) < 1.15;
    if (hit) {
      hurtPlayer(4);
      audio.arrowHit();
      arrows.splice(i, 1);
      continue;
    }
    if (a.life <= 0 || a.y < 0.05) arrows.splice(i, 1);
  }
  if (!arrowMesh) return;
  for (let i = 0; i < ARROW_MAX; i++) {
    const a = arrows[i];
    if (!a) {
      dummy.position.set(0, -20, 0);
      dummy.scale.setScalar(0.001);
    } else {
      dummy.position.set(a.x, a.y, a.z);
      dummy.scale.set(2.3, 2.3, 2.6);
      dummy.lookAt(a.x + a.vx, a.y + a.vy, a.z + a.vz);
      dummy.rotateY(Math.PI);
    }
    dummy.updateMatrix();
    arrowMesh.setMatrixAt(i, dummy.matrix);
  }
  arrowMesh.instanceMatrix.needsUpdate = true;
}

function updateZombieAI(z, dt) {
  z.y = z.y || 0;
  const sq = squads[z.squad];
  if (z.kind === 'climb') {
    const assaulting = z.squad === assaultSquad || z.y > 0.4;
    if (!assaulting) {
      const tx = (sq ? sq.x : z.x) + z.formX;
      const tz = (sq ? sq.z : z.z) + z.formZ;
      z.rot = Math.atan2(TOWER.x - z.x, TOWER.z - z.z);
      moveToward(z, tx, tz, z.speed * 0.85, dt);
      separateZombie(z, dt);
      return;
    }
    if (z.y < PLAT_Y - 0.2) {
      const dx = LADDER.x - z.x;
      const dz = LADDER.z - z.z;
      const dist = Math.hypot(dx, dz);
      z.rot = Math.atan2(dx, dz);
      if (dist > 0.7) {
        z.x += (dx / dist) * z.speed * 1.15 * dt;
        z.z += (dz / dist) * z.speed * 1.15 * dt;
      } else {
        z.y = Math.min(PLAT_Y, z.y + 3.4 * dt);
        z.x = LADDER.x;
        z.z = LADDER.z;
      }
    } else {
      z.y = PLAT_Y;
      const dx = player.x - z.x;
      const dz = player.z - z.z;
      const dist = Math.hypot(dx, dz);
      z.rot = Math.atan2(dx, dz);
      if (dist > 1.15) {
        z.x += (dx / dist) * z.speed * dt;
        z.z += (dz / dist) * z.speed * dt;
      }
      const pr = Math.hypot(z.x - TOWER.x, z.z - TOWER.z);
      if (pr > PLAT_R) {
        z.x = TOWER.x + (z.x - TOWER.x) * (PLAT_R / pr);
        z.z = TOWER.z + (z.z - TOWER.z) * (PLAT_R / pr);
      }
    }
    return;
  }
  if (z.kind === 'bow') {
    const dx = player.x - z.x;
    const dz = player.z - z.z;
    const dist = Math.hypot(dx, dz);
    z.rot = Math.atan2(dx, dz);
    const tx = (sq ? sq.x : z.x) + z.formX;
    const tz = (sq ? sq.z : z.z) + z.formZ;
    if (dist < BOW_KEEP_MIN) {
      z.x -= (dx / dist) * z.speed * 0.85 * dt;
      z.z -= (dz / dist) * z.speed * 0.85 * dt;
    } else {
      moveToward(z, tx, tz, z.speed * 0.8, dt);
    }
    separateZombie(z, dt);
    z.shotCd -= dt;
    if (z.shotCd <= 0 && dist < 190 && dist > 36 && arrows.length < 14) {
      fireArrow(z);
      z.shotCd = 3.6 + Math.random() * 2.4;
    }
    return;
  }
  const tx = (sq ? sq.x : z.x) + z.formX;
  const tz = (sq ? sq.z : z.z) + z.formZ;
  z.rot = Math.atan2(player.x - z.x, player.z - z.z);
  moveToward(z, tx, tz, z.speed, dt);
  if (player.y >= 10) {
    const td = Math.hypot(z.x - TOWER.x, z.z - TOWER.z);
    if (td < WALK_KEEP && td > 1e-4) {
      z.x += ((z.x - TOWER.x) / td) * z.speed * 0.9 * dt;
      z.z += ((z.z - TOWER.z) / td) * z.speed * 0.9 * dt;
    }
  }
  separateZombie(z, dt);
}

function damage(dt) {
  if (player.spawnProt > 0) {
    player.spawnProt -= dt;
    el.hurt.style.opacity = '0';
    return;
  }
  let touching = 0;
  for (const z of zombies) {
    if (z.dead) continue;
    const dy = Math.abs((z.y || 0) - player.y);
    const d = Math.hypot(z.x - player.x, z.z - player.z);
    if (d < 1.55 && dy < 2.1) touching += 1;
  }
  if (touching > 0) {
    hurtPlayer(touching * 8 * dt);
    el.hurt.style.opacity = String(Math.min(0.75, touching * 0.2 + 0.2));
  } else if (parseFloat(el.hurt.style.opacity || '0') > 0) {
    el.hurt.style.opacity = '0';
  }
  hud();
}

function updateRange() {
  if (!look.ads) {
    el.rangeTag.textContent = '';
    return;
  }
  camera.getWorldPosition(_v);
  camera.getWorldDirection(_v2);
  _ray.set(_v, _v2);
  let best = 1e9;
  for (let i = 0; i < ZCOUNT; i++) {
    const z = zombies[i];
    if (z.dead) continue;
    _sphere.center.set(z.x, (z.y || 0) + 1.2 * z.scale, z.z);
    _sphere.radius = 0.45 * z.scale;
    if (_ray.intersectSphere(_sphere, _hit)) {
      const d = _hit.distanceTo(_v);
      if (d < best) best = d;
    }
  }
  el.rangeTag.textContent = best < 1e8 ? `4× · ${best.toFixed(0)} m` : '4× · — m';
}

function tick() {
  requestAnimationFrame(tick);
  const dt = Math.min(0.033, clock.getDelta());
  const t = clock.elapsedTime;

  look.fov += ((look.ads ? FOV_ADS : FOV_HIP) - look.fov) * Math.min(1, dt * 10);
  camera.fov = look.fov;
  camera.updateProjectionMatrix();

  const hipMax = player.y > 12 ? -0.18 : 0.42;
  const hipMin = player.y > 12 ? -1.38 : -1.2;
  look.pitch = THREE.MathUtils.clamp(look.pitch, look.ads ? -1.15 : hipMin, look.ads ? 0.12 : hipMax);
  gun.recoil *= Math.pow(0.02, dt);
  pitchObj.rotation.x = look.pitch - gun.recoil;
  yawObj.rotation.y = look.yaw;
  if (playing && !ended) updatePlayer(dt, t);
  else if (yawObj) yawObj.position.set(player.x, player.y + 1.56, player.z);

  if (weapon) {
    weapon.rotation.x = gun.recoil * 2.2;
    const bolt = weapon.userData.bolt;
    if (bolt) {
      const p = gun.mode === 'bolt' ? Math.sin((1 - gun.busy / BOLT_TIME) * Math.PI) : 0;
      bolt.position.z = -0.08 + p * 0.07;
    }
  }

  scene.traverse((o) => {
    if (o.userData.fire) {
      o.scale.setScalar(0.85 + Math.sin(t * 9) * 0.18);
    }
  });

  updateTitan(t);

  if (fireflies) {
    const p = fireflies.geometry.attributes.position;
    const b = fireflies.userData.base;
    for (let i = 0; i < p.count; i++) {
      p.setY(i, b[i * 3 + 1] + Math.sin(t * 1.8 + i) * 0.35);
      p.setX(i, b[i * 3] + Math.sin(t * 0.6 + i * 0.4) * 0.4);
    }
    p.needsUpdate = true;
  }

  if (playing && !ended) {
    if (gun.busy > 0) {
      gun.busy -= dt;
      if (gun.busy <= 0) {
        gun.busy = 0;
        gun.mode = 'ready';
        hud();
      }
    }
    updateSquads(dt, t);
    for (let i = 0; i < ZCOUNT; i++) {
      const z = zombies[i];
      if (z.dead) {
        z.sink = Math.min(1.2, z.sink + dt * 0.25);
      } else {
        updateZombieAI(z, dt);
      }
      updateZombieVisual(i, t);
    }
    zombieMesh.instanceMatrix.needsUpdate = true;
    eyeMesh.instanceMatrix.needsUpdate = true;
    if (shadowMesh) shadowMesh.instanceMatrix.needsUpdate = true;
    if (bowMesh) bowMesh.instanceMatrix.needsUpdate = true;
    if (quiverMesh) quiverMesh.instanceMatrix.needsUpdate = true;
    updateArrows(dt);
    damage(dt);
    updateRange();
  }

  renderer.render(scene, camera);
}

function onPointerDown(e) {
  audio.unlock();
  if (e.target.closest('[data-ui]')) return;
  if (e.button === 2) {
    setAds(true);
    return;
  }
  const touch = e.pointerType === 'touch' || e.pointerType === 'pen';
  if (touch && e.clientX < innerWidth * 0.42) {
    input.stickId = e.pointerId;
    applyStick(e);
    return;
  }
  input.look = true;
  input.pid = e.pointerId;
  input.lx = e.clientX;
  input.ly = e.clientY;
  try {
    canvas.setPointerCapture(e.pointerId);
  } catch (err) {
    /* ignore */
  }
}

function onPointerMove(e) {
  if (input.stickId === e.pointerId) {
    applyStick(e);
    return;
  }
  if (!input.look || e.pointerId !== input.pid) return;
  const dx = e.clientX - input.lx;
  const dy = e.clientY - input.ly;
  input.lx = e.clientX;
  input.ly = e.clientY;
  const s = input.sens * (look.ads ? 0.28 : 1);
  look.yaw -= dx * s;
  look.pitch -= dy * s;
  const hipMax = player.y > 12 ? -0.18 : 0.42;
  const hipMin = player.y > 12 ? -1.38 : -1.2;
  look.pitch = THREE.MathUtils.clamp(look.pitch, look.ads ? -1.15 : hipMin, look.ads ? 0.12 : hipMax);
}

function onPointerUp(e) {
  if (e.button === 2) {
    setAds(false);
    return;
  }
  if (e.pointerId === input.stickId) resetStickKnob();
  if (e.pointerId === input.pid) input.look = false;
}

function bindInput() {
  window.addEventListener('pointerdown', () => audio.unlock(), true);
  window.addEventListener('pointerdown', onPointerDown);
  window.addEventListener('pointermove', onPointerMove);
  window.addEventListener('pointerup', onPointerUp);
  window.addEventListener('pointercancel', onPointerUp);
  window.addEventListener('contextmenu', (e) => e.preventDefault());
  window.addEventListener('keydown', (e) => {
    input.keys[e.code] = true;
    if (!playing) return;
    if (e.code === 'KeyR') reload();
    if (e.code === 'Space') {
      e.preventDefault();
      tryJump();
    }
    if (e.code === 'KeyF') {
      e.preventDefault();
      shoot();
    }
    if (e.code === 'KeyE' || e.code === 'KeyQ' || e.code === 'ShiftRight') setAds(!look.ads);
  });
  window.addEventListener('keyup', (e) => {
    input.keys[e.code] = false;
  });
  window.addEventListener('mousedown', (e) => {
    if (!playing) return;
    if (e.button === 0 && !e.target.closest('[data-ui]')) shoot();
  });
  const stick = $('stickWrap');
  if (stick) {
    stick.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      e.stopPropagation();
      audio.unlock();
      input.stickId = e.pointerId;
      applyStick(e);
      try {
        stick.setPointerCapture(e.pointerId);
      } catch (err) {
        /* ignore */
      }
    });
    stick.addEventListener('pointermove', (e) => {
      if (input.stickId === e.pointerId) applyStick(e);
    });
    stick.addEventListener('pointerup', (e) => {
      if (e.pointerId === input.stickId) resetStickKnob();
    });
    stick.addEventListener('pointercancel', () => resetStickKnob());
  }
  $('btnFire').addEventListener('pointerdown', (e) => {
    e.preventDefault();
    e.stopPropagation();
    audio.unlock();
    shoot();
  });
  $('btnScope').addEventListener('pointerdown', (e) => {
    e.preventDefault();
    e.stopPropagation();
    audio.unlock();
    setAds(!look.ads);
  });
  $('btnReload').addEventListener('pointerdown', (e) => {
    e.preventDefault();
    e.stopPropagation();
    audio.unlock();
    reload();
  });
  $('btnJump').addEventListener('pointerdown', (e) => {
    e.preventDefault();
    e.stopPropagation();
    audio.unlock();
    tryJump();
  });
}

function resize() {
  const w = innerWidth;
  const h = innerHeight;
  camera.aspect = w / h;
  camera.updateProjectionMatrix();
  renderer.setSize(w, h, false);
}

function initWorld() {
  renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
  renderer.setPixelRatio(Math.min(devicePixelRatio || 1, 2));
  renderer.setSize(innerWidth, innerHeight, false);
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.28;
  renderer.setClearColor(0x1a0c08);
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;

  scene = new THREE.Scene();
  scene.fog = new THREE.FogExp2(0x6a3a1c, 0.00135);
  scene.background = new THREE.Color(0x2a140c);

  camera = new THREE.PerspectiveCamera(FOV_HIP, innerWidth / innerHeight, 0.12, 720);
  yawObj = new THREE.Object3D();
  pitchObj = new THREE.Object3D();
  player.x = TOWER.x;
  player.y = PLAT_Y;
  player.z = TOWER.z - 1.2;
  player.vy = 0;
  yawObj.position.set(player.x, player.y + 1.56, player.z);
  yawObj.add(pitchObj);
  pitchObj.add(camera);
  camera.position.copy(CAM_HIP);
  scene.add(yawObj);
  look.yaw = 0;
  look.pitch = -0.62;

  scene.add(new THREE.HemisphereLight(0xffd8b8, 0x243018, 0.78));
  scene.add(new THREE.AmbientLight(0xffb070, 0.16));
  const moon = new THREE.DirectionalLight(0x8899cc, 0.22);
  moon.position.set(-50, 80, 30);
  scene.add(moon);
  const sunL = new THREE.DirectionalLight(0xffb060, 1.55);
  sunL.position.set(70, 48, -90);
  sunL.castShadow = true;
  sunL.shadow.mapSize.set(1024, 1024);
  sunL.shadow.camera.near = 10;
  sunL.shadow.camera.far = 220;
  sunL.shadow.camera.left = -70;
  sunL.shadow.camera.right = 70;
  sunL.shadow.camera.top = 70;
  sunL.shadow.camera.bottom = -70;
  sunL.shadow.bias = -0.0008;
  sunL.target.position.set(TOWER.x, 0, TOWER.z - 20);
  scene.add(sunL);
  scene.add(sunL.target);
  const fillDown = new THREE.DirectionalLight(0xffe0b8, 0.42);
  fillDown.position.set(8, 90, 16);
  scene.add(fillDown);
  const faceLight = new THREE.DirectionalLight(0xffd0a0, 0.38);
  faceLight.position.set(-10, 30, 80);
  scene.add(faceLight);
  const towerLamp = new THREE.PointLight(0xffd9a0, 2.8, 26);
  towerLamp.position.set(TOWER.x, PLAT_Y + 1.4, TOWER.z);
  scene.add(towerLamp);
  const heroFill = new THREE.PointLight(0xffe0b8, 1.2, 8);
  heroFill.position.set(0.15, 1.7, 1.4);
  yawObj.add(heroFill);
  const gunLight = new THREE.PointLight(0xffe0b0, 0.55, 4);
  gunLight.position.set(0.2, -0.05, -0.3);
  pitchObj.add(gunLight);

  addSky();
  addGround();
  addForest();
  addTower();
  titan = makeTitan();
  scene.add(titan);
  addCars();
  addAtmosphere();
  spawnZombies();

  hero = makeHero();
  scene.add(hero);
  hero.position.set(player.x, player.y, player.z);
  heroShadow = new THREE.Mesh(
    new THREE.CircleGeometry(0.7, 14),
    new THREE.MeshBasicMaterial({ color: 0x000000, transparent: true, opacity: 0.38, depthWrite: false }),
  );
  heroShadow.rotation.x = -Math.PI / 2;
  heroShadow.position.set(player.x, player.y + 0.03, player.z);
  scene.add(heroShadow);

  arrowMesh = new THREE.InstancedMesh(
    makeArrowGeometry(),
    new THREE.MeshStandardMaterial({
      vertexColors: true,
      roughness: 0.42,
      metalness: 0.18,
      emissive: 0x4a3010,
      emissiveIntensity: 0.55,
    }),
    ARROW_MAX,
  );
  arrowMesh.frustumCulled = false;
  arrowMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  scene.add(arrowMesh);

  weapon = makeWeapon();
  pitchObj.add(weapon);
  weapon.visible = false;
  muzzleFlash = new THREE.Mesh(
    new THREE.SphereGeometry(0.08, 8, 8),
    new THREE.MeshBasicMaterial({ color: 0xffeeaa, transparent: true, opacity: 0.95 }),
  );
  muzzleFlash.position.set(0.18, -0.1, -0.95);
  muzzleFlash.visible = false;
  weapon.add(muzzleFlash);

  const tg = new THREE.BufferGeometry();
  tg.setAttribute('position', new THREE.BufferAttribute(new Float32Array(6), 3));
  tracerLine = new THREE.Line(tg, new THREE.LineBasicMaterial({ color: 0xffe089 }));
  tracerLine.visible = false;
  scene.add(tracerLine);

  window.addEventListener('resize', resize);
  bindInput();
  hud();
  const t0 = 0;
  for (let i = 0; i < ZCOUNT; i++) updateZombieVisual(i, t0);
  zombieMesh.instanceMatrix.needsUpdate = true;
  eyeMesh.instanceMatrix.needsUpdate = true;
  if (shadowMesh) shadowMesh.instanceMatrix.needsUpdate = true;
  if (bowMesh) bowMesh.instanceMatrix.needsUpdate = true;
  if (quiverMesh) quiverMesh.instanceMatrix.needsUpdate = true;
  tick();
}

let worldReady = false;
let startLock = false;

function startGame(ev) {
  if (ev) {
    ev.preventDefault();
    ev.stopPropagation();
  }
  if (!worldReady) {
    window.__tower.queued = true;
    const b = $('btnStart');
    if (b) b.textContent = '加载中…';
    return;
  }
  if (startLock) return;
  startLock = true;
  el.start.style.display = 'none';
  el.start.classList.add('off');
  playing = true;
  ended = false;
  player.spawnProt = 6.2;
  audio.unlock();
  audio.startCue();
}

function resetGame() {
  player.hp = 100;
  player.kills = 0;
  gun.mag = MAG_SIZE;
  gun.reserve = RESERVE0;
  gun.busy = 0;
  gun.mode = 'ready';
  ended = false;
  playing = true;
  player.x = TOWER.x;
  player.y = PLAT_Y;
  player.z = TOWER.z - 1.2;
  player.vy = 0;
  player.onGround = true;
  player.spawnProt = 6.2;
  arrows.length = 0;
  look.yaw = 0;
  look.pitch = -0.62;
  resetStickKnob();
  el.end.style.display = 'none';
  el.kills.textContent = '0';
  setAds(false);
  setupSquads();
  for (let i = 0; i < ZCOUNT; i++) {
    const z = zombies[i];
    z.dead = false;
    z.sink = 0;
    z.hp = 1;
    z.y = 0;
    z.shotCd = 2.8 + Math.random() * 3.2;
    placeSquadMember(z);
    z.rot = Math.atan2(TOWER.x - z.x, TOWER.z - z.z);
  }
  hud();
}

$('btnStart').addEventListener('pointerdown', startGame);
$('btnStart').addEventListener('pointerup', startGame);
$('btnStart').addEventListener('click', startGame);
$('btnAgain').addEventListener('pointerup', (e) => {
  e.preventDefault();
  resetGame();
});
$('btnAgain').addEventListener('click', (e) => {
  e.preventDefault();
  resetGame();
});
window.__tower.start = startGame;
window.__tower.unlock = () => audio.unlock();

try {
  initWorld();
  worldReady = true;
  if (window.__tower.queued) startGame();
} catch (err) {
  const b = $('btnStart');
  if (b) b.textContent = '加载失败，刷新重试';
  console.error(err);
}
