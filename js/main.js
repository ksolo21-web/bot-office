import * as THREE from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import { CSS2DRenderer } from "three/addons/renderers/CSS2DRenderer.js";
import { EffectComposer } from "three/addons/postprocessing/EffectComposer.js";
import { RenderPass } from "three/addons/postprocessing/RenderPass.js";
import { UnrealBloomPass } from "three/addons/postprocessing/UnrealBloomPass.js";
import { GTAOPass } from "three/addons/postprocessing/GTAOPass.js";
import { OutputPass } from "three/addons/postprocessing/OutputPass.js";
import { BOTS } from "./config.js";
import { buildOffice, buildNav } from "./office.js";
import { loadAvatars } from "./avatars.js";
import { createActors, applyStatus, tickActors, tickDecor } from "./behaviors.js";
import { createHud } from "./hud.js";
import { loadStatus, pollStatus } from "./status.js";

const canvas = document.getElementById("c");
const labelLayer = document.getElementById("labels");
const loaderEl = document.getElementById("loader");
const loadbar = document.getElementById("loadbar");
const loadmsg = document.getElementById("loadmsg");
const fpsEl = document.getElementById("fps");

function progress(p, msg) {
  if (loadbar) loadbar.style.width = `${Math.round(p * 100)}%`;
  if (loadmsg) loadmsg.textContent = msg;
}

const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: false, powerPreference: "high-performance" });
renderer.setPixelRatio(Math.min(devicePixelRatio, 1.5));
renderer.setSize(innerWidth, innerHeight);
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 0.92;

const scene = new THREE.Scene();
scene.background = new THREE.Color(0x050814);
scene.fog = new THREE.Fog(0x081018, 48, 90);

const camera = new THREE.PerspectiveCamera(42, innerWidth / innerHeight, 0.1, 120);
const VIEWS = {
  overview: { pos: [0.6, 11.8, -14.2], target: [0.2, 0.7, 1.4] },
  havenline: { pos: [-10.0, 7.6, -8.4], target: [-9.2, 0.9, 0.4] },
  oakx: { pos: [9.6, 7.2, -5.0], target: [8.6, 0.9, 3.0] },
  alfred: { pos: [6.2, 5.0, -10.0], target: [10.2, 1.1, -5] },
  conference: { pos: [-8.2, 4.6, 2.6], target: [-9.0, 1.1, 7.3] },
  closeup: { pos: [2.4, 2.15, 0.15], target: [5.0, 1.05, 1.55] },
  shield: { pos: [5.2, 2.7, 3.6], target: [8.15, 1.05, 6.2] },
  compass: { pos: [1.4, 2.35, 5.2], target: [3.5, 1.15, 8.0] },
  loom: { pos: [-2.0, 2.05, -1.6], target: [-4.4, 1.05, 0.9] },
  echo: { pos: [2.6, 2.05, 0.4], target: [4.5, 1.05, 2.0] },
  coffee: { pos: [1.85, 1.55, 7.55], target: [0.35, 1.15, 9.35] },
};

camera.position.set(...VIEWS.overview.pos);

const controls = new OrbitControls(camera, renderer.domElement);
controls.target.set(...VIEWS.overview.target);
controls.enableDamping = true;
controls.dampingFactor = 0.08;
controls.maxPolarAngle = Math.PI / 2.08;
controls.minDistance = 2.5;
controls.maxDistance = 34;
controls.update();

const labels = new CSS2DRenderer({ element: labelLayer });
labels.setSize(innerWidth, innerHeight);

const composer = new EffectComposer(renderer);
composer.addPass(new RenderPass(scene, camera));
const skipAo = /nossao=1/.test(location.search) || /swiftshader/i.test(navigator.userAgent) === false && false;
const gtao = new GTAOPass(scene, camera);
gtao.output = GTAOPass.OUTPUT.Default;
if (!/nossao=1/.test(location.search)) composer.addPass(gtao);
const bloom = new UnrealBloomPass(new THREE.Vector2(innerWidth, innerHeight), 0.12, 0.4, 0.9);
composer.setSize(innerWidth, innerHeight);
composer.addPass(bloom);
composer.addPass(new OutputPass());

let office, nav, avatars, actors;
let status = {
  event: null,
  bots: Object.fromEntries(BOTS.map((b) => [b.id, { state: "idle", task: "" }])),
  feed: [],
};
let selected = null;
let filter = "all";
let hud;
const clickables = [];

const clock = new THREE.Clock();
let frames = 0, fpsAccum = 0, lastFps = 0;

function applyFilter() {
  if (!avatars) return;
  for (const bot of BOTS) {
    const show =
      filter === "all" ||
      (filter === "havenline" && (bot.team === "havenline" || bot.team === "lead")) ||
      (filter === "oakx" && (bot.team === "oakx" || bot.team === "compliance")) ||
      (filter === "compliance" && bot.team === "compliance");
    const g = avatars[bot.id];
    g.visible = true;
    const tag = g.userData.parts.tag;
    tag.classList.toggle("dimmed", !show);
    g.userData.parts.bubbleEl.classList.toggle("dimmed", !show);
    g.userData.dimmed = !show;
  }
}

