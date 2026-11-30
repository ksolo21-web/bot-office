import * as THREE from "three";
import { ANCHORS, BOTS } from "./config.js";
import { setTag, setBubble } from "./avatars.js";
import { STATES } from "./config.js";

const WALK_SPEED = 1.55;
const ARRIVE = 0.18;

function anchorFor(botId, key) {
  if (key === "desk") return ANCHORS.desks[botId];
  if (key === "office") return ANCHORS.office;
  if (key === "racks") return ANCHORS.racks;
  if (key === "whiteboard") return ANCHORS.whiteboard;
  if (key === "review") return ANCHORS.review;
  if (key === "lounge") return ANCHORS.lounge;
  if (key === "coffee") return botId === "pulse" ? ANCHORS.coffeeB : ANCHORS.coffeeA;
  if (key === "conference") {
    const seats = ANCHORS.conferenceSeats;
    const idx = Math.abs(hash(botId)) % seats.length;
    return botId === "alfred" ? ANCHORS.conferenceScreen : seats[idx];
  }
  return ANCHORS.desks[botId] || ANCHORS.lounge;
}

function hash(s) {
  let h = 0;
  for (const c of s) h = (h * 31 + c.charCodeAt(0)) | 0;
  return h;
}

export function destinationFor(botId, status) {
  const ev = status.event;
  const rec = status.bots[botId] || {};
  const state = rec.state || "idle";

  if (ev === "briefing") return "conference";
  if (ev === "handoff" && (botId === "echo" || botId === "pulse")) return "coffee";
  if (ev === "build" && botId === "forge") return "racks";
  if (ev === "qa-fail" && botId === "warden") {
    const t = status.eventTarget || "forge";
    return `goto:${t}`;
  }
  if (ev === "approve" && botId === "shield") return "review";

  if (botId === "forge" && state === "working") return "racks";
  if (botId === "compass" && (state === "working" || state === "reviewing")) return "whiteboard";
  if (botId === "shield" && (state === "reviewing" || state === "approving")) return "review";
  if (botId === "alfred") return "office";
  if (botId === "ledger" && state === "idle") return "lounge";
  if ((botId === "echo" || botId === "pulse") && (state === "talking" || ev === "handoff")) return "coffee";
  if (state === "idle" && botId === "pulse") return "coffee";
  if (state === "waiting") return "desk";
  if (state === "meeting") return "conference";
  return "desk";
}

function resolveAnchor(botId, dest, actors) {
  if (dest && dest.startsWith("goto:")) {
    const other = dest.slice(5);
    const a = actors[other];
    if (a) return { x: a.group.position.x + 0.7, z: a.group.position.z + 0.2, rot: Math.PI };
    return ANCHORS.desks[other] || ANCHORS.desks.forge;
  }
  return anchorFor(botId, dest);
}

export function createActors(avatars, nav) {
  const actors = {};
  for (const bot of BOTS) {
    const group = avatars[bot.id];
    const home = anchorFor(bot.id, bot.home === "desk" ? "desk" : bot.home);
    group.position.set(home.x, 0, home.z);
    group.rotation.y = home.rot ?? 0;
    actors[bot.id] = {
      id: bot.id,
      group,
      path: [],
      destKey: bot.home,
      arrived: true,
      pose: "idle",
      t: Math.random() * 10,
      status: { state: "idle", task: "", bubble: null },
    };
  }
  actors._nav = nav;
  return actors;
}

export function applyStatus(actors, status) {
  for (const bot of BOTS) {
    const rec = status.bots[bot.id] || {};
    const a = actors[bot.id];
    a.status = rec;
    const dest = destinationFor(bot.id, status);
    if (dest !== a.destKey) {
      a.destKey = dest;
      const from = a.group.position;
      const to = resolveAnchor(bot.id, dest, actors);
      a.path = actors._nav.path(from.x, from.z, to.x, to.z);
      a.goal = to;
      a.arrived = a.path.length === 0;
    } else if (a.goal) {
      // keep
    } else {
      a.goal = resolveAnchor(bot.id, dest, actors);
    }
    const displayState = rec.state || "idle";
    const label = (STATES[displayState] || STATES.idle).label;
    setTag(a.group, label, rec.task || "");
    setBubble(a.group, rec.bubble || null);
  }
}

