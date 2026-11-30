import * as THREE from "three";
import { RGBELoader } from "three/addons/loaders/RGBELoader.js";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import { MeshoptDecoder } from "three/addons/libs/meshopt_decoder.module.js";
import { RoundedBoxGeometry } from "three/addons/geometries/RoundedBoxGeometry.js";
import { RectAreaLightUniformsLib } from "three/addons/lights/RectAreaLightUniformsLib.js";
import { COLORS, ANCHORS } from "./config.js";

const TEX = "assets/textures";
const HDR = "assets/hdr";
const PROPS = "assets/models/props";

function loadTexture(url, repeat = 1, colorSpace = null) {
  const t = new THREE.TextureLoader().load(url);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.repeat.set(repeat, repeat);
  t.anisotropy = 8;
  if (colorSpace) t.colorSpace = colorSpace;
  return t;
}

function pbrMaterial(folder, { repeat = 4, color = 0xffffff, metal = false, rough = null } = {}) {
  const mat = new THREE.MeshPhysicalMaterial({
    color,
    map: loadTexture(`${TEX}/${folder}/diffuse_1k.jpg`, repeat, THREE.SRGBColorSpace),
    normalMap: loadTexture(`${TEX}/${folder}/nor_gl_1k.jpg`, repeat),
    roughnessMap: loadTexture(`${TEX}/${folder}/rough_1k.jpg`, repeat),
    aoMap: loadTexture(`${TEX}/${folder}/arm_1k.jpg`, repeat),
    roughness: rough ?? 0.7,
    metalness: metal ? 0.85 : 0.04,
    envMapIntensity: 1.0,
  });
  if (metal) {
    const m = loadTexture(`${TEX}/${folder}/metal_1k.jpg`, repeat);
    mat.metalnessMap = m;
  }
  mat.normalScale = new THREE.Vector2(0.7, 0.7);
  return mat;
}

function roundedBox(w, h, d, r, mat) {
  const g = new RoundedBoxGeometry(w, h, d, 4, Math.min(r, Math.min(w, h, d) * 0.25));
  const m = new THREE.Mesh(g, mat);
  m.castShadow = m.receiveShadow = true;
  return m;
}

function neonSign(text, color, width = 3.6) {
  const c = document.createElement("canvas");
  c.width = 1024; c.height = 256;
  const ctx = c.getContext("2d");
  ctx.clearRect(0, 0, 1024, 256);
  ctx.font = "800 150px 'Exo 2', sans-serif";
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.shadowColor = color;
  ctx.shadowBlur = 36;
  ctx.fillStyle = color;
  ctx.fillText(text, 512, 136);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  const mat = new THREE.MeshPhysicalMaterial({
    map: tex, transparent: true, depthWrite: false,
    emissive: new THREE.Color(color), emissiveMap: tex, emissiveIntensity: 1.8,
    roughness: 0.35, metalness: 0.1,
  });
  const mesh = new THREE.Mesh(new THREE.PlaneGeometry(width, width * 0.25), mat);
  const glow = new THREE.PointLight(color, 4, 8, 2);
  glow.position.z = 0.4;
  mesh.add(glow);
  return mesh;
}