function focusBot(id) {
  const g = avatars[id];
  if (!g) return;
  const p = g.position;
  controls.target.set(p.x, 1.1, p.z);
  camera.position.set(p.x + 3.6, 3.4, p.z - 4.8);
}

function frameBot(id, mode = "front") {
  const g = avatars[id];
  if (!g) return;
  const p = g.position;
  controls.target.set(p.x, 1.15, p.z);
  if (mode === "side") {
    camera.position.set(p.x + 2.15, 1.45, p.z + 0.35);
  } else {
    // Three-quarter front at torso height, so jackets and hands are visible.
    camera.position.set(p.x - 1.45, 1.52, p.z - 2.15);
  }
  controls.update();
}

function goView(name) {
  const v = VIEWS[name];
  if (!v) return;
  camera.position.set(...v.pos);
  controls.target.set(...v.target);
}

function onStatus(data) {
  status = data;
  if (actors) applyStatus(actors, status);
  if (hud) {
    hud.renderRoster(status, selected, filter);
    hud.renderFeed(status);
    hud.renderInspector(selected, status);
  }
}

function frame() {
  const dt = Math.min(0.05, clock.getDelta());
  const t = clock.elapsedTime;
  controls.update();
  if (actors) tickActors(actors, status, dt, t);
  if (office) tickDecor(office, status, t);
  composer.render();
  labels.render(scene, camera);
  frames += 1;
  fpsAccum += dt;
  if (fpsAccum >= 0.5) {
    lastFps = Math.round(frames / fpsAccum);
    if (fpsEl) fpsEl.textContent = `${lastFps} fps`;
    frames = 0;
    fpsAccum = 0;
  }
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);

async function boot() {
  try {
    progress(0.05, "Building the floor…");
    office = await buildOffice(scene, renderer, (p, m) => progress(0.05 + p * 0.45, m));
    nav = buildNav(office.blockers);
    progress(0.55, "Loading the team…");
    avatars = await loadAvatars(scene, (p, m) => progress(0.55 + p * 0.4, m));
    for (const bot of BOTS) clickables.push(avatars[bot.id]);
    actors = createActors(avatars, nav);
    hud = createHud({
      onSelect: (id) => {
        selected = id;
        hud.renderInspector(selected, status);
        hud.renderRoster(status, selected, filter);
        if (id) focusBot(id);
      },
      onFilter: (f) => {
        filter = f;
        applyFilter();
        hud.renderRoster(status, selected, filter);
      },
    });
    loadStatus().then(onStatus).catch((err) => console.warn(err));
    pollStatus(onStatus, 2000);
    progress(1, "Ready");
    if (loaderEl) {
      loaderEl.classList.add("hide");
      setTimeout(() => { loaderEl.style.display = "none"; }, 600);
    }
    window.__OFFICE_READY__ = true;
    window.__office = { goView, focusBot, frameBot, scene, camera, status: () => status, fps: () => lastFps };
  } catch (err) {
    console.error(err);
    progress(1, `Failed to load: ${err.message || err}`);
  }
}

const ray = new THREE.Raycaster();
const ptr = new THREE.Vector2();
renderer.domElement.addEventListener("pointerdown", (e) => {
  if (!clickables.length) return;
  const r = renderer.domElement.getBoundingClientRect();
  ptr.x = ((e.clientX - r.left) / r.width) * 2 - 1;
  ptr.y = -((e.clientY - r.top) / r.height) * 2 + 1;
  ray.setFromCamera(ptr, camera);
  const hits = ray.intersectObjects(clickables, true);
  if (!hits.length) return;
  let obj = hits[0].object;
  while (obj && !obj.userData.bot) obj = obj.parent;
  if (obj && obj.userData.bot) {
    selected = obj.userData.bot.id;
    if (hud) {
      hud.renderInspector(selected, status);
      hud.renderRoster(status, selected, filter);
    }
    focusBot(selected);
  }
});

window.addEventListener("keydown", (e) => {
  if (e.key === "Escape") {
    selected = null;
    if (hud) {
      hud.renderInspector(null, status);
      hud.renderRoster(status, selected, filter);
    }
  }
  if (e.key === "1") goView("overview");
  if (e.key === "2") goView("havenline");
  if (e.key === "3") goView("oakx");
  if (e.key === "4") goView("alfred");
  if (e.key === "5") goView("conference");
});

window.addEventListener("resize", () => {
  camera.aspect = innerWidth / innerHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(innerWidth, innerHeight);
  composer.setSize(innerWidth, innerHeight);
  labels.setSize(innerWidth, innerHeight);
});

boot();