function faceToward(group, x, z, dt) {
  const dx = x - group.position.x;
  const dz = z - group.position.z;
  if (Math.abs(dx) + Math.abs(dz) < 0.001) return;
  const target = Math.atan2(dx, dz);
  let d = target - group.rotation.y;
  while (d > Math.PI) d -= Math.PI * 2;
  while (d < -Math.PI) d += Math.PI * 2;
  group.rotation.y += d * Math.min(1, dt * 8);
}



const TYPING_BONES = ["LeftArm", "RightArm", "LeftForeArm", "RightForeArm", "LeftHand", "RightHand"];

function cacheBones(a) {
  if (a.bones) return a.bones;
  a.bones = {};
  const root = a.group.userData.model || a.group;
  root.traverse((o) => {
    if (TYPING_BONES.includes(o.name)) a.bones[o.name] = o;
  });
  return a.bones;
}

function applyTyping(a, t) {
  const b = cacheBones(a);
  const lf = b.LeftForeArm, rf = b.RightForeArm, lh = b.LeftHand, rh = b.RightHand;
  const la = b.LeftArm, ra = b.RightArm;
  // Mixer has already posed the sit clip; add a light keyboard cadence.
  if (la) la.rotation.z += 0.12;
  if (ra) ra.rotation.z -= 0.12;
  if (lf) lf.rotation.x += -0.22 + Math.sin(t * 15.0) * 0.16;
  if (rf) rf.rotation.x += -0.25 + Math.sin(t * 17.0 + 1.1) * 0.16;
  if (lh) lh.rotation.x += Math.sin(t * 19.0) * 0.22;
  if (rh) rh.rotation.x += Math.sin(t * 18.0 + 0.7) * 0.22;
}

function playAnim(a, name, opts = {}) {
  const u = a.group.userData;
  if (!u.mixer || !u.clips) return false;
  const clip = u.clips[name] || (name === "type" ? u.clips.sit : null) || u.clips.idle;
  if (!clip) return false;
  if (a.clipName === name && a.action) return true;
  const next = u.mixer.clipAction(clip);
  next.reset();
  next.setEffectiveWeight(1);
  next.fadeIn(0.25).play();
  if (a.action && a.action !== next) a.action.fadeOut(0.25);
  a.action = next;
  a.clipName = name;
  return true;
}

function stopAnim(a) {
  if (a.action) {
    a.action.fadeOut(0.2);
    a.action = null;
    a.clipName = null;
  }
}

function poseWalk(p, t, on) {
  const swing = on ? Math.sin(t * 8) : 0;
  const amt = on ? 0.55 : 0;
  p.leftLeg.rotation.x = swing * amt;
  p.rightLeg.rotation.x = -swing * amt;
  p.leftArm.rotation.x = -swing * amt * 0.7;
  p.rightArm.rotation.x = swing * amt * 0.7;
  p.body.position.y = on ? Math.abs(Math.sin(t * 8)) * 0.03 : 0;
  p.leftLeg.userData.shin.rotation.x = on ? Math.max(0, -swing) * 0.35 : 0;
  p.rightLeg.userData.shin.rotation.x = on ? Math.max(0, swing) * 0.35 : 0;
}

function poseSit(p, sitting) {
  if (sitting) {
    p.leftLeg.rotation.x = -Math.PI / 2.1;
    p.rightLeg.rotation.x = -Math.PI / 2.1;
    p.leftLeg.userData.shin.rotation.x = Math.PI / 2.05;
    p.rightLeg.userData.shin.rotation.x = Math.PI / 2.05;
    p.body.position.y = -0.42;
    p.torso.rotation.x = 0.08;
  } else {
    p.body.position.y = 0;
    p.torso.rotation.x = 0;
  }
}

function poseType(p, t) {
  poseSit(p, true);
  p.leftArm.rotation.x = -0.7;
  p.rightArm.rotation.x = -0.7;
  p.leftArm.userData.fore.rotation.x = -0.4 + Math.sin(t * 16) * 0.08;
  p.rightArm.userData.fore.rotation.x = -0.4 + Math.sin(t * 18 + 1) * 0.1;
  p.head.rotation.x = 0.15;
}