function proceduralRack() {
  const g = new THREE.Group();
  const metal = pbrMaterial("metal_plate", { repeat: 2, metal: true, color: 0x22262c, rough: 0.35 });
  const cab = roundedBox(0.7, 2.05, 0.85, 0.02, metal);
  cab.position.y = 1.025;
  g.add(cab);
  const glass = new THREE.MeshPhysicalMaterial({
    color: 0x89a0b8, metalness: 0.1, roughness: 0.05, transmission: 0.7,
    thickness: 0.03, transparent: true, opacity: 0.85, envMapIntensity: 1.4,
  });
  const door = new THREE.Mesh(new THREE.PlaneGeometry(0.55, 1.8), glass);
  door.position.set(0, 1.05, 0.44);
  g.add(door);
  for (let i = 0; i < 10; i++) {
    const unit = roundedBox(0.58, 0.14, 0.7, 0.01, metal);
    unit.position.set(0, 0.28 + i * 0.17, 0.02);
    g.add(unit);
    const ledCol = i % 3 === 0 ? 0x3ad07a : i % 3 === 1 ? 0x32d0ff : 0xffa440;
    const led = new THREE.Mesh(
      new THREE.SphereGeometry(0.015, 8, 8),
      new THREE.MeshStandardMaterial({ color: ledCol, emissive: ledCol, emissiveIntensity: 2.2 })
    );
    led.position.set(0.24, 0.28 + i * 0.17, 0.38);
    led.userData.pulse = Math.random() * 6;
    g.add(led);
    g.userData.leds = g.userData.leds || [];
    g.userData.leds.push(led);
  }
  return g;
}

async function loadGLB(loader, url) {
  return new Promise((resolve, reject) => {
    loader.load(url, resolve, undefined, reject);
  });
}

function normalizeProp(root, targetHeight) {
  const box = new THREE.Box3().setFromObject(root);
  const size = new THREE.Vector3();
  box.getSize(size);
  const h = Math.max(size.y, 0.001);
  const s = targetHeight / h;
  root.scale.multiplyScalar(s);
  box.setFromObject(root);
  root.position.y -= box.min.y;
  root.traverse((o) => {
    if (o.isMesh) {
      o.castShadow = true;
      o.receiveShadow = true;
      if (o.material) {
        o.material.envMapIntensity = 1.1;
        o.material.needsUpdate = true;
      }
    }
  });
  return root;
}

