import * as THREE from "three";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import { MeshoptDecoder } from "three/addons/libs/meshopt_decoder.module.js";
import { CSS2DObject } from "three/addons/renderers/CSS2DRenderer.js";
import { BOTS, TEAM } from "./config.js";

const loader = new GLTFLoader();
loader.setMeshoptDecoder(MeshoptDecoder);

function candidates(id) {
  const base = `assets/models/avatars/${id}`;
  return [
    `${base}/animated-opt.glb`,
    `${base}/animated.glb`,
    `${base}/rigged-opt.glb`,
    `${base}/rigged.glb`,
    `${base}/source-opt.glb`,
    `${base}/source.glb`,
  ];
}

function loadOne(url) {
  return new Promise((resolve, reject) => {
    loader.load(url, resolve, undefined, reject);
  });
}

async function loadFirst(urls) {
  for (const url of urls) {
    try {
      const gltf = await loadOne(url);
      return { gltf, url };
    } catch {
      /* try next */
    }
  }
  return null;
}

function classifyClips(clips) {
  const map = { idle: null, walk: null, sit: null, talk: null, type: null };
  for (const clip of clips) {
    const n = clip.name.toLowerCase();
    if (/sit/.test(n) && !map.sit) map.sit = clip;
    else if (/walk|run|locomotion|stride/.test(n) && !map.walk) map.walk = clip;
    else if (/talk|speak|gesture|hands/.test(n) && !map.talk) map.talk = clip;
    else if (/type|keyboard|work/.test(n) && !map.type) map.type = clip;
    else if (/idle|stand|breath|neutral|a-pose|apos/.test(n) && !map.idle) map.idle = clip;
  }
  if (!map.idle && clips[0]) map.idle = clips[0];
  if (!map.type) map.type = map.sit || map.idle;
  return map;
}

function normalizeCharacter(scene, targetHeight) {
  scene.updateMatrixWorld(true);
  const box = new THREE.Box3().setFromObject(scene);
  const size = new THREE.Vector3();
  box.getSize(size);
  const h = Math.max(size.y, 0.001);
  const s = targetHeight / h;
  scene.scale.multiplyScalar(s);
  scene.updateMatrixWorld(true);
  const box2 = new THREE.Box3().setFromObject(scene);
  scene.position.y -= box2.min.y;
  scene.traverse((o) => {
    if (o.isMesh) {
      o.castShadow = true;
      o.receiveShadow = true;
      const mats = Array.isArray(o.material) ? o.material : [o.material];
      for (const m of mats) {
        if (!m) continue;
        m.envMapIntensity = 1.05;
        m.needsUpdate = true;
      }
    }
  });
  return scene;
}

function dummyParts() {
  const g = () => new THREE.Group();
  const leftArm = g(); leftArm.userData.fore = g();
  const rightArm = g(); rightArm.userData.fore = g();
  return {
    body: g(),
    torso: g(),
    head: g(),
    leftArm,
    rightArm,
    leftLeg: g(),
    rightLeg: g(),
  };
}

export async function loadAvatars(scene, onProgress = () => {}) {
  const avatars = {};
  let i = 0;
  for (const bot of BOTS) {
    onProgress(i / BOTS.length, `Loading ${bot.name}…`);
    const got = await loadFirst(candidates(bot.id));
    const root = new THREE.Group();
    root.userData.bot = bot;
    root.userData.height = bot.height;
    const parts = dummyParts();

    if (got) {
      const model = got.gltf.scene;
      normalizeCharacter(model, bot.height);
      root.add(model);
      root.userData.model = model;
      root.userData.sourceUrl = got.url;
      const clips = got.gltf.animations || [];
      if (clips.length) {
        const mixer = new THREE.AnimationMixer(model);
        root.userData.mixer = mixer;
        root.userData.clips = classifyClips(clips);
        root.userData.allClips = clips;
      }
      root.userData.procedural = false;
    } else {
      // Visible stand-in only if the GLB is missing — a simple dark mannequin, not the old toy rig.
      const body = new THREE.Mesh(
        new THREE.CapsuleGeometry(0.22, bot.height - 0.5, 8, 16),
        new THREE.MeshPhysicalMaterial({ color: 0x1a222c, roughness: 0.5, metalness: 0.1 })
      );
      body.position.y = bot.height / 2;
      body.castShadow = true;
      root.add(body);
      root.userData.procedural = true;
    }

    const accent = TEAM[bot.team].color;
    const tag = document.createElement("div");
    tag.className = "tag";
    tag.style.setProperty("--accent", accent);
    tag.innerHTML = `<div class="row"><span class="dot"></span><span class="nm">${bot.name}</span><span class="rl">${bot.role}</span></div><div class="st"></div>`;
    const tagObj = new CSS2DObject(tag);
    tagObj.position.set(0, bot.height + 0.25, 0);
    root.add(tagObj);

    const bubbleEl = document.createElement("div");
    bubbleEl.className = "bubble";
    bubbleEl.style.display = "none";
    bubbleEl.style.visibility = "hidden";
    bubbleEl.style.opacity = "0";
    const bubbleObj = new CSS2DObject(bubbleEl);
    bubbleObj.position.set(0, bot.height + 0.7, 0);
    root.add(bubbleObj);

    Object.assign(parts, {
      tag,
      tagStatus: tag.querySelector(".st"),
      bubbleEl,
      bubbleObj,
    });
    root.userData.parts = parts;
    scene.add(root);
    avatars[bot.id] = root;
    i += 1;
  }
  onProgress(1, "Avatars ready");
  return avatars;
}

export function setTag(root, stateLabel, task) {
  const p = root.userData.parts;
  p.tagStatus.textContent = task ? `${stateLabel} · ${task}` : stateLabel;
}

export function setBubble(root, text) {
  const p = root.userData.parts;
  if (!text) {
    p.bubbleEl.style.display = "none";
    p.bubbleEl.style.visibility = "hidden";
    p.bubbleEl.style.opacity = "0";
    p.bubbleEl.innerHTML = "";
    return;
  }
  p.bubbleEl.style.visibility = "visible";
  p.bubbleEl.style.opacity = "1";
  const lines = String(text).split("\n");
  p.bubbleEl.innerHTML = `${escapeHtml(lines[0])}${lines[1] ? `<small>${escapeHtml(lines[1])}</small>` : ""}`;
  p.bubbleEl.style.display = "block";
}

function escapeHtml(s) {
  return s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
}