function poseReview(p, t) {
  poseSit(p, true);
  p.leftArm.rotation.x = -0.5;
  p.rightArm.rotation.x = -0.35 + Math.sin(t * 1.4) * 0.08;
  p.head.rotation.x = 0.22;
}

function poseStamp(p, t) {
  poseSit(p, true);
  const cycle = (t % 2.4) / 2.4;
  const down = cycle > 0.55 && cycle < 0.7;
  p.rightArm.rotation.x = down ? -1.15 : -0.55;
  p.rightArm.userData.fore.rotation.x = down ? -0.2 : -0.5;
  p.head.rotation.x = 0.2;
}

function poseIdle(p, t, standing) {
  if (!standing) {
    poseSit(p, true);
    p.leftArm.rotation.x = -0.25;
    p.rightArm.rotation.x = -0.2;
    p.head.rotation.x = Math.sin(t * 0.7) * 0.05;
    return;
  }
  poseSit(p, false);
  p.leftLeg.rotation.x = 0;
  p.rightLeg.rotation.x = 0;
  p.leftLeg.userData.shin.rotation.x = 0;
  p.rightLeg.userData.shin.rotation.x = 0;
  p.leftArm.rotation.x = Math.sin(t * 0.8) * 0.05;
  p.rightArm.rotation.x = -Math.sin(t * 0.8) * 0.05;
  p.leftArm.userData.fore.rotation.x = 0;
  p.rightArm.userData.fore.rotation.x = 0;
  p.head.rotation.x = Math.sin(t * 0.6) * 0.04;
  p.body.position.y = Math.sin(t * 1.5) * 0.01;
}

function poseWait(p, t) {
  poseIdle(p, t, true);
  p.rightArm.rotation.x = -2.3 + Math.sin(t * 2) * 0.05;
  p.rightArm.userData.fore.rotation.x = -0.3;
}

function poseTalk(p, t) {
  poseIdle(p, t, true);
  p.rightArm.rotation.x = -0.4;
  p.leftArm.rotation.x = -0.2;
  p.rightArm.userData.fore.rotation.x = Math.sin(t * 4) * 0.25;
  p.head.rotation.y = Math.sin(t * 1.3) * 0.25;
}

function poseClipboard(p, t, walking) {
  if (walking) poseWalk(p, t, true);
  else poseIdle(p, t, true);
  p.leftArm.rotation.x = -0.7;
  p.leftArm.userData.fore.rotation.x = -0.3;
}

function sittingDest(destKey, botId, state) {
  if (destKey === "racks" || destKey === "coffee" || destKey === "conference" || destKey === "office") {
    if (destKey === "conference" && botId !== "alfred") return true;
    if (destKey === "office") return false;
    return false;
  }
  if (destKey === "lounge") return true;
  if (destKey === "whiteboard") return false;
  if (state === "working" || state === "reviewing" || state === "approving") return true;
  if (destKey === "desk" || destKey === "review") return true;
  return false;
}