export async function buildOffice(scene, renderer, onProgress = () => {}) {
  RectAreaLightUniformsLib.init();
  const blockers = [];
  const rackLights = [];
  const deskScreens = [];
  const props = {};

  onProgress(0.05, "Loading environment…");
  const rgbe = new RGBELoader();
  const [nightHdr, studioHdr] = await Promise.all([
    rgbe.loadAsync(`${HDR}/modern_buildings_night_2k.hdr`),
    rgbe.loadAsync(`${HDR}/studio_small_08_2k.hdr`),
  ]);
  nightHdr.mapping = THREE.EquirectangularReflectionMapping;
  studioHdr.mapping = THREE.EquirectangularReflectionMapping;
  const pmrem = new THREE.PMREMGenerator(renderer);
  const env = pmrem.fromEquirectangular(studioHdr).texture;
  scene.environment = env;
  scene.environmentIntensity = 0.7;
  scene.background = new THREE.Color(0x070b14);
  scene.backgroundBlurriness = 0;
  pmrem.dispose();

  const root = new THREE.Group();
  scene.add(root);

  // Floor
  const floorMat = pbrMaterial("herringbone_parquet", { repeat: 8, color: 0xb89a78, rough: 0.9 });
  floorMat.aoMapIntensity = 0.9;
  floorMat.envMapIntensity = 0.14;
  floorMat.roughness = 0.94;
  floorMat.metalness = 0.0;
  floorMat.roughnessMap = null;
  const floor = new THREE.Mesh(new THREE.PlaneGeometry(30, 24), floorMat);
  floor.rotation.x = -Math.PI / 2;
  floor.receiveShadow = true;
  root.add(floor);

  // City backdrop beyond the windows
  const city = new THREE.Mesh(
    new THREE.SphereGeometry(28, 48, 32, 0, Math.PI * 2, 0, Math.PI * 0.55),
    new THREE.MeshBasicMaterial({ map: nightHdr, side: THREE.BackSide, depthWrite: false, color: 0x5a6574, toneMapped: true })
  );
  city.position.y = 2;
  root.add(city);

  // Walls with window bays
  const wallMat = pbrMaterial("clay_plaster", { repeat: 6, color: 0x1c2430, rough: 0.7 });
  wallMat.color.set(0x1a222c);
  const concrete = pbrMaterial("brushed_concrete", { repeat: 5, color: 0x2a3340, rough: 0.65 });
  const metal = pbrMaterial("metal_plate", { repeat: 3, metal: true, color: 0x2a3038, rough: 0.3 });

  function wallBox(w, h, d, x, y, z, mat = wallMat, block = true) {
    const m = roundedBox(w, h, d, 0.02, mat);
    m.position.set(x, y, z);
    root.add(m);
    if (block) blockers.push({ minx: x - w / 2, maxx: x + w / 2, minz: z - d / 2, maxz: z + d / 2 });
    return m;
  }

  // Back facade: sill, lintel and columns, with open window bays looking onto the city.
  const wallH = 4.6;
  const glassMat = new THREE.MeshPhysicalMaterial({
    color: 0x9aafc4, metalness: 0.05, roughness: 0.05, transmission: 0.86,
    thickness: 0.03, ior: 1.45, transparent: true, opacity: 0.22,
    envMapIntensity: 1.1, attenuationColor: 0x7a8ea3, attenuationDistance: 3,
  });
  const sill = roundedBox(30.4, 0.46, 0.42, 0.02, wallMat);
  sill.position.set(0, 0.23, 11.2);
  root.add(sill);
  const lintel = roundedBox(30.4, 0.72, 0.42, 0.02, wallMat);
  lintel.position.set(0, 4.24, 11.2);
  root.add(lintel);
  for (const x of [-14.85, -8.4, -2.8, 2.8, 8.4, 14.85]) {
    const col = roundedBox(0.5, 3.55, 0.42, 0.02, wallMat);
    col.position.set(x, 2.23, 11.2);
    root.add(col);
  }
  const winW = 4.6, winH = 3.4;
  for (let i = -2; i <= 2; i++) {
    const x = i * 5.6;
    const frame = roundedBox(winW + 0.1, winH + 0.1, 0.1, 0.015, metal);
    frame.position.set(x, 2.15, 11.12);
    root.add(frame);
    const pane = new THREE.Mesh(new THREE.PlaneGeometry(winW, winH), glassMat);
    pane.position.set(x, 2.15, 11.08);
    root.add(pane);
  }

  // Side walls
  const sideGeo = new THREE.BoxGeometry(0.3, wallH, 24);
  const left = new THREE.Mesh(sideGeo, wallMat);
  left.position.set(-15, wallH / 2, 0);
  left.castShadow = left.receiveShadow = true;
  const right = left.clone();
  right.position.x = 15;
  root.add(left, right);

  // Ceiling soffit (open middle, just a perimeter ring so cameras can look down)
  const soffitMat = concrete;
  for (const [x, z, w, d] of [
    [0, 11.4, 30.6, 0.6],
    [0, -11.4, 30.6, 0.6],
    [-15.15, 0, 0.5, 24],
    [15.15, 0, 0.5, 24],
  ]) {
    const s = new THREE.Mesh(new THREE.BoxGeometry(w, 0.25, d), soffitMat);
    s.position.set(x, 4.7, z);
    root.add(s);
  }

  // Neon floor trims
  function trim(w, d, x, z, color) {
    const m = new THREE.Mesh(
      new THREE.BoxGeometry(w, 0.03, d),
      new THREE.MeshStandardMaterial({ color, emissive: color, emissiveIntensity: 3.2, roughness: 0.25, metalness: 0.3 })
    );
    m.position.set(x, 0.02, z);
    root.add(m);
    const l = new THREE.RectAreaLight(color, 3, Math.max(w, 0.2), Math.max(d, 0.2));
    l.position.set(x, 0.08, z);
    l.lookAt(x, 1, z);
    root.add(l);
  }
  trim(10.6, 0.06, -8.6, 8.05, COLORS.haven);
  trim(10.6, 0.06, -8.6, -8.45, COLORS.haven);
  trim(0.06, 16.6, -13.9, -0.2, COLORS.haven);
  trim(0.06, 16.6, -3.3, -0.2, COLORS.haven);
  trim(9.2, 0.06, 9.4, 8.05, COLORS.oakx);
  trim(9.2, 0.06, 9.4, -8.45, COLORS.oakx);
  trim(0.06, 16.6, 4.8, -0.2, COLORS.oakx);
  trim(0.06, 16.6, 14.0, -0.2, COLORS.oakx);

  const signH = neonSign("HAVENLINE", "#50d2ff", 5.0);
  signH.position.set(-9.2, 3.85, 11.0);
  root.add(signH);
  const signO = neonSign("OAKX", "#ffa440", 3.4);
  signO.position.set(9.4, 3.85, 11.0);
  root.add(signO);
  const signA = neonSign("ALFRED", "#ecbe54", 2.2);
  signA.position.set(7.2, 1.7, -5.2);
  signA.rotation.y = Math.PI / 2;
  root.add(signA);

  // Glass rooms
  function glassRoom(cx, cz, w, d, accent, door = "south") {
    const h = 2.75, t = 0.03, doorW = 1.2;
    const frameMat = new THREE.MeshPhysicalMaterial({
      color: 0x2a3038, metalness: 0.85, roughness: 0.28, emissive: accent, emissiveIntensity: 0.12,
    });
    const pane = new THREE.MeshPhysicalMaterial({
      color: 0xc5d2e0, metalness: 0.04, roughness: 0.04, transmission: 0.88, thickness: 0.02,
      transparent: true, opacity: 0.1, envMapIntensity: 1.15, ior: 1.45,
    });
    const sides = [
      { x: 0, z: d / 2, w, d: t, dir: "north" },
      { x: 0, z: -d / 2, w, d: t, dir: "south" },
      { x: -w / 2, z: 0, w: t, d, dir: "west" },
      { x: w / 2, z: 0, w: t, d, dir: "east" },
    ];
    for (const s of sides) {
      const make = (ww, dd, x, z) => {
        const g = new THREE.Mesh(new THREE.BoxGeometry(ww, h, dd), pane);
        g.position.set(x, h / 2, z);
        root.add(g);
        const top = roundedBox(ww, 0.05, Math.max(dd, 0.06), 0.01, frameMat);
        top.position.set(x, h, z);
        const bot = roundedBox(ww, 0.05, Math.max(dd, 0.06), 0.01, frameMat);
        bot.position.set(x, 0.03, z);
        root.add(top, bot);
      };
      if (s.dir === door) {
        const remain = (s.dir === "north" || s.dir === "south" ? s.w : s.d) - doorW;
        const a = remain / 2;
        if (s.dir === "south" || s.dir === "north") {
          make(a, t, cx + s.x - (s.w / 2 - a / 2), cz + s.z);
          make(a, t, cx + s.x + (s.w / 2 - a / 2), cz + s.z);
          blockers.push({ minx: cx - w / 2, maxx: cx - doorW / 2, minz: cz + s.z - 0.15, maxz: cz + s.z + 0.15 });
          blockers.push({ minx: cx + doorW / 2, maxx: cx + w / 2, minz: cz + s.z - 0.15, maxz: cz + s.z + 0.15 });
        } else {
          make(t, a, cx + s.x, cz + s.z - (s.d / 2 - a / 2));
          make(t, a, cx + s.x, cz + s.z + (s.d / 2 - a / 2));
        }
      } else {
        make(s.w, s.d, cx + s.x, cz + s.z);
        if (s.dir === "west" || s.dir === "east") {
          blockers.push({ minx: cx + s.x - 0.15, maxx: cx + s.x + 0.15, minz: cz - d / 2, maxz: cz + d / 2 });
        } else {
          blockers.push({ minx: cx - w / 2, maxx: cx + w / 2, minz: cz + s.z - 0.15, maxz: cz + s.z + 0.15 });
        }
      }
    }
  }

  glassRoom(-9.3, 7.35, 6.6, 4.6, COLORS.haven, "south");
  glassRoom(8.2, 6.7, 3.6, 4.0, COLORS.oakx, "west");
  glassRoom(12.0, 6.7, 3.4, 4.0, COLORS.oakx, "west");
  glassRoom(10.4, -5.3, 6.6, 5.6, COLORS.lead, "west");

  onProgress(0.35, "Loading furniture…");
  const loader = new GLTFLoader();
  loader.setMeshoptDecoder(MeshoptDecoder);

  async function tryProp(name, file, height, x, z, rot = 0) {
    const candidates = [
      `${PROPS}/${name}.glb`,
      `${PROPS}/${file.replace("-refined.glb",".glb").replace("-preview.glb",".glb")}`,
      `${PROPS}/raw/${file}`,
    ];
    for (const url of candidates) {
      try {
        const gltf = await loadGLB(loader, url);
        const obj = gltf.scene;
        normalizeProp(obj, height);
        obj.position.x = x;
        obj.position.z = z;
        obj.rotation.y = rot;
        root.add(obj);
        props[name] = obj;
        const box = new THREE.Box3().setFromObject(obj);
        blockers.push({ minx: box.min.x, maxx: box.max.x, minz: box.min.z, maxz: box.max.z });
        return obj;
      } catch {
        continue;
      }
    }
    return null;
  }

  // Preferred refined assets, fall back to preview
  const deskJobs = [];
  // Desks sit just in front of each character's chair (ANCHORS.desks).
  const deskPlacements = Object.entries(ANCHORS.desks)
    .filter(([id]) => id !== "compass")
    .map(([id, a]) => {
      const fx = Math.sin(a.rot || 0), fz = Math.cos(a.rot || 0);
      return [id, a.x + fx * 0.85, a.z + fz * 0.85, a.rot || 0];
    });
  const chairPlacements = Object.entries(ANCHORS.desks)
    .filter(([id]) => id !== "compass")
    .map(([id, a]) => [id, a.x, a.z, a.rot || 0]);

  const firstDesk = await tryProp("desk", "desk-refined.glb", 0.85, deskPlacements[0][1], deskPlacements[0][2], deskPlacements[0][3]);
  if (!firstDesk) await tryProp("desk", "desk-preview.glb", 0.85, deskPlacements[0][1], deskPlacements[0][2], deskPlacements[0][3]);
  const deskSrc = props.desk;
  if (deskSrc) {
    props.desks = { loom: deskSrc };
    for (let i = 1; i < deskPlacements.length; i++) {
      const [id, x, z, rot] = deskPlacements[i];
      const clone = deskSrc.clone(true);
      clone.position.set(x, deskSrc.position.y, z);
      clone.rotation.y = rot;
      root.add(clone);
      props.desks[id] = clone;
      const box = new THREE.Box3().setFromObject(clone);
      blockers.push({ minx: box.min.x, maxx: box.max.x, minz: box.min.z, maxz: box.max.z });
    }
  }

  await tryProp("chair", "chair-refined.glb", 1.05, chairPlacements[0][1], chairPlacements[0][2], chairPlacements[0][3] + Math.PI) ||
    await tryProp("chair", "chair-preview.glb", 1.05, chairPlacements[0][1], chairPlacements[0][2], chairPlacements[0][3] + Math.PI);
  if (props.chair) {
    for (let i = 1; i < chairPlacements.length; i++) {
      const [, x, z, rot] = chairPlacements[i];
      const c = props.chair.clone(true);
      c.position.set(x, props.chair.position.y, z);
      c.rotation.y = rot + Math.PI;
      root.add(c);
    }
  }

  await tryProp("conference", "conference_table-refined.glb", 0.78, -8.6, 7.35, 0) ||
    await tryProp("conference", "conference_table-preview.glb", 0.78, -8.6, 7.35, 0);
  await tryProp("plant", "plant-refined.glb", 1.25, -0.2, 8.6, 0) ||
    await tryProp("plant", "plant-preview.glb", 1.25, -0.2, 8.6, 0);
  if (props.plant) {
    const p2 = props.plant.clone(true);
    p2.position.set(5.2, props.plant.position.y, 9.0);
    root.add(p2);
    const p3 = props.plant.clone(true);
    p3.position.set(-13.0, props.plant.position.y, 4.4);
    root.add(p3);
  }
  await tryProp("whiteboard", "whiteboard-refined.glb", 1.9, 3.7, 9.5, 0) ||
    await tryProp("whiteboard", "whiteboard-preview.glb", 1.9, 3.7, 9.5, 0);
  await tryProp("coffee", "coffee-refined.glb", 0.55, 0.3, 9.35, 0) ||
    await tryProp("coffee", "coffee-preview.glb", 0.55, 0.3, 9.35, 0);
  if (props.coffee) {
    // sit the machine on a walnut bar
    const wood = pbrMaterial("dark_wooden_planks", { repeat: 2, color: 0xc4a070 });
    const bar = roundedBox(3.2, 0.9, 0.8, 0.04, wood);
    bar.position.set(0.2, 0.45, 9.4);
    root.add(bar);
    blockers.push({ minx: -1.5, maxx: 1.9, minz: 8.9, maxz: 9.9 });
    props.coffee.position.y = 0.9 + (props.coffee.position.y || 0) * 0.15;
  }
  await tryProp("bell", "bell-refined.glb", 0.16, 11.35, -3.7, 0) ||
    await tryProp("bell", "bell-preview.glb", 0.16, 11.35, -3.7, 0);
  if (props.bell) props.bell.position.y = 0.86;

  // Server racks (procedural PBR — Meshy preview was unusable)
  for (let i = 0; i < 4; i++) {
    const rack = proceduralRack();
    rack.position.set(-12.4, 0, -6.2 + i * 1.15);
    rack.rotation.y = Math.PI / 2;
    root.add(rack);
    blockers.push({ minx: -12.9, maxx: -11.9, minz: -6.7 + i * 1.15, maxz: -5.7 + i * 1.15 });
    if (rack.userData.leds) rackLights.push(...rack.userData.leds);
  }

  // Lounge: leather sofa, wood table, wool rug (procedural PBR — no primitive box)
  const leather = new THREE.MeshPhysicalMaterial({
    color: 0x1b1e26, roughness: 0.42, metalness: 0.02,
    sheen: 0.6, sheenColor: new THREE.Color(0x8a7a66), sheenRoughness: 0.32,
    clearcoat: 0.14, clearcoatRoughness: 0.38, envMapIntensity: 0.95,
  });
  const sofaWood = pbrMaterial("dark_wooden_planks", { repeat: 1.4, color: 0x6a4a30, rough: 0.5 });
  const sofaMetal = pbrMaterial("metal_plate", { repeat: 1, metal: true, color: 0x2a2e34, rough: 0.25 });
  function luxurySofa(width, x, z, rot = 0) {
    const g = new THREE.Group();
    const base = roundedBox(width, 0.12, 0.92, 0.03, sofaWood);
    base.position.y = 0.18;
    g.add(base);
    for (const [lx, lz] of [[-width / 2 + 0.12, -0.35], [width / 2 - 0.12, -0.35], [-width / 2 + 0.12, 0.35], [width / 2 - 0.12, 0.35]]) {
      const leg = roundedBox(0.07, 0.16, 0.07, 0.01, sofaMetal);
      leg.position.set(lx, 0.08, lz);
      g.add(leg);
    }
    const cw = width / 2 - 0.08;
    for (const sx of [-width / 4, width / 4]) {
      const seat = roundedBox(cw, 0.16, 0.8, 0.05, leather);
      seat.position.set(sx, 0.32, 0.02);
      g.add(seat);
      const bk = roundedBox(cw, 0.42, 0.16, 0.05, leather);
      bk.position.set(sx, 0.56, -0.34);
      bk.rotation.x = -0.08;
      g.add(bk);
    }
    for (const sx of [-width / 2 + 0.08, width / 2 - 0.08]) {
      const arm = roundedBox(0.16, 0.28, 0.84, 0.05, leather);
      arm.position.set(sx, 0.4, 0);
      g.add(arm);
    }
    g.position.set(x, 0, z);
    g.rotation.y = rot;
    root.add(g);
    return g;
  }
  luxurySofa(2.45, -1.15, -6.7, 0);
  // Matching armchair
  luxurySofa(1.15, 0.85, -6.15, -Math.PI * 0.35);
  const rugMat = new THREE.MeshPhysicalMaterial({
    color: 0x2a2018, roughness: 0.92, metalness: 0, sheen: 0.25,
    sheenColor: new THREE.Color(0x5a4030), sheenRoughness: 0.8,
  });
  const rug = new THREE.Mesh(new THREE.PlaneGeometry(3.6, 2.4), rugMat);
  rug.rotation.x = -Math.PI / 2;
  rug.position.set(-0.6, 0.015, -6.4);
  rug.receiveShadow = true;
  root.add(rug);
  const table = roundedBox(1.15, 0.06, 0.6, 0.03, sofaWood);
  table.position.set(-1.0, 0.38, -5.55);
  root.add(table);
  for (const [lx, lz] of [[-0.45, -0.2], [0.45, -0.2], [-0.45, 0.2], [0.45, 0.2]]) {
    const leg = roundedBox(0.05, 0.34, 0.05, 0.008, sofaMetal);
    leg.position.set(-1.0 + lx, 0.17, -5.55 + lz);
    root.add(leg);
  }
  blockers.push({ minx: -2.5, maxx: 1.3, minz: -7.4, maxz: -5.3 });

  // Lights — soft key + modest team accents; ceiling panels for a studio-office feel
  const hemi = new THREE.HemisphereLight(0xb8c8e8, 0x1a140e, 0.32);
  scene.add(hemi);
  const key = new THREE.DirectionalLight(0xf4f1ea, 0.85);
  key.position.set(-10, 14, -8);
  key.castShadow = true;
  key.shadow.mapSize.set(2048, 2048);
  key.shadow.bias = -0.0004;
  key.shadow.normalBias = 0.03;
  key.shadow.camera.near = 2;
  key.shadow.camera.far = 40;
  key.shadow.camera.left = -16;
  key.shadow.camera.right = 16;
  key.shadow.camera.top = 14;
  key.shadow.camera.bottom = -14;
  scene.add(key);
  const havenL = new THREE.PointLight(COLORS.haven, 3.2, 16, 1.7);
  havenL.position.set(-9, 3.1, 2);
  scene.add(havenL);
  const oakxL = new THREE.PointLight(COLORS.oakx, 2.8, 16, 1.7);
  oakxL.position.set(9, 3.1, 2);
  scene.add(oakxL);
  const goldL = new THREE.PointLight(COLORS.lead, 2.2, 9, 1.7);
  goldL.position.set(10.4, 2.6, -5.2);
  scene.add(goldL);
  const fill = new THREE.PointLight(0xc8d4e8, 2.0, 26, 1.5);
  fill.position.set(0, 4.4, -1);
  scene.add(fill);
  const panelMat = new THREE.MeshStandardMaterial({
    color: 0xf4f0e6, emissive: 0xf4f0e6, emissiveIntensity: 1.4, roughness: 0.35, metalness: 0.05,
  });
  for (const [x, z] of [[-8, -3], [-8, 3], [0, -3], [0, 3], [8, -3], [8, 3]]) {
    const panel = roundedBox(1.4, 0.04, 0.45, 0.01, panelMat);
    panel.position.set(x, 4.55, z);
    panel.castShadow = false;
    root.add(panel);
    const rl = new THREE.RectAreaLight(0xfff3e4, 5, 1.4, 0.45);
    rl.position.set(x, 4.48, z);
    rl.lookAt(x, 0, z);
    root.add(rl);
  }

  onProgress(0.7, "Furniture ready");
  return { root, blockers, rackLights, deskScreens, desks: props.desks || {}, env, nightHdr };
}