export function tickActors(actors, status, dt, time) {
  for (const bot of BOTS) {
    const u = actors[bot.id]?.group?.userData;
    if (u?.mixer) u.mixer.update(dt);
  }
  for (const bot of BOTS) {
    const a = actors[bot.id];
    const p = a.group.userData.parts;
    a.t += dt;
    const rec = status.bots[bot.id] || {};
    const state = rec.state || "idle";

    if (a.path && a.path.length) {
      const nxt = a.path[0];
      const dx = nxt.x - a.group.position.x;
      const dz = nxt.z - a.group.position.z;
      const dist = Math.hypot(dx, dz);
      if (dist < ARRIVE) {
        a.path.shift();
        if (!a.path.length) {
          a.arrived = true;
          if (a.goal && a.goal.rot != null) {
            a.face = a.goal.rot;
          }
        }
      } else {
        const step = Math.min(dist, WALK_SPEED * dt);
        a.group.position.x += (dx / dist) * step;
        a.group.position.z += (dz / dist) * step;
        faceToward(a.group, nxt.x, nxt.z, dt);
        a.arrived = false;
      }
    } else {
      a.arrived = true;
      if (a.face != null) {
        let d = a.face - a.group.rotation.y;
        while (d > Math.PI) d -= Math.PI * 2;
        while (d < -Math.PI) d += Math.PI * 2;
        a.group.rotation.y += d * Math.min(1, dt * 6);
      }
    }

    const walking = !a.arrived;
    const ev = status.event;
    if (walking) {
      if (a.group.userData.procedural) {
        if (bot.id === "warden" && (state === "reviewing" || ev === "qa-fail")) poseClipboard(p, a.t, true);
        else poseWalk(p, a.t, true);
      } else {
        playAnim(a, "walk");
      }
      p.head.rotation.y = 0;
      continue;
    }

    // arrived poses
    p.head.rotation.y = 0;
    const sit = sittingDest(a.destKey, bot.id, state);
    const useProc = !!a.group.userData.procedural;
    let anim = null;
    if (bot.id === "shield" && (state === "approving" || ev === "approve")) {
      anim = "talk";
      if (useProc) poseStamp(p, a.t);
    } else if (bot.id === "shield" && state === "reviewing") {
      anim = "sit";
      if (useProc) poseReview(p, a.t);
    } else if (bot.id === "warden" && (state === "reviewing" || ev === "qa-fail")) {
      anim = "idle";
      if (useProc) poseClipboard(p, a.t, false);
    } else if (state === "waiting") {
      anim = "idle";
      if (useProc) poseWait(p, a.t);
    } else if (state === "talking" || (ev === "handoff" && (bot.id === "echo" || bot.id === "pulse"))) {
      anim = "talk";
      if (useProc) poseTalk(p, a.t);
    } else if (state === "working" && sit) {
      anim = "type";
      if (useProc) poseType(p, a.t);
    } else if (sit && (state === "reviewing" || state === "idle" || state === "meeting")) {
      anim = state === "reviewing" ? "sit" : "sit";
      if (useProc) {
        if (state === "reviewing") poseReview(p, a.t);
        else poseIdle(p, a.t, false);
      }
    } else if (bot.id === "compass" && a.destKey === "whiteboard") {
      anim = "talk";
      if (useProc) { poseIdle(p, a.t, true); p.leftArm.rotation.x = -0.6; p.head.rotation.x = 0.1; }
    } else if (bot.id === "forge" && a.destKey === "racks") {
      anim = "idle";
      if (useProc) { poseIdle(p, a.t, true); p.rightArm.rotation.x = -0.5 + Math.sin(a.t * 3) * 0.15; }
    } else if (bot.id === "alfred") {
      anim = "idle";
      if (useProc) { poseIdle(p, a.t, true); p.torso.rotation.y = Math.sin(a.t * 0.4) * 0.15; }
    } else {
      anim = sit ? "sit" : "idle";
      if (useProc) poseIdle(p, a.t, !sit);
    }
    if (!useProc) {
      const clipName = anim === "type" ? (a.group.userData.clips?.type ? "type" : "sit") : (anim || "idle");
      playAnim(a, clipName);
      if (anim === "type") applyTyping(a, a.t);
      // Soft sit offset if we only have a standing A-pose
      const hasSit = !!(a.group.userData.clips && a.group.userData.clips.sit);
      if (sit && !hasSit) a.group.position.y = -0.22;
      else if (a.group.position.y < 0 && !sit) a.group.position.y = 0;
    }
  }
}

export function tickDecor(office, status, time) {
  const building = (status.bots.forge && status.bots.forge.state === "working") || status.event === "build";
  for (const led of office.rackLights) {
    const pulse = 0.4 + Math.sin(time * 6 + led.position.y * 4) * 0.4;
    led.material.emissiveIntensity = building ? 0.6 + pulse : led.userData.base * 0.5;
  }
  for (const d of office.deskScreens) {
    const scr = d.userData.screen;
    if (scr) scr.material.emissiveIntensity = 0.25 + Math.sin(time * 2 + d.position.x) * 0.08;
  }
}