export function buildNav(blockers, opts = {}) {
  const cell = opts.cell ?? 0.5;
  const minx = -14, maxx = 14, minz = -11, maxz = 11;
  const cols = Math.round((maxx - minx) / cell);
  const rows = Math.round((maxz - minz) / cell);
  const blocked = new Uint8Array(cols * rows);
  const pad = 0.28;

  function ix(x, z) {
    const c = Math.round((x - minx) / cell);
    const r = Math.round((z - minz) / cell);
    if (c < 0 || r < 0 || c >= cols || r >= rows) return -1;
    return r * cols + c;
  }
  function isBlockedWorld(x, z) {
    for (const b of blockers) {
      if (x >= b.minx - pad && x <= b.maxx + pad && z >= b.minz - pad && z <= b.maxz + pad) return true;
    }
    return false;
  }
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      if (isBlockedWorld(minx + c * cell, minz + r * cell)) blocked[r * cols + c] = 1;
    }
  }
  function world(i) {
    const r = Math.floor(i / cols), c = i % cols;
    return { x: minx + c * cell, z: minz + r * cell };
  }

  function path(x0, z0, x1, z1) {
    const s = ix(x0, z0), g = ix(x1, z1);
    if (s < 0 || g < 0) return [{ x: x1, z: z1 }];
    if (s === g) return [];
    const open = [s];
    const came = new Int32Array(cols * rows).fill(-1);
    const gScore = new Float32Array(cols * rows).fill(Infinity);
    const fScore = new Float32Array(cols * rows).fill(Infinity);
    const inOpen = new Uint8Array(cols * rows);
    const heur = (a, b) => {
      const dc = (a % cols) - (b % cols);
      const dr = Math.floor(a / cols) - Math.floor(b / cols);
      return Math.hypot(dc, dr);
    };
    gScore[s] = 0;
    fScore[s] = heur(s, g);
    inOpen[s] = 1;
    const nbr = [-1, 1, -cols, cols, -cols - 1, -cols + 1, cols - 1, cols + 1];
    const costs = [1, 1, 1, 1, 1.414, 1.414, 1.414, 1.414];
    let found = false;
    while (open.length) {
      let best = 0;
      for (let i = 1; i < open.length; i++) if (fScore[open[i]] < fScore[open[best]]) best = i;
      const cur = open.splice(best, 1)[0];
      inOpen[cur] = 0;
      if (cur === g) { found = true; break; }
      const cc = cur % cols;
      for (let k = 0; k < 8; k++) {
        const n = cur + nbr[k];
        if (n < 0 || n >= blocked.length) continue;
        if (Math.abs((n % cols) - cc) > 1) continue;
        if (blocked[n] && n !== g) continue;
        const tent = gScore[cur] + costs[k];
        if (tent < gScore[n]) {
          came[n] = cur;
          gScore[n] = tent;
          fScore[n] = tent + heur(n, g);
          if (!inOpen[n]) { open.push(n); inOpen[n] = 1; }
        }
      }
    }
    if (!found) return [{ x: x1, z: z1 }];
    const pts = [];
    let c = g;
    while (c !== s && c >= 0) {
      pts.push(world(c));
      c = came[c];
    }
    pts.reverse();
    if (pts.length) pts[pts.length - 1] = { x: x1, z: z1 };
    else pts.push({ x: x1, z: z1 });
    return pts;
  }
  return { path, blockers, cell };
}
