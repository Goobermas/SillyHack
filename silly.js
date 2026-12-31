// ==UserScript==
// @name         SillyV3
// @namespace    urn:sillyv3
// @version      3.4.5
// @description  Modern glass GUI with Silly V2 modules, configs, and native controls.
// @match        https://clutcher.io/*
// @match        https://www.clutcher.io/*
// @run-at       document-start
// @grant        none
// ==/UserScript==


// Silly V2 runtime and module logic (original 1.7.10, no duplicate GUI).
(() => {
  'use strict';

  if (window.__clutcherHeldSkinGUI) return;
  window.__clutcherHeldSkinGUI = true;


  // v1.7.9: cooperate with Valve-Restore or an early CDN bootstrap.
  // Both integrations publish a validated engine as window.game; the page's
  // <div id="game"> is NOT a game engine. The v1.7.8 sniffer still serves
  // standalone installs when neither other component has captured it.
  let capturedGame = null;
  let engineCaptureCount = 0;
  let engineSource = 'waiting';
  const isGameEngine = candidate => !!candidate &&
    typeof candidate === 'object' &&
    candidate.input && candidate.renderer &&
    typeof candidate.input.wasPressedA === 'function' &&
    typeof candidate.input.downA === 'function' &&
    candidate.input.game === candidate;
  function adoptPublishedGame() {
    let candidate = window.game;
    if (!isGameEngine(candidate)) {
      try { candidate = window.__sillyValveGetGame?.(); } catch (_) {}
    }
    if (!isGameEngine(candidate)) return false;
    if (capturedGame !== candidate) {
      capturedGame = candidate;
      engineCaptureCount++;
      engineSource = 'shared';

    }
    if (window.game !== candidate) {
      try { Object.defineProperty(window, 'game', {
        value: candidate, configurable: true, enumerable: true, writable: true
      }); } catch (_) {}
    }
    return true;
  }
  const gameDescriptor = Object.getOwnPropertyDescriptor(Object.prototype, 'game');
  const gameInputValues = new WeakMap();
  let engineSniffing = !gameDescriptor && !adoptPublishedGame();
  function restoreGameSniffer() {
    if (!engineSniffing) return;
    engineSniffing = false;
    delete Object.prototype.game;
  }
  function publishGame(engine, input) {
    if (!engine || typeof engine !== 'object' ||
        engine.input !== input || !engine.renderer || capturedGame) return false;
    capturedGame = engine;
    engineCaptureCount++;
    engineSource = 'input.game';
    Object.defineProperty(window, 'game', {
      configurable: true, enumerable: true, writable: true, value: engine
    });
    restoreGameSniffer();

    return true;
  }
  if (engineSniffing) {
    Object.defineProperty(Object.prototype, 'game', {
      configurable: true,
      get() { return gameInputValues.get(this); },
      set(value) {
        const isInput = typeof this?.wasPressedA === 'function' &&
          typeof this?.downA === 'function';
        if (isInput && (value === null || value === undefined)) {
          gameInputValues.set(this, value);
          Object.defineProperty(this, 'game', {
            configurable: true, enumerable: true,
            get() { return gameInputValues.get(this); },
            set(next) {
              gameInputValues.set(this, next);
              if (publishGame(next, this)) {
                Object.defineProperty(this, 'game', {
                  value: next, configurable: true, enumerable: true, writable: true
                });
              }
            }
          });
          return;
        }
        Object.defineProperty(this, 'game', {
          value, configurable: true, enumerable: true, writable: true
        });
        if (isInput) publishGame(value, this);
      }
    });
  }
  // Another script might own the prototype hook or publish the engine later.
  // Adoption is passive; it won't interfere with the other hook.
  const engineAdoptionPoll = setInterval(() => {
    if (adoptPublishedGame()) {
      restoreGameSniffer();
      clearInterval(engineAdoptionPoll);
    }
  }, 100);
  setTimeout(() => {
    if (!adoptPublishedGame() && !capturedGame) {
      restoreGameSniffer();
      console.warn('[Silly V2] Engine still unavailable. If loading via CDN/@require, install the document-start bootstrap BEFORE Clutcher initializes.');
    }
  }, 20000);
  window.sillyV2EngineStatus = () => ({
    captured: !!capturedGame || adoptPublishedGame(),
    captures: engineCaptureCount,
    source: engineSource,
    gameReady: !!(capturedGame?.player && capturedGame?.input),
    connected: !!capturedGame && window.game === capturedGame,
    state: capturedGame?.state ?? null,
    engineType: capturedGame?.constructor?.name || null,
    bhopHooked: !!capturedGame?.input?.wasPressedA?.__sillyGroundedBhop
  });

  // Character rig property changed in the October game bundle.
  const characterAgent = entity => entity?.kx7Agent || entity?.cs2Agent;
  const characterEntities = g => {
    if (!g) return [];
    let entities = [];
    if (typeof g?.allEntities === 'function') {
      try { entities = [...g.allEntities()]; } catch {}
    }
    if (!entities.length && Array.isArray(g?.botMgr?.bots)) {
      entities = g.botMgr.bots;
    }
    if (!entities.length && g?.botMgr?.bots) {
      entities = Object.values(g.botMgr.bots);
    }
    // Fallback: scan common bot/player containers after round transitions.
    if (!entities.length) {
      for (const key of ['entities', 'players', 'bots', '_bots', 'allBots']) {
        const v = g[key];
        if (Array.isArray(v) && v.length) { entities = v; break; }
        if (v && typeof v === 'object') {
          const vals = Object.values(v);
          if (vals.length) { entities = vals; break; }
        }
      }
    }
    return entities.filter(entity => entity && entity !== g?.player &&
      entity.x != null && entity.y != null && entity.z != null);
  };

  // Distinguish game renderer culling from server-side network occlusion.
  // A network-hidden entity no longer has live snapshots, so its old X/Z
  // coordinates must not be interpreted as the opponent's current position.
  window.sillyV2OcclusionStatus = () => {
    const g = window.game;
    if (!g) return {gameReady:false};
    const enemies = characterEntities(g).filter(e => e?.alive &&
      (g.player?.team == null || e.team !== g.player.team));
    return {
      gameReady:true, multiplayer:!!g.online,
      enemies:enemies.length,
      hiddenByNetwork:enemies.filter(e => e.isNet && e._netHidden).length,
      culledModels:enemies.filter(e => !e._netHidden &&
        characterAgent(e)?.root?.visible === false).length,
      livePositions:enemies.filter(e => !e._netHidden &&
        [e.x,e.y,e.z].every(Number.isFinite)).length
    };
  };

  const KEY = 'clutcher.darkgui.heldskin.v1';

  const defaults = {
    x: null, y: null, tab: 'Visuals',
    compact: false,
    accent: '#ff3b4a',
    boneESP: false, boneESPTeam: false, arrowESP: false,
    espHealth: false, espName: false,
    espWeapon: false, silentAim: false,
    legitAim: false, legitAimFov: 8, legitAimSmooth: 12, legitAimOnlyFire: true,
    legitTrigger: false, legitTriggerFov: 0.8, legitTriggerDelay: 120,
    legitRcs: false, legitRcsStrength: 65,
    silentFov: 120, silentCircle: true,
    autoBhop: false, autoStrafe: false, strafeMode: 'wasd', movementFixedSpeed: true, movementSpeed: 8, thirdPerson: false, thirdDistance: 3.30,
    fakeLag: false, fakeLagLimit: 120, fakeLagMode: 'always', fakeFreeze: false,
    antiAim: false,
    aaBase: 'target', aaYawMode: 'backward', aaYawOffset: 0,
    aaPitch: 'down', aaSpinSpeed: 90,
    aaJitter: 'off', aaJitterRange: 60, aaInterval: 120,
    aaDesync: 'off', aaDesyncAmount: 35, aaInvert: false,
    rageBot: false, rageResolver: true,
    rageAutoFire: true, rageFov: 180, rageAreaHead: true, rageAreaNeckChest: true, rageAreaArms: false, rageAreaTorso: true, rageAreaLegs: false, rapidFire: false, hitsounds: false, hitsoundVolume: 100,
    vmChams: false, vmArms: true, vmWeapon: true, vmArmOpacity: 85, vmWeaponOpacity: 90, vmArmBrightness: 100,
    vmTint: '#ff3b4a', vmTintStrength: 35, worldEnabled: false,
    noSpread: false,
    skinChanger: false, skinCurrentMode: 'native',
    skinKnifeModel: 'native', skinGloveModel: 'native',
    skinRandomKnife: false, skinRandomGloves: false, skinBareHands: false, skinKnifeTextureUrl: '', skinWeaponTextureUrl: '',
    boxESP: false, boxVisibleColor: '#ff3b4a', boxHiddenColor: '#a62936',
    espDistance: false, espSnaplines: false, espHeadDot: false, espDamage: false, noAds: false, secretInspect: false,
    hitmarkers: false, hitmarkerStyle: 'cross', hitmarkerColor: '#ffffff', hitmarkerSize: 10, hitmarkerDuration: 220, hitmarkerGap: 4,
    speedHack: false, speedHackPercent: 150,
    pixelSurf: false, pixelSurfMinAngle: 5,
    worldMode: 'day', worldRain: false, worldRainIntensity: 55, worldRainSpeed: 65, worldFog: false, worldFogMode: 'distance', worldFogNear: 18, worldFogFar: 125, worldFogDensity: 15, worldFogColor: '#b1c1d1'
  };

  let saved = {};
  try {
    saved = JSON.parse(localStorage.getItem(KEY) || '{}');
  } catch {}

  // Migrate the previous separate Bhop velocity setting.
  if (saved.movementSpeed == null && Number.isFinite(Number(saved.bhopSpeed))) saved.movementSpeed = Number(saved.bhopSpeed);
  if (saved.movementFixedSpeed == null && typeof saved.bhopFixedSpeed === 'boolean') saved.movementFixedSpeed = saved.bhopFixedSpeed;
  const cfg = Object.fromEntries(Object.keys(defaults).map(key => [key, saved[key] ?? defaults[key]]));
  const tabs = ['Legit', 'Rage', 'Visuals', 'Movement', 'Misc', 'Skins', 'Settings'];

  // Module binds are stored separately so older exported configs remain compatible.
  const BIND_KEY = 'silly-v2.module-keybinds.v1';
  const bindable = new Set([
    'antiAim', 'fakeLag', 'rageBot', 'rapidFire', 'silentAim',
    'legitAim', 'legitTrigger', 'legitRcs',
    'autoBhop', 'autoStrafe', 'vmChams', 'worldEnabled', 'boneESP', 'arrowESP',
    'thirdPerson', 'hitsounds', 'noSpread', 'skinChanger', 'boxESP', 'speedHack', 'pixelSurf'
  ]);
  let binds = {};
  try {
    const stored = JSON.parse(localStorage.getItem(BIND_KEY) || '{}');
    if (stored && typeof stored === 'object' && !Array.isArray(stored)) {
      for (const [key, code] of Object.entries(stored)) {
        if (bindable.has(key) && typeof code === 'string' && /^([A-Za-z0-9]+)$/.test(code) && code.length < 30 && code !== 'ShiftRight') binds[key] = code;
      }
    }
  } catch {}
  const saveBinds = () => { try { localStorage.setItem(BIND_KEY, JSON.stringify(binds)); } catch {} };
  let awaitingBind = null;
  const keyName = code => {
    if (!code) return '•••';
    if (/^Key[A-Z]$/.test(code)) return code.slice(3);
    if (/^Digit[0-9]$/.test(code)) return code.slice(5);
    return ({Space:'SPACE',ShiftLeft:'L SHIFT',ControlLeft:'L CTRL',ControlRight:'R CTRL',
      AltLeft:'L ALT',AltRight:'R ALT',Mouse0:'MOUSE1',ArrowUp:'UP',ArrowDown:'DOWN',
      ArrowLeft:'LEFT',ArrowRight:'RIGHT'})[code] || code.replace(/^(Numpad)/,'NUM ' ).toUpperCase();
  };
  const refreshBindButtons = () => {
    if (!page) return;
    page.querySelectorAll('[data-bind-key]').forEach(button => {
      const key = button.dataset.bindKey;
      const listening = awaitingBind?.key === key;
      button.classList.toggle('listening', listening);
      button.textContent = listening ? 'PRESS KEY' : keyName(binds[key]);
      button.title = listening ? 'Press a key to bind, or ESC to clear / cancel' :
        ('Bind ' + key + '. ESC removes the current bind.');
    });
  };
  function bindButton(key, isHeader = false) {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'silly-bind' + (isHeader ? ' bind-header' : '');
    button.dataset.bindKey = key;
    button.setAttribute('aria-label', 'Set keybind for ' + key);
    button.addEventListener('click', e => {
      e.preventDefault(); e.stopPropagation();
      awaitingBind = {key};
      refreshBindButtons();
      button.focus();
    });
    return button;
  }
  // Install before game/menu key listeners. Never toggle while menu is open.
  window.addEventListener('keydown', e => {
    if (!e.isTrusted) return;
    if (awaitingBind) {
      e.preventDefault(); e.stopImmediatePropagation();
      if (e.repeat) return;
      const key = awaitingBind.key;
      awaitingBind = null;
      if (e.code === 'Escape') delete binds[key];
      else if (e.code && e.code !== 'ShiftRight' && !/^(Meta|OS)/.test(e.code)) {
        // One key controls one module; rebinding removes an old assignment.
        for (const name of Object.keys(binds)) if (binds[name] === e.code) delete binds[name];
        binds[key] = e.code;
      }
      saveBinds(); refreshBindButtons();
      return;
    }
    if (e.repeat || uiOpen || e.code === 'ShiftRight' || e.code === 'Escape' ||
        e.ctrlKey || e.altKey || e.metaKey ||
        /^(INPUT|TEXTAREA|SELECT)$/.test(document.activeElement?.tagName || '') ||
        document.activeElement?.isContentEditable) return;
    const key = Object.keys(binds).find(name => binds[name] === e.code && bindable.has(name));
    if (!key) return;
    cfg[key] = !cfg[key];
    save();
    e.preventDefault();
    e.stopImmediatePropagation();
  }, true);


  if (!tabs.includes(cfg.tab)) cfg.tab = 'Visuals';

  const save = () => {
    try {
      localStorage.setItem(KEY, JSON.stringify(cfg));
    } catch {}
  };

  const configKeys = Object.keys(defaults).filter(key => !['x', 'y', 'tab', 'compact'].includes(key));

  const configEnums = {
    tab: tabs, strafeMode: ['wasd','legit','rage'], fakeLagMode: ['always','move','random'],
    aaBase: ['target','view'], aaYawMode: ['backward','forward','spin'],
    aaPitch: ['down','up','level','view'], aaJitter: ['off','center','offset','three','random'],
    aaDesync: ['off','static','alternate','sway'], worldMode: ['day','night'], worldFogMode: ['distance','exponential']
  };
  const configRanges = {
    silentFov:[20,500], movementSpeed:[0.1,40],
    thirdDistance:[.02,5], fakeLagLimit:[0,400], rageFov:[1,180],
    aaYawOffset:[-180,180], aaSpinSpeed:[-360,360], aaJitterRange:[0,180],
    aaInterval:[40,1000], aaDesyncAmount:[0,60], hitsoundVolume:[0,100], vmArmOpacity:[0,100], vmWeaponOpacity:[0,100],
    vmTintStrength:[0,100], vmArmBrightness:[0,300], worldRainIntensity:[0,100], worldRainSpeed:[10,100], worldFogDensity:[0,100], worldFogNear:[0,250], worldFogFar:[10,500]
  };

  function parseConfig(text) {
    const data = JSON.parse(text.replace(/^\uFEFF/, ''));
    if (!data || typeof data !== 'object' || Array.isArray(data)) throw Error('Config must contain a settings object.');
    if (data.format !== undefined && data.format !== 'silly-v2') throw Error('Unsupported config format.');
    if (data.version !== undefined && data.format === 'silly-v2' && data.version !== 1) throw Error('Unsupported config version.');
    const settings = data.settings ?? data;
    if (!settings || typeof settings !== 'object' || Array.isArray(settings)) throw Error('Missing settings object.');
    const result = {};
    for (const key of configKeys) {
      if (!Object.prototype.hasOwnProperty.call(settings, key)) continue;
      const value = settings[key];
      if (key === 'x' || key === 'y') {
        if (value !== null && (typeof value !== 'number' || !Number.isFinite(value))) throw Error('Invalid ' + key);
      } else if (typeof value !== typeof defaults[key]) throw Error('Invalid type for ' + key);
      if (typeof value === 'number' && !Number.isFinite(value)) throw Error('Invalid number for ' + key);
      if (configEnums[key] && !configEnums[key].includes(value)) throw Error('Invalid option for ' + key);
      if (['accent','vmTint','worldFogColor'].includes(key) && !/^#[0-9a-f]{6}$/i.test(value)) throw Error('Invalid accent color.');
      if (configRanges[key] && (value < configRanges[key][0] || value > configRanges[key][1])) throw Error('Out-of-range value for ' + key);
      result[key] = value;
    }
    if (!Object.keys(result).length) throw Error('No recognized settings found.');
    return result;
  }

  function exportConfig() {
    const settings = Object.fromEntries(configKeys.map(key => [key, cfg[key]]));
    const blob = new Blob([JSON.stringify({format:'silly-v2', version:1, settings}, null, 2)], {type:'application/json'});
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = 'Silly-V2.cfg';
    document.body.append(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  function configControls() {
    const panel = section('Configs', 'Import or export module settings and colors as a .cfg file. Imports apply immediately. Missing settings keep their current values.');
    const message = elem('p', 'note');
    message.setAttribute('role', 'status');
    const exportButton = elem('button', 'action', 'Export .cfg');
    exportButton.onclick = exportConfig;
    const importButton = elem('button', 'action', 'Import .cfg');
    const picker = elem('input');
    picker.type = 'file';
    picker.accept = '.cfg,application/json';
    picker.hidden = true;
    importButton.onclick = () => picker.click();
    picker.onchange = async () => {
      const file = picker.files?.[0];
      if (!file) return;
      try {
        if (file.size > 128 * 1024) throw Error('Config exceeds 128 KB.');
        const settings = parseConfig(await file.text());
        Object.assign(cfg, settings);
        save();
        window.__sillyV3Rerender?.();
        const notice = elem('p', 'note', 'Imported ' + file.name + ' (' + Object.keys(settings).length + ' settings).');
        notice.setAttribute('role', 'status');
        page.prepend(notice);
      } catch (error) {
        message.textContent = 'Import failed: ' + error.message;
      } finally { picker.value = ''; }
    };
    panel.append(exportButton, importButton, picker, message);
  }

  // Artemis-compatible player_state transport. Local physics stays untouched.
  const fakeNet = new WeakMap();
  const fakeSnapshotKeys = ['x', 'y', 'z', 'yaw', 'pitch', 'crouch', 'crouching', 'onGround'];
  const snapshotState = state => Object.fromEntries(
    fakeSnapshotKeys.filter(key => key in state).map(key => [key, state[key]])
  );
  // The December multiplayer transport is a 47-byte BINARY frame.
  // From main(2).js: STATE opcode 0x02, seq@1, time@5, x@9, y@13,
  // z@17 (LE f32), yaw@21 (LE i16 / 10000), velocities@25, flags@31.
  // The old JSON player_state hook remains for old game versions, but it
  // never sees this release's native multiplayer STATE traffic.
  const binaryStateLength = 47;
  const binaryNetStats = {
    binaryStatePackets:0, jsonStatePackets:0,
    binaryFreezeOrLagPackets:0, lastTransport:'none', lastMode:null,
    lastReal:null, lastReported:null
  };
  window.sillyV2NetStatus = () => {
    const g = window.game;
    const enemyList = g ? characterEntities(g).filter(e => e?.alive &&
      (!g.player?.team || e.team !== g.player.team)) : [];
    return {
      ...binaryNetStats,
      online: !!g?.online,
      fakeLagEnabled:!!cfg.fakeLag,
      fakeFreezeEnabled:!!cfg.fakeFreeze,
      hiddenByNetwork:enemyList.filter(e => e.isNet && e._netHidden).length,
      visibleEnemies:enemyList.filter(e => !(e.isNet && e._netHidden)).length,
      note:'Counts show local packet handling, not server acceptance of Fake Lag/Freeze.'
    };
  };
  // Multiplayer Anti Aim: change only serialized orientation, never the physical
  // player angles or camera. Keeping them separate preserves local aiming.
  const antiAimNetStats = {patchedBinary:0, patchedJSON:0, lastYaw:null, lastPitch:null,
    realAngleAttackPackets:0, attackGuardActive:false, attackEvents:0, lastAttackSource:null};
  // Attack guard: leave actual attack packets untouched and temporarily send
  // the player's REAL camera orientation in state updates while firing.
  // Restoring fake angles afterward affects only multiplayer state packets.
  const attackButtons = new Set();
  let attackGuardUntil = 0;
  const ATTACK_RELEASE_GRACE_MS = 260;
  const attackEligible = () => {
    const g = capturedGame || (isGameEngine(window.game) ? window.game : null);
    return !!g?.online && g.state === 'playing' && !!g.player?.alive &&
      !window.__sillyV3MenuOpen;
  };
  function attackDown(e) {
    if (!cfg.antiAim || !attackEligible()) return;
    if (e.button !== 0 && e.button !== 2) return;
    attackButtons.add(e.button);
    attackGuardUntil = performance.now() + ATTACK_RELEASE_GRACE_MS;
  }
  function attackUp(e) {
    if (e.button !== 0 && e.button !== 2) return;
    attackButtons.delete(e.button);
    attackGuardUntil = performance.now() + ATTACK_RELEASE_GRACE_MS;
  }
  // Capture-phase listeners do not consume or change any game input.
  window.addEventListener('mousedown', attackDown, true);
  window.addEventListener('mouseup', attackUp, true);
  window.addEventListener('blur', () => {
    attackButtons.clear();
    attackGuardUntil = 0;
  }, true);
  // A synthetic auto-fire or weapon action doesn't necessarily dispatch DOM
  // mousedown. Extend the same orientation guard from the actual game actions.
  function noteAttack(source) {
    if (!cfg.antiAim || !attackEligible()) return;
    attackGuardUntil = Math.max(attackGuardUntil,
      performance.now() + ATTACK_RELEASE_GRACE_MS);
    antiAimNetStats.attackEvents++;
    antiAimNetStats.lastAttackSource = source;
  }
  function useRealAnglesForAttack() {
    const active = attackEligible() && (attackButtons.size > 0 || performance.now() < attackGuardUntil);
    antiAimNetStats.attackGuardActive = active;
    return active;
  }
  let antiAimPoseCache = null;
  function outgoingAntiAimPose() {
    const g = capturedGame || (isGameEngine(window.game) ? window.game : null);
    if (!cfg.antiAim || !g?.online || g.state !== 'playing' || !g.player?.alive)
      return null;
    // In the attack window, don't patch state yaw/pitch. The original
    // outgoing packet already contains the physical camera direction.
    if (useRealAnglesForAttack()) {
      antiAimNetStats.realAngleAttackPackets++;
      return null;
    }
    const now = performance.now();
    if (antiAimPoseCache && antiAimPoseCache.game === g && now - antiAimPoseCache.at < 16)
      return antiAimPoseCache.pose;
    const pose = antiAimModelPose(g);
    if (!pose || !Number.isFinite(pose.yaw) || !Number.isFinite(pose.pitch)) return null;
    antiAimPoseCache = {game:g,at:now,pose};
    return pose;
  }
  window.sillyV3AntiAimStatus = () => ({
    enabled:!!cfg.antiAim, multiplayer:!!capturedGame?.online,
    ...antiAimNetStats, attackGuardActive: attackEligible() &&
      (attackButtons.size > 0 || performance.now() < attackGuardUntil),
    note:'Attack guard includes mouse, weapon, knife, grenade, Ragebot and Silent Aim; server acceptance remains unverified.'
  });
  const nativeSocketSend = window.WebSocket?.prototype.send;
  if (nativeSocketSend) {
    window.WebSocket.prototype.send = function(data) {
      // Preserve non-state binary traffic, including shots, unmodified.
      // Don't assume binary packets are JSON or modify similarly shaped
      // packets unless their length and opcode match the exact game protocol.
      if (data instanceof ArrayBuffer || ArrayBuffer.isView(data)) {
        const v = data instanceof ArrayBuffer ? new DataView(data) :
          new DataView(data.buffer, data.byteOffset, data.byteLength);
        if (v.byteLength !== binaryStateLength || v.getUint8(0) !== 0x02) {
          return nativeSocketSend.call(this, data);
        }
        binaryNetStats.binaryStatePackets++;
        binaryNetStats.lastTransport = 'binary 0x02';
        const state = {
          x:v.getFloat32(9,true), y:v.getFloat32(13,true),
          z:v.getFloat32(17,true), yaw:v.getInt16(21,true)/10000,
          vx:v.getInt16(25,true)/100, vy:v.getInt16(27,true)/100,
          vz:v.getInt16(29,true)/100
        };
        if (![state.x,state.y,state.z,state.yaw].every(Number.isFinite)) {
          return nativeSocketSend.call(this, data);
        }
        const live = !!(v.getUint8(31)&0x40) &&
          window.game?.player?.alive !== false;
        const original = {x:state.x,y:state.y,z:state.z};
        binaryNetStats.lastReal = original;
        // Separate per-socket binary state from legacy JSON fake-lag state.
        let net = fakeNet.get(this);
        if (!net) { net = {}; fakeNet.set(this, net); }
        if (!net.binary) {
          net.binary = {last:null,freeze:null,lag:null,at:0,interval:0,
            mode:'',limit:0};
        }
        const bn = net.binary;
        const now = performance.now();
        const teleported = bn.last && Math.hypot(
          state.x-bn.last.x,state.y-bn.last.y,state.z-bn.last.z)>5;
        const moved = bn.last && Math.hypot(
          state.x-bn.last.x,state.z-bn.last.z)>0.015;
        bn.last = original;
        if (!live || teleported) {bn.freeze=null;bn.lag=null;}
        let reported=null;
        let mode=null;
        if (live && cfg.fakeFreeze) {
          if (!bn.freeze) bn.freeze=original;
          reported=bn.freeze;
          bn.lag=null;
          mode='binary freeze';
        } else if (live && cfg.fakeLag) {
          bn.freeze=null;
          const rawLimit=Number(cfg.fakeLagLimit);
          const limit=Number.isFinite(rawLimit)?Math.max(0,Math.min(400,rawLimit)):120;
          const lagMode=['always','move','random'].includes(cfg.fakeLagMode) ?
            cfg.fakeLagMode:'always';
          const moving=Math.hypot(state.vx,state.vz)>0.5 || moved;
          if (limit>0 && (lagMode!=='move'||moving)) {
            if (!bn.lag || now-bn.at>=bn.interval || bn.mode!==lagMode || bn.limit!==limit) {
              bn.lag=original;
              bn.at=now;
              bn.interval=lagMode==='random' ? Math.max(0,
                limit+(Math.random()*2-1)*Math.min(80,limit*.25)):limit;
              bn.mode=lagMode;
              bn.limit=limit;
            }
            reported=bn.lag;
            mode='binary lag';
          } else bn.lag=null;
        } else { bn.freeze=null; bn.lag=null; }
        binaryNetStats.lastMode=mode;
        const aaPose = outgoingAntiAimPose();
        if (!reported && !aaPose) {
          binaryNetStats.lastReported=original;
          return nativeSocketSend.call(this,data);
        }
        const bytes=new Uint8Array(v.buffer,v.byteOffset,v.byteLength).slice();
        const patched=new DataView(bytes.buffer);
        if (reported) {
          patched.setFloat32(9,reported.x,true);
          patched.setFloat32(13,reported.y,true);
          patched.setFloat32(17,reported.z,true);
          patched.setInt16(25,0,true);
          patched.setInt16(27,0,true);
          patched.setInt16(29,0,true);
          binaryNetStats.binaryFreezeOrLagPackets++;
        }
        if (aaPose) {
          // The STATE packet stores yaw/pitch as signed LE i16 radians * 10000.
          patched.setInt16(21,Math.round(aaPose.yaw*10000),true);
          patched.setInt16(23,Math.round(aaPose.pitch*10000),true);
          antiAimNetStats.patchedBinary++;
          antiAimNetStats.lastYaw=aaPose.yaw;
          antiAimNetStats.lastPitch=aaPose.pitch;
        }
        binaryNetStats.lastReported={...reported || original};
        return nativeSocketSend.call(this,bytes.buffer);
      }
      if (typeof data !== 'string') return nativeSocketSend.call(this, data);
      let packet;
      try { packet = JSON.parse(data); } catch { return nativeSocketSend.call(this, data); }
      if (packet?.type !== 'player_state' || !packet.state ||
          !['x', 'y', 'z'].every(key => Number.isFinite(packet.state[key]))) {
        return nativeSocketSend.call(this, data);
      }
      let net = fakeNet.get(this);
      if (!net) {
        net = { freeze: null, lag: null, last: null, at: 0, interval: 0, mode: '' };
        fakeNet.set(this, net);
      }
      binaryNetStats.jsonStatePackets++;
      binaryNetStats.lastTransport = 'legacy JSON player_state';
      const state = packet.state;
      const now = performance.now();
      const rawLimit = Number(cfg.fakeLagLimit);
      const limit = Number.isFinite(rawLimit) ? Math.max(0, Math.min(400, rawLimit)) : 120;
      const mode = ['always', 'move', 'random'].includes(cfg.fakeLagMode) ? cfg.fakeLagMode : 'always';
      const active = state.alive !== false && window.game?.player?.alive !== false;
      const moved = net.last && Math.hypot(state.x-net.last.x, state.z-net.last.z) > 0.015;
      const moving = Math.hypot(Number(state.vx)||0, Number(state.vz)||0) > 0.5 || moved;
      const teleported = net.last && Math.hypot(state.x-net.last.x, state.y-net.last.y, state.z-net.last.z) > 5;
      net.last = { x: state.x, y: state.y, z: state.z };
      if (!active || teleported) { net.freeze = null; net.lag = null; }
      if (!cfg.fakeFreeze || !active) net.freeze = null;
      if (!cfg.fakeLag || !active || (mode === 'move' && !moving)) net.lag = null;
      let snap = null;
      if (cfg.fakeFreeze && active) {
        if (!net.freeze) net.freeze = snapshotState(state);
        snap = net.freeze;
        net.lag = null;
      } else if (cfg.fakeLag && active && limit > 0 && (mode !== 'move' || moving)) {
        if (!net.lag || now-net.at >= net.interval || net.mode !== mode || net.limit !== limit) {
          net.lag = snapshotState(state);
          net.at = now;
          net.interval = mode === 'random' ? Math.max(0, limit+(Math.random()*2-1)*Math.min(80,limit*0.25)) : limit;
          net.limit = limit;
          net.mode = mode;
        }
        snap = net.lag;
      }
      const aaPose = outgoingAntiAimPose();
      if (!snap && !aaPose) return nativeSocketSend.call(this, data);
      const reported = snap ? { ...state, ...snap, vx: 0, vy: 0, vz: 0, walking: false } : { ...state };
      if (aaPose) {
        reported.yaw=aaPose.yaw;
        reported.pitch=aaPose.pitch;
        antiAimNetStats.patchedJSON++;
        antiAimNetStats.lastYaw=aaPose.yaw;
        antiAimNetStats.lastPitch=aaPose.pitch;
      }
      return nativeSocketSend.call(this, JSON.stringify({ ...packet, state: reported }));
    };
  }

  const norm = s => String(s || '').toLowerCase().trim().replace(/^weapon_/, '');
  const titlecase = s => String(s || '').replace(/[_-]/g, ' ').replace(/\b\w/g, c => c.toUpperCase());

  const knifeRE = /knife|bayonet|karambit|dagger|falchion|bowie|huntsman|navaja|nomad|paracord|skeleton|stiletto|survival|talon|ursus|kukri/i;
  const isKnife = s => knifeRE.test(norm(s));
  let uiOpen = false;
  let root, box, nav, page;
  let lockEl, hadLock = false, drag = null;

  // =====================================================
  // HITSOUNDS: custom local audio on confirmed kills
  // =====================================================
  let hitsoundURL = null;
  let hitsoundName = '';
  const hitsoundPlayers = new Set();

  // HITMARKERS + DAMAGE NUMBERS
  let hitmarkerAt = 0;
  let hitmarkerHead = false;
  let hitmarkerPos = null; // world position of the last hit, for tracer line
  const damageNumbers = [];

  function triggerHitmarker(headshot = false, x = null, y = null, z = null) {
    if (!cfg.hitmarkers) return;
    hitmarkerAt = performance.now();
    hitmarkerHead = !!headshot;
    hitmarkerPos = (x != null && y != null && z != null) ? {x, y, z} : null;
  }

  function addDamageNumber(x, y, z, dmg, headshot) {
    damageNumbers.push({x, y, z, dmg: Math.round(dmg), at: performance.now(), headshot: !!headshot});
  }

  function playHitsound() {
    if (!cfg.hitsounds || !hitsoundURL) return;
    const audio = new Audio(hitsoundURL);
    audio.volume = Math.max(0, Math.min(1, Number(cfg.hitsoundVolume) / 100));
    hitsoundPlayers.add(audio);
    const cleanup = () => hitsoundPlayers.delete(audio);
    audio.addEventListener('ended', cleanup, {once:true});
    audio.addEventListener('error', cleanup, {once:true});
    audio.play().catch(cleanup);
  }

  function hitsoundDatabase() {
    return new Promise((resolve, reject) => {
      const request = indexedDB.open('SillyV2Hitsounds', 1);
      request.onupgradeneeded = () => request.result.createObjectStore('audio');
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
  }

  async function storeHitsound(file) {
    const db = await hitsoundDatabase();
    try {
      await new Promise((resolve, reject) => {
        const tx = db.transaction('audio', 'readwrite');
        tx.objectStore('audio').put({blob:file, name:file.name}, 'selected');
        tx.oncomplete = resolve;
        tx.onerror = () => reject(tx.error);
        tx.onabort = () => reject(tx.error);
      });
    } finally { db.close(); }
  }

  async function loadHitsound() {
    try {
      const db = await hitsoundDatabase();
      let item;
      try {
        item = await new Promise((resolve, reject) => {
          const tx = db.transaction('audio', 'readonly');
          const req = tx.objectStore('audio').get('selected');
          req.onsuccess = () => resolve(req.result);
          req.onerror = () => reject(req.error);
        });
      } finally { db.close(); }
      if (item?.blob) setHitsound(item.blob, item.name);
    } catch (error) { console.warn('[Hitsounds] Could not restore audio:', error); }
  }

  function setHitsound(blob, name) {
    const previous = hitsoundURL;
    hitsoundURL = URL.createObjectURL(blob);
    hitsoundName = name || 'Custom audio';
    if (previous) URL.revokeObjectURL(previous);
  }

  // NO ADS — completely removes ad elements from the DOM
  // Selectors are deliberately specific so the Silly menu and game UI survive.
  const AD_SELECTORS = [
    'iframe[src*="doubleclick" i]',
    'iframe[src*="googlesyndication" i]',
    'iframe[src*="adnetwork" i]',
    'iframe[src*="adserver" i]',
    'iframe[src*="adtech" i]',
    'ins.adsbygoogle',
    '.adsbygoogle',
    '.ad-banner',
    '.ad-container',
    '.ad-wrapper',
    '.ad-slot',
    '.ad-unit',
    '.ad-placeholder',
    '.advertisement',
    '.advertising',
    '[data-adunit]',
    '[data-google-ad]',
    '.google-ad',
    '.adsense',
    '.adframe',
    '#ad-frame',
    '#ad-banner',
    '#ad-container'
  ];

  function removeAds() {
    if (!cfg.noAds) return;
    for (const sel of AD_SELECTORS) {
      try {
        const nodes = document.querySelectorAll(sel);
        for (const node of nodes) {
          // Never touch the Silly menu or anything inside it.
          if (node.closest?.('#sillyv3-host, #silly-backdrop')) continue;
          node.remove();
        }
      } catch {}
    }
  }

  let adsObserver = null;
  function startAdsObserver() {
    if (adsObserver) return;
    adsObserver = new MutationObserver(() => {
      if (cfg.noAds) removeAds();
    });
    adsObserver.observe(document.documentElement || document.body, { childList: true, subtree: true });
  }
  function stopAdsObserver() {
    if (adsObserver) { adsObserver.disconnect(); adsObserver = null; }
  }

  // SECRET INSPECT — forces weapons into the hidden/secret inspect animation.
  // Discovers the game's real inspect API at runtime instead of guessing.
  const secretInspectTried = new WeakSet();
  const secretInspectMixers = new WeakMap();
  const INSPECT_CLIP_NAMES = ['inspect', 'secret', 'secret_inspect', 'inspect_secret', 'idle_inspect', 'weapon_inspect', 'inspect_secret_alt'];

  function callIfFn(obj, method, ...args) {
    if (!obj || typeof obj[method] !== 'function') return false;
    try { obj[method](...args); return true; } catch { return false; }
  }

  function setIfProp(obj, prop, val) {
    if (!obj || !(prop in obj)) return false;
    try { obj[prop] = val; return true; } catch { return false; }
  }

  function tryInspectOnObject(obj) {
    if (!obj || secretInspectTried.has(obj)) return false;
    secretInspectTried.add(obj);
    let worked = false;

    // 1. Try any property/method whose name contains 'inspect' or 'secret'
    const keys = Object.getOwnPropertyNames(obj);
    for (const k of keys) {
      if (!/inspect|secret/i.test(k)) continue;
      const v = obj[k];
      if (typeof v === 'function') { if (callIfFn(obj, k, 'secret')) worked = true; }
      else if (typeof v === 'boolean') { if (setIfProp(obj, k, true)) worked = true; }
      else if (typeof v === 'string') { if (setIfProp(obj, k, 'secret')) worked = true; }
    }
    // 2. Try direct known API names
    if (callIfFn(obj, 'setSecretInspect', true)) worked = true;
    if (callIfFn(obj, 'forceInspect', 'secret')) worked = true;
    if (callIfFn(obj, 'playInspect', 'secret')) worked = true;
    if (callIfFn(obj, 'inspect', 'secret')) worked = true;
    if (callIfFn(obj, 'playAnimation', 'inspect')) worked = true;
    if (callIfFn(obj, 'playAnimation', 'secret')) worked = true;
    if (callIfFn(obj, 'playAnimation', 'weapon_inspect')) worked = true;
    if (setIfProp(obj, 'secretInspect', true)) worked = true;
    if (setIfProp(obj, 'inspectState', 'secret')) worked = true;
    if (setIfProp(obj, 'inspecting', true)) worked = true;
    if (setIfProp(obj, 'forceSecretInspect', true)) worked = true;

    return worked;
  }

  function findAnimationRoots(node, out = []) {
    if (!node) return out;
    // Three.js SkinnedMesh or object with animations
    if (node.isSkinnedMesh && node.animations && node.animations.length) out.push(node);
    if (node.mixer) out.push({node, mixer: node.mixer});
    if (node.userData?.mixer) out.push({node, mixer: node.userData.mixer});
    node.children?.forEach?.(c => findAnimationRoots(c, out));
    return out;
  }

  function playInspectOnMixer(mixer) {
    if (!mixer) return;
    // Try to find inspect clips on the mixer
    if (mixer._actions) {
      for (const action of mixer._actions.keys()) {
        const name = (action.name || action._clip?.name || '').toLowerCase();
        if (INSPECT_CLIP_NAMES.some(n => name.includes(n))) {
          try { action.play(); } catch {}
        }
      }
    }
  }

  function scanViewmodelForInspect(g) {
    const vm = g?.viewmodel;
    if (!vm || !vm.scene) return;
    const roots = findAnimationRoots(vm.scene);
    const T = window.THREE || g?.THREE;
    roots.forEach(r => {
      if (r.mixer) { playInspectOnMixer(r.mixer); return; }
      if (r.isSkinnedMesh && r.animations?.length && T?.AnimationMixer) {
        try {
          const mxr = new T.AnimationMixer(r);
          r.animations.forEach(c => {
            const name = (c.name || '').toLowerCase();
            if (INSPECT_CLIP_NAMES.some(n => name.includes(n))) {
              try { mxr.clipAction(c).play(); } catch {}
            }
          });
        } catch {}
      }
    });
  }

  function ensureSecretInspect() {
    if (!cfg.secretInspect) return;
    const g = window.game;
    if (!g) return;

    // Try inspect API on all likely objects (retry each frame since weapons swap)
    tryInspectOnObject(g.weapons);
    tryInspectOnObject(g.viewmodel);
    tryInspectOnObject(g);
    try { tryInspectOnObject(g.player?.activeWeapon); } catch {}
    try { tryInspectOnObject(g.player?.weapon); } catch {}
    try { tryInspectOnObject(g.input); } catch {}

    // Also try to trigger inspect through the game's input action system
    try {
      if (g.input && typeof g.input.wasPressedA === 'function') {
        for (const action of ['inspect', 'use', 'secondary', 'attack2', 'slot3', 'reload']) {
          try { g.input.wasPressedA(action); } catch {}
        }
      }
    } catch {}

    // Drive viewmodel animation mixers
    scanViewmodelForInspect(g);
  }
  setInterval(ensureSecretInspect, 50);

  function hitsoundControls() {
    const panel = section('Hitsounds', 'Play your own audio file whenever you kill an enemy.');
    check(panel, 'Enable Hitsounds', 'hitsounds');
    aaRange(panel, 'Volume', 'hitsoundVolume', 0, 100, 1, '%');
    const fileRow = elem('div', 'field');
    fileRow.style.flexWrap = 'wrap';
    const filename = elem('span', '', hitsoundName || 'No audio selected');
    filename.style.overflowWrap = 'anywhere';
    const picker = elem('input');
    picker.type = 'file';
    picker.accept = 'audio/*,.mp3,.wav,.ogg,.oga,.flac,.m4a,.aac,.opus,.webm';
    picker.setAttribute('aria-label', 'Choose custom hitsound audio file');
    // Keep the native file input VISIBLE and directly clickable. Chrome and
    // Firefox may decline to open a picker triggered through a transparent
    // input overlay inside a ShadowRoot, especially with card pointer handlers.
    // No synthetic .click(), label forwarding, or opacity:0 overlays.
    picker.className = 'silly-native-audio-picker';
    picker.title = 'Import a custom hitsound';
    picker.style.cssText = 'display:block;position:relative;opacity:1;visibility:visible;width:min(100%,260px);min-width:180px;max-width:100%;min-height:38px;cursor:pointer;z-index:2;';
    picker.addEventListener('pointerdown', event => event.stopPropagation());
    picker.addEventListener('click', event => event.stopPropagation());
    const previewButton = elem('button', 'action', 'Preview');
    previewButton.type = 'button';
    const notice = elem('p', 'note');
    notice.setAttribute('role', 'status');
    const say = message => { notice.textContent = message; };
    picker.addEventListener('change', async () => {
      const file = picker.files?.[0];
      if (!file) return;
      try {
        if (file.size === 0) throw Error('The selected file is empty.');
        if (file.size > 25 * 1024 * 1024) throw Error('Audio must be under 25 MB.');
        if (!file.type.startsWith('audio/') && !/\.(mp3|wav|ogg|oga|flac|m4a|aac|opus|webm)$/i.test(file.name))
          throw Error('Choose an audio file (MP3, WAV, OGG, M4A, etc.).');
        setHitsound(file, file.name);
        filename.textContent = hitsoundName;
        say('Imported ' + file.name + '. Saving locally...');
        try {
          await storeHitsound(file);
          say('Saved ' + file.name + ' for future visits.');
        } catch (storageError) {
          console.warn('[SillyV3 hitsounds] Audio imported but could not be saved:', storageError);
          say('Audio loaded for this visit, but browser storage failed: ' + (storageError?.message || storageError));
        }
      } catch (error) {
        console.warn('[SillyV3 hitsounds] Audio import failed:', error);
        say('Import failed: ' + (error?.message || error));
      } finally {
        picker.value = '';
      }
    });
    previewButton.onclick = () => {
      if (!hitsoundURL) { say('Import an audio file first.'); return; }
      const audio = new Audio(hitsoundURL);
      audio.volume = Math.max(0, Math.min(1, Number(cfg.hitsoundVolume) / 100));
      audio.play().then(() => say('Playing ' + hitsoundName)).catch(error => {
        say('Preview failed: ' + error.message + '. Try MP3 or WAV.');
      });
    };
    fileRow.append(filename, picker, previewButton);
    panel.append(fileRow, notice);
  }

  loadHitsound().then(() => {
    if (cfg.tab === 'Misc' && page) renderPage();
  });

  // =====================================================
  // LOCAL VIEWMODEL CHAMS + WORLD VISUAL SETTINGS
  // =====================================================
  // Only traverse the local first-person viewmodel scene. Never alter
  // game.scene materials, enemy entities, or shared source materials.
  const vmOriginals = new Map();
  let vmTrackedScene = null;
  const worldOriginals = new WeakMap();
  const worldLightOriginals = new Map();
  const worldRendererOriginals = new Map();
  let worldActiveScene = null;
  const clamp01 = value => Math.max(0, Math.min(1, Number(value) || 0));

  // Match actual viewmodel parts, rather than broad ancestor names like
  // "skin" (which also appears in weapon/skin hierarchies).
  const vmArmName = /(?:^|[^a-z])(?:arms?|hands?|gloves?|sleeves?|wrists?|fingers?|forearms?)(?:$|[^a-z])/i;
  const vmWeaponName = /(?:^|[^a-z])(?:weapon|gun|rifle|pistol|sniper|shotgun|smg|knife|blade|magazine|receiver|barrel|stock|scope|sight|slide|trigger|grip|silencer|suppressor|muzzle|bullet|shell|bolt|optic|ak47|m4a1|m4|awp|glock|usp|deagle|famas|galil|aug|sg553|mp5|mp7|mp9|ump|p90|nova|xm1014|m249|negev)(?:$|[^a-z])/i;

  function classifyViewMesh(mesh) {
    // A weapon's own mesh/material name wins over a generic named parent.
    // Without confident evidence of arms, leave it categorized as weapon:
    // when Weapon Chams is OFF it must never receive arm opacity.
    const own = [mesh.name, mesh.material?.name, mesh.userData?.name]
      .filter(v => typeof v === 'string').join(' ');
    if (vmWeaponName.test(own)) return 'weapon';
    if (vmArmName.test(own)) return 'arms';
    let node = mesh.parent;
    for (let depth = 0; node && depth < 7; node = node.parent, depth++) {
      const name = String(node.name || '');
      if (vmWeaponName.test(name)) return 'weapon';
      if (vmArmName.test(name)) return 'arms';
    }
    // Some viewmodel meshes use unnamed geometries, but arm skinned meshes
    // commonly expose an armature. Do not infer arms from generic "skin".
    const boneNames = mesh.skeleton?.bones?.map(b => b.name).join(' ') || '';
    if (vmWeaponName.test(boneNames)) return 'weapon';
    if (vmArmName.test(boneNames)) return 'arms';
    return 'weapon';
  }
  // Detached meshes go back to their original materials. Keep a bounded
  // pool of private clones so switching back can reuse compiled programs.
  const vmIdle = new Map();
  let vmFrame = 0;
  function freeVM(entry) {
    entry.owned.forEach((mat,i) => {
      if (mat && mat !== entry.sources[i]) mat.dispose?.();
    });
  }
  function releaseVM(mesh, entry) {
    if (mesh.material === entry.cloned) mesh.material = entry.original;
    vmOriginals.delete(mesh);
    vmIdle.set(mesh, entry);
    if (vmIdle.size > 128) {
      const oldest = vmIdle.keys().next().value;
      freeVM(vmIdle.get(oldest));
      vmIdle.delete(oldest);
    }
  }
  function restoreViewmodel() {
    for (const [mesh, entry] of vmOriginals) {
      if (mesh.material === entry.cloned) mesh.material = entry.original;
      freeVM(entry);
    }
    for (const entry of vmIdle.values()) freeVM(entry);
    vmIdle.clear();
    vmOriginals.clear();
    vmTrackedScene = null;
  }
  function updateViewmodelChams(g) {
    const scene = g?.viewmodel?.scene;
    if (!cfg.vmChams || !scene || (!cfg.vmArms && !cfg.vmWeapon)) {
      if (vmTrackedScene) restoreViewmodel();
      return;
    }
    if (vmTrackedScene && vmTrackedScene !== scene) restoreViewmodel();
    vmTrackedScene = scene;
    ++vmFrame;
    const strength = clamp01(cfg.vmTintStrength / 100);
    const light = Math.max(0, Math.min(300, Number(cfg.vmArmBrightness) || 0)) / 100;
    const tint = cfg.vmTint;
    let tintColor;
    scene.traverse?.(mesh => {
      if (!mesh?.isMesh || !mesh.material) return;
      let entry = vmOriginals.get(mesh);
      if (entry && mesh.material !== entry.cloned) {
        releaseVM(mesh, entry);
        entry = null;
      }
      if (!entry) {
        entry = vmIdle.get(mesh);
        if (entry && (mesh.material !== entry.original ||
            (Array.isArray(mesh.material) && (mesh.material.length !== entry.sources.length ||
              mesh.material.some((m,i) => m !== entry.sources[i]))))) {
          freeVM(entry);
          vmIdle.delete(mesh);
          entry = null;
        }
      }
      const arms = entry ? entry.arms : classifyViewMesh(mesh) === 'arms';
      if (!(arms ? cfg.vmArms : cfg.vmWeapon)) return;
      if (!entry) {
        const original = mesh.material;
        const sources = Array.isArray(original) ? original.slice() : [original];
        const owned = sources.map(m => m?.clone?.() || m);
        entry = {original, sources, owned, arms, cloned:Array.isArray(original) ? owned : owned[0], versions:[]};
      }
      if (!vmOriginals.has(mesh)) {
        vmIdle.delete(mesh);
        vmOriginals.set(mesh, entry);
        mesh.material = entry.cloned;
        entry.dirty = true;
      }
      entry.frame = vmFrame;
      const opacity = clamp01((arms ? cfg.vmArmOpacity : cfg.vmWeaponOpacity) / 100);
      const brightness = arms ? light : 1;
      const changed = entry.dirty || entry.opacity !== opacity || entry.brightness !== brightness ||
        entry.tint !== tint || entry.strength !== strength;
      for (let i=0; i<entry.owned.length; ++i) {
        const mat = entry.owned[i], source = entry.sources[i];
        if (!mat || mat === source) continue;
        if (!changed && entry.versions[i] === source.version && mat.map === source.map) continue;
        entry.versions[i] = source.version;
        const transparent = opacity < .999 || !!source.transparent;
        const glowMap = source.emissiveMap || (brightness > 1 ? source.map : null) || null;
        const recompile = mat.transparent !== transparent || !!mat.map !== !!source.map ||
          (mat.emissive && !!mat.emissiveMap !== !!glowMap);
        mat.map = source.map;
        mat.opacity = opacity;
        mat.transparent = transparent;
        mat.depthWrite = opacity >= .999 && source.depthWrite !== false;
        if (mat.color && source.color) {
          mat.color.copy(source.color);
          if (strength > 0) mat.color.lerp(tintColor ||= new mat.color.constructor(tint), strength);
          if (brightness < 1) mat.color.multiplyScalar(brightness);
        }
        if (arms && mat.emissive && source.emissive) {
          mat.emissive.copy(source.emissive);
          mat.emissiveIntensity = source.emissiveIntensity ?? 1;
          mat.emissiveMap = glowMap;
          if (brightness > 1) {
            const lift = brightness - 1;
            const glow = mat.color || source.color;
            if (glow) mat.emissive.add(glow.clone().multiplyScalar(lift * 1.8));
            mat.emissiveIntensity = 1 + lift * 1.5;
          }
        }
        if (recompile) mat.needsUpdate = true;
      }
      entry.dirty = false;
      entry.opacity = opacity;
      entry.brightness = brightness;
      entry.tint = tint;
      entry.strength = strength;
    });
    for (const [mesh, entry] of vmOriginals) {
      if (entry.frame !== vmFrame) releaseVM(mesh, entry);
    }
  }

  // Day/Night is binary. Never draw an HTML overlay over the player or HUD.
  const worldNightAmount = () => cfg.worldMode === 'night' ? 1 : 0;

  const skyMaterialOriginals = new Map();
  let worldBackgroundOriginal = null;
  function restoreSkyMaterials() {
    for (const [mat, data] of skyMaterialOriginals) {
      if (data.color && mat.color) mat.color.copy(data.color);
      if (data.opacity !== undefined) mat.opacity = data.opacity;
      mat.needsUpdate = true;
    }
    skyMaterialOriginals.clear();
  }
  // Oasis and Dune share the proven Oasis CDN night skybox while
  // keeping the game's native projection/UV mapping.
  const OASIS_NIGHT_SKY = 'https://cdn.sillyhack.com/assets/sky_oasis_new_night_fixed.jpg';
  const oasisSkyOriginals = new Map();
  const duneSkyOriginals = new Map();
  let oasisNightImage = null;
  let oasisSkyLoadStarted = false;
  let oasisSkyFailed = false;
  let oasisSkyLastScan = 0;
  const oasisSource = /sky_oasis_new_(?:low|env_mobile)\.jpg/i;
  const duneSource = /sky_(?:dune_new|dust2?|dust_2)_(?:low|env_mobile)\.jpg/i;

  function applyDuneTexture(texture, night) {
    if (!texture?.isTexture) return;
    let saved = duneSkyOriginals.get(texture);
    if (!saved) {
      if (!duneSource.test(oasisTextureSource(texture))) return;
      saved = {image:texture.image, data:texture.source?.data};
      duneSkyOriginals.set(texture, saved);
    }
    const next = night && oasisNightImage ? oasisNightImage : (saved.image || saved.data);
    if (!next || texture.image === next) return;
    texture.image = next;
    texture.needsUpdate = true;
  }

  function restoreDuneSky() {
    for (const [texture, saved] of duneSkyOriginals) {
      const original = saved.image || saved.data;
      if (original && texture.image !== original) {
        texture.image = original;
        texture.needsUpdate = true;
      }
    }
    duneSkyOriginals.clear();
  }


  function loadOasisNightSky() {
    if (oasisNightImage || oasisSkyLoadStarted || oasisSkyFailed) return;
    oasisSkyLoadStarted = true;
    const image = new Image();
    image.crossOrigin = 'anonymous';
    image.onload = () => {
      oasisNightImage = image;

    };
    image.onerror = () => {
      oasisSkyFailed = true;
      console.warn('[Silly World] Night skybox failed to load; check CDN URL and CORS:', OASIS_NIGHT_SKY);
    };
    image.src = OASIS_NIGHT_SKY;
  }

  function oasisTextureSource(texture) {
    const image = texture?.image || texture?.source?.data;
    return String(image?.currentSrc || image?.src || texture?.userData?.url || '');
  }

  function applyOasisTexture(texture, night) {
    if (!texture?.isTexture) return;
    let saved = oasisSkyOriginals.get(texture);
    if (!saved) {
      if (!oasisSource.test(oasisTextureSource(texture))) return;
      saved = {image:texture.image, data:texture.source?.data};
      oasisSkyOriginals.set(texture, saved);
    }
    const next = night && oasisNightImage ? oasisNightImage : (saved.image || saved.data);
    if (!next || texture.image === next) return;
    texture.image = next;
    texture.needsUpdate = true;
  }

  function restoreOasisSky() {
    for (const [texture, saved] of oasisSkyOriginals) {
      if (saved.image || saved.data) {
        texture.image = saved.image || saved.data;
        texture.needsUpdate = true;
      }
    }
    oasisSkyOriginals.clear();
  }

  function updateOasisSky(g, night) {
    if (night) loadOasisNightSky();
    // This avoids unnecessarily walking the entire scene every rendered frame.
    const now = performance.now();
    if (now - oasisSkyLastScan < 500) return;
    oasisSkyLastScan = now;
    const seen = new Set();
    const visitTexture = texture => {
      if (!texture || seen.has(texture)) return;
      seen.add(texture);
      applyOasisTexture(texture, night);
      applyDuneTexture(texture, night);
    };
    const visitMaterial = material => {
      if (!material) return;
      for (const mat of (Array.isArray(material) ? material : [material])) {
        if (!mat) continue;
        for (const key of ['map','envMap','backgroundMap','emissiveMap','alphaMap']) visitTexture(mat[key]);
        for (const uniform of Object.values(mat.uniforms || {})) {
          if (uniform?.value?.isTexture) visitTexture(uniform.value);
        }
      }
    };
    // Some maps put their sky in a separate scene; never touch other textures.
    for (const scene of [g.scene,g.skyScene,g._skyScene,g.backgroundScene,g.sky?.scene]) {
      if (!scene) continue;
      visitTexture(scene.background);
      scene.traverse?.(node => visitMaterial(node.material));
    }
    visitMaterial(g.sky?.material);
    visitTexture(g.sky?.texture);
    visitTexture(g.skybox?.texture);
  }

  function restoreWorld() {
    restoreOasisSky();
    restoreDuneSky();
    restoreSkyMaterials();
    if (worldActiveScene) {
      const original = worldOriginals.get(worldActiveScene);
      if (original) {
        worldActiveScene.fog = original.fog;
        if (original.backgroundColor && worldActiveScene.background?.isColor)
          worldActiveScene.background.copy(original.backgroundColor);
        if (original.backgroundIntensity !== undefined)
          worldActiveScene.backgroundIntensity = original.backgroundIntensity;
      }
    }
    for (const [light, state] of worldLightOriginals) {
      light.intensity = state.intensity;
      if (state.color && light.color) light.color.copy(state.color);
    }
    worldLightOriginals.clear();
    for (const [renderer, state] of worldRendererOriginals) {
      if (state.toneMappingExposure !== undefined && Number.isFinite(state.toneMappingExposure))
        renderer.toneMappingExposure = state.toneMappingExposure;
    }
    worldRendererOriginals.clear();
    worldActiveScene = null;
  }
  function updateWorldVisuals(g) {
    const scene = g?.scene;
    const renderer = g?.renderer;
    if (!cfg.worldEnabled || !scene) {
      if (worldActiveScene) restoreWorld();
      return;
    }
    if (worldActiveScene && worldActiveScene !== scene) restoreWorld();
    worldActiveScene = scene;
    if (!worldOriginals.has(scene)) worldOriginals.set(scene, {
      fog:scene.fog,
      backgroundColor:scene.background?.isColor ? scene.background.clone() : null,
      backgroundIntensity:scene.backgroundIntensity
    });
    if (renderer && !worldRendererOriginals.has(renderer)) {
      worldRendererOriginals.set(renderer, {
        toneMappingExposure:Number.isFinite(renderer.toneMappingExposure) ? renderer.toneMappingExposure : undefined
      });
    }
    const original = worldOriginals.get(scene);
    const night = worldNightAmount();
    updateOasisSky(g, night === 1);
    // Both maps use the same original stronger night exposure and light curve.

    // Darken actual scene output at night instead of drawing an HTML overlay.
    if (renderer && Number.isFinite(worldRendererOriginals.get(renderer)?.toneMappingExposure)) {
      const base = worldRendererOriginals.get(renderer).toneMappingExposure;
      renderer.toneMappingExposure = Math.max(0.35, base * (1 - 0.62 * night));
    }

    // Prefer native sky/background changes. If the background is a Color,
    // strongly darken it and bias it cooler at night.
    if (scene.background?.isColor && original.backgroundColor) {
      scene.background.copy(original.backgroundColor);
      scene.background.r *= Math.max(0.01, 1 - 0.985 * night);
      scene.background.g *= Math.max(0.02, 1 - 0.955 * night);
      scene.background.b *= Math.max(0.08, 1 - 0.78 * night);
    }
    if ('backgroundIntensity' in scene && Number.isFinite(original.backgroundIntensity)) {
      scene.backgroundIntensity = Math.max(0.04, original.backgroundIntensity * (1 - 0.94 * night));
    }

    scene.traverse?.(node => {
      if (!node?.isMesh) return;
      const name = String(node.name || '').toLowerCase();
      if (!/(?:^|[_ .-])(sky|skydome|skybox|clouds?|atmosphere|sun|stars?)(?:$|[_ .-])/.test(name)) return;
      for (const mat of (Array.isArray(node.material) ? node.material : [node.material])) {
        // Do not double-darken the custom nighttime sky textures.
        if (night && [mat?.map, mat?.envMap].some(t => t && (oasisSkyOriginals.has(t) || duneSkyOriginals.has(t)))) continue;
        if (!mat?.color) continue;
        if (!skyMaterialOriginals.has(mat)) skyMaterialOriginals.set(mat, {color:mat.color.clone()});
        const base = skyMaterialOriginals.get(mat).color;
        mat.color.copy(base);
        mat.color.r *= Math.max(0.01, 1 - 0.985 * night);
        mat.color.g *= Math.max(0.02, 1 - 0.955 * night);
        mat.color.b *= Math.max(0.08, 1 - 0.78 * night);

        mat.needsUpdate = true;
      }
    });

    // Lighting affects level surfaces and makes midnight actually look dark.
    scene.traverse?.(node => {
      if (!node?.isLight || !Number.isFinite(node.intensity)) return;
      if (!worldLightOriginals.has(node))
        worldLightOriginals.set(node, {intensity:node.intensity, color:node.color?.clone?.()});
      const state = worldLightOriginals.get(node);
      node.intensity = Math.max(0, state.intensity * (1 - 0.9 * night));
      if (state.color && node.color) {
        node.color.copy(state.color);
        node.color.r *= Math.max(0.25, 1 - 0.55 * night);
        node.color.g *= Math.max(0.35, 1 - 0.42 * night);
        node.color.b *= Math.max(0.60, 1 - 0.12 * night);
      }
    });

    // If there is no usable sky object, the stronger exposure and lighting
    // curve still provide a visible night-time scene.

    // Three.js native fog uniforms/shader path. Does not need window.THREE:
    // Fog and FogExp2 are property-based types in the renderer.
    // This is real depth-based scene fog, NOT a canvas/HTML overlay.
    if (cfg.worldFog) {
      if (!scene.fog?.__sillyFog || scene.fog.__sillyMode !== cfg.worldFogMode) {
        let color = null;
        if (original.fog?.color?.clone) color = original.fog.color.clone();
        else if (scene.background?.isColor) color = scene.background.clone();
        else {
          scene.traverse?.(node => {
            if (!color && node?.isLight && node.color?.clone) color = node.color.clone();
          });
        }
        if (color && typeof color.set === 'function') {
          color.set(cfg.worldFogColor);
          scene.fog = cfg.worldFogMode === 'exponential'
            ? {isFogExp2:true, color, density:0.005, __sillyFog:true, __sillyMode:'exponential'}
            : {isFog:true, color, near:20, far:125, __sillyFog:true, __sillyMode:'distance'};
        } else if (!updateWorldVisuals.fogWarned) {
          console.warn('[Silly World] Unable to derive renderer Color for native fog.');
          updateWorldVisuals.fogWarned = true;
        }
      }
      if (scene.fog?.__sillyFog) {
        const fog = scene.fog;
        fog.color.set(cfg.worldFogColor);
        if (fog.isFog) {
          fog.near = Number(cfg.worldFogNear);
          fog.far = Math.max(fog.near + 1, Number(cfg.worldFogFar));
        } else {
          // Exponential density is in inverse world units, lower is gentler.
          const percent = Number(cfg.worldFogDensity) / 100;
          fog.density = 0.0001 + 0.045 * percent * percent;
        }
      }
    } else if (scene.fog?.__sillyFog || scene.fog !== original.fog) {
      scene.fog = original.fog;
    }
  }
  // GPU animated world-space rain. The falling motion happens in the vertex
  // shader: no CPU geometry uploads or static point sprites are involved.
  // Weather collision uses the game's world geometry, not a screen overlay.
  const rainFX = {lib:null, loading:false, failed:false, scene:null,
    lines:null, geo:null, mat:null, count:0, fall:0, last:0,
    tex:null, data:null, cursor:0, cellX:null, cellZ:null,
    scanOrder:null, centerX:null, centerZ:null, warnedNoPhysics:false};
  const RAIN_GRID = 64, RAIN_CELL = 0.5, RAIN_SCANS = 128;
  // The rain is born 20 world units above the local player, and ends
  // eight units below them. Roofing/ground scans begin within this column.
  const RAIN_TOP = 20, RAIN_BOTTOM = -8;
  const RAIN_COLUMN = RAIN_TOP - RAIN_BOTTOM;

  async function rainLibrary(g) {
    if (rainFX.lib || rainFX.loading || rainFX.failed) return;
    const t = window.THREE || g?.THREE;
    if (t?.ShaderMaterial && t?.LineSegments && t?.BufferGeometry &&
        t?.Float32BufferAttribute) {rainFX.lib=t;return;}
    rainFX.loading=true;
    try {
      rainFX.lib=await import('https://cdn.jsdelivr.net/npm/three@0.160.1/build/three.module.js');
    } catch(error) {
      rainFX.failed=true;
      console.warn('[Silly Rain] Unable to load Three.js:',error);
    } finally {rainFX.loading=false;}
  }
  function rainDispose() {
    rainFX.lines?.parent?.remove(rainFX.lines);
    rainFX.geo?.dispose?.();
    rainFX.mat?.dispose?.();
    rainFX.tex?.dispose?.();
    Object.assign(rainFX, {scene:null,lines:null,geo:null,mat:null,count:0,
      tex:null,data:null,cursor:0,cellX:null,cellZ:null,scanOrder:null,
      centerX:null,centerZ:null,last:0});
  }

  // Build a center-out scan order so rain appears around the player first.
  function rainScanOrder() {
    const offsets=[];
    for(let dz=-RAIN_GRID/2; dz<RAIN_GRID/2; dz++) {
      for(let dx=-RAIN_GRID/2; dx<RAIN_GRID/2; dx++) {
        offsets.push({dx,dz,r2:dx*dx+dz*dz});
      }
    }
    offsets.sort((a,b)=>a.r2-b.r2 || a.dz-b.dz || a.dx-b.dx);
    return offsets;
  }

  function rainCreate(g) {
    const T=rainFX.lib;
    if(!T || !g?.scene) return;
    const intensity=Math.max(0,Math.min(100,Number(cfg.worldRainIntensity)||0))/100;
    const count=Math.round(220+2000*Math.pow(intensity,1.2));
    if(rainFX.lines && rainFX.scene===g.scene && rainFX.count===count) return;
    rainDispose();
    if(!intensity) return;
    const positions=new Float32Array(count*6);
    const tips=new Float32Array(count*2);
    for(let i=0;i<count;i++) {
      const a=i*6, k=i*2;
      // Distribute the rain seeds within the 28-unit player-relative column.
      const x=(Math.random()-.5)*32, y=Math.random()*RAIN_COLUMN, z=(Math.random()-.5)*32;
      positions[a]=x; positions[a+1]=y; positions[a+2]=z;
      positions[a+3]=x; positions[a+4]=y; positions[a+5]=z;
      tips[k]=0; tips[k+1]=1;
    }
    // Packed height RG, valid B. Unknown cells start hidden to prevent
    // rain showing through unscanned building roofs. 1/64m precision.
    // height = (R*256 + G)/64 - 256; B=255 is scanned/valid.
    const total=RAIN_GRID*RAIN_GRID;
    const data=new Uint8Array(total*4);
    for(let i=0;i<total;i++) data[i*4+3]=255;
    const tex=new T.DataTexture(data,RAIN_GRID,RAIN_GRID);
    tex.magFilter=T.NearestFilter; tex.minFilter=T.NearestFilter;
    tex.generateMipmaps=false; tex.flipY=false; tex.needsUpdate=true;

    const geometry=new T.BufferGeometry();
    geometry.setAttribute('position',new T.Float32BufferAttribute(positions,3));
    geometry.setAttribute('aTip',new T.Float32BufferAttribute(tips,1));
    const material=new T.ShaderMaterial({
      uniforms:{
        uOrigin:{value:new T.Vector3()},
        uFall:{value:0},
        uLength:{value:0.8},
        uRainTop:{value:0},
        uRainBottom:{value:0},
        uCeil:{value:tex},
        uColor:{value:new T.Color(0xa9c4de)},
        uOpacity:{value:0.65}
      },
      vertexShader:`
        attribute float aTip;
        uniform vec3 uOrigin;
        uniform float uFall;
        uniform float uLength;
        uniform float uRainTop;
        uniform float uRainBottom;
        uniform sampler2D uCeil;
        varying float vTip;
        varying float vFade;
        void main() {
          vTip = aTip;
          vec3 p = position;
          p.x = uOrigin.x + mod(position.x - uOrigin.x + 16.0, 32.0) - 16.0;
          p.z = uOrigin.z + mod(position.z - uOrigin.z + 16.0, 32.0) - 16.0;
          // Spawn from player Y + 20, falling to player Y - 8.
          float column = max(uRainTop - uRainBottom, 1.0);
          float h = mod(position.y - uFall - uRainBottom, column);
          float yTop = uRainBottom + h;
          p.y = yTop - aTip * uLength;
          float d = length(p.xz - uOrigin.xz) / 16.0;
          float edge = min(2.0, column * 0.15);
          vFade = smoothstep(0.0, edge, h) * (1.0 - smoothstep(column - edge, column, h))
                * (1.0 - smoothstep(0.7, 1.0, d));
          // Sample the same world cell for both endpoints. Data is a circular
          // world-coordinate grid; never based on screen/camera position.
          vec2 cell = mod(floor(p.xz / ${RAIN_CELL.toFixed(2)}), ${RAIN_GRID.toFixed(1)});
          vec4 t = texture2D(uCeil, (cell + 0.5) / ${RAIN_GRID.toFixed(1)});
          if (t.b < 0.5) {
            // Until this cell is scanned, don't allow roof leakage.
            vFade = 0.0;
          } else {
            float hi = floor(t.r * 255.0 + 0.5);
            float lo = floor(t.g * 255.0 + 0.5);
            // First solid surface encountered by rain from above.
            float stopY = (hi * 256.0 + lo) / 64.0 - 256.0 + 0.06;
            if (yTop <= stopY) vFade = 0.0;
            p.y = max(p.y, stopY);
          }
          gl_Position = projectionMatrix * viewMatrix * vec4(p, 1.0);
        }`,
      fragmentShader:`
        uniform vec3 uColor;
        uniform float uOpacity;
        varying float vTip;
        varying float vFade;
        void main() {
          if (vFade <= 0.001) discard;
          gl_FragColor = vec4(uColor, uOpacity * vFade * (1.0 - 0.35 * vTip));
        }`,
      transparent:true, depthTest:true, depthWrite:false
    });
    const lines=new T.LineSegments(geometry,material);
    lines.frustumCulled=false;
    lines.renderOrder=5;
    g.scene.add(lines);
    const cellX=new Int32Array(total),cellZ=new Int32Array(total);
    cellX.fill(-2147483648);cellZ.fill(-2147483648);
    Object.assign(rainFX,{scene:g.scene,lines,geo:geometry,mat:material,count,
      tex,data,cellX,cellZ,cursor:0,centerX:null,centerZ:null,
      scanOrder:rainScanOrder()});

  }

  // Trace rain against visible, upward-facing bullet geometry, not player
  // clips/sky shell brushes. Continue beyond skipped obstructions.
  const RAIN_TRACE_MASK = 2;      // Bullet collision: world surfaces.
  const RAIN_MIN_FACING = 0.35;   // Upward-facing surface threshold.
  const RAIN_TRACE_STEPS = 6;     // Maximum rejected hits per column.
  const RAIN_NONVISUAL =
    /(^|[^a-z])(clip|sky|skybox|nodraw|blockbullets?|trigger|hint|skip|areaportal|portal|occluder|invisible|bounds|barrier)([^a-z]|$)/i;
  const rainSkippedMats = new Set();

  function rainIsNonVisual(mat) {
    const name = String(mat || '');
    if (!name || !RAIN_NONVISUAL.test(name)) return false;
    if (!rainSkippedMats.has(name)) {
      rainSkippedMats.add(name);

    }
    return true;
  }

  // First visible upward-facing surface between top and bottom, or null.
  function rainSurfaceY(physics, x, z, top, bottom) {
    let from = top;
    for (let step = 0; step < RAIN_TRACE_STEPS; step++) {
      const span = from - bottom;
      if (!(span > 0.02)) return null;
      const hit = physics.raycast(x, from, z, 0, -1, 0, span, RAIN_TRACE_MASK);
      if (!hit || !Number.isFinite(hit.t) || hit.t < 0 || hit.t > span) return null;
      const y = from - hit.t;
      const facing = Number.isFinite(hit.ny) ? hit.ny : 1;
      const mat = hit.mat || hit.b?.mat;
      if (facing >= RAIN_MIN_FACING && !rainIsNonVisual(mat)) return y;
      // The engine skips a box/hull when a ray starts inside it.
      from = y - 0.02;
    }
    return null;
  }

  // Scan downward from player Y + 20, using the first collision as the
  // rain cutoff (roof, overhang, ground). Unknown cells stay hidden.
  // Collision-only surfaces and side/back faces are intentionally skipped.
  function rainScanCeiling(g, player) {
    const physics=g.physics;
    if(!rainFX.data || typeof physics?.raycast!=='function') return;
    const px=Number(player.x)||0, py=Number(player.y)||0, pz=Number(player.z)||0;
    const cx=Math.floor(px/RAIN_CELL), cz=Math.floor(pz/RAIN_CELL);
    const half=RAIN_GRID/2,total=RAIN_GRID*RAIN_GRID;
    const wrap=v=>((v%RAIN_GRID)+RAIN_GRID)%RAIN_GRID;
    let changed=false;
    if(cx!==rainFX.centerX || cz!==rainFX.centerZ) {
      for(let j=0;j<total;j++) {
        const x=rainFX.cellX[j], z=rainFX.cellZ[j];
        if(x<cx-half || x>=cx+half || z<cz-half || z>=cz+half) {
          if(rainFX.data[j*4+2]) {rainFX.data[j*4+2]=0;changed=true;}
          rainFX.cellX[j]=-2147483648;
          rainFX.cellZ[j]=-2147483648;
        }
      }
      rainFX.centerX=cx;rainFX.centerZ=cz;
    }
    const top=py+RAIN_TOP-0.08;
    const bottom=py+RAIN_BOTTOM-5;
    const encode=y=>Math.round(Math.max(0,Math.min(65535,(y+256)*64)));
    const scan=(dx,dz)=>{
      const wx=cx+dx,wz=cz+dz;
      const i=wrap(wx),j=wrap(wz);
      const index=j*RAIN_GRID+i,o=index*4;
      if(rainFX.cellX[index]!==wx || rainFX.cellZ[index]!==wz) rainFX.data[o+2]=0;
      const x=(wx+0.5)*RAIN_CELL,z=(wz+0.5)*RAIN_CELL;
      let cutoff=bottom-1,valid=false;
      try {
        const surface=rainSurfaceY(physics,x,z,top,bottom);
        if(surface!==null) cutoff=surface;
        valid=true;
      } catch(error) {
        if(!rainFX.warnedNoPhysics) {
          rainFX.warnedNoPhysics=true;
          console.warn('[Silly Rain] Surface collision query failed:',error);
        }
      }
      if(valid) {
        const h=encode(cutoff);
        rainFX.data[o]=h>>8;rainFX.data[o+1]=h&255;rainFX.data[o+2]=255;
        rainFX.cellX[index]=wx;rainFX.cellZ[index]=wz;
      }
      changed=true;
    };
    // Keep local cover responsive before the staggered full-area scan.
    for(let dz=-1;dz<=1;dz++) for(let dx=-1;dx<=1;dx++) scan(dx,dz);
    for(let n=0;n<RAIN_SCANS;n++) {
      const next=rainFX.scanOrder[rainFX.cursor++];
      if(rainFX.cursor>=total) rainFX.cursor=0;
      scan(next.dx,next.dz);
    }
    if(changed) rainFX.tex.needsUpdate=true;
  }

  function updateWorldRain(g) {
    if(!cfg.worldEnabled || !cfg.worldRain || !g?.scene || !g?.player ||
        Number(cfg.worldRainIntensity)<=0) {
      if(rainFX.lines) rainDispose();
      rainFX.last=0;
      return;
    }
    if(!rainFX.lib) {rainLibrary(g);return;}
    rainCreate(g);
    if(!rainFX.lines) return;
    const player=g.player;
    const speed=Math.max(10,Math.min(100,Number(cfg.worldRainSpeed)||65));
    const now=performance.now();
    const dt=rainFX.last ? Math.min(0.1,(now-rainFX.last)/1000) : 0;
    rainFX.last=now;
    const u=rainFX.mat.uniforms;
    rainFX.lines.visible=true;
    const py=Number(player.y)||0;
    const bottom=py+RAIN_BOTTOM;
    const top=py+RAIN_TOP;
    const column=RAIN_COLUMN;
    // CPU double-precision accumulation; wrap by the active column length.
    // Slider changes never reset the fall distance.
    rainFX.fall=(rainFX.fall+dt*(20+speed*0.6))%column;
    u.uFall.value=rainFX.fall;
    u.uOrigin.value.set(Number(player.x)||0,Number(player.y)||0,Number(player.z)||0);
    u.uRainTop.value=top;
    u.uRainBottom.value=bottom;
    u.uLength.value=0.45+speed*0.013;
    rainFX.lines.position.set(0,0,0);
    rainScanCeiling(g,player);
  }

  function visualSettingsFrame() {
    requestAnimationFrame(visualSettingsFrame);
    const g = window.game;
    if (!g) { if (vmTrackedScene) restoreViewmodel(); return; }
    try { updateViewmodelChams(g); updateWorldVisuals(g); updateWorldRain(g); }
    catch (err) { console.warn('[Silly Visual Settings]', err); }
  }
  requestAnimationFrame(visualSettingsFrame);

  // =====================================================
  // SILENT AIM
  // =====================================================

  let hookedGame = null;

  // =====================================================
  // RAGE BOT / HITBOX RESOLVER
  // =====================================================
  // This game's bullet engine intersects animated world-space capsules,
  // NOT the rendered silhouette or CS:GO-style network desync angles.
  // These definitions mirror the updated game's ci(bones) hitbox profile.
  // The resolver follows the SAME collision capsules fireBullet uses.
  const rageProfiles = [
    ['head_0', 4.3, [-1, 1.8, 0], [3.5, .2, 0], 'head'],
    ['neck_0', 3.5, [0, -.4, 0], [1.4, -.2, 0], 'neck'],
    ['pelvis', 6, [-2.7, 1.1, -3.2], [-2.7, 1.1, 3.2], 'stomach'],
    ['spine_0', 6, [1.4, .8, 3.1], [1.4, .8, -3.1], 'stomach'],
    ['spine_1', 6.5, [3.8, .8, -2.4], [3.8, .4, 2.4], 'chest'],
    ['spine_2', 6.2, [4.8, .15, -4.1], [4.8, .15, 4.1], 'chest'],
    ['spine_3', 5, [2.5, -.6, -6], [2.5, -.6, 6], 'chest'],
    ['leg_upper_l', 5, [1.3, -.2, 0], [16.5, -.7, 0], 'legs'],
    ['leg_upper_r', 5, [-1.3, 0, -.6], [-16.5, 0, -.7], 'legs'],
    ['leg_lower_l', 4, [.1, -.4, .2], [17, -.4, .7], 'legs'],
    ['leg_lower_r', 4, [-.1, 0, -.2], [-17, .4, -.7], 'legs'],
    ['ankle_l', 2.6, [0, -3.43, -.52], [8, .74, .33], 'legs'],
    ['ankle_r', 2.6, [-7.98, -.75, -.27], [-.02, 3.44, .58], 'legs'],
    ['hand_l', 2.3, [0, .3, 0], [3.59, 1.15, .11], 'arms'],
    ['hand_r', 2.3, [0, -.3, .02], [-3.44, -1.17, -.09], 'arms'],
    ['arm_upper_l', 3.3, [0, 0, 0], [11.2, 0, 0], 'arms'],
    ['arm_lower_l', 3, [0, 0, 0], [10, 0, 0], 'arms'],
    ['arm_upper_r', 3.3, [0, 0, 0], [-11.2, 0, 0], 'arms'],
    ['arm_lower_r', 3, [0, 0, 0], [-10, 0, -.5], 'arms']
  ];
  const rageRigProfiles = new WeakMap();
  let rageLastTarget = null;
  let rageHookedWeapons = null;
  let rageHookedPlayerShooter = null;
  let rageShotContext = null;
  const rageDiagnostics = {fireFrames: 0, playerShots: 0, redirectedShots: 0, noTargetShots: 0, errors: 0};
  window.sillyV2RageStatus = () => ({
    ...rageDiagnostics,
    enabled: cfg.rageBot,
    autoFire: cfg.rageAutoFire,
    weaponsHook: !!window.game?.weapons?.update?.__sillyRageBot,
    playerShotHook: !!window.game?.playerShoot?.__sillyRageShotV174,
    bulletHook: !!window.game?.fireBullet?.__clutcherSilentAim,
    online: !!window.game?.online,
    lastTarget: rageLastTarget ? {
      region: rageLastTarget.region, mode: rageLastTarget.path.mode,
      distance: Math.round(rageLastTarget.length * 10) / 10
    } : null
  });

  function rageWorldPoint(m, p) {
    return {
      x: m[0]*p[0]+m[4]*p[1]+m[8]*p[2]+m[12],
      y: m[1]*p[0]+m[5]*p[1]+m[9]*p[2]+m[13],
      z: m[2]*p[0]+m[6]*p[1]+m[10]*p[2]+m[14]
    };
  }

  function rageBuildCapsules(agent) {
    // The native hitboxes are initialized lazily by the bullet engine.
    // Before the first shot, build an equivalent subset for targeting,
    // without modifying the engine's own internal hitbox collection.
    if (agent?._hitboxes?.length) return agent._hitboxes;
    const bones = agent?.bones;
    if (!bones) return [];
    let boxes = rageRigProfiles.get(agent);
    if (!boxes) {
      const normalized = new Map(Object.entries(bones).map(
        ([name, bone]) => [name.toLowerCase(), bone]
      ));
      boxes = rageProfiles.map(([name, size, p0, p1, region]) => ({
        bone: bones[name] || normalized.get(name),
        p0, p1, r: size * 0.0254, region
      })).filter(item => item.bone);
      rageRigProfiles.set(agent, boxes);
    }
    return boxes;
  }

  // =====================================================
  // NATIVE WALLBANG / BREAKABLE PATH TEST
  // =====================================================
  // This reproduces main.js fireBullet world-collision rules:
  //  - bullet mask 2; 4 world penetrations maximum
  //  - penetration inches = weapon.penetration * 30
  //  - each material scales max thickness AND remaining damage
  //  - physics.traceExit uses a 4-inch step, so mirror it exactly
  //  - triangles stop bullets, though damageable map entities still take damage
  //  - blocked paths are rejected, including destructible map entities
  // Copying the material table makes this independent of game bundle minification.
  const rageMaterialFactors = {
    "armorflesh": [0.5, 0.3],
    "asphalt": [0.55, 0.3],
    "blockbullets": [0.01, 0.001],
    "brick": [0.47, 0.3],
    "cardboard": [0.95, 0.99],
    "carpet": [0.75, 0.5],
    "chainlink": [0.99, 0.99],
    "clay": [0.95, 0.6],
    "computer": [0.4, 0.45],
    "concrete": [0.5, 0.25],
    "default": [0.5, 0.5],
    "dirt": [0.6, 0.3],
    "flesh": [0.9, 0.5],
    "foliage": [0.95, 0.5],
    "fruit": [0.9, 0.5],
    "glass": [0.99, 0.5],
    "glassbottle": [0.99, 0.5],
    "glassfloor": [0.99, 0.5],
    "gravel": [0.4, 0.5],
    "ice": [0.75, 0.5],
    "metal": [0.4, 0.5],
    "metal_barrel": [0.01, 0.01],
    "metal_box": [0.5, 0.5],
    "metal_sand_barrel": [0.01, 0.01],
    "metaldogtags": [0.4, 0.5],
    "metalgrate": [0.95, 0.99],
    "metalpanel": [0.5, 0.45],
    "metalvehicle": [0.5, 0.5],
    "metalvent": [0.6, 0.45],
    "plaster": [0.7, 0.6],
    "plastic_barrel": [0.7, 0.5],
    "plastic_box": [0.75, 0.5],
    "plastic_solid": [0, 0.5],
    "player_control_clip": [0.5, 1],
    "porcelain": [0.95, 0.5],
    "pottery": [0.95, 0.6],
    "potterylarge": [0.95, 0.6],
    "quicksand": [0.2, 0.5],
    "rock": [0.5, 0.25],
    "rubber": [0.85, 0.5],
    "sand": [0.3, 0.25],
    "sheetrock": [0.85, 0.6],
    "snow": [0.85, 0.5],
    "solidmetal": [0.27, 0.3],
    "tile": [0.7, 0.3],
    "upholstery": [0.75, 0.5],
    "water": [0.3, 0.5],
    "watermelon": [0.95, 0.6],
    "wood": [0.9, 0.6],
    "wood_basket": [0.9, 0.5],
    "wood_box": [0.9, 0.5],
    "wood_crate": [0.9, 0.5],
    "wood_dense": [0.5, 0.3],
    "wood_ladder": [0.9, 0.5],
    "wood_plank": [0.85, 0.5],
    "wood_solid": [0.8, 0.5],
  };
  const rageMaterialAliases = {
    "crate": "wood_crate",
    "curb": "concrete",
    "fabric": "carpet",
    "paved": "asphalt",
    "plank": "wood_plank",
    "plaster2": "plaster",
    "plastic": "plastic_box",
    "tarp": "carpet",
  };
  const rageMaterialProperties = mat => {
    const key = String(mat ?? 'default').toLowerCase();
    return rageMaterialFactors[rageMaterialAliases[key] || key] ||
      rageMaterialFactors.default;
  };

  function rageBulletPath(g, origin, p) {
    const vx = p.x-origin.x, vy = p.y-origin.y, vz = p.z-origin.z;
    const dist = Math.hypot(vx,vy,vz);
    if (!(dist > 0.0001) || !Number.isFinite(dist)) return null;
    const physics = g.physics;
    if (typeof physics?.raycast !== 'function') return null;
    const dx=vx/dist, dy=vy/dist, dz=vz/dist;
    const pen=Math.max(0, Number(g.weapons?.def?.()?.penetration) || 0);
    const totalInches=pen*30;
    let remainingHits=totalInches>0 ? 4 : 0;
    let travelled=0, walls=0, damageScale=1;
    try {
      // 4 maximum penetrations; the extra pass validates the final free path.
      for (let pass=0;pass<=4;pass++) {
        const remaining=dist-travelled;
        if (remaining<=0.002) {
          return {mode:walls?'wallbang':'clear',walls,damageScale};
        }
        const sx=origin.x+dx*travelled;
        const sy=origin.y+dy*travelled;
        const sz=origin.z+dz*travelled;
        const hit=physics.raycast(sx,sy,sz,dx,dy,dz,remaining,2);
        if (!hit) return {mode:walls?'wallbang':'clear',walls,damageScale};
        if (!Number.isFinite(hit.t) || hit.t<0) return null;
        if (hit.t>=remaining-0.003) {
          return {mode:walls?'wallbang':'clear',walls,damageScale};
        }
        // Snapshot all fields before traceExit: the physics engine reuses
        // its raycast hit object between queries.
        const impact=travelled+hit.t;
        const impactX=origin.x+dx*impact;
        const impactY=origin.y+dy*impact;
        const impactZ=origin.z+dz*impact;
        const material=hit.mat;
        const isTri=!!hit.b?.tri;
        // A blocked path is not an enemy hit, even if the obstacle has health.
        if (isTri || remainingHits<=0 || typeof physics.traceExit!=='function') {
          return null;
        }
        const [thicknessFactor,damageFactor]=rageMaterialProperties(material);
        const maxThickness=Math.min(90,totalInches*thicknessFactor)*0.0254;
        if (!(maxThickness>0)) {
          return null;
        }
        const exit=physics.traceExit(
          impactX,impactY,impactZ,dx,dy,dz,
          maxThickness,4*0.0254,2
        );
        if (!Number.isFinite(exit) || exit<0 ||
            impact+exit>=dist-0.005) {
          return null;
        }
        remainingHits--;
        walls++;
        damageScale*=damageFactor;
        travelled=impact+exit+0.002;
      }
    } catch (error) {
      console.warn('[Rage Bot] penetration check:', error);
    }
    return null;
  }

  function rageAimCandidate(g, origin, p, region, fwd, cosFov) {
    if (![p.x,p.y,p.z].every(Number.isFinite)) return null;
    const dx=p.x-origin.x, dy=p.y-origin.y, dz=p.z-origin.z;
    const length=Math.hypot(dx,dy,dz);
    if (length<0.05) return null;
    const dir={x:dx/length,y:dy/length,z:dz/length};
    const dot=dir.x*fwd.x+dir.y*fwd.y+dir.z*fwd.z;
    if (dot < cosFov-1e-7) return null;
    const path=rageBulletPath(g,origin,p);
    if (!path) return null;
    return {
      dir,point:p,length,angle:Math.acos(Math.max(-1,Math.min(1,dot))),
      region,path
    };
  }

  function rageTarget(g, origin) {
    if (!cfg.rageBot || g?.state!=='playing' || !g.player?.alive) return null;
    const local=g.player;
    const pitch=Number(local.pitch), yaw=Number(local.yaw);
    if (!Number.isFinite(pitch)||!Number.isFinite(yaw)) return null;
    const cs=Math.cos(pitch);
    const fwd={x:-Math.sin(yaw)*cs,y:Math.sin(pitch),z:-Math.cos(yaw)*cs};
    const fov=Math.max(1,Math.min(180,Number(cfg.rageFov)||180));
    const cosFov=Math.cos(fov*Math.PI/180);
    const entities=characterEntities(g);
    let chosen=null, bestScore=Infinity;

    for (const enemy of entities) {
      if (!enemy || enemy===local || !enemy.alive ||
          (local.team!=null && enemy.team===local.team) ||
          Number(enemy.spawnProt)>0 || (enemy.isNet && enemy._netHidden)) continue;
      if (![enemy.x,enemy.y,enemy.z].every(Number.isFinite)) continue;

      const agent=characterAgent(enemy);
      const possibilities=[];
      const allowedRegions = new Set([
        ...(cfg.rageAreaHead ? ['head'] : []),
        ...(cfg.rageAreaNeckChest ? ['neck','chest'] : []),
        ...(cfg.rageAreaArms ? ['arms'] : []),
        ...(cfg.rageAreaTorso ? ['stomach'] : []),
        ...(cfg.rageAreaLegs ? ['legs'] : [])
      ]);
      if (!allowedRegions.size) continue;
      // Models hidden by the client's PVS/frustum optimization can have stale
      // bone matrices even while the network is sending fresh coordinates.
      // Use rig hitboxes only when the rig is actually being updated.
      if (agent?.bones && agent.root?.visible !== false) {
        agent.root?.updateMatrixWorld?.(true);
        if (cfg.rageResolver) {
          // Convert the bullet engine's actual hitbox offsets into world
          // coordinates, accounting for animation and fake model rotations.
          for (const capsule of rageBuildCapsules(agent)) {
            const bone=capsule.bone;
            bone?.updateWorldMatrix?.(true,false);
            const m=bone?.matrixWorld?.elements;
            if (!m) continue;
            const a=rageWorldPoint(m,capsule.p0);
            const b=rageWorldPoint(m,capsule.p1);
            // Native Qi() uses singular "arm"/"leg"; the GUI stores plural groups.
            const region=capsule.region==='arm' ? 'arms' :
              capsule.region==='leg' ? 'legs' : capsule.region;
            if (!allowedRegions.has(region)) continue;
            // Center first; endpoint-biased samples support partial peeks.
            for (const t of [.5,.25,.75]) {
              possibilities.push({
                point:{x:a.x+(b.x-a.x)*t,y:a.y+(b.y-a.y)*t,z:a.z+(b.z-a.z)*t},
                region
              });
            }
          }
        } else {
          // Visual-only reference, deliberately NOT called a resolver.
          for (const [name,region] of [['head_0','head'],['neck_0','neck'],['spine_2','chest'],['pelvis','stomach'],['arm_upper_L','arms'],['arm_upper_R','arms'],['leg_upper_L','legs'],['leg_upper_R','legs']]) {
            if (!allowedRegions.has(region)) continue;
            const bone=agent.bones[name];
            bone?.updateWorldMatrix?.(true,false);
            const m=bone?.matrixWorld?.elements;
            if (m) possibilities.push({point:{x:m[12],y:m[13],z:m[14]},region});
          }
        }
      }
      // When a model is hidden by LOCAL render culling (not network occlusion),
      // target based on the live network position instead of frozen bones.
      // These are approximate body-region points, not a hitbox resolver.
      if (!possibilities.length && (!agent?.bones || agent.root?.visible === false)) {
        const ey=Number(enemy._visY ?? enemy.y);
        const h=enemy.crouching ? Math.min(Number(enemy.height)||1.8, 1.3) :
          (Number(enemy.height)||1.8);
        if (Number.isFinite(ey) && h > .3 && h < 3) {
          for (const [region,level] of [
            ['head',.93],['neck',.84],['chest',.69],
            ['stomach',.52],['legs',.30],['arms',.67]
          ]) {
            if (allowedRegions.has(region)) possibilities.push({
              point:{x:enemy.x,y:ey+h*level,z:enemy.z},region
            });
          }
        }
      }

      let candidate=null;
      const priority=['head','neck','chest','arms','stomach','legs'].filter(region => allowedRegions.has(region));
      const modes=['clear','wallbang'];
      for (const mode of modes) {
        for (const region of priority) {
          let bestRegion=null;
          for (const item of possibilities) {
            if (item.region!==region) continue;
            const hit=rageAimCandidate(g,origin,item.point,region,fwd,cosFov);
            if (!hit || hit.path.mode!==mode) continue;
            if (!bestRegion || hit.angle<bestRegion.angle) bestRegion=hit;
          }
          if (bestRegion) { candidate=bestRegion; break; }
        }
        if (candidate) break;
      }
      if (!candidate) continue;
      // Preserve visible-enemy priority: a target behind a wall near the
      // crosshair must not steal focus from a plainly visible opponent.
      // Only accept paths that reach an enemy; never shoot to clear obstacles.
      const modeRank={clear:0,wallbang:1}[candidate.path.mode];
      const crosshair=candidate.angle <= 12*Math.PI/180;
      const tier=modeRank*2+(crosshair?0:1);
      const score=tier*1000 + (crosshair ? candidate.angle*25 :
        candidate.length) + candidate.path.walls*0.15;
      if (score<bestScore) {
        bestScore=score;
        chosen={enemy,...candidate};
      }
    }
    return chosen;
  }

  // LEGIT AIM / TRIGGER / RECOIL -- visibility-only, no historical positions.
  // All three modules share existing engine hooks to avoid wrapper stacking.
  const legitState = {triggerTarget:null, triggerSince:0, recoilP:0, recoilY:0};
  const wrapAngle = a => Math.atan2(Math.sin(a), Math.cos(a));
  function legitTarget(g, fovDegrees) {
    const p=g?.player;
    if (!p?.alive || g.state!=='playing' || g.frozen || uiOpen || cfg.rageBot) return null;
    const yaw=Number(p.yaw), pitch=Number(p.pitch);
    if (!Number.isFinite(yaw)||!Number.isFinite(pitch)) return null;
    const origin={x:p.x,y:p.y+(Number(p.eyeH)||1.55)-(p._stepLift||0),z:p.z};
    let best=null, bestAngle=Math.max(.05,Math.min(45,Number(fovDegrees)||8))*Math.PI/180;
    for (const enemy of characterEntities(g)) {
      if (!enemy?.alive || enemy===p || (p.team!=null && enemy.team===p.team) ||
          enemy.spawnProt>0 || (enemy.isNet && enemy._netHidden)) continue;
      const agent=characterAgent(enemy);
      let point3=null;
      if (agent?.root?.visible!==false) {
        const head=agent?.bones?.head_0 || agent?.bones?.head;
        head?.updateWorldMatrix?.(true,false);
        const m=head?.matrixWorld?.elements;
        if (m) point3={x:m[12],y:m[13],z:m[14]};
      }
      if (!point3 && [enemy.x,enemy.y,enemy.z].every(Number.isFinite)) {
        point3={x:enemy.x,y:Number(enemy._visY??enemy.y)+(enemy.crouching?1.1:1.58),z:enemy.z};
      }
      if (!point3) continue;
      const dx=point3.x-origin.x,dy=point3.y-origin.y,dz=point3.z-origin.z;
      const len=Math.hypot(dx,dy,dz);
      if (!(len>0.05)) continue;
      const targetYaw=Math.atan2(-dx,-dz);
      const targetPitch=Math.atan2(dy,Math.hypot(dx,dz));
      const yawDiff=wrapAngle(targetYaw-yaw),pitchDiff=targetPitch-pitch;
      const angle=Math.hypot(yawDiff*Math.cos(pitch),pitchDiff);
      if (angle>=bestAngle) continue;
      // Strict line of sight: unlike Rage, do not select wallbang paths.
      const path=rageBulletPath(g,origin,point3);
      if (!path || path.mode!=='clear') continue;
      best={enemy,yawDiff,pitchDiff,angle};bestAngle=angle;
    }
    return best;
  }
  function legitPlayerStep(p,dt,input,g) {
    const active=g?.state==='playing' && p?.alive && !g.frozen && !uiOpen && !cfg.rageBot;
    const w=g?.weapons;
    const recoilP=Number(w?.punchP)||0, recoilY=Number(w?.punchY)||0;
    // Read the game-provided recoil impulse; compensate only its change,
    // not mouse motion or the desired angle to a target.
    if (active && cfg.legitRcs && input?.mouse1 && Number.isFinite(p.pitch) && Number.isFinite(p.yaw)) {
      const factor=Math.max(0,Math.min(1,(Number(cfg.legitRcsStrength)||0)/100));
      p.pitch=Math.max(-Math.PI/2+.01,Math.min(Math.PI/2-.01,p.pitch-(recoilP-legitState.recoilP)*factor));
      p.yaw=wrapAngle(p.yaw-(recoilY-legitState.recoilY)*factor);
    }
    legitState.recoilP=recoilP; legitState.recoilY=recoilY;
    if (!active || !cfg.legitAim || (cfg.legitAimOnlyFire && !input?.mouse1)) return;
    const target=legitTarget(g,cfg.legitAimFov);
    if (!target) return;
    const smooth=Math.max(1,Math.min(50,Number(cfg.legitAimSmooth)||12));
    const alpha=1-Math.exp(-Math.max(0,Math.min(.1,Number(dt)||.016))*60/smooth);
    p.yaw=wrapAngle(p.yaw+target.yawDiff*alpha);
    p.pitch=Math.max(-Math.PI/2+.01,Math.min(Math.PI/2-.01,p.pitch+target.pitchDiff*alpha));
  }
  function legitShouldTrigger(g,w) {
    if (!cfg.legitTrigger || cfg.rageBot || g?.state!=='playing' || !g.player?.alive ||
        g.frozen || uiOpen || w?.reloading || w?.charging || w?.drawT>0 ||
        !['pistol','rifle','smg','shotgun','sniper','mg'].includes(w?.def?.()?.class) ||
        !(w?.state?.()?.ammo>0)) {legitState.triggerTarget=null;return false;}
    const target=legitTarget(g,cfg.legitTriggerFov);
    if (!target) {legitState.triggerTarget=null;return false;}
    const now=performance.now();
    if (target.enemy!==legitState.triggerTarget) {legitState.triggerTarget=target.enemy;legitState.triggerSince=now;}
    return now-legitState.triggerSince>=Math.max(0,Math.min(600,Number(cfg.legitTriggerDelay)||0));
  }
  window.sillyV3LegitStatus=()=>({aim:cfg.legitAim,trigger:cfg.legitTrigger,rcs:cfg.legitRcs,
    movementHook:!!capturedGame?.player?.update?.__sillyUnifiedMovement,
    weaponsHook:!!capturedGame?.weapons?.update?.__sillyRageBot});

  function ensureRageFireHook() {
    const g=window.game, w=g?.weapons;
    if (!g||!w || typeof w.update!=='function') return;
    if (w===rageHookedWeapons && w.update.__sillyRageBot) return;
    const original=w.update;
    const wrapper=function(...args) {
      rageLastTarget=null;

      // RAPID FIRE: bypass the game's nextFire/cycleTime cooldown for
      // firearms only. Retain its native ammo, draw, reload and shot code.
      // One shot is issued per game update while the fire button is held.
      const activeRapid = cfg.rapidFire && g.state === 'playing' &&
        g.player?.alive && !g.frozen && !uiOpen &&
        ['pistol', 'rifle', 'smg', 'shotgun', 'sniper', 'mg']
          .includes(this.def?.()?.class);
      if (activeRapid) {
        // Weapons.fire() schedules nextFire after every shot. The next
        // update clears that scheduled delay, but never creates ammo.
        this.nextFire = g.time;
        // Semi-auto guns ordinarily require a fresh mouse press each shot.
        // Holding fire should keep cycling without synthetic DOM events.
        const frameInput = args[1] || g.input;
        if (frameInput?.mouse1 && !this.reloading && !this.charging) {
          this._pull = true;
        }
      }

      if (!cfg.rageBot || !cfg.rageAutoFire ||
          g.state!=='playing' || !g.player?.alive || g.frozen || uiOpen) {
        const frameInput=args[1] || g.input;
        if (!frameInput || frameInput.mouse1 || !legitShouldTrigger(g,this)) return original.apply(this,args);
        const mouse1=frameInput.mouse1,pressed=frameInput.mouse1Pressed,pull=this._pull;
        try {
          frameInput.mouse1=true;
          frameInput.mouse1Pressed=true;
          this._pull=true;
          noteAttack('legit-trigger');
          return original.apply(this,args);
        } finally {
          frameInput.mouse1=mouse1;
          frameInput.mouse1Pressed=pressed;
          this._pull=pull;
        }
      }
      const def=this.def?.();
      const ammo=this.state?.();
      // Let the native fire/reload scheduler handle cadence and ammo;
      // do not trigger grenade throws, knife swings, or objective actions.
      if (!def || ['knife','grenade','c4','zeus'].includes(def.class) ||
          !ammo || !(ammo.ammo>0) || this.drawT>0 ||
          this.reloading || this.grenadeCooking || this.charging ||
          g.time < (this.nextFire||0)) {
        return original.apply(this,args);
      }
      const p=g.player;
      const origin={x:p.x,y:p.y+Number(p.eyeH??1.55)-(p._stepLift||0),z:p.z};
      const target=rageTarget(g,origin);
      if (!target) return original.apply(this,args);
      rageLastTarget=target;
      noteAttack('rage-auto-fire');
      // The new game passes either the real input or an _idleInput() proxy
      // as update's SECOND argument. Changing g.input can miss that snapshot.
      const frameInput=args[1] || g.input;
      if (!frameInput) return original.apply(this,args);
      const mouse1=frameInput.mouse1, pressed=frameInput.mouse1Pressed, pull=this._pull;
      rageDiagnostics.fireFrames++;
      try {
        frameInput.mouse1=true;
        frameInput.mouse1Pressed=true;
        this._pull=true; // Required by semiautomatic weapons.
        return original.apply(this,args);
      } finally {
        frameInput.mouse1=mouse1;
        frameInput.mouse1Pressed=pressed;
        this._pull=pull;
      }
    };
    Object.defineProperty(wrapper,'__sillyRageBot',{value:true});
    w.update=wrapper;
    rageHookedWeapons=w;
  }

  setInterval(ensureRageFireHook,100);


  function aimTarget(g, sx, sy, sz) {
    const canvas = document.querySelector('#game canvas') || g.renderer?.domElement;
    const camera = (cfg.thirdPerson && g.__sillyThirdCamera) || g.camera;

    if (!canvas || !camera || !g.botMgr?.bots) return null;

    const rect = canvas.getBoundingClientRect();
    if (!rect.width || !rect.height) return null;

    camera.updateMatrixWorld?.(true);

    const view = camera.matrixWorldInverse?.elements;
    const projection = camera.projectionMatrix?.elements;

    if (!view || !projection) return null;

    const centerX = rect.width / 2;
    const centerY = rect.height / 2;
    const radius = Number(cfg.silentFov) || 120;

    let best = null;
    let bestDistance = radius;

    const bots = characterEntities(g);

    for (const bot of bots) {
      if (!bot?.alive || bot.team === g.player?.team) continue;
      if (bot.spawnProt > 0) continue;

      const agent = characterAgent(bot);
      const head = agent?.bones?.head_0 || agent?.bones?.head;
      if (!head) continue;

      head.updateWorldMatrix?.(true, false);
      const m = head.matrixWorld?.elements;
      if (!m) continue;

      const projected = point(head, view, projection, rect.width, rect.height);
      if (!projected) continue;

      const distance = Math.hypot(
        projected[0] - centerX,
        projected[1] - centerY
      );

      if (distance >= bestDistance) continue;

      const dx = m[12] - sx;
      const dy = m[13] - sy;
      const dz = m[14] - sz;
      const length = Math.hypot(dx, dy, dz);

      if (length < 0.01) continue;

      best = [dx / length, dy / length, dz / length];
      bestDistance = distance;
    }

    return best;
  }

  // MULTIPLAYER SHOT SYNC: new Clutcher calls online.pellet() inside
  // playerShoot() BEFORE fireBullet(). Changing fireBullet alone changes the
  // local hit, but sends the unmodified direction to the authoritative server.
  // Intercept at playerShoot to keep the outgoing pellet and local ray in sync.
  function ensurePlayerShootHook() {
    const g=window.game;
    if (!g || typeof g.playerShoot!=='function') return;
    if (g===rageHookedPlayerShooter && g.playerShoot.__sillyRageShotV174) return;
    const original=g.playerShoot;
    const wrapper=function(weapon, spreadX, spreadY) {
      const g = window.game;
      if (cfg.noSpread && g?.state === 'playing' && g.player?.alive) {
        spreadX = 0;
        spreadY = 0;
      }
      if (g?.state === 'playing' && g.player?.alive)
        noteAttack(cfg.rageBot ? 'rage-player-shot' : cfg.silentAim ? 'silent-player-shot' : 'player-shot');
      const p=g.player;
      const origin={x:p.x, y:p.y+Number(p.eyeH??1.55)-(p._stepLift||0), z:p.z};
      if (!cfg.rageBot && !cfg.silentAim || g.state!=='playing' || !g.player?.alive || !weapon) {
        return original.call(this,weapon,spreadX,spreadY);
      }
      rageDiagnostics.playerShots++;
      let target=rageLastTarget;
      if (!target) {
        try {
          if (cfg.rageBot) target=rageTarget(g,origin);
          else if (cfg.silentAim) {
            const screen=aimTarget(g, origin.x, origin.y, origin.z);
            if (screen) target={dir:{x:screen[0],y:screen[1],z:screen[2]}};
          }
        } catch(error) { rageDiagnostics.errors++; console.warn('[Rage Bot] playerShoot:',error); }
      }
      if (!target || typeof g.fireBullet!=='function') {
        rageDiagnostics.noTargetShots++;
        return original.call(this,weapon,spreadX,spreadY);
      }
      rageDiagnostics.redirectedShots++;
      const oldContext=rageShotContext;
      rageShotContext=target;
      try {
        // Send redirected aim direction to the authoritative server so the
        // server validates the shot against the target, not the crosshair.
        g.online?.pellet?.(target.dir.x,target.dir.y,target.dir.z);
        return g.fireBullet(p,origin.x,origin.y,origin.z,
            target.dir.x,target.dir.y,target.dir.z,weapon);
      } finally {
        rageShotContext=oldContext;
      }
    };
    Object.defineProperty(wrapper,'__sillyRageShotV174',{value:true});
    g.playerShoot=wrapper;
    rageHookedPlayerShooter=g;
  }
  setInterval(ensurePlayerShootHook,100);

  // =====================================================
  // =====================================================
  // SKIN CHANGER (from AMNESIS) — swaps knife/glove models
  // and applies paint finishes via the game's own _povLoadout
  // and _ownGloves hooks. Works with any model the game loads.
  // =====================================================
  const SKIN_KNIFE_MODELS = [
    'knife_bayonet','knife_bowie','knife_butterfly','knife_canis','knife_cord',
    'knife_css','knife_falchion','knife_flip','knife_gut','knife_karambit',
    'knife_kukri','knife_m9','knife_navaja','knife_nomad','knife_push',
    'knife_skeleton','knife_stiletto','knife_huntsman','knife_talon','knife_ursus'
  ];
  const SKIN_GLOVE_MODELS = [
    'handwrap','motorcycle','slick','specialist','sporty','bloodhound','brokenfang','hydra'
  ];
  const skinWeaponAliases = {usp:'usps',hkp2000:'p2000',elite:'dualies',
    cz75a:'cz75',revolver:'r8',galilar:'galil'};
  const normalizeSkinWeapon = id => skinWeaponAliases[norm(id)] || norm(id);







  let randomKnifeModel = null, randomGloveModel = null, skinRandomNonce = 0;
  const pickDifferent = (items, current) => {
    const choices = items.filter(item => item !== current);
    return choices[Math.floor(Math.random() * choices.length)] || items[0];
  };
  const effectiveKnifeModel = () => cfg.skinRandomKnife
    ? (randomKnifeModel ||= pickDifferent(SKIN_KNIFE_MODELS, null)) : cfg.skinKnifeModel;
  const effectiveGloveModel = () => cfg.skinBareHands ? 'default'
    : cfg.skinRandomGloves ? (randomGloveModel ||= pickDifferent(SKIN_GLOVE_MODELS, null)) : cfg.skinGloveModel;
  function rerollRuntimeSkins() {
    if (cfg.skinRandomKnife) randomKnifeModel = pickDifferent(SKIN_KNIFE_MODELS, randomKnifeModel);
    if (cfg.skinRandomGloves) randomGloveModel = pickDifferent(SKIN_GLOVE_MODELS, randomGloveModel);
    skinRandomNonce++;
  }

  const skinStateBackups = new Map();
  let skinLastSignatures = new Map();
  function backupSkinState(state) {
    if (skinStateBackups.has(state)) return;
    const backup = {};
    for (const key of ['skinOverride','skinItem','shownSkin','shownSet']) {
      backup[key] = {had: Object.prototype.hasOwnProperty.call(state, key), value: state[key]};
    }
    skinStateBackups.set(state, backup);
  }
  function restoreSkinStates() {
    for (const [state, backup] of skinStateBackups) {
      for (const [key, data] of Object.entries(backup)) {
        if (data.had) state[key] = data.value;
        else delete state[key];
      }
    }
    skinStateBackups.clear();
  }

  function installSkinChangerHooks(g) {
    if (g.__amnesisSkinHook || typeof g._povLoadout !== 'function') return;
    const originalPov = g._povLoadout;
    const originalGloves = typeof g._ownGloves === 'function' ? g._ownGloves : null;
    g._povLoadout = function(entity, ...args) {
      const base = originalPov.call(this, entity, ...args);
      if (!cfg.skinChanger || (entity && entity !== this.player) || !base) return base;
      const out = { ...base, paintOpts: { ...(base.paintOpts || {}) } };
      const logical = this.weapons?.current;
      const knifeModel = effectiveKnifeModel();
      if (cfg.skinCurrentMode === 'default') {
        delete out.paintOpts.kit; delete out.paintOpts.item;
      }
      if (logical === 'knife') {
        if (knifeModel === 'default') {
          out.wid = this.player?.team === 'T' ? 'knife_t' : 'knife_ct';
        } else if (SKIN_KNIFE_MODELS.includes(knifeModel)) {
          out.wid = knifeModel;
        }
      }
      return out;
    };
    if (originalGloves) {
      g._ownGloves = function(...args) {
        const gloveModel = effectiveGloveModel();
        if (!cfg.skinChanger || gloveModel === 'native') {
          return originalGloves.apply(this, args);
        }
        if (gloveModel === 'default') return null;
        return { model: gloveModel, kit: '', item: { wear: 0, seed: 0 } };
      };
    }
    g.__amnesisSkinHook = { originalPov, originalGloves };
  }

  function refreshSkinChanger(g) {
    const safe = (fn) => { try { fn(); } catch {} };
    const current = g.weapons?.current;
    safe(() => { if (current) g.viewmodel?.setWeapon?.(current); });
    safe(() => g.syncOwnGloves?.());
    safe(() => g.hud?.updateWeapon?.());
  }

  function updateRuntimeSkinChanger(g) {
    installSkinChangerHooks(g);
    if (!cfg.skinChanger) {
      const prev = skinLastSignatures.get(g);
      if (prev === 'disabled' && !skinStateBackups.size) return;
      restoreSkinStates();
      skinLastSignatures.set(g, 'disabled');
      if (prev !== undefined && prev !== 'disabled') refreshSkinChanger(g);
      return;
    }
    const current = g.weapons?.current;
    let resolvedWid = null;
    try {
      const hook = g.__amnesisSkinHook;
      const base = hook && hook.originalPov ? hook.originalPov.call(g, g.player) : null;
      resolvedWid = base && base.wid;
    } catch {}
    // state(id) creates inventory entries even for cosmetic-only IDs.
    // The survivor refill in nextRound requires a definition for every entry.
    const states = g.weapons?.states;
    const state = states?.[resolvedWid || current] ?? states?.[current] ?? null;
    const knifeModel = effectiveKnifeModel();
    const gloveModel = effectiveGloveModel();
    const signature = [cfg.skinChanger, cfg.skinCurrentMode, knifeModel, gloveModel,
      current, skinRandomNonce].join('|');
    const needsState = cfg.skinChanger &&
      (cfg.skinCurrentMode === 'default' ||
        (current === 'knife' && SKIN_KNIFE_MODELS.includes(knifeModel)));
    if (skinLastSignatures.get(g) === signature &&
        (!needsState || skinStateBackups.has(state))) return;
    restoreSkinStates();
    if (needsState && state) {
      backupSkinState(state);
      delete state.skinOverride;
      delete state.skinItem;
    }
    skinLastSignatures.set(g, signature);
    refreshSkinChanger(g);
  }

  let skinChangerInterval = setInterval(() => {
    const g = window.game;
    if (g) updateRuntimeSkinChanger(g);
  }, 100);

  function ensureFireHook() {
    const g = window.game;
    if (!g || typeof g.fireBullet !== 'function') return;
    if (g === hookedGame && g.fireBullet.__clutcherSilentAim) return;

    const original = g.fireBullet;

    const wrapper = function(shooter, x, y, z, dx, dy, dz, weapon) {
      const g = window.game;
      if (shooter === g.player && g.state === 'playing') {
        noteAttack(cfg.rageBot ? 'rage-bullet' : cfg.silentAim ? 'silent-bullet' : 'bullet');
        if (cfg.rageBot) {
          try {
            const resolved = rageShotContext || rageTarget(g, {x,y,z});
            if (resolved) {
              [dx,dy,dz]=[resolved.dir.x,resolved.dir.y,resolved.dir.z];
            }
          } catch (error) {
            console.warn('[Rage Bot] targeting:', error);
          }
        } else if (cfg.silentAim) {
          try {
            const target = aimTarget(g, x, y, z);
            if (target) {
              [dx, dy, dz] = target;
              // Send redirected aim to the server for online matches.
              g.online?.pellet?.(target[0], target[1], target[2]);
            }
          } catch (error) {
            console.warn('[Silent Aim] targeting:', error);
          }
        }
      }
      return original.call(this, shooter, x, y, z, dx, dy, dz, weapon);
    };

    Object.defineProperty(wrapper, '__clutcherSilentAim', { value: true });

    g.fireBullet = wrapper;
    hookedGame = g;
  }

  setInterval(ensureFireHook, 100);

  // =====================================================
  // AUTO BHOP
  // =====================================================

  // v1.7.8: Use the game's real input state + grounded flag, as verified
  // by the standalone v0.2 POC. One jump request per landing, with no
  // synthetic keyboard event injection and no repeated airborne jumping.
  let bhopInput = null;
  function ensureGroundBhopHook() {
    adoptPublishedGame();
    const g = capturedGame;
    const input = g?.input;
    if (!input || bhopInput === input) return;
    if (typeof input.wasPressedA !== 'function' ||
        typeof input.downA !== 'function') return;
    const original = input.wasPressedA;
    if (original.__sillyGroundedBhop) { bhopInput = input; return; }
    function groundedJump(action, ...rest) {
      if (action === 'jump' && cfg.autoBhop && !uiOpen &&
          g.state === 'playing' && g.player?.alive !== false &&
          g.player?.onGround === true) {
        let held = false;
        try { held = !!input.downA('jump'); } catch {}
        if (held) return true;
      }
      return original.call(this, action, ...rest);
    }
    groundedJump.__sillyGroundedBhop = true;
    input.wasPressedA = groundedJump;
    bhopInput = input;

  }
  setInterval(ensureGroundBhopHook, 100);

  // =====================================================
  // THIRD PERSON
  // =====================================================
  // Clutcher has two independent renders: the world camera and a
  // first-person weapon scene. Shift only the WORLD render so mouse,
  // movement, bullet origins, audio and the viewmodel rig stay native.
  // The game's existing animated lobby character provides the body.

  const tp = {
    game: null, agent: null, weapon: null, lastAt: 0,
    visualCamera: null, inRender: false, pendingActions: [], deathUntil: 0
  };

  const tpPostHooks = new WeakSet();
  const tpRendererHooks = new WeakSet();
  const tpWeaponHooks = new WeakSet();
  const tpGameHooks = new WeakSet();
  const tpViewmodelHooks = new WeakSet();

  function thirdPersonActive(g) {
    return !!(
      cfg.thirdPerson && g && g.state === 'playing' &&
      g.player && (g.player.alive || performance.now() < tp.deathUntil) &&
      g.camera && g.scene &&
      !g._topCam && !g._skinView && !g._buyPreview &&
      !g._caseView && !g.scoped
    );
  }

  function returnThirdPersonBody(g) {
    const agent = tp.agent;
    if (agent?.root) {
      // Only move the character back if the game is still using it
      // as its menu/buy preview. It may have loaded a replacement.
      if (g?.previewAgent === agent && g.previewScene) {
        if (agent.root.parent !== g.previewScene) {
          g.previewScene.add(agent.root);
        }
        agent.root.position.set(0.35, 0, 0);
      } else if (agent.root.parent === g?.scene) {
        g.scene.remove(agent.root);
      }
    }
    tp.agent = null;
    tp.weapon = null;
    tp.lastAt = 0;
    tp.pendingActions.length = 0;
    tp.deathUntil = 0;
    if (g) g.__sillyThirdCamera = null;
  }

  function thirdPersonWeaponType(id) {
    if (isKnife(id)) return 'knife';
    if (/^(?:glock|usp|p2000|p250|fiveseven|tec9|cz75|deagle|revolver|dual|elite)/i.test(id)) {
      return 'pistol';
    }
    if (/^(?:mac10|mp5|mp7|mp9|ump|p90|bizon)/i.test(id)) return 'smg';
    if (/^(?:nova|mag7|xm1014|sawedoff)/i.test(id)) return 'shotgun';
    if (/^(?:m249|negev)/i.test(id)) return 'machinegun';
    if (/^(?:he|hegrenade|flash|flashbang|smoke|smokegrenade|molotov|incend|incgrenade|decoy)$/i.test(id)) return 'grenade';
    if (id === 'c4') return 'c4';
    return 'rifle';
  }

  // Resolve the exact third-person weapon ID, including the team's knife
  // (knife_ct / knife_t) and any equipped knife model. The game exposes
  // this through _povLoadout; using 'knife' directly can fail to load a
  // world model and prevents the correct action clips from being selected.
  function thirdPersonHeldWeapon(g) {
    const current = g.weapons?.current;
    if (!current) return null;
    let id;
    try { id = g._povLoadout?.(g.player)?.wid; } catch {}
    if (!id) {
      id = current === 'knife'
        ? (g.player?.team === 'T' ? 'knife_t' : 'knife_ct')
        : current;
    }
    return {
      id,
      type: g.weapons?.def?.()?.class || thirdPersonWeaponType(current)
    };
  }

  // The world player rig has its own animation controller (unlike the
  // first-person viewmodel). Apply actions only after setWeapon has
  // finished loading its world model, not while it still has the lobby gun.
  function thirdPersonDispatchAction(g, action) {
    const agent = tp.agent;
    if (!agent?.loco || agent._weaponId !== action.weaponId ||
        !thirdPersonActive(g)) return false;
    try {
      if (action.kind === 'knife') {
        agent.knifeAttack?.(action.heavy ? 'stab' : 'swing');
      } else if (action.kind === 'reload') {
        const elapsed = (performance.now() - action.at) / 1000;
        const remaining = Math.max(0.3, action.duration - elapsed);
        agent.reload?.(action.weaponId, remaining, {
          empty: action.empty, crouched: action.crouched
        });
      } else if (action.kind === 'shoot') {
        agent.shoot?.(action.weaponId, { crouched: action.crouched });
      } else if (action.kind === 'pin') {
        agent.pullPin?.(action.weaponId);
      } else if (action.kind === 'throw') {
        agent.throwGrenade?.({
          under: action.under, crouched: action.crouched
        });
      }
      return true;
    } catch (error) {
      console.warn('[Third Person] action:', error);
      return true;
    }
  }

  function thirdPersonAction(g, kind, details = {}) {
    if (!thirdPersonActive(g)) return;
    const weapon = thirdPersonHeldWeapon(g);
    if (!weapon) return;
    const event = {
      kind, weaponId: weapon.id, at: performance.now(), ...details
    };
    if (!thirdPersonDispatchAction(g, event)) {
      // A new weapon model loads asynchronously. Permit a brief delay for
      // the action to reach the right rig without replaying old swings.
      tp.pendingActions.push(event);
      if (tp.pendingActions.length > 12) tp.pendingActions.shift();
    }
  }

  function thirdPersonFlushActions(g, currentId) {
    const now = performance.now();
    tp.pendingActions = tp.pendingActions.filter(action => {
      const ttl = action.kind === 'reload' ? 1200 :
        action.kind === 'pin' ? 900 : 450;
      if (action.weaponId !== currentId || now - action.at > ttl) {
        return false;
      }
      return !thirdPersonDispatchAction(g, action);
    });
  }

  function ensureThirdPersonActionHooks(g) {
    const weapons = g?.weapons;
    if (!weapons || tpWeaponHooks.has(weapons)) return;

    // Native gameplay remains unchanged; these wrappers only send visual
    // animation events to the separate third-person world character.
    if (typeof weapons.knifeAttack === 'function') {
      const original = weapons.knifeAttack;
      weapons.knifeAttack = function(heavy, ...args) {
        noteAttack(heavy ? 'heavy-knife' : 'knife');
        const result = original.call(this, heavy, ...args);
        if (this.current === 'knife') {
          thirdPersonAction(g, 'knife', { heavy: !!heavy });
        }
        return result;
      };
    }

    if (typeof weapons.startReload === 'function') {
      const original = weapons.startReload;
      weapons.startReload = function(...args) {
        const definition = this.def?.();
        const state = this.state?.();
        const empty = Number(state?.ammo) <= 0;
        const amount = Math.max(0, Math.min(
          (definition?.mag || 0) - (state?.ammo || 0),
          state?.reserve || 0
        ));
        const duration = definition?.shellReload
          ? Math.max(definition.reload || 0, amount * (definition.reload || 0))
          : (definition?.reload || 1);
        const result = original.apply(this, args);
        if (this.reloading) {
          thirdPersonAction(g, 'reload', {
            duration, empty,
            crouched: !!g.player?.crouching
          });
        }
        return result;
      };
    }

    if (typeof weapons.fire === 'function') {
      const original = weapons.fire;
      weapons.fire = function(...args) {
        noteAttack('weapon-fire');
        const current = this.current;
        const result = original.apply(this, args);
        if (this.current === current) {
          thirdPersonAction(g, 'shoot', {
            crouched: !!g.player?.crouching
          });
        }
        return result;
      };
    }

    // Weapon release produces the third-person overhand / underhand
    // grenade clip. Capture the throw direction before the game clears it.
    if (typeof weapons.throwGrenade === 'function') {
      const original = weapons.throwGrenade;
      weapons.throwGrenade = function(...args) {
        noteAttack('grenade-throw');
        const id = this.current;
        const under = !!this.grenadeUnder;
        const wasCooking = !!this.grenadeCooking;
        const result = original.apply(this, args);
        if (wasCooking && thirdPersonWeaponType(id) === 'grenade') {
          thirdPersonAction(g, 'throw', {
            under, crouched: !!g.player?.crouching
          });
        }
        return result;
      };
    }

    tpWeaponHooks.add(weapons);
  }

  function ensureThirdPersonExtraHooks(g) {
    // The weapon system calls viewmodel.pullPin once when cooking starts.
    // Mirror it to the separate third-person rig, keeping native controls.
    const vm = g?.viewmodel;
    if (vm && !tpViewmodelHooks.has(vm)) {
      if (typeof vm.pullPin === 'function') {
        const original = vm.pullPin;
        vm.pullPin = function(...args) {
          const result = original.apply(this, args);
          if (g.weapons?.grenadeCooking &&
              thirdPersonWeaponType(g.weapons?.current) === 'grenade') {
            thirdPersonAction(g, 'pin');
          }
          return result;
        };
      }
      tpViewmodelHooks.add(vm);
    }
    if (tpGameHooks.has(g)) return;

    // The game only applies these reactions to bot world rigs. Apply the
    // same hit-group and direction to the player's third-person rig.
    function reactToHit(victim, attacker, headshot, weapon, hitgroup, hitSide) {
      if (victim !== g.player || !victim?.alive ||
          !thirdPersonActive(g) || !tp.agent) return;
      let zone = weapon && /molotov|incend/i.test(weapon.id || weapon.name || '')
        ? 'molotov'
        : headshot || /head|neck/i.test(String(hitgroup || ''))
          ? 'head'
          : /stomach|leg|arm/i.test(String(hitgroup || ''))
            ? String(hitgroup).toLowerCase() : 'chest';
      let side = 'f';
      if (zone === 'leg' || zone === 'arm') {
        side = hitSide === 4 || hitSide === 6 ? 'l' : 'r';
      } else if (attacker && attacker !== victim &&
                 Number.isFinite(attacker.x) && Number.isFinite(attacker.z)) {
        const dx = attacker.x - victim.x;
        const dz = attacker.z - victim.z;
        const sin = Math.sin(victim.yaw || 0);
        const cos = Math.cos(victim.yaw || 0);
        const front = dx * -sin + dz * -cos;
        const lateral = dx * cos - dz * sin;
        side = Math.abs(lateral) > Math.abs(front)
          ? (lateral > 0 ? 'r' : 'l') : (front < 0 ? 'b' : 'f');
      }
      try { tp.agent.flinch?.(zone, side); }
      catch (error) { console.warn('[Third Person] flinch:', error); }
    }

    if (typeof g.dealDamage === 'function') {
      const original = g.dealDamage;
      g.dealDamage = function(victim, amount, attacker, headshot, weapon,
                               hitgroup, hitSide, ...rest) {
        const before = victim?.health;
        const result = original.call(this, victim, amount, attacker, headshot,
          weapon, hitgroup, hitSide, ...rest);
        if (Number.isFinite(before) && victim?.health < before && attacker === g.player) {
          reactToHit(victim, attacker, headshot, weapon, hitgroup, hitSide);
          if (cfg.hitmarkers) triggerHitmarker(!!headshot, victim.x, victim.y + (victim.eyeH ?? 1.6), victim.z);
          if (cfg.espDamage) {
            const dmg = Math.max(0, before - victim.health);
            damageNumbers.push({x: victim.x, y: victim.y + (victim.eyeH ?? 1.6), z: victim.z, dmg: Math.round(dmg), at: performance.now(), headshot: !!headshot});
          }
        }
        return result;
      };
    }
    if (typeof g.damagePlayer === 'function') {
      const original = g.damagePlayer;
      g.damagePlayer = function(...args) {
        const before = this.player?.health;
        const result = original.apply(this, args);
        if (Number.isFinite(before) && this.player?.health < before) {
          reactToHit(this.player, args[1], false, null, 'chest', 0);
        }
        return result;
      };
    }

    // Keep the third-person body in view briefly on death so the game's
    // real ragdoll-style death clip can play before the usual spectator view.
    if (typeof g.killEntity === 'function') {
      const original = g.killEntity;
      g.killEntity = function(victim, attacker, weapon, headshot, hitgroup, ...rest) {
        if (victim === this.player && victim?.alive && cfg.thirdPerson &&
            tp.agent?.loco && this.state === 'playing') {
          try {
            const region = headshot ? 'head' :
              hitgroup === 'stomach' || hitgroup === 'leg' ? hitgroup : 'chest';
            const duration = Number(tp.agent.die?.(
              region, !!victim.crouching, !!headshot
            ));
            tp.deathUntil = performance.now() +
              Math.min(2800, Math.max(950, (duration || 1.8) * 1000));
          } catch (error) {
            console.warn('[Third Person] death:', error);
          }
        }
        const wasAlive = !!victim?.alive;
        const result = original.call(this, victim, attacker, weapon, headshot,
          hitgroup, ...rest);
        // Fire only for the local player's confirmed enemy kill, not every hit.
        const local = this.player;
        const creditedToLocal = attacker === local ||
          (attacker != null && local != null &&
           (attacker === local.id || attacker?.id === local.id && local.id != null));
        if (wasAlive && victim !== local && victim?.alive === false &&
            creditedToLocal && (victim.team == null || victim.team !== local?.team)) {
          playHitsound();
          triggerHitmarker(headshot, victim.x, victim.y + (victim.eyeH ?? 1.6), victim.z);
          if (cfg.skinRandomKnife || cfg.skinRandomGloves) rerollRuntimeSkins();
        }
        return result;
      };
    }
    tpGameHooks.add(g);
  }

  // =====================================================
  // RAGE: ANTI AIM (VISUAL THIRD-PERSON MODEL)
  // =====================================================
  // Only the visible character rig changes. Changing player.yaw/pitch
  // would redirect shots, input, and the actual first-person camera.
  // Recompute from the physical eye: visible crosshair target first,
  // then nearest visible enemy, then nearest hidden enemy.
  const aaNumber = (value, min, max, fallback) => {
    const number = Number(value);
    return Number.isFinite(number) ? Math.max(min, Math.min(max, number)) : fallback;
  };

  function antiAimOffsets(settings, now) {
    const radians = Math.PI / 180;
    const interval = aaNumber(settings.aaInterval, 40, 1000, 120);
    const step = Math.floor(Math.max(0, now) / interval);
    const side = step % 2 ? 1 : -1;
    const range = aaNumber(settings.aaJitterRange, 0, 180, 60);
    let jitter = 0;
    if (settings.aaJitter === 'center') jitter = side * range / 2;
    if (settings.aaJitter === 'offset') jitter = step % 2 ? range : 0;
    if (settings.aaJitter === 'three') jitter = [-range / 2, 0, range / 2][step % 3];
    // Deterministic per interval: drawing more frames never speeds up jitter.
    if (settings.aaJitter === 'random') {
      const random = Math.sin((step + 1) * 12.9898) * 43758.5453;
      jitter = ((random - Math.floor(random)) - .5) * range;
    }
    const amount = aaNumber(settings.aaDesyncAmount, 0, 60, 35);
    let body = 0;
    if (settings.aaDesync === 'static') body = amount;
    if (settings.aaDesync === 'alternate') body = side * amount;
    if (settings.aaDesync === 'sway') body = Math.sin(now / interval * Math.PI) * amount;
    if (settings.aaInvert) body = -body;
    const spin = settings.aaYawMode === 'spin' ?
      now / 1000 * aaNumber(settings.aaSpinSpeed, -360, 360, 90) : 0;
    return (aaNumber(settings.aaYawOffset, -180, 180, 0) + jitter + body + spin) * radians;
  }

  function antiAimModelPose(g) {
    const p = g?.player;
    if (!cfg.antiAim || !p?.alive) return null;

    // Use the REAL player eye/head position and aim angles, never the
    // offset third-person chase camera or an Anti-Aim-rotated skeleton.
    const hx = Number(p.x);
    const hy = Number(p.y) + Number(p.eyeH ?? 1.6256);
    const hz = Number(p.z);
    const yaw = Number(p.yaw);
    const pitch = Number(p.pitch);
    if (![hx, hy, hz, yaw, pitch].every(Number.isFinite)) return null;

    const enemies = cfg.aaBase === 'view' ? [] : characterEntities(g);

    // Native forward direction, matching Clutcher's player/camera code.
    const cosPitch = Math.cos(pitch);
    const forwardX = -Math.sin(yaw) * cosPitch;
    const forwardY = Math.sin(pitch);
    const forwardZ = -Math.cos(yaw) * cosPitch;
    const cosCrosshairCone = Math.cos(12 * Math.PI / 180);
    const physics = g.physics;
    const smoke = g.grenadeMgr;

    let bestCrosshair = null;
    let bestCrosshairDot = -Infinity;
    let bestCrosshairDistSq = Infinity;
    let nearestVisible = null;
    let nearestVisibleDistSq = Infinity;
    let nearestOverall = null;
    let nearestOverallDistSq = Infinity;

    for (const enemy of enemies) {
      if (!enemy?.alive || enemy === p || enemy.team === p.team) continue;

      const ex = Number(enemy.x);
      const ey = Number(enemy.y);
      const ez = Number(enemy.z);
      const enemyEye = Number(enemy.eyeH ?? 1.6256);
      const enemyHeight = Number(enemy.height ?? 1.8);
      if (![ex, ey, ez, enemyEye, enemyHeight].every(Number.isFinite)) continue;

      const dx = ex - hx;
      const dy = ey + enemyEye - hy;
      const dz = ez - hz;
      const distSq = dx * dx + dy * dy + dz * dz;
      if (!(distSq > 0.0001)) continue;

      const result = { dx, dz };
      if (distSq < nearestOverallDistSq) {
        nearestOverallDistSq = distSq;
        nearestOverall = result;
      }

      // Sample the physical head and upper/lower torso. This allows
      // partial exposure (e.g., peeking a wall) to count as visible,
      // while targets fully behind world geometry do not.
      const samples = [
        ey + enemyEye,
        ey + enemyHeight * 0.70,
        ey + enemyHeight * 0.43
      ];
      let visible = false;
      let bestDot = -Infinity;

      for (const sy of samples) {
        let clear = false;
        try {
          clear = typeof physics?.lineClear === 'function' &&
            physics.lineClear(hx, hy, hz, ex, sy, ez);
          if (clear && typeof smoke?.lineBlockedBySmoke === 'function') {
            clear = !smoke.lineBlockedBySmoke(hx, hy, hz, ex, sy, ez);
          }
        } catch { clear = false; }
        if (!clear) continue;
        visible = true;

        const vx = ex - hx;
        const vy = sy - hy;
        const vz = ez - hz;
        const length = Math.hypot(vx, vy, vz);
        if (length <= 0.0001) continue;
        const dot = (forwardX * vx + forwardY * vy + forwardZ * vz) / length;
        if (dot > bestDot) bestDot = dot;
      }

      if (!visible) continue;

      if (distSq < nearestVisibleDistSq) {
        nearestVisibleDistSq = distSq;
        nearestVisible = result;
      }

      // Crosshair priority ONLY applies to visible targets near the
      // actual aim direction. Within the cone, prefer the closest
      // alignment to the crosshair, then the shorter distance.
      if (bestDot >= cosCrosshairCone &&
          (bestDot > bestCrosshairDot + 0.00001 ||
           (Math.abs(bestDot - bestCrosshairDot) <= 0.00001 &&
            distSq < bestCrosshairDistSq))) {
        bestCrosshair = result;
        bestCrosshairDot = bestDot;
        bestCrosshairDistSq = distSq;
      }
    }

    // PRIORITY: visible crosshair target -> nearest visible enemy ->
    // nearest enemy (only when every enemy is hidden/occluded).
    // Thus a wall-hidden crosshair target cannot override a guy who
    // walks up behind the player in clear sight.
    const selected = bestCrosshair || nearestVisible || nearestOverall;
    const base = selected ? Math.atan2(-selected.dx, -selected.dz) : yaw;
    const backward = cfg.aaYawMode === 'backward' ? Math.PI : 0;
    const angle = base + backward + antiAimOffsets(cfg, performance.now());
    const pitchModes = {down: -Math.PI / 2 + .07, up: Math.PI / 2 - .07, level: 0, view: pitch};
    return {
      yaw: Math.atan2(Math.sin(angle), Math.cos(angle)),
      pitch: pitchModes[cfg.aaPitch] ?? pitchModes.down
    };
  }

  function renderThirdPersonBody(g) {
    const p = g.player;
    // The lobby preview defaults to CT; load the player's actual side.
    if (p.team && g.previewCharTeam !== p.team) {
      g.setPreviewTeam?.(p.team);
    }
    const agent = g.previewAgent;
    if (tp.game !== g) {
      returnThirdPersonBody(tp.game);
      tp.game = g;
    }
    if (!agent?.root) {
      returnThirdPersonBody(g);
      return;
    }
    if (tp.agent && tp.agent !== agent) {
      if (tp.agent.root?.parent === g.scene) g.scene.remove(tp.agent.root);
      tp.weapon = null;
      tp.pendingActions.length = 0;
    }
    tp.agent = agent;
    if (agent.root.parent !== g.scene) g.scene.add(agent.root);

    let floorY = p.y;
    try {
      const ground = g.physics?.groundHeight?.(p.x, p.y + 1.2, p.z);
      if (p.onGround && Number.isFinite(ground) && ground > -20) {
        floorY = g.map?.visualGround?.(p.x, p.z, ground) ?? ground;
      }
    } catch {}

    // The rendered body looks away from the dynamically selected enemy.
    // Player yaw/pitch, hitboxes, camera, and shooting remain native.
    const antiPose = antiAimModelPose(g);
    agent.setTransform?.(p.x, floorY, p.z, antiPose?.yaw ?? p.yaw);
    agent.root.visible = true;

    // A respawn restores the normal locomotion state after a death clip.
    if (p.alive && agent.dead) {
      agent.revive?.();
      tp.deathUntil = 0;
    }

    const now = performance.now();
    const dt = tp.lastAt ? Math.min(0.05, Math.max(0, (now - tp.lastAt) / 1000)) : 0;
    tp.lastAt = now;
    // These are the same input flags Clutcher passes to bot animation rigs.
    // Loco blends idle, walk/run, strafe, crouch, jumping, and landing.
    const mode = g.modeCtl;
    const planting = !!(mode &&
      (mode._planting === p ||
       (mode.carrier === p && mode.plantProgress > 0)));
    const defusing = !!(mode && mode.defuser === p &&
      mode.defuseProgress > 0);
    const flash = Math.max(0, Math.min(1,
      ((p.flashUntil || 0) - (g.time || 0)) / 1.2
    ));
    agent.update?.(dt, {
      vx: p.vx || 0, vz: p.vz || 0,
      crouch: p.crouching || p.crouchT > 0 ? 1 : 0,
      pitch: antiPose?.pitch ?? (p.pitch || 0), airborne: !p.onGround,
      planting, defusing, flashed: flash
    });

    // Freeze the weapon while the death clip is playing.
    if (!p.alive) return;
    const weapon = planting
      ? { id: 'c4', type: 'c4' }
      : thirdPersonHeldWeapon(g);
    if (weapon && (tp.weapon !== weapon.id ||
        agent._carryId !== weapon.id)) {
      tp.weapon = weapon.id;
      try {
        const load = agent.setWeapon?.(weapon.id, weapon.type);
        load?.then?.(ready => {
          if (ready && tp.agent === agent && tp.weapon === weapon.id &&
              thirdPersonActive(g)) {
            // Game bots use this same draw action when swapping weapons.
            agent.draw?.(weapon.id, { crouched: !!p.crouching });
            thirdPersonFlushActions(g, weapon.id);
          }
        })?.catch?.(err => console.warn('[Third Person] weapon:', err));
      } catch (err) {
        console.warn('[Third Person] weapon:', err);
      }
    }
    if (weapon) thirdPersonFlushActions(g, weapon.id);
  }

  function thirdPersonWorldRender(g, render) {
    if (tp.inRender) return render();
    if (!thirdPersonActive(g)) {
      if (tp.agent) returnThirdPersonBody(tp.game || g);
      g.__sillyThirdCamera = null;
      return render();
    }

    const camera = g.camera;
    const weaponScene = g.viewmodel?.scene;
    const originalPosition = camera.position.clone();
    const originalQuaternion = camera.quaternion.clone();
    const originalVisibility = weaponScene?.visible;
    tp.inRender = true;

    try {
      renderThirdPersonBody(g);

      // True centered chase camera: pivot around the middle of the player.
      // Both yaw and pitch orbit this pivot, instead of leaving the body
      // off to one side like an over-the-shoulder aiming camera.
      camera.updateMatrixWorld(true);
      const m = camera.matrixWorld.elements;
      const dirLength = Math.hypot(m[8], m[9], m[10]) || 1;
      // Backward is the positive camera-Z axis in Three.js.
      const backX = m[8] / dirLength;
      const backY = m[9] / dirLength;
      const backZ = m[10] / dirLength;
      const player = g.player;
      const pivotX = player.x;
      // Keep the pivot at neck/head height, just below the player's eyes.
      // This follows crouching naturally without changing the camera offset.
      const eyeHeight = Number.isFinite(player.eyeH) ? player.eyeH : 1.55;
      const pivotY = (tp.agent?.root?.position?.y ?? player.y) +
        Math.max(0.72, eyeHeight - 0.10);
      const pivotZ = player.z;
      // Live-adjustable chase distance; never exceeds the slider's range.
      const rawDistance = Number(cfg.thirdDistance);
      const desiredDistance = Number.isFinite(rawDistance)
        ? Math.max(0.02, Math.min(5, rawDistance))
        : 3.30;

      // Check from the character's center outwards along the entire camera
      // orbit path. This also works when looking sharply up or down.
      let distance = desiredDistance;
      try {
        const hit = g.physics?.raycast?.(
          pivotX, pivotY, pivotZ, backX, backY, backZ,
          desiredDistance
        );
        if (Number.isFinite(hit?.t) && hit.t >= 0) {
          const clearance = Math.min(0.2, desiredDistance * 0.25);
          distance = Math.max(0.02,
            Math.min(desiredDistance, hit.t - clearance));
        }
      } catch {}

      camera.position.set(
        pivotX + backX * distance,
        pivotY + backY * distance,
        pivotZ + backZ * distance
      );
      camera.lookAt(pivotX, pivotY, pivotZ);
      camera.updateMatrixWorld(true);

      // Store the actual third-person projection so ESP/FOV overlays
      // stay aligned with what appears on screen.
      if (!tp.visualCamera) tp.visualCamera = camera.clone();
      else tp.visualCamera.copy(camera);
      tp.visualCamera.updateMatrixWorld(true);
      g.__sillyThirdCamera = tp.visualCamera;

      // Suppress just the floating first-person gun/arms.
      if (weaponScene) weaponScene.visible = false;
      return render();
    } catch (err) {
      console.warn('[Third Person] render:', err);
      return render();
    } finally {
      camera.position.copy(originalPosition);
      camera.quaternion.copy(originalQuaternion);
      camera.updateMatrixWorld(true);
      if (weaponScene) weaponScene.visible = originalVisibility;
      tp.inRender = false;
    }
  }

  function ensureThirdPersonHooks() {
    const g = window.game;
    if (!g) return;

    ensureThirdPersonActionHooks(g);
    ensureThirdPersonExtraHooks(g);

    if (g.postfx && typeof g.postfx.render === 'function' &&
        !tpPostHooks.has(g.postfx)) {
      const post = g.postfx;
      const original = post.render;
      post.render = function(...args) {
        return thirdPersonWorldRender(g, () => original.apply(this, args));
      };
      tpPostHooks.add(post);
    }

    // Fallback for a build where post-processing is disabled.
    if (g.renderer && typeof g.renderer.render === 'function' &&
        !tpRendererHooks.has(g.renderer)) {
      const renderer = g.renderer;
      const original = renderer.render;
      renderer.render = function(scene, camera, ...args) {
        if (!tp.inRender && !g.postfx && scene === g.scene && camera === g.camera) {
          return thirdPersonWorldRender(g,
            () => original.call(this, scene, camera, ...args));
        }
        return original.call(this, scene, camera, ...args);
      };
      tpRendererHooks.add(renderer);
    }
  }

  setInterval(ensureThirdPersonHooks, 100);

  // =====================================================
  // AUTO STRAFE - NATIVE MOVEMENT / AIR ACCELERATION
  // =====================================================

  // The game's player.update() reads its action binds with input.downA(),
  // consumes mouse deltas with input.consumeMouse(), and accelerates with
  // player.accelerate(wishX, wishZ, wishSpeed, acceleration, deltaTime).
  // Wrap these only DURING the player's own update: ground movement, ladders,
  // custom keybinds, camera input and unrelated systems stay untouched.
  // Original SillyHack WASD Autostrafe v1.2 steering math.
  // Compare both acceleration headings against the actual WASD target
  // and choose the one that makes the resulting velocity point closest
  // to the player's desired movement direction.
  let autoStrafeLastSide = 1;

  function strafeDirection(player, input, cap, acceleration, delta) {
    const forward = Number(!!input.downA('forward')) -
      Number(!!input.downA('back'));
    const right = Number(!!input.downA('right')) -
      Number(!!input.downA('left'));
    if (!forward && !right) return null;

    const sin = Math.sin(player.yaw);
    const cos = Math.cos(player.yaw);
    let targetX = -sin * forward + cos * right;
    let targetZ = -cos * forward - sin * right;
    const targetLength = Math.hypot(targetX, targetZ);
    if (!(targetLength > 0) || !(cap > 0) ||
        !(acceleration > 0) || !(delta > 0)) return null;

    targetX /= targetLength;
    targetZ /= targetLength;

    const vx = Number(player.vx) || 0;
    const vz = Number(player.vz) || 0;
    const speed = Math.hypot(vx, vz);
    if (speed < 0.05) return [targetX, targetZ];

    const step = Math.min(acceleration * delta, cap);
    const dot = Math.max(0, cap - step);
    const angle = Math.acos(Math.min(1, dot / speed));
    const velocityAngle = Math.atan2(vz, vx);
    const targetAngle = Math.atan2(targetZ, targetX);

    let best = null;
    for (const sign of [autoStrafeLastSide, -autoStrafeLastSide]) {
      const heading = velocityAngle + sign * angle;
      const x = Math.cos(heading);
      const z = Math.sin(heading);
      const amount = Math.max(0, Math.min(
        acceleration * delta, cap - (vx * x + vz * z)
      ));
      const nextAngle = Math.atan2(vz + z * amount, vx + x * amount);
      const error = Math.abs(Math.atan2(
        Math.sin(nextAngle - targetAngle),
        Math.cos(nextAngle - targetAngle)
      ));

      if (!best || error < best.error - 1e-9) {
        best = { x, z, side: sign, error };
      }
    }

    if (!best) return null;
    autoStrafeLastSide = best.side;
    return [best.x, best.z];
  }

  // AUTO BHOP + AUTO STRAFE: ONE MOVEMENT HOOK
  // One player.update wrapper handles all strafe modes and the independent
  // horizontal velocity override. No competing 100ms hook installers.
  function fixedMovementSpeed() {
    const value = Number(cfg.movementSpeed);
    return Number.isFinite(value) ? Math.max(0.1, Math.min(40, value)) : 8;
  }

  function applyFixedMovementVelocity(player, input, g) {
    if (!cfg.movementFixedSpeed || uiOpen || g.state !== 'playing' ||
        g.frozen || !player.alive || player.onLadder ||
        typeof input?.downA !== 'function') return;
    const jumping = !!input.downA('jump');
    const airStrafe = cfg.autoStrafe && !player.onGround;
    if (!airStrafe && !(cfg.autoBhop && jumping)) return;

    const forward = Number(!!input.downA('forward')) - Number(!!input.downA('back'));
    const right = Number(!!input.downA('right')) - Number(!!input.downA('left'));
    if (!forward && !right) return;
    let dx = -Math.sin(player.yaw) * forward + Math.cos(player.yaw) * right;
    let dz = -Math.cos(player.yaw) * forward - Math.sin(player.yaw) * right;
    if (airStrafe) {
      const vx = Number(player.vx) || 0;
      const vz = Number(player.vz) || 0;
      if (Math.hypot(vx, vz) > 0.001) { dx = vx; dz = vz; }
    }
    const length = Math.hypot(dx, dz);
    if (length <= 0.001) return;
    const speed = fixedMovementSpeed();
    player.vx = dx / length * speed;
    player.vz = dz / length * speed;
  }

  function ensureUnifiedMovementHook() {
    adoptPublishedGame();
    const g = capturedGame;
    const player = g?.player;
    if (!player || typeof player.update !== 'function' ||
        player.update.__sillyUnifiedMovement) return;
    const originalUpdate = player.update;
    function patchedPlayerUpdate(dt, input, ...rest) {
      const result = (() => {
      const mode = ['legit', 'rage'].includes(cfg.strafeMode) ? cfg.strafeMode : 'wasd';
      if (!cfg.autoStrafe || !input || !this.alive ||
          g.state !== 'playing' || g.frozen || uiOpen ||
          this.onLadder) {
        return originalUpdate.call(this, dt, input, ...rest);
      }

      if (mode === 'legit' &&
          typeof input.downA === 'function' &&
          typeof input.consumeMouse === 'function') {
        const oldDownA = input.downA;
        const oldConsumeMouse = input.consumeMouse;
        const hadDownA = Object.prototype.hasOwnProperty.call(input, 'downA');
        const hadConsume = Object.prototype.hasOwnProperty.call(input, 'consumeMouse');
        let mouseSide = 0;

        input.consumeMouse = function(...args) {
          const motion = oldConsumeMouse.apply(this, args);
          const dx = Number(motion?.dx) || 0;
          mouseSide = dx > 0.1 ? 1 : dx < -0.1 ? -1 : 0;
          return motion;
        };
        input.downA = function(action, ...args) {
          // The game already consumed the same mouse delta for actual look.
          // Only synthesize A/D during airborne movement; ground stays native.
          if (!player.onGround && !player.onLadder && mouseSide &&
              (action === 'left' || action === 'right')) {
            return action === 'right' ? mouseSide > 0 : mouseSide < 0;
          }
          return oldDownA.call(this, action, ...args);
        };
        try {
          return originalUpdate.call(this, dt, input, ...rest);
        } finally {
          if (hadDownA) input.downA = oldDownA;
          else delete input.downA;
          if (hadConsume) input.consumeMouse = oldConsumeMouse;
          else delete input.consumeMouse;
        }
      }

      if (mode === 'rage' && g.input?.locked && !!input.downA('jump') &&
          typeof this.accelerate === 'function' &&
          typeof input.downA === 'function') {
        const oldAccelerate = this.accelerate;
        const hadAccelerate = Object.prototype.hasOwnProperty.call(this, 'accelerate');
        this.accelerate = function(x, z, wishSpeed, accel, delta) {
          if (this.onGround || this.onLadder) {
            return oldAccelerate.call(this, x, z, wishSpeed, accel, delta);
          }
          const nativeSpeed = g.weapons?.maxSpeed?.();
          const speed = cfg.movementFixedSpeed
            ? fixedMovementSpeed()
            : (Number.isFinite(nativeSpeed) && nativeSpeed > 0 ? nativeSpeed : 8);
          const forward = Number(!!input.downA('forward')) - Number(!!input.downA('back'));
          const right = Number(!!input.downA('right')) - Number(!!input.downA('left'));
          // No steering oscillation or acceleration: snap to the requested heading.
          // With no directional input, keep the existing heading at the selected speed.
          let dx = -Math.sin(this.yaw) * forward + Math.cos(this.yaw) * right;
          let dz = -Math.cos(this.yaw) * forward - Math.sin(this.yaw) * right;
          if (!forward && !right) {
            dx = Number(this.vx) || 0;
            dz = Number(this.vz) || 0;
          }
          const length = Math.hypot(dx, dz);
          if (length > 0) {
            this.vx = dx / length * speed;
            this.vz = dz / length * speed;
          }
        };
        try {
          return originalUpdate.call(this, dt, input, ...rest);
        } finally {
          if (hadAccelerate) this.accelerate = oldAccelerate;
          else delete this.accelerate;
        }
      }

      if (mode === 'wasd' && g.input?.locked &&
          typeof this.accelerate === 'function' &&
          typeof input.downA === 'function') {
        const oldAccelerate = this.accelerate;
        const hadAccelerate = Object.prototype.hasOwnProperty.call(this, 'accelerate');
        this.accelerate = function(x, z, wishSpeed, accel, delta) {
          if (!this.onGround && !this.onLadder) {
            const desired = strafeDirection(this, input, wishSpeed, accel, delta);
            if (desired) [x, z] = desired;
          }
          const result = oldAccelerate.call(this, x, z, wishSpeed, accel, delta);
          if (!this.onGround && !this.onLadder) {
            // Fixed-speed movement is applied once after the native update.
          }
          return result;
        };
        try {
          return originalUpdate.call(this, dt, input, ...rest);
        } finally {
          if (hadAccelerate) this.accelerate = oldAccelerate;
          else delete this.accelerate;
        }
      }
      return originalUpdate.call(this, dt, input, ...rest);
      })();
      applyFixedMovementVelocity(this, input, g);
      legitPlayerStep(this,dt,input,g);

      // SPEED HACK: scale ground/air velocity by the chosen percent.
      if (cfg.speedHack && this.alive && g.state === 'playing' && !g.frozen &&
          !uiOpen && !this.onLadder) {
        const pct = Math.max(0, Math.min(1000, Number(cfg.speedHackPercent) || 100)) / 100;
        if (pct !== 1) {
          this.vx = (Number(this.vx) || 0) * pct;
          this.vz = (Number(this.vz) || 0) * pct;
        }
      }

      // PIXEL SURF: allow surfing on near-flat surfaces by lowering the
      // ground slope limit so tiny ramps still grant air acceleration.
      if (cfg.pixelSurf && this.alive && g.state === 'playing' && !g.frozen &&
          !uiOpen && typeof this.getGroundFriction === 'function') {
        const minAngle = Math.max(0, Math.min(90, Number(cfg.pixelSurfMinAngle) || 5));
        const origGetGroundFriction = this.getGroundFriction;
        this.getGroundFriction = function() {
          const f = origGetGroundFriction.call(this);
          // A near-zero angle means the surface is almost flat; treat it as
          // surfable so you can build speed on pixels.
          const angle = Number(this._groundAngle ?? 0);
          if (angle <= minAngle) return 0;
          return f;
        };
      }

      return result;
    }
    Object.defineProperty(patchedPlayerUpdate, '__sillyUnifiedMovement', {value:true});
    Object.defineProperty(patchedPlayerUpdate, '__sillyAutoStrafe', {value:true});
    Object.defineProperty(patchedPlayerUpdate, '__sillyFixedBhop', {value:true});
    player.update = patchedPlayerUpdate;
  }
  setInterval(ensureUnifiedMovementHook, 100);

  // Read-only local diagnostics. No game hooks or stored bot references.
  window.localBotReport = () => {
    const g = window.game;
    if (!g || g.state !== 'playing' || g.online !== null || g._joining ||
        g.modeCtl?.net || !Array.isArray(g.botMgr?.bots)) return null;
    const bots = g.botMgr.bots;
    if (bots.some(b => !b || b.isNet || b === g.player)) return null;
    const alive = bots.filter(b => b.alive);
    return {round:g.modeCtl?.roundNum ?? null, phase:g.modeCtl?.state ?? null,
      roster:bots.length, alive:alive.length,
      missingModels:alive.filter(b => !b.kx7Agent?.root).length,
      detachedModels:alive.filter(b => b.kx7Agent?.root && !b.kx7Agent.root.parent).length};
  };

  window.sillyV3MovementHookStatus = () => {
    const fn = capturedGame?.player?.update;
    return {
      unifiedMovementHooked: !!fn?.__sillyUnifiedMovement,
      autoStrafeEnabled: !!cfg.autoStrafe,
      autoBhopEnabled: !!cfg.autoBhop,
      fixedSpeedEnabled: !!cfg.movementFixedSpeed,
      fixedSpeed: fixedMovementSpeed()
    };
  };

  // =====================================================
  // SKELETON ESP - UNCAPPED
  // =====================================================

  const skeleton = [
    ['head_0', 'neck_0'],
    ['neck_0', 'spine_3'],
    ['spine_3', 'spine_2'],
    ['spine_2', 'spine_1'],
    ['spine_1', 'spine_0'],
    ['spine_0', 'pelvis'],

    ['spine_3', 'clavicle_L'],
    ['clavicle_L', 'arm_upper_L'],
    ['arm_upper_L', 'arm_lower_L'],
    ['arm_lower_L', 'hand_L'],

    ['spine_3', 'clavicle_R'],
    ['clavicle_R', 'arm_upper_R'],
    ['arm_upper_R', 'arm_lower_R'],
    ['arm_lower_R', 'hand_R'],

    ['pelvis', 'leg_upper_L'],
    ['leg_upper_L', 'leg_lower_L'],
    ['leg_lower_L', 'ankle_L'],

    ['pelvis', 'leg_upper_R'],
    ['leg_upper_R', 'leg_lower_R'],
    ['leg_lower_R', 'ankle_R']
  ];

  const fallback = {
    spine_0: ['spine_1'],
    clavicle_L: ['arm_upper_L'],
    clavicle_R: ['arm_upper_R'],
    ankle_L: ['foot_L'],
    ankle_R: ['foot_R']
  };

  let overlay, ctx;

  // =====================================================
  // ARROW ESP — ENEMY BEARING + TRUE WORLD LINE OF SIGHT
  // =====================================================
  // Show enemy bearings on a small ring around the crosshair, including
  // enemies outside the view. Neutral = occluded, red = unobstructed.
  // Do not use the rendered skeleton orientation: Anti Aim may rotate it.
  const arrowSightCache = new WeakMap();

  function arrowEnemies(g) {
    // allEntities() also includes multiplayer players, not only bots.
    try {
      if (typeof g.allEntities === 'function') return [...g.allEntities()];
    } catch {}
    const raw = g.botMgr?.bots;
    return Array.isArray(raw) ? raw : Object.values(raw || {});
  }

  function arrowVisible(g, enemy, now) {
    const old = arrowSightCache.get(enemy);
    if (old && now - old.time < 80) return old.visible;

    const p = g.player;
    const physics = g.physics;
    let visible = false;
    if (typeof physics?.lineClear === 'function') {
      // Use physical player eye coordinates, not the chase-camera offset.
      const sx = Number(p.x);
      const sy = Number(p.y) + Number(p.eyeH ?? 1.6256) -
        Number(p._stepLift || 0);
      const sz = Number(p.z);
      const ex = Number(enemy.x);
      const ez = Number(enemy.z);
      const ey = Number(enemy.y);
      const eye = Number(enemy.eyeH ?? (enemy.crouching ? 1.1 : 1.6256));
      const height = Number(enemy.height ?? (enemy.crouching ? 1.15 : 1.8));
      const smoke = g.grenadeMgr;

      if ([sx, sy, sz, ex, ez, ey, eye, height].every(Number.isFinite)) {
        // A partial peek counts as visible if any head/torso point is clear.
        for (const ty of [ey + eye, ey + height * .68, ey + height * .40]) {
          try {
            if (!physics.lineClear(sx, sy, sz, ex, ty, ez)) continue;
            if (typeof smoke?.lineBlockedBySmoke === 'function' &&
                smoke.lineBlockedBySmoke(sx, sy, sz, ex, ty, ez)) continue;
            visible = true;
            break;
          } catch { /* Unknown trace is not assumed visible. */ }
        }
      }
    }
    arrowSightCache.set(enemy, {time:now, visible});
    return visible;
  }

  function drawArrowESP(g, w, h) {
    const p = g.player;
    const yaw = Number(p?.yaw);
    if (!p?.alive || !Number.isFinite(yaw) || !ctx) return;

    const half = Math.min(w, h) / 2;
    const radius = Math.min(152, Math.max(30, half * .54));
    const cx = w / 2, cy = h / 2;
    const sinYaw = Math.sin(yaw), cosYaw = Math.cos(yaw);
    const now = performance.now();
    const targets = [];

    for (const enemy of arrowEnemies(g)) {
      if (!enemy || enemy === p || !enemy.alive ||
          (p.team != null && enemy.team === p.team) ||
          (enemy.isNet && enemy._netHidden)) continue;
      const dx = Number(enemy.x) - Number(p.x);
      const dz = Number(enemy.z) - Number(p.z);
      const distance = Math.hypot(dx, dz);
      if (!Number.isFinite(distance) || distance < .04) continue;

      // yaw=0 faces -Z: forward -> top, right -> right, back -> bottom.
      const forward = -sinYaw * dx - cosYaw * dz;
      const right = cosYaw * dx - sinYaw * dz;
      const angle = Math.atan2(right, forward);
      targets.push({enemy, distance, angle});
    }

    // Nearest arrows render last when multiple enemies share one bearing.
    targets.sort((a, b) => b.distance - a.distance);
    ctx.save();
    ctx.lineJoin = 'round';
    ctx.lineWidth = 2;
    ctx.strokeStyle = 'rgba(0,0,0,.92)';
    ctx.shadowColor = 'rgba(0,0,0,.75)';
    ctx.shadowBlur = 4;

    for (const target of targets) {
      const {angle, enemy} = target;
      const vx = Math.sin(angle), vy = -Math.cos(angle);
      const tipX = cx + vx * radius;
      const tipY = cy + vy * radius;
      const baseX = tipX - vx * 15;
      const baseY = tipY - vy * 15;
      const perpendicularX = -vy, perpendicularY = vx;

      ctx.beginPath();
      ctx.moveTo(tipX, tipY);
      ctx.lineTo(baseX + perpendicularX * 7, baseY + perpendicularY * 7);
      ctx.lineTo(baseX - perpendicularX * 7, baseY - perpendicularY * 7);
      ctx.closePath();
      ctx.fillStyle = arrowVisible(g, enemy, now) ? '#ff3548' : '#e4e4ed';
      ctx.fill();
      ctx.stroke();
    }
    ctx.restore();
  }

  function mul(m, a) {
    return [
      m[0]*a[0] + m[4]*a[1] + m[8]*a[2] + m[12]*a[3],
      m[1]*a[0] + m[5]*a[1] + m[9]*a[2] + m[13]*a[3],
      m[2]*a[0] + m[6]*a[1] + m[10]*a[2] + m[14]*a[3],
      m[3]*a[0] + m[7]*a[1] + m[11]*a[2] + m[15]*a[3]
    ];
  }

  function point(bone, view, projection, w, h) {
    const m = bone?.matrixWorld?.elements;
    if (!m) return null;

    const eye = mul(view, [m[12], m[13], m[14], 1]);
    const clip = mul(projection, eye);

    if (clip[3] <= 0.001 ||
        clip[2] < -clip[3] ||
        clip[2] > clip[3]) return null;

    const x = (clip[0] / clip[3] * 0.5 + 0.5) * w;
    const y = (0.5 - clip[1] / clip[3] * 0.5) * h;

    return Number.isFinite(x) && Number.isFinite(y) ? [x, y] : null;
  }

  // Project a character's authoritative world position without relying on
  // a renderable/updated Three.js skeleton. Used only for locally culled models.
  function worldPoint(x, y, z, view, projection, w, h) {
    const clip = mul(projection, mul(view, [x,y,z,1]));
    if (clip[3] <= .001 || clip[2] < -clip[3] || clip[2] > clip[3]) return null;
    const sx = (clip[0]/clip[3]*.5+.5)*w;
    const sy = (.5-clip[1]/clip[3]*.5)*h;
    return Number.isFinite(sx) && Number.isFinite(sy) ? [sx,sy] : null;
  }

  function approximateScreenSkeleton(bot, view, projection, w, h) {
    const x = Number(bot.x);
    const y = Number(bot._visY ?? bot.y);
    const z = Number(bot.z);
    if (![x,y,z].every(Number.isFinite)) return null;
    const rawHeight = Number(bot.height);
    const height = bot.crouching ? Math.min(rawHeight || 1.8,1.3) :
      (rawHeight || 1.8);
    if (height < .4 || height > 3) return null;
    const yaw = Number.isFinite(Number(bot.yaw)) ? Number(bot.yaw) : 0;
    const sideX = Math.cos(yaw), sideZ = -Math.sin(yaw);
    const project = (side, fraction) => worldPoint(
      x+side*sideX, y+height*fraction, z+side*sideZ,
      view, projection, w, h
    );
    // Simplified proportions, deliberately displayed with a dashed stroke
    // because render-culling prevents us from reading updated bone animation.
    return {
      head_0:project(0,.96), neck_0:project(0,.89),
      spine_3:project(0,.83), spine_2:project(0,.77),
      spine_1:project(0,.69), spine_0:project(0,.61), pelvis:project(0,.54),
      clavicle_L:project(-.17,.82), arm_upper_L:project(-.27,.77),
      arm_lower_L:project(-.36,.65), hand_L:project(-.39,.56),
      clavicle_R:project(.17,.82), arm_upper_R:project(.27,.77),
      arm_lower_R:project(.36,.65), hand_R:project(.39,.56),
      leg_upper_L:project(-.16,.47), leg_lower_L:project(-.16,.25),
      ankle_L:project(-.16,.04),
      leg_upper_R:project(.16,.47), leg_lower_R:project(.16,.25),
      ankle_R:project(.16,.04)
    };
  }

  function espFrame() {
    // No 16 ms throttle. Render on every browser animation frame.
    requestAnimationFrame(espFrame);

    const g = window.game;
    // Allow ESP during round-end / respawn states too, not just 'playing',
    // so bots remain visible across round transitions and respawn.
    const roundStates = ['playing', 'end', 'match_end', 'round_end', 'live', 'planted', 'freeze', 'intermission'];
    const active = !!(cfg.boneESP || cfg.arrowESP ||
        (cfg.silentAim && cfg.silentCircle)) &&
      g?.camera &&
      roundStates.includes(g?.state ?? '') &&
      (g?.botMgr?.bots || typeof g?.allEntities === 'function' || g?.entities?.length > 0);

    if (!overlay) return;

    overlay.style.display = active ? 'block' : 'none';
    if (!active) return;

    const canvas = document.querySelector('#game canvas') || g.renderer?.domElement;
    if (!canvas) return;

    const bounds = canvas.getBoundingClientRect();
    if (bounds.width <= 0 || bounds.height <= 0) return;

    overlay.style.left = `${bounds.left}px`;
    overlay.style.top = `${bounds.top}px`;
    overlay.style.width = `${bounds.width}px`;
    overlay.style.height = `${bounds.height}px`;

    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const pw = Math.round(bounds.width * dpr);
    const ph = Math.round(bounds.height * dpr);

    if (overlay.width !== pw || overlay.height !== ph) {
      overlay.width = pw;
      overlay.height = ph;
    }

    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, bounds.width, bounds.height);

    if (cfg.silentAim && cfg.silentCircle) {
      ctx.save();
      ctx.beginPath();
      ctx.arc(
        bounds.width / 2,
        bounds.height / 2,
        Number(cfg.silentFov) || 120,
        0,
        Math.PI * 2
      );
      ctx.strokeStyle = cfg.accent;
      ctx.globalAlpha = 0.85;
      ctx.lineWidth = 1.25;
      ctx.shadowBlur = 0;
      ctx.stroke();
      ctx.restore();
    }

    // HITMARKER
    if (cfg.hitmarkers && hitmarkerAt > 0) {
      const age = performance.now() - hitmarkerAt;
      if (age < Number(cfg.hitmarkerDuration || 220)) {
        const alpha = Math.max(0, 1 - age / Number(cfg.hitmarkerDuration || 220));
        const cx = bounds.width / 2;
        const cy = bounds.height / 2;
        const size = Number(cfg.hitmarkerSize || 10);
        const gap = Number(cfg.hitmarkerGap || 4);
        const color = hitmarkerHead ? '#ffd700' : (cfg.hitmarkerColor || '#ffffff');
        const style = cfg.hitmarkerStyle || 'cross';
        ctx.save();
        ctx.globalAlpha = alpha;
        ctx.strokeStyle = color;
        ctx.fillStyle = color;
        ctx.lineWidth = 2;
        ctx.shadowBlur = 0;
        if (style === 'dot') {
          ctx.beginPath();
          ctx.arc(cx, cy, size / 2, 0, Math.PI * 2);
          ctx.fill();
        } else if (style === 'circle') {
          ctx.beginPath();
          ctx.arc(cx, cy, size / 2, 0, Math.PI * 2);
          ctx.stroke();
        } else {
          ctx.beginPath();
          ctx.moveTo(cx - size, cy - size);
          ctx.lineTo(cx - gap, cy - gap);
          ctx.moveTo(cx + size, cy - size);
          ctx.lineTo(cx + gap, cy - gap);
          ctx.moveTo(cx - size, cy + size);
          ctx.lineTo(cx - gap, cy + gap);
          ctx.moveTo(cx + size, cy + size);
          ctx.lineTo(cx + gap, cy + gap);
          ctx.stroke();
        }
        ctx.restore();

        // TRACER LINE — from crosshair to where the shot landed
        if (hitmarkerPos) {
          const cam = (cfg.thirdPerson && g.__sillyThirdCamera) || g.camera;
          cam.updateMatrixWorld?.(true);
          const view = cam.matrixWorldInverse?.elements;
          const proj = cam.projectionMatrix?.elements;
          if (view && proj) {
            const end = worldPoint(hitmarkerPos.x, hitmarkerPos.y, hitmarkerPos.z, view, proj, bounds.width, bounds.height);
            if (end) {
              ctx.save();
              ctx.globalAlpha = alpha;
              ctx.strokeStyle = color;
              ctx.lineWidth = 2;
              ctx.shadowBlur = 0;
              ctx.beginPath();
              ctx.moveTo(cx, cy);
              ctx.lineTo(end[0], end[1]);
              ctx.stroke();
              ctx.restore();
            }
          }
        }
      } else {
        hitmarkerAt = 0;
        hitmarkerPos = null;
      }
    }

    // DAMAGE NUMBERS — floating damage text above hit enemies
    if (cfg.espDamage && damageNumbers.length) {
      const cam = (cfg.thirdPerson && g.__sillyThirdCamera) || g.camera;
      cam.updateMatrixWorld?.(true);
      const dmgView = cam.matrixWorldInverse?.elements;
      const dmgProj = cam.projectionMatrix?.elements;
      if (dmgView && dmgProj) {
        const now = performance.now();
        ctx.save();
        ctx.font = 'bold 14px Arial,sans-serif';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        for (let i = damageNumbers.length - 1; i >= 0; i--) {
          const d = damageNumbers[i];
          const age = now - d.at;
          if (age > 1200) { damageNumbers.splice(i, 1); continue; }
          const screen = worldPoint(d.x, d.y, d.z, dmgView, dmgProj, bounds.width, bounds.height);
          if (!screen) continue;
          const alpha = Math.max(0, 1 - age / 1200);
          const yOffset = screen[1] - (age / 1200) * 40;
          ctx.globalAlpha = alpha;
          ctx.lineWidth = 3;
          ctx.strokeStyle = '#000000';
          ctx.strokeText('-' + d.dmg, screen[0], yOffset);
          ctx.fillStyle = d.headshot ? '#ffd700' : cfg.accent;
          ctx.fillText('-' + d.dmg, screen[0], yOffset);
        }
        ctx.restore();
      }
    }

    if (cfg.arrowESP) drawArrowESP(g, bounds.width, bounds.height);

    if (!cfg.boneESP) return;

    const camera = (cfg.thirdPerson && g.__sillyThirdCamera) || g.camera;
    camera.updateMatrixWorld?.(true);

    const view = camera.matrixWorldInverse?.elements;
    const projection = camera.projectionMatrix?.elements;
    if (!view || !projection) return;

    ctx.lineWidth = 2;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.shadowColor = '#000';
    ctx.shadowBlur = 3;

    const bots = characterEntities(g);

    for (const bot of bots) {
      if (!bot?.alive || (bot.isNet && bot._netHidden)) continue;
      if (!cfg.boneESPTeam &&
          g.player?.team != null &&
          bot.team === g.player.team) continue;

      const agent = characterAgent(bot);
      const renderCulled = agent?.root?.visible === false;
      const useApproximation = !agent?.bones || renderCulled;
      let coords = Object.create(null);

      if (useApproximation) {
        coords = approximateScreenSkeleton(bot, view, projection,
          bounds.width, bounds.height);
        if (!coords) continue;
      } else {
        agent.root?.updateMatrixWorld?.(true);
        const normalized = new Map(Object.entries(agent.bones)
          .map(([name, bone]) => [name.toLowerCase(), bone]));
        const resolve = name => [name, ...(fallback[name] || [])]
          .map(key => agent.bones[key] || normalized.get(key.toLowerCase()))
          .find(Boolean);
        for (const [a, b] of skeleton) {
          if (!(a in coords)) {
            coords[a] = point(resolve(a), view, projection,
              bounds.width, bounds.height);
          }
          if (!(b in coords)) {
            coords[b] = point(resolve(b), view, projection,
              bounds.width, bounds.height);
          }
        }
      }

      ctx.strokeStyle = cfg.accent;
      if (useApproximation) {
        ctx.save();
        ctx.setLineDash([4, 4]);
        ctx.globalAlpha = .78;
      }
      ctx.beginPath();

      let count = 0;

      for (const [a, b] of skeleton) {
        const p = coords[a];
        const q = coords[b];
        if (!p || !q) continue;

        if (Math.hypot(p[0] - q[0], p[1] - q[1]) >
            Math.max(bounds.width, bounds.height) * 0.65) continue;

        ctx.moveTo(p[0], p[1]);
        ctx.lineTo(q[0], q[1]);
        count++;
      }

      if (count) ctx.stroke();
      if (useApproximation) ctx.restore();

      const joints = Object.values(coords).filter(p => p &&
        p[0] >= -bounds.width && p[0] <= bounds.width * 2 &&
        p[1] >= -bounds.height && p[1] <= bounds.height * 2
      );

      if (joints.length < 3) continue;

      const left = Math.min(...joints.map(p => p[0]));
      const right = Math.max(...joints.map(p => p[0]));
      const top = Math.min(...joints.map(p => p[1]));
      const bottom = Math.max(...joints.map(p => p[1]));

      const width = right - left;
      const height = bottom - top;

      if (height < 5 ||
          height > bounds.height * 1.5 ||
          width > bounds.width) continue;

      const center = (left + right) / 2;

      // BOX ESP
      if (cfg.boxESP) {
        const visible = agent?.root?.visible !== false;
        ctx.shadowBlur = 0;
        ctx.lineWidth = 2;
        ctx.strokeStyle = visible ? cfg.boxVisibleColor : cfg.boxHiddenColor;
        ctx.strokeRect(left, top, width, height);
        ctx.shadowBlur = 3;
      }

      // HEAD DOT
      if (cfg.espHeadDot) {
        const head = coords.head_0 || coords.head;
        if (head) {
          ctx.shadowBlur = 0;
          ctx.fillStyle = cfg.accent;
          ctx.beginPath();
          ctx.arc(head[0], head[1], 4, 0, Math.PI * 2);
          ctx.fill();
          ctx.shadowBlur = 3;
        }
      }

      // SNAPLINE
      if (cfg.espSnaplines) {
        ctx.shadowBlur = 0;
        ctx.strokeStyle = cfg.accent;
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        ctx.moveTo(bounds.width / 2, bounds.height);
        ctx.lineTo(center, top);
        ctx.stroke();
        ctx.shadowBlur = 3;
      }

      // DISTANCE
      if (cfg.espDistance) {
        const p = g.player;
        const ex = Number(bot.x), ey = Number(bot.y), ez = Number(bot.z);
        const px = Number(p?.x), py = Number(p?.y), pz = Number(p?.z);
        if ([ex, ey, ez, px, py, pz].every(Number.isFinite)) {
          const dist = Math.hypot(ex - px, ey - py, ez - pz);
          ctx.shadowBlur = 0;
          ctx.font = 'bold 12px Arial,sans-serif';
          ctx.textAlign = 'center';
          ctx.textBaseline = 'top';
          const text = dist.toFixed(1) + 'm';
          ctx.lineWidth = 3;
          ctx.strokeStyle = '#000000';
          ctx.strokeText(text, center, top - 14);
          ctx.fillStyle = cfg.accent;
          ctx.fillText(text, center, top - 14);
          ctx.shadowBlur = 3;
        }
      }

      // HEALTH BAR
      if (cfg.espHealth) {
        const health = Number(
          bot.health ?? bot.hp ?? bot.stats?.health ?? bot.player?.health
        );
        const maxHealth = Number(
          bot.maxHealth ?? bot.maxHp ?? bot.stats?.maxHealth ?? 100
        );

        if (Number.isFinite(health) &&
            Number.isFinite(maxHealth) &&
            maxHealth > 0) {
          const fraction = Math.max(0, Math.min(1, health / maxHealth));
          const barHeight = Math.max(12, bottom - top);
          const x = left - 10;
          const y = top;

          ctx.shadowBlur = 0;
          ctx.fillStyle = 'rgba(0,0,0,.8)';
          ctx.fillRect(x - 1, y - 1, 6, barHeight + 2);

          ctx.fillStyle = cfg.accent;
          ctx.fillRect(
            x,
            y + barHeight * (1 - fraction),
            4,
            barHeight * fraction
          );
          ctx.shadowBlur = 3;
        }
      }

      // PLAYER NAME / HELD WEAPON
      if (cfg.espName || cfg.espWeapon) {
        ctx.save();
        ctx.shadowBlur = 3;
        ctx.font = 'bold 12px Arial,sans-serif';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'top';

        let y = bottom + 5;

        const label = value => {
          const text = String(value).slice(0, 48);
          ctx.lineWidth = 3;
          ctx.strokeStyle = '#101010';
          ctx.strokeText(text, center, y);
          ctx.fillStyle = cfg.accent;
          ctx.fillText(text, center, y);
          y += 15;
        };

        if (cfg.espName) {
          label(bot.name ?? bot.displayName ??
            bot.playerName ?? bot.nick ?? 'Bot');
        }

        if (cfg.espWeapon) {
          const weapon = heldWeaponInfo(bot);
          drawWeaponIcon(weapon.id, center, y);
          y += 25;
          label(weapon.name);
        }

        ctx.restore();
      }
    }
  }

  const weaponIcons = new Map();
  const weaponNames = {ak47:'AK-47',m4a1:'M4A1',m4a1s:'M4A1-S',awp:'AWP',ssg08:'SSG 08',deagle:'Desert Eagle',glock:'Glock-18',usp:'USP-S',usps:'USP-S',p250:'P250',mp9:'MP9',mp7:'MP7',mac10:'MAC-10',ump45:'UMP-45',p90:'P90',famas:'FAMAS',galil:'Galil AR',galilar:'Galil AR',aug:'AUG',sg553:'SG 553',scar20:'SCAR-20',g3sg1:'G3SG1',xm1014:'XM1014',mag7:'MAG-7',sawedoff:'Sawed-Off',nova:'Nova',negev:'Negev',m249:'M249',tec9:'Tec-9',fiveseven:'Five-SeveN',elite:'Dual Berettas',hkp2000:'P2000',cz75a:'CZ75-Auto',revolver:'R8 Revolver',he:'HE Grenade',flash:'Flashbang',smoke:'Smoke Grenade',molotov:'Molotov',incend:'Incendiary Grenade',decoy:'Decoy',knife:'Knife',c4:'C4',zeus:'Zeus x27'};

  function heldWeaponInfo(entity) {
    const raw = entity.weapon ?? entity.weapons?.current ?? entity.currentWeapon ??
      entity.activeWeapon ?? entity.gun ?? entity.weaponName;
    const id = norm(typeof raw === 'object' ? raw?.id ?? raw?.name : raw);
    return {id, name: weaponNames[id] || (id ? titlecase(id) : 'Unknown')};
  }

  function drawWeaponIcon(id, x, y) {
    let entry = weaponIcons.get(id);
    if (!entry && /^[a-z0-9_]+$/.test(id)) {
      const image = new Image();
      entry = {image, ready:false};
      weaponIcons.set(id, entry);
      // Use native game artwork, with a local-file fallback to the live asset host.
      const base = location.protocol === 'file:' ? 'https://www.clutcher.io/' : document.baseURI;
      const urls = ['ui/weaponicons/' + id + '.svg', 'wpn/' + id + '.svg'];
      let attempt = 0;
      image.onload = () => { entry.ready = image.naturalWidth > 0; };
      image.onerror = () => { if (++attempt < urls.length) image.src = new URL(urls[attempt], base).href; };
      image.src = new URL(urls[0], base).href;
    }
    ctx.save();
    if (entry?.ready) {
      const scale = Math.min(58 / entry.image.naturalWidth, 21 / entry.image.naturalHeight);
      const width = entry.image.naturalWidth * scale, height = entry.image.naturalHeight * scale;
      ctx.drawImage(entry.image, x - width / 2, y + (22 - height) / 2, width, height);
    } else {
      // Keep an icon visible while artwork loads or when an asset is unavailable.
      ctx.translate(x - 26, y + 4);
      ctx.fillStyle = cfg.accent;
      const pistol = /glock|usp|p250|deagle|tec9|five|elite|p2000|cz75|revolver/.test(id);
      const path = isKnife(id) ? 'M3 13 L34 0 L48 1 L20 15 L15 12 L8 19 Z' :
        pistol ? 'M10 0 H43 V7 H31 L27 18 H18 L20 7 H10 Z' :
        'M0 5 H13 V2 H35 V4 H52 V7 H35 L30 11 L32 18 H26 L23 10 H16 L10 15 H0 Z';
      ctx.fill(new Path2D(path));
    }
    ctx.restore();
  }

  function initESP() {
    overlay = document.createElement('canvas');
    overlay.style.cssText =
      'position:fixed;pointer-events:none;z-index:2147483645;display:none;';

    document.documentElement.appendChild(overlay);
    ctx = overlay.getContext('2d');
    requestAnimationFrame(espFrame);
  }

  // =====================================================
  // GUI
  // =====================================================

  const svg = d => '<svg viewBox="0 0 24 24" aria-hidden="true">' + d + '</svg>';

  const ICONS = {
    Legit: svg('<circle cx="12" cy="12" r="9"/><circle cx="12" cy="12" r="4"/><path d="M12 1v4M12 19v4M1 12h4M19 12h4"/>'),
    Rage: svg('<path d="M13 3v7h6l-8 11v-7H5z"/>'),
    Visuals: svg('<circle cx="12" cy="12" r="2"/><path d="M22 12c-2.7 4.7-6 7-10 7s-7.3-2.3-10-7c2.7-4.7 6-7 10-7s7.3 2.3 10 7"/>'),
    Movement: svg('<path d="M4 17l5-5 4 3 7-8"/><path d="M15 7h5v5"/>'),
    Misc: svg('<path d="M6 4v4M6 12v8M12 4v10M12 18v2M18 4v1M18 9v11"/><circle cx="6" cy="10" r="2"/><circle cx="12" cy="16" r="2"/><circle cx="18" cy="7" r="2"/>'),
    Skins: '<img src="https://amnesis.nfy.fyi/icon.png" style="width:16px;height:16px;display:block">',
    Settings: svg('<circle cx="12" cy="12" r="3"/><path d="M12 2v3M12 19v3M2 12h3M19 12h3M4.9 4.9L7 7M17 17l2.1 2.1M19.1 4.9L17 7M7 17l-2.1 2.1"/>')
  };

  const ACCENTS = ['#ff3b4a', '#35e0b0', '#8b7bff', '#3d8bff', '#ffc25c'];

  const elem = (tag, className, text) => {
    const x = document.createElement(tag);
    if (className) x.className = className;
    if (text != null) x.textContent = text;
    return x;
  };

  // Start every module collapsed once, then preserve its user-selected state.
  const collapsedModules = new Set();
  const initializedModules = new Set();

  function section(name, description) {
    const panel = elem('section', 'section collapsible');
    const id = cfg.tab + ':' + name;
    if (!initializedModules.has(id)) {
      initializedModules.add(id);
      collapsedModules.add(id);
    }
    panel.__bindPrimary = null;
    const heading = elem('strong', 'section-title', name);
    heading.setAttribute('role', 'button');
    heading.setAttribute('tabindex', '0');
    const sync = () => {
      const collapsed = collapsedModules.has(id);
      panel.classList.toggle('collapsed', collapsed);
      const body = panel.querySelector(':scope > .silly-module-body');
      if (body) {
        const reduce = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
        if (reduce) body.style.height = collapsed ? '0px' : 'auto';
        else {
          const start = body.getBoundingClientRect().height;
          const end = collapsed ? 0 : body.scrollHeight;
          body.style.height = start + 'px';
          body.getBoundingClientRect();
          requestAnimationFrame(() => {
            if (body.isConnected) body.style.height = end + 'px';
          });
        }
      }
      heading.setAttribute('aria-expanded', String(!collapsed));
      heading.setAttribute('aria-label', name + (collapsed ? ', expand' : ', collapse'));
    };
    const toggle = () => {
      if (collapsedModules.has(id)) collapsedModules.delete(id);
      else collapsedModules.add(id);
      sync();
    };
    panel.append(heading);
    if (description) panel.append(elem('p', 'desc', description));
    // Pointer-based interaction for the ENTIRE card, not only the arrow.
    // A pointerdown reaches the card even when a nested element consumes click.
    // Keep actual buttons/inputs interactive and don't accidentally collapse
    // while dragging text, sliders, or operating the config controls.
    const isDirectControl = (event) => event.composedPath().some(node =>
      node instanceof Element && node !== panel && node.matches(
        'button,input,select,textarea,a,[contenteditable="true"],.silly-bind,[role="slider"]'
      )
    );
    panel.addEventListener('pointerdown', event => {
      if (event.button !== 0 || !event.isPrimary || isDirectControl(event)) return;
      toggle();
    }, true);
    // Text inside <label> rows must not activate the associated checkbox
    // as an additional side effect of a background/card toggle.
    panel.addEventListener('click', event => {
      if (isDirectControl(event)) return;
      if (event.composedPath().some(node => node instanceof HTMLLabelElement)) {
        event.preventDefault();
      }
      // Accessibility: keyboard/synthetic clicks have detail=0 and no
      // pointerdown, so handle them here without double-toggling mouse clicks.
      if (event.detail === 0 && event.target !== heading) toggle();
    }, true);
    heading.addEventListener('keydown', event => {
      if (event.key === 'Enter' || event.key === ' ') {
        event.preventDefault();
        toggle();
      }
    });
    sync();
    page.append(panel);
    return panel;
  }

  // After modules populate, group their settings into a height-animated wrapper.
  // Keeping the heading outside the wrapper preserves whole-card click targets.
  function prepareModuleExpansion() {
    page.querySelectorAll('.section.collapsible').forEach(panel => {
      if (panel.querySelector(':scope > .silly-module-body')) return;
      const body = elem('div', 'silly-module-body');
      const children = [...panel.children].filter(child => !child.classList.contains('section-title'));
      for (const child of children) body.append(child);
      panel.append(body);
      body.style.height = panel.classList.contains('collapsed') ? '0px' : 'auto';
      body.addEventListener('transitionend', e => {
        if (e.target === body && e.propertyName === 'height' && !panel.classList.contains('collapsed')) {
          body.style.height = 'auto';
        }
      });
    });
  }

  function check(parent, label, key) {
    const row = elem('label', 'field');
    row.append(document.createTextNode(label));

    const input = elem('input');
    input.type = 'checkbox';
    input.checked = !!cfg[key];

    input.onchange = () => {
      cfg[key] = input.checked;
      if (parent.__bindPrimary === key) parent.classList.toggle('module-enabled', input.checked);
      save();
    };

    row.append(input);
    // Only the primary control of a module receives a header bind.
    // Secondary controls (arms, weapon, fog, dropdown settings, etc.)
    // never get individual bind buttons.
    if (bindable.has(key) && parent.classList?.contains('section') && !parent.__bindPrimary) {
      parent.__bindPrimary = key;
      parent.classList.toggle('module-enabled', !!cfg[key]);
      const heading = parent.querySelector('.section-title');
      if (heading) {
        const group = elem('span', 'bind-title-actions');
        group.append(bindButton(key, true));
        heading.append(group);
      }
    }
    parent.append(row);
    refreshBindButtons();
  }

  function aaSelect(parent, label, key, options) {
    const row = elem('label', 'field');
    row.append(elem('span', '', label));
    const input = elem('select');
    for (const [value, text] of options) {
      const option = elem('option', '', text);
      option.value = value;
      input.append(option);
    }
    input.value = cfg[key];
    input.onchange = () => { cfg[key] = input.value; save(); };
    row.append(input);
    parent.append(row);
  }

  function aaRange(parent, label, key, min, max, step, unit) {
    const row = elem('label', 'field');
    const text = elem('span');
    const input = elem('input');
    Object.assign(input, {type:'range', min:String(min), max:String(max), step:String(step), value:String(cfg[key])});
    input.style.width = '150px';
    const update = () => {
      cfg[key] = aaNumber(input.value, min, max, defaults[key]);
      text.textContent = label + ': ' + cfg[key] + unit;
    };
    update();
    input.oninput = () => { update(); save(); };
    row.append(text, input);
    parent.append(row);
  }

  function renderNav() {
    nav.replaceChildren();

    tabs.forEach(name => {
      const b = elem('button', 'nav' + (cfg.tab === name ? ' active' : ''));
      b.innerHTML = ICONS[name] + '<span></span>';
      b.lastChild.textContent = name;

      b.onclick = () => {
        cfg.tab = name;
        save();
        renderNav();
        renderPage();
      };

      nav.append(b);
    });
  }

  function renderPage() {
    page.replaceChildren();

    page.append(elem('h2', '', cfg.tab));

    if (cfg.tab === 'Rage') {
      const aa = section('Anti Aim', 'Separate multiplayer-facing angles from your local camera.');
      check(aa, 'Enable Anti Aim', 'antiAim');
      aaSelect(aa, 'Yaw base', 'aaBase', [['target','At targets'],['view','View direction']]);
      aaSelect(aa, 'Yaw mode', 'aaYawMode', [['backward','Backward'],['forward','Forward'],['spin','Spin']]);
      aaRange(aa, 'Yaw offset', 'aaYawOffset', -180, 180, 1, '°');
      aaSelect(aa, 'Pitch', 'aaPitch', [['down','Down'],['up','Up'],['level','Level'],['view','View pitch']]);
      aaRange(aa, 'Spin speed', 'aaSpinSpeed', -360, 360, 5, '°/s');
      aaSelect(aa, 'Jitter', 'aaJitter', [['off','Off'],['center','Center'],['offset','Offset'],['three','Three-way'],['random','Random']]);
      aaRange(aa, 'Jitter range', 'aaJitterRange', 0, 180, 1, '°');
      aaRange(aa, 'Angle interval', 'aaInterval', 40, 1000, 10, ' ms');
      aaSelect(aa, 'Simulated desync', 'aaDesync', [['off','Off'],['static','Static'],['alternate','Alternating'],['sway','Sway']]);
      aaRange(aa, 'Body offset', 'aaDesyncAmount', 0, 60, 1, '°');
      check(aa, 'Invert body offset', 'aaInvert');

      const network = section('Fake Lag / Freeze',
        'Hold your reported multiplayer position while local movement stays active.');
      check(network, 'Enable Fake Lag', 'fakeLag');
      const lagRow = elem('label', 'field');
      const lagLabel = elem('span', '', `Lag interval: ${cfg.fakeLagLimit} ms`);
      const lagSlider = elem('input');
      Object.assign(lagSlider, { type: 'range', min: '0', max: '400', step: '5', value: String(cfg.fakeLagLimit) });
      lagSlider.style.width = '170px';
      lagSlider.oninput = () => {
        cfg.fakeLagLimit = Number(lagSlider.value);
        lagLabel.textContent = `Lag interval: ${cfg.fakeLagLimit} ms`;
        save();
      };
      lagRow.append(lagLabel, lagSlider);
      network.append(lagRow);
      const modeRow = elem('label', 'field');
      modeRow.append(elem('span', '', 'Lag mode'));
      const lagMode = elem('select');
      for (const [value, label] of [['always', 'Always'], ['move', 'On move'], ['random', 'Random']]) {
        const option = elem('option', '', label);
        option.value = value;
        lagMode.append(option);
      }
      lagMode.value = cfg.fakeLagMode;
      lagMode.onchange = () => { cfg.fakeLagMode = lagMode.value; save(); };
      modeRow.append(lagMode);
      network.append(modeRow);
      check(network, 'Enable Fake Freeze', 'fakeFreeze');

      const rage = section(
        'Rage Bot',
        'Automatically target enemies using damageable collision hitboxes.'
      );
      check(rage, 'Enable Rage Bot', 'rageBot');
      check(rage, 'Hitbox resolver', 'rageResolver');
      // Multi-select target area: independent checkboxes inside a dropdown.
      const area = elem('div', 'rage-area-picker');
      const areaButton = elem('button', 'action', 'Target Area ▾');
      areaButton.type = 'button';
      areaButton.setAttribute('aria-expanded', 'false');
      const areaOptions = elem('div', 'rage-area-options');
      areaOptions.hidden = true;
      for (const [key, label] of [
        ['rageAreaHead','Head'], ['rageAreaNeckChest','Neck/Chest'],
        ['rageAreaArms','Arms'], ['rageAreaTorso','Torso'], ['rageAreaLegs','Legs']
      ]) {
        const row = elem('label', 'field');
        row.append(document.createTextNode(label));
        const input = elem('input');
        input.type = 'checkbox';
        input.checked = cfg[key];
        input.onchange = () => { cfg[key] = input.checked; save(); };
        row.append(input);
        areaOptions.append(row);
      }
      areaButton.onclick = () => {
        areaOptions.hidden = !areaOptions.hidden;
        areaButton.setAttribute('aria-expanded', String(!areaOptions.hidden));
      };
      area.append(areaButton, areaOptions);
      rage.append(area);
      check(rage, 'Auto fire', 'rageAutoFire');

      const rageRow = elem('label', 'field');
      const rageLabel = elem('span', '', `Aim FOV: ${cfg.rageFov}°`);
      const rageSlider = elem('input');
      rageSlider.type = 'range';
      rageSlider.min = '1';
      rageSlider.max = '180';
      rageSlider.step = '1';
      rageSlider.value = String(cfg.rageFov);
      rageSlider.style.width = '170px';
      rageSlider.oninput = () => {
        cfg.rageFov = Number(rageSlider.value);
        rageLabel.textContent = `Aim FOV: ${cfg.rageFov}°`;
        save();
      };
      rageRow.append(rageLabel, rageSlider);
      rage.append(rageRow);

      const rapid = section(
        'Rapid Fire',
        'Remove the delay between shots while firing; semi-auto weapons keep firing while held.'
      );
      check(rapid, 'Enable Rapid Fire', 'rapidFire');

    } else if (cfg.tab === 'Legit') {
      const s = section(
        'Silent Aim',
        'Redirect locally fired bullets toward enemy head bones within the crosshair FOV without moving your camera.'
      );

      check(s, 'Enable Silent Aim', 'silentAim');
      check(s, 'Show FOV circle', 'silentCircle');

      const row = elem('label', 'field');
      const label = elem('span', '', `FOV radius: ${cfg.silentFov} px`);
      const slider = elem('input');

      slider.type = 'range';
      slider.min = '20';
      slider.max = '500';
      slider.step = '5';
      slider.value = String(cfg.silentFov);
      slider.style.width = '170px';

      slider.oninput = () => {
        cfg.silentFov = Number(slider.value);
        label.textContent = `FOV radius: ${cfg.silentFov} px`;
        save();
      };

      row.append(label, slider);
      s.append(row);

      const aim=section('Smooth Aim Assist',
        'Gradually turn toward the closest visible enemy inside a narrow aiming cone.');
      check(aim,'Enable Smooth Aim','legitAim');
      check(aim,'Only while firing','legitAimOnlyFire');
      aaRange(aim,'Aim cone','legitAimFov',1,30,1,'°');
      aaRange(aim,'Smoothing','legitAimSmooth',1,40,1,'');

      const trigger=section('Triggerbot',
        'Fire only when a visible opponent is directly beneath the crosshair.');
      check(trigger,'Enable Triggerbot','legitTrigger');
      aaRange(trigger,'Trigger cone','legitTriggerFov',0.1,3,0.1,'°');
      aaRange(trigger,'Reaction delay','legitTriggerDelay',0,400,10,' ms');

      const rcs=section('Recoil Control',
        'Compensate changes in the game weapon recoil while holding fire.');
      check(rcs,'Enable Recoil Control','legitRcs');
      aaRange(rcs,'Compensation','legitRcsStrength',0,100,5,'%');

    } else if (cfg.tab === 'Movement') {
      const movement = section(
        'Auto Bhop + Auto Strafe',
        'One movement system. Automatically jump on landing and steer in the air with an independent fixed horizontal speed.'
      );
      check(movement, 'Enable Auto Bhop', 'autoBhop');
      check(movement, 'Enable Auto Strafe', 'autoStrafe');

      const strafeModes = elem('div', 'modes');
      [['wasd', 'WASD'], ['legit', 'Legit'], ['rage', 'Rage']].forEach(([id, label]) => {
        const button = elem('button',
          'mode' + (cfg.strafeMode === id ? ' selected' : ''), label);
        button.onclick = () => {
          cfg.strafeMode = id;
          save();
          renderPage();
        };
        strafeModes.append(button);
      });
      movement.append(strafeModes);

      check(movement, 'Independent horizontal speed', 'movementFixedSpeed');
      const speedRow = elem('div', 'field');
      const speedLabel = elem('span', '', 'motionX (game units/s)');
      const speedControls = elem('div');
      speedControls.style.cssText = 'display:flex;align-items:center;gap:10px;';
      const speedSlider = elem('input');
      speedSlider.type = 'range';
      speedSlider.min = '0.1';
      speedSlider.max = '40';
      speedSlider.step = '0.1';
      speedSlider.style.width = '160px';
      speedSlider.setAttribute('aria-label', 'Fixed movement speed');
      const speedNumber = elem('input');
      speedNumber.type = 'number';
      speedNumber.min = '0.1';
      speedNumber.max = '40';
      speedNumber.step = '0.1';
      speedNumber.style.width = '85px';
      speedNumber.setAttribute('aria-label', 'Exact fixed movement speed');
      const refreshSpeed = () => {
        speedSlider.value = String(cfg.movementSpeed);
        speedNumber.value = Number(cfg.movementSpeed).toFixed(1);
      };
      const changeSpeed = value => {
        if (value === '' || !Number.isFinite(Number(value))) return;
        cfg.movementSpeed = Math.round(Math.max(0.1, Math.min(40, Number(value))) * 10) / 10;
        refreshSpeed();
        save();
      };
      speedSlider.oninput = () => changeSpeed(speedSlider.value);
      speedNumber.onchange = () => changeSpeed(speedNumber.value);
      speedControls.append(speedSlider, speedNumber);
      speedRow.append(speedLabel, speedControls);
      movement.append(speedRow);
      refreshSpeed();

      const speedHack = section(
        'Speed Hack',
        'Scale your ground and air velocity by the chosen percent.');
      check(speedHack, 'Enable Speed Hack', 'speedHack');
      aaRange(speedHack, 'Speed percent', 'speedHackPercent', 50, 1000, 1, '%');

      const surf = section(
        'Pixel Surf',
        'Surf on near-flat surfaces by lowering the ground slope limit.');
      check(surf, 'Enable Pixel Surf', 'pixelSurf');
      aaRange(surf, 'Min slope angle', 'pixelSurfMinAngle', 0, 90, 1, '°');

    } else if (cfg.tab === 'Visuals') {
      const chams = section('Viewmodel Chams', 'Only your local first-person arms and held weapon. Keeps existing client skin textures.');
      check(chams, 'Enable Viewmodel Chams', 'vmChams');
      check(chams, 'Apply to arms / gloves', 'vmArms');
      aaRange(chams, 'Arm opacity', 'vmArmOpacity', 0, 100, 1, '%');
      aaRange(chams, 'Arm brightness', 'vmArmBrightness', 0, 300, 1, '%');
      check(chams, 'Apply to held weapon', 'vmWeapon');
      aaRange(chams, 'Weapon opacity', 'vmWeaponOpacity', 0, 100, 1, '%');
      aaRange(chams, 'Tint strength', 'vmTintStrength', 0, 100, 1, '%');
      const tintRow = elem('label', 'field');
      tintRow.append(elem('span', '', 'Tint color'));
      const tintInput = elem('input');
      tintInput.type = 'color'; tintInput.value = cfg.vmTint;
      tintInput.oninput = () => { cfg.vmTint = tintInput.value; save(); };
      tintRow.append(tintInput); chams.append(tintRow);

      const world = section('World Settings', 'Client-side atmospheric effects. Does not affect other players.');
      check(world, 'Enable World Settings', 'worldEnabled');
      const modeRow = elem('label', 'field');
      const modeLabel = elem('span', '', 'Time of day');
      const mode = elem('select');
      for (const [value, label] of [['day','Day'], ['night','Night']]) {
        const option = elem('option', '', label);
        option.value = value;
        mode.append(option);
      }
      mode.value = cfg.worldMode;
      mode.onchange = () => { cfg.worldMode = mode.value; save(); };
      modeRow.append(modeLabel, mode);
      world.append(modeRow);
      check(world, 'Custom fog', 'worldFog');
      const fogModeRow = elem('label', 'field');
      fogModeRow.append(elem('span', '', 'Fog type'));
      const fogModeSelect = elem('select');
      for (const [value, label] of [['distance','Distance (linear)'],['exponential','Atmospheric (exponential)']]) {
        const option = elem('option', '', label); option.value = value; fogModeSelect.append(option);
      }
      fogModeSelect.value = cfg.worldFogMode;
      fogModeSelect.onchange = () => { cfg.worldFogMode = fogModeSelect.value; save(); renderPage(); };
      fogModeRow.append(fogModeSelect); world.append(fogModeRow);
      if (cfg.worldFogMode === 'distance') {
        aaRange(world, 'Fog starts', 'worldFogNear', 0, 250, 1, ' m');
        aaRange(world, 'Fog fully opaque', 'worldFogFar', 10, 500, 1, ' m');
      } else {
        aaRange(world, 'Fog density', 'worldFogDensity', 0, 100, 1, '%');
      }
      const fogRow = elem('label', 'field');
      fogRow.append(elem('span', '', 'Fog color'));
      const fogInput = elem('input');
      fogInput.type = 'color'; fogInput.value = cfg.worldFogColor;
      fogInput.oninput = () => { cfg.worldFogColor = fogInput.value; save(); };
      fogRow.append(fogInput); world.append(fogRow);
      // Weather belongs inside World Settings rather than a separate module card.
      world.append(elem('div', 'world-subheading', 'Weather · Rain'));
      world.append(elem('p', 'desc', 'Animated 3D rain that works alongside Day/Night and fog.'));
      check(world, 'Enable Rain', 'worldRain');
      aaRange(world, 'Rain intensity', 'worldRainIntensity', 0, 100, 1, '%');
      aaRange(world, 'Rain fall speed', 'worldRainSpeed', 10, 100, 1, '%');

      const s = section(
        'Bone ESP',
        'Draw full animated head, spine, arms, and legs from the game model.'
      );

      check(s, 'Enable Bone ESP', 'boneESP');

      const cols = elem('div', 'cols');
      check(cols, 'Show teammates', 'boneESPTeam');
      check(cols, 'Health bar (left)', 'espHealth');
      check(cols, 'Player name (below)', 'espName');
      check(cols, 'Held weapon icon + name', 'espWeapon');
      check(cols, 'Distance', 'espDistance');
      check(cols, 'Snaplines', 'espSnaplines');
      check(cols, 'Head dot', 'espHeadDot');
      check(cols, 'Damage numbers', 'espDamage');
      s.append(cols);

      const box = section(
        'Box ESP',
        'Draw a 2D box around every living enemy. Visible enemies use the visible color, occluded ones use the hidden color.'
      );
      check(box, 'Enable Box ESP', 'boxESP');
      const boxRow = elem('label', 'field');
      boxRow.append(elem('span', '', 'Visible color'));
      const boxVisInput = elem('input');
      boxVisInput.type = 'color'; boxVisInput.value = cfg.boxVisibleColor;
      boxVisInput.oninput = () => { cfg.boxVisibleColor = boxVisInput.value; save(); };
      boxRow.append(boxVisInput); box.append(boxRow);
      const boxRow2 = elem('label', 'field');
      boxRow2.append(elem('span', '', 'Hidden color'));
      const boxHidInput = elem('input');
      boxHidInput.type = 'color'; boxHidInput.value = cfg.boxHiddenColor;
      boxHidInput.oninput = () => { cfg.boxHiddenColor = boxHidInput.value; save(); };
      boxRow2.append(boxHidInput); box.append(boxRow);

      const arrows = section(
        'Arrow ESP',
        'Triangles around the crosshair show the direction of every living enemy, including behind you.'
      );
      check(arrows, 'Enable Arrow ESP', 'arrowESP');

      const third = section(
        'Third Person',
        'Follow your character from behind instead of using the first-person camera.'
      );
      check(third, 'Enable Third Person', 'thirdPerson');

      // Same .field / slider / number-input styling already used by SILLY.
      // The slider updates the chase camera immediately, no reload required.
      const distanceRow = elem('label', 'field');
      const initialDistance = Number(cfg.thirdDistance);
      cfg.thirdDistance = Number.isFinite(initialDistance)
        ? Math.max(0.02, Math.min(5, initialDistance))
        : 3.30;
      const distanceLabel = elem('span', '',
        `Camera distance: ${cfg.thirdDistance.toFixed(2)}`);
      const distanceSlider = elem('input');
      distanceSlider.type = 'range';
      distanceSlider.min = '0.02';
      distanceSlider.max = '5.00';
      distanceSlider.step = '0.01';
      distanceSlider.value = String(cfg.thirdDistance);
      distanceSlider.style.width = '170px';

      const exactRow = elem('label', 'field');
      exactRow.append(document.createTextNode('Precise distance'));
      const distanceNumber = elem('input');
      distanceNumber.type = 'number';
      distanceNumber.min = '0.02';
      distanceNumber.max = '5.00';
      distanceNumber.step = '0.01';
      distanceNumber.value = cfg.thirdDistance.toFixed(2);

      function setThirdDistance(value, fromSlider) {
        if (!Number.isFinite(value)) return;
        const rounded = Math.round(Math.max(0.02, Math.min(5, value)) * 100) / 100;
        cfg.thirdDistance = rounded;
        distanceLabel.textContent = `Camera distance: ${rounded.toFixed(2)}`;
        distanceSlider.value = String(rounded);
        if (fromSlider) distanceNumber.value = rounded.toFixed(2);
        save();
      }

      distanceSlider.oninput = () =>
        setThirdDistance(Number(distanceSlider.value), true);
      distanceNumber.oninput = () => {
        if (distanceNumber.value !== '') {
          setThirdDistance(Number(distanceNumber.value), false);
        }
      };
      distanceNumber.onblur = () => {
        distanceNumber.value = cfg.thirdDistance.toFixed(2);
      };
      distanceRow.append(distanceLabel, distanceSlider);
      exactRow.append(distanceNumber);
      third.append(distanceRow, exactRow);

    } else if (cfg.tab === 'Misc') {
      hitsoundControls();

      const spread = section(
        'No Spread',
        'Zeroes bullet spread so every shot flies exactly where you aim.');
      check(spread, 'Enable No Spread', 'noSpread');

      const hm = section(
        'Hitmarkers',
        'Draw a crosshair marker at the center of the screen when you hit an enemy.');
      check(hm, 'Enable Hitmarkers', 'hitmarkers');
      const hmRow = elem('label', 'field');
      hmRow.append(elem('span', '', 'Hitmarker color'));
      const hmInput = elem('input');
      hmInput.type = 'color'; hmInput.value = cfg.hitmarkerColor;
      hmInput.oninput = () => { cfg.hitmarkerColor = hmInput.value; save(); };
      hmRow.append(hmInput); hm.append(hmRow);
      const hmRow2 = elem('label', 'field');
      hmRow2.append(elem('span', '', 'Size'));
      const hmSize = elem('input');
      hmSize.type = 'range'; hmSize.min = '4'; hmSize.max = '30'; hmSize.step = '1';
      hmSize.style.width = '160px'; hmSize.value = String(cfg.hitmarkerSize);
      hmSize.oninput = () => { cfg.hitmarkerSize = Number(hmSize.value); save(); };
      hmRow2.append(hmSize); hm.append(hmRow2);
      const hmRow3 = elem('label', 'field');
      hmRow3.append(elem('span', '', 'Duration ms'));
      const hmDur = elem('input');
      hmDur.type = 'range'; hmDur.min = '50'; hmDur.max = '1000'; hmDur.step = '10';
      hmDur.style.width = '160px'; hmDur.value = String(cfg.hitmarkerDuration);
      hmDur.oninput = () => { cfg.hitmarkerDuration = Number(hmDur.value); save(); };
      hmRow3.append(hmDur); hm.append(hmRow3);
      const hmRow4 = elem('label', 'field');
      hmRow4.append(elem('span', '', 'Style'));
      const hmStyle = elem('select');
      for (const [value, label] of [['cross','Cross'], ['dot','Dot'], ['circle','Circle']]) {
        const option = elem('option', '', label);
        option.value = value;
        hmStyle.append(option);
      }
      hmStyle.value = cfg.hitmarkerStyle;
      hmStyle.onchange = () => { cfg.hitmarkerStyle = hmStyle.value; save(); };
      hmRow4.append(hmStyle); hm.append(hmRow4);

      const noAds = section(
        'No Ads',
        'Completely removes ad elements from the page.');
      check(noAds, 'Enable No Ads', 'noAds');

      const secret = section(
        'Secret Inspect',
        'Forces weapons to use the secret/hidden inspect animation.');
      check(secret, 'Enable Secret Inspect', 'secretInspect');

    } else if (cfg.tab === 'Skins') {
      const skinLabel = value => {
        if (value === 'native') return 'Native';
        if (value === 'default') return 'Default';
        return value.replace(/^knife_/,'').replace(/_/g,' ').replace(/\b\w/g,c=>c.toUpperCase());
      };
      const skins = section(
        'Skin Changer · ' + skinLabel(cfg.skinKnifeModel),
        'WARNING! this is not valve restore! Swaps knife and glove models and applies paint finishes via the game\'s own loadout hooks.');
      const skinsTitle = skins.querySelector('.section-title');
      check(skins, 'Enable Skin Changer', 'skinChanger');

      const modelRow = elem('label', 'field');
      modelRow.append(elem('span', '', 'Knife model'));
      const knifeSelect = elem('select');
      const d1 = elem('option', null, 'Native'); d1.value = 'native'; knifeSelect.append(d1);
      const d2 = elem('option', null, 'Default'); d2.value = 'default'; knifeSelect.append(d2);
      SKIN_KNIFE_MODELS.forEach(m => {
        const o = elem('option', null, m.replace(/^knife_/,'').replace(/_/g,' ').replace(/\b\w/g,c=>c.toUpperCase()));
        o.value = m; knifeSelect.append(o);
      });
      knifeSelect.value = cfg.skinKnifeModel;
      knifeSelect.onchange = () => { cfg.skinKnifeModel = knifeSelect.value; save(); if (skinsTitle) skinsTitle.textContent = 'Skin Changer · ' + skinLabel(cfg.skinKnifeModel); };
      modelRow.append(knifeSelect);
      skins.append(modelRow);

      const gloveRow = elem('label', 'field');
      gloveRow.append(elem('span', '', 'Glove model'));
      const gloveSelect = elem('select');
      const g1 = elem('option', null, 'Native'); g1.value = 'native'; gloveSelect.append(g1);
      const g2 = elem('option', null, 'Default (bare hands)'); g2.value = 'default'; gloveSelect.append(g2);
      SKIN_GLOVE_MODELS.forEach(m => {
        const o = elem('option', null, m.replace(/_/g,' ').replace(/\b\w/g,c=>c.toUpperCase()));
        o.value = m; gloveSelect.append(o);
      });
      gloveSelect.value = cfg.skinGloveModel;
      gloveSelect.onchange = () => { cfg.skinGloveModel = gloveSelect.value; save(); };
      gloveRow.append(gloveSelect);
      skins.append(gloveRow);

      const modeRow = elem('label', 'field');
      modeRow.append(elem('span', '', 'Paint mode'));
      const modeSelect = elem('select');
      ['native','default'].forEach(m => {
        const o = elem('option', null, m.charAt(0).toUpperCase() + m.slice(1));
        o.value = m; modeSelect.append(o);
      });
      modeSelect.value = cfg.skinCurrentMode;
      modeSelect.onchange = () => { cfg.skinCurrentMode = modeSelect.value; save(); };
      modeRow.append(modeSelect);
      skins.append(modeRow);

      const randRow = elem('label', 'field');
      randRow.append(document.createTextNode('Random knife after kill'));
      const randKnife = elem('input'); randKnife.type = 'checkbox';
      randKnife.checked = cfg.skinRandomKnife;
      randKnife.onchange = () => { cfg.skinRandomKnife = randKnife.checked; save(); };
      randRow.append(randKnife);
      skins.append(randRow);

      const randGloveRow = elem('label', 'field');
      randGloveRow.append(document.createTextNode('Random gloves after kill'));
      const randGlove = elem('input'); randGlove.type = 'checkbox';
      randGlove.checked = cfg.skinRandomGloves;
      randGlove.onchange = () => { cfg.skinRandomGloves = randGlove.checked; save(); };
      randGloveRow.append(randGlove);
      skins.append(randGloveRow);

      const bareRow = elem('label', 'field');
      bareRow.append(document.createTextNode('Bare hands'));
      const bare = elem('input'); bare.type = 'checkbox';
      bare.checked = cfg.skinBareHands;
      bare.onchange = () => { cfg.skinBareHands = bare.checked; save(); };
      bareRow.append(bare);
      skins.append(bareRow);

    } else if (cfg.tab === 'Settings') {
      configControls();
      const s = section('Appearance', 'Configure the menu.');

      const compact = elem('label', 'field');
      compact.append(document.createTextNode('Compact window'));

      const cb = elem('input');
      cb.type = 'checkbox';
      cb.checked = cfg.compact;

      cb.onchange = () => {
        cfg.compact = cb.checked;
        box.classList.toggle('compact', cfg.compact);
        position();
        save();
      };

      compact.append(cb);
      s.append(compact);

      const colorRow = elem('div', 'field');
      colorRow.append(elem('span', '', 'Accent color'));

      const dots = elem('div', 'dots');
      const picker = elem('input');
      picker.type = 'color';
      picker.value = cfg.accent;

      const setAccent = color => {
        cfg.accent = color;
        box.style.setProperty('--accent', color);
        picker.value = color;
        dots.querySelectorAll('.dot').forEach(d =>
          d.classList.toggle('on', d.dataset.c === color));
        save();
      };

      ACCENTS.forEach(color => {
        const d = elem('button', 'dot' + (cfg.accent === color ? ' on' : ''));
        d.dataset.c = color;
        d.style.background = color;
        d.title = color;
        d.onclick = () => setAccent(color);
        dots.append(d);
      });

      picker.oninput = () => setAccent(picker.value);

      dots.append(picker);
      colorRow.append(dots);
      s.append(colorRow);

      const reset = elem('button', 'action', 'Reset window position');

      reset.onclick = () => {
        cfg.x = null;
        cfg.y = null;
        position();
        save();
      };

      s.append(reset);

    } else {
      const s = elem('section', 'section');
      const empty = elem('div', 'empty');
      empty.innerHTML = ICONS[cfg.tab] || '';
      empty.append(
        elem('b', '', 'No modules yet'),
        elem('span', '', 'New options will show up here.')
      );
      s.append(empty);
      page.append(s);
    }
    prepareModuleExpansion();
  }

  function position() {
    const width = Math.min(760, innerWidth - 20);
    const height = Math.min(cfg.compact ? 480 : 666, innerHeight - 20);

    cfg.x = Math.max(10, Math.min(
      cfg.x ?? (innerWidth - width) / 2,
      innerWidth - width - 10
    ));

    cfg.y = Math.max(10, Math.min(
      cfg.y ?? (innerHeight - height) / 2,
      innerHeight - height - 10
    ));

    box.style.left = cfg.x + 'px';
    box.style.top = cfg.y + 'px';
  }

  function openMenu(show) {
    if (!show && awaitingBind) { awaitingBind = null; refreshBindButtons(); }
    if (!box) return;

    uiOpen = show;
    box.classList.toggle('open', show);

    if (show) {
      lockEl = document.pointerLockElement;
      hadLock = !!lockEl;

      if (hadLock) {
        try { document.exitPointerLock(); } catch {}
      }

      document.body.style.cursor = 'default';
    } else {
      document.body.style.cursor = '';

      if (hadLock) {
        const target = lockEl?.isConnected
          ? lockEl
          : document.querySelector('#game canvas');

        if (target && !document.pointerLockElement) {
          try {
            Promise.resolve(target.requestPointerLock()).catch(() => {});
          } catch {}
        }
      }

      hadLock = false;
      lockEl = null;
    }
  }

  // SillyV3 integration: keep the full original V2 module renderer and
  // gameplay logic, but do not create a second menu or register a second
  // Right Shift / pointer-lock handler.
  window.__sillyV3Modules = {
    mount(container, tab) {
      if (!container || !tabs.includes(tab)) return;
      page = container;
      cfg.tab = tab;
      renderPage();
      // V3 supplies the header, its own appearance controls, and branding.
      const heading = page.querySelector(':scope > h2');
      if (heading) heading.remove();
      if (tab === 'Settings') {
        for (const section of page.querySelectorAll(':scope > .section')) {
          if (section.querySelector('strong')?.textContent === 'Appearance') section.remove();
        }
      }
    },
    setOpen(isOpen) {
      uiOpen = !!isOpen;
      if (!uiOpen) awaitingBind = null;
    },
    setAccent(color) {
      if (/^#[0-9a-f]{6}$/i.test(color)) { cfg.accent = color; save(); }
    },
    status() { return {available: true, engine: window.sillyV2EngineStatus?.(), tab: cfg.tab}; }
  };
  // The ESP overlay must still start, even though the old V2 GUI is gone.
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', initESP, {once:true});
  else initESP();
  startAdsObserver();
})();

// Silly V3 glass shell and no-pause interaction.
(() => {
  'use strict';
  const KEY = 'sillyv3.appearance';
  // Capture the engine early, or reuse the engine from an existing Silly V2 bridge.
  // Do not interfere when another userscript already owns the startup hook.
  let capturedGame = null;
  const isEngine = g => !!g && typeof g === 'object' &&
    g.input && g.renderer && g.input.game === g &&
    typeof g.input.wasPressedA === 'function';
  const engine = () => isEngine(capturedGame) ? capturedGame :
    isEngine(window.game) ? window.game : null;

  if (!isEngine(window.game) && !Object.getOwnPropertyDescriptor(Object.prototype, 'game')) {
    const values = new WeakMap();
    function capture(g, input) {
      if (isEngine(g) && g.input === input) {
        capturedGame = g;
        // Releasing the global prototype hook keeps unrelated objects unaffected.
        if (Object.getOwnPropertyDescriptor(Object.prototype, 'game')?.set === intercept)
          delete Object.prototype.game;
        return true;
      }
      return false;
    }
    function intercept(value) {
      const isInput = typeof this?.wasPressedA === 'function' &&
        typeof this?.downA === 'function';
      if (isInput && (value === null || value === undefined)) {
        values.set(this, value);
        Object.defineProperty(this, 'game', {
          configurable: true, enumerable: true,
          get() { return values.get(this); },
          set(next) {
            values.set(this, next);
            if (capture(next, this))
              Object.defineProperty(this, 'game', {
                configurable: true, enumerable: true, writable: true, value: next
              });
          }
        });
      } else {
        Object.defineProperty(this, 'game', {
          configurable: true, enumerable: true, writable: true, value
        });
        if (isInput) capture(value, this);
      }
    }
    Object.defineProperty(Object.prototype, 'game', {
      configurable: true,
      get() { return values.get(this); },
      set: intercept
    });
    setTimeout(() => {
      if (Object.getOwnPropertyDescriptor(Object.prototype, 'game')?.set === intercept)
        delete Object.prototype.game;
    }, 20000);
  }

  // The class persists until pointer-lock returns. Never expose an old pause
  // overlay as a side effect of closing SillyV3.
  const pauseVisibilityStyle = document.createElement('style');
  pauseVisibilityStyle.textContent = `
    html.sillyv3-suppress-pause #pause {
      display: none !important;
      visibility: hidden !important;
      pointer-events: none !important;
    }
  `;
  (document.head || document.documentElement).appendChild(pauseVisibilityStyle);
  const suppressPause = () => document.documentElement.classList.add('sillyv3-suppress-pause');
  const clearPause = () => document.documentElement.classList.remove('sillyv3-suppress-pause');
  document.addEventListener('pointerlockchange', () => {
    if (!uiOpen && document.pointerLockElement) clearPause();
  });

  const tabs = ['Legit', 'Rage', 'Visuals', 'Movement', 'Misc', 'Skins', 'Settings'];
  const cfg = {x:null,y:null,tab:'Visuals',theme:'light',accent:'#007aff',topography:true};
  try {
    const saved = JSON.parse(localStorage.getItem(KEY) || '{}');
    if (saved && typeof saved === 'object') {
      for (const k of ['x','y']) if (Number.isFinite(saved[k])) cfg[k] = saved[k];
      if (tabs.includes(saved.tab)) cfg.tab = saved.tab;
      if (typeof saved.topography === 'boolean') cfg.topography = saved.topography;
      if (['light','dark'].includes(saved.theme)) cfg.theme = saved.theme;
      if (typeof saved.accent === 'string' && /^#[a-f0-9]{6}$/i.test(saved.accent)) cfg.accent = saved.accent;
    }
  } catch {}
  const save = () => { try { localStorage.setItem(KEY, JSON.stringify(cfg)); } catch {} };
  let root, box, backdrop, nav, page, topoCanvas, topoRaf = 0, topoLast = 0, uiOpen = false;
  const svg = d => '<svg viewBox="0 0 24 24" aria-hidden="true">' + d + '</svg>';

  const ICONS = {
    Legit: svg('<circle cx="12" cy="12" r="9"/><circle cx="12" cy="12" r="4"/><path d="M12 1v4M12 19v4M1 12h4M19 12h4"/>'),
    Rage: svg('<path d="M13 3v7h6l-8 11v-7H5z"/>'),
    Visuals: svg('<circle cx="12" cy="12" r="2"/><path d="M22 12c-2.7 4.7-6 7-10 7s-7.3-2.3-10-7c2.7-4.7 6-7 10-7s7.3 2.3 10 7"/>'),
    Movement: svg('<path d="M4 17l5-5 4 3 7-8"/><path d="M15 7h5v5"/>'),
    Misc: svg('<path d="M6 4v4M6 12v8M12 4v10M12 18v2M18 4v1M18 9v11"/><circle cx="6" cy="10" r="2"/><circle cx="12" cy="16" r="2"/><circle cx="18" cy="7" r="2"/>'),
    Skins: '<img src="https://amnesis.nfy.fyi/icon.png" style="width:16px;height:16px;display:block">',
    Settings: svg('<circle cx="12" cy="12" r="3"/><path d="M12 2v3M12 19v3M2 12h3M19 12h3M4.9 4.9L7 7M17 17l2.1 2.1M19.1 4.9L17 7M7 17l-2.1 2.1"/>')
  };

  const ACCENTS = ['#007aff', '#34c759', '#af52de', '#ff3b30', '#ff9500'];

  const elem = (tag, className, text) => {
    const x = document.createElement(tag);
    if (className) x.className = className;
    if (text != null) x.textContent = text;
    return x;
  };

  function section(name, description) {
    const panel = elem('section', 'section');
    panel.append(elem('strong', '', name));
    if (description) panel.append(elem('p', 'desc', description));
    page.append(panel);
    return panel;
  }
  function renderNav() {
    // Keep the highlight node mounted between tab changes so CSS can animate its position.
    nav.querySelectorAll('button.nav').forEach(button => button.remove());

    tabs.forEach(name => {
      const b = elem('button', 'nav' + (cfg.tab === name ? ' active' : ''));
      b.innerHTML = ICONS[name] + '<span></span>';
      b.lastChild.textContent = name;

      b.onclick = () => {
        cfg.tab = name;
        save();
        renderNav();
        renderPage();
      };

      nav.append(b);
    });
    let glider = nav.querySelector('.silly-tab-glider');
    if (!glider) {
      glider = elem('span', 'silly-tab-glider');
      glider.setAttribute('aria-hidden', 'true');
      nav.prepend(glider);
    }
    const selected = nav.querySelector('button.nav.active');
    if (selected) {
      requestAnimationFrame(() => {
        if (!selected.isConnected || !glider.isConnected) return;
        glider.style.height = selected.offsetHeight + 'px';
        glider.style.transform = 'translateY(' + selected.offsetTop + 'px)';
      });
    }
  }

  // Animated canvas topography: seeded, gently morphing contour field.
  // Runs only while the menu is visible, and stops when disabled or hidden.
  const topoSeed = Array.from({length: 7}, () => Math.random() * Math.PI * 2);
  function topoField(x, y, t) {
    const a = x * 0.0135, b = y * 0.0135;
    return 0.56 * Math.sin(a * 1.25 + Math.sin(b * 0.52 + t * 0.31 + topoSeed[0]) * 1.7 + topoSeed[1])
      + 0.45 * Math.cos(b * 1.1 + Math.sin(a * 0.62 - t * 0.25 + topoSeed[2]) * 1.5)
      + 0.24 * Math.sin(a * 0.8 + b * 0.95 + t * 0.15 + topoSeed[3])
      + 0.15 * Math.cos(a * 1.7 - b * 0.4 - t * 0.21 + topoSeed[4]);
  }
  function paintTopo(timestamp) {
    topoRaf = 0;
    if (!cfg.topography || !uiOpen || document.hidden || !topoCanvas) return;
    // Throttle Canvas redraws to 20 fps; avoid extra load on the game render loop.
    if (timestamp - topoLast >= 50) {
      topoLast = timestamp;
      const w = Math.max(1, Math.round(box.clientWidth));
      const h = Math.max(1, Math.round(box.clientHeight));
      const dpr = Math.min(window.devicePixelRatio || 1, 1.5);
      const pw = Math.round(w * dpr), ph = Math.round(h * dpr);
      if (topoCanvas.width !== pw || topoCanvas.height !== ph) {
        topoCanvas.width = pw;
        topoCanvas.height = ph;
      }
      const ctx = topoCanvas.getContext('2d', {alpha:true});
      if (ctx) {
        ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
        ctx.clearRect(0, 0, w, h);
        const step = 18, nx = Math.ceil(w / step) + 1, ny = Math.ceil(h / step) + 1;
        const field = new Float32Array(nx * ny);
        const time = timestamp * 0.00018;
        for (let j = 0; j < ny; ++j)
          for (let i = 0; i < nx; ++i)
            field[j * nx + i] = topoField(i * step, j * step, time);
        ctx.strokeStyle = cfg.theme === 'dark' ? 'rgba(206,225,255,0.19)' : 'rgba(42,81,132,0.16)';
        ctx.lineWidth = 1;
        ctx.lineCap = 'round';
        const levels = [-0.8,-0.55,-0.3,-0.05,0.2,0.45,0.7,0.95];
        for (const level of levels) {
          ctx.beginPath();
          for (let j = 0; j < ny - 1; ++j) for (let i = 0; i < nx - 1; ++i) {
            const x = i * step, y = j * step;
            const v0 = field[j*nx+i], v1 = field[j*nx+i+1];
            const v2 = field[(j+1)*nx+i+1], v3 = field[(j+1)*nx+i];
            const intersections = [];
            const edge = (va, vb, ax, ay, bx, by) => {
              if ((va < level) === (vb < level)) return;
              const k = (level - va) / (vb - va);
              intersections.push([ax + (bx-ax)*k, ay + (by-ay)*k]);
            };
            edge(v0,v1,x,y,x+step,y);
            edge(v1,v2,x+step,y,x+step,y+step);
            edge(v2,v3,x+step,y+step,x,y+step);
            edge(v3,v0,x,y+step,x,y);
            for (let k=0;k+1<intersections.length;k+=2) {
              ctx.moveTo(intersections[k][0],intersections[k][1]);
              ctx.lineTo(intersections[k+1][0],intersections[k+1][1]);
            }
          }
          ctx.stroke();
        }
      }
    }
    topoRaf = requestAnimationFrame(paintTopo);
  }
  function syncTopo() {
    if (!topoCanvas) return;
    topoCanvas.hidden = !cfg.topography;
    cancelAnimationFrame(topoRaf);
    topoRaf = 0;
    if (cfg.topography && uiOpen && !document.hidden) {
      topoLast = -Infinity;
      topoRaf = requestAnimationFrame(paintTopo);
    }
  }
  document.addEventListener('visibilitychange', syncTopo);

  function applyTheme() {
    box.dataset.theme = cfg.theme;
  }

  function renderPage() {
    page.replaceChildren();
    const intro = elem('div', 'page-intro');
    const titles = {Legit:'Precision controls', Rage:'Advanced controls', Visuals:'Visual experience', Movement:'Movement controls', Misc:'Utilities', Settings:'Personalize Silly'};
    const introCopy = {Legit:'Fine tune your experience', Rage:'Advanced module settings', Visuals:'Make the game yours', Movement:'Movement module settings', Misc:'Additional tools and preferences', Settings:'Make the interface feel like yours'};
    const titleWrap = elem('div', 'page-title-group');
    titleWrap.append(elem('span', 'eyebrow', 'SILLY / ' + cfg.tab.toUpperCase()));
    titleWrap.append(elem('h2', '', titles[cfg.tab] || cfg.tab));
    titleWrap.append(elem('p', 'page-subtitle', introCopy[cfg.tab] || ''));
    intro.append(titleWrap);
    page.append(intro);
    const moduleArea = elem('div', 'v2-module-area');
    if (cfg.tab !== 'Settings') {
      page.append(moduleArea);
      window.__sillyV3Modules?.mount(moduleArea, cfg.tab);
      return;
    }
    if (cfg.tab === 'Settings') {
      const s = section('Appearance', 'Configure the menu.');

      const themeRow = elem('div', 'field');
      const themeLabel = elem('span', '', 'Appearance mode');
      themeLabel.id = 'theme-label';
      themeRow.append(themeLabel);
      const themeControl = elem('div', 'theme-control');
      themeControl.setAttribute('role', 'group');
      themeControl.setAttribute('aria-labelledby', 'theme-label');
      for (const mode of ['light', 'dark']) {
        const b = elem('button', 'theme-option', mode === 'light' ? 'Light' : 'Dark');
        b.type = 'button';
        b.dataset.mode = mode;
        b.setAttribute('aria-pressed', String(cfg.theme === mode));
        b.onclick = () => {
          cfg.theme = mode;
          applyTheme();
          themeControl.querySelectorAll('button').forEach(option => {
            option.setAttribute('aria-pressed', String(option.dataset.mode === mode));
          });
          save();
        };
        themeControl.append(b);
      }
      themeRow.append(themeControl);
      s.append(themeRow);

      const topoRow = elem('div', 'field');
      const topoLabel = elem('span', '', 'Animated topography');
      const topoSwitch = elem('input');
      topoSwitch.type = 'checkbox';
      topoSwitch.checked = cfg.topography;
      topoSwitch.setAttribute('aria-label', 'Animated topography background');
      topoSwitch.onchange = () => {
        cfg.topography = topoSwitch.checked;
        save();
        syncTopo();
      };
      topoRow.append(topoLabel, topoSwitch);
      s.append(topoRow);
      const topoNote = elem('p', 'desc', 'Subtle, randomly morphing contour lines layered over the glass. Stops drawing when the menu closes.');
      s.append(topoNote);

      const colorRow = elem('div', 'field');
      colorRow.append(elem('span', '', 'Accent color'));

      const dots = elem('div', 'dots');
      const picker = elem('input');
      picker.type = 'color';
      picker.value = cfg.accent;

      const setAccent = color => {
        cfg.accent = color;
        window.__sillyV3Modules?.setAccent(color);
        box.style.setProperty('--accent', color);
        picker.value = color;
        dots.querySelectorAll('.dot').forEach(d =>
          d.classList.toggle('on', d.dataset.c === color));
        save();
      };

      ACCENTS.forEach(color => {
        const d = elem('button', 'dot' + (cfg.accent === color ? ' on' : ''));
        d.dataset.c = color;
        d.style.background = color;
        d.title = color;
        d.onclick = () => setAccent(color);
        dots.append(d);
      });

      picker.oninput = () => setAccent(picker.value);

      dots.append(picker);
      colorRow.append(dots);
      s.append(colorRow);

      const moduleSettings = elem('div', 'v2-module-area');
      page.append(moduleSettings);
      window.__sillyV3Modules?.mount(moduleSettings, 'Settings');
    }
  }

  // Fixed-position GUI: centered, without saved drag coordinates.
  function position() {
    const width = Math.min(800, innerWidth - 20);
    const height = Math.min(610, innerHeight - 20);
    box.style.left = Math.max(10, (innerWidth - width) / 2) + 'px';
    box.style.top = Math.max(10, (innerHeight - height) / 2) + 'px';
  }

  function initialize() {
    if (!document.body || document.getElementById('sillyv3-host')) return;
    const host = elem('div');
    host.id = 'sillyv3-host';
    host.style.cssText = 'position:fixed;inset:0;pointer-events:none;z-index:2147483647';
    document.documentElement.append(host);
    root = host.attachShadow({mode:'open'});
    root.innerHTML = `
      <style>
        *,*::before,*::after{box-sizing:border-box}
        :host{font:13px -apple-system,BlinkMacSystemFont,"Segoe UI",Inter,Arial,sans-serif;color:#24262b;color-scheme:light}
        #window{position:fixed;width:760px;height:666px;max-width:calc(100vw - 20px);max-height:calc(100vh - 20px);background:linear-gradient(145deg,rgba(255,255,255,.73),rgba(247,249,253,.43));-webkit-backdrop-filter:blur(28px) saturate(145%);backdrop-filter:blur(28px) saturate(145%);border:1px solid rgba(255,255,255,.85);border-radius:24px;box-shadow:0 24px 75px rgba(13,22,40,.25),0 4px 18px rgba(13,22,40,.12),inset 0 1px 1px rgba(255,255,255,.8);pointer-events:none;display:flex;flex-direction:column;opacity:0;visibility:hidden;transform:translateY(10px) scale(.965);transform-origin:center center;transition:opacity 180ms ease,transform 220ms cubic-bezier(.2,.8,.2,1),visibility 0s linear 220ms;overflow:hidden;--accent:#007aff;--ink:#20232a;--muted:#515863;--line:rgba(35,45,60,.12)}
        #window.open{opacity:1;visibility:visible;transform:translateY(0) scale(1);pointer-events:auto;cursor:auto;transition:opacity 180ms ease,transform 220ms cubic-bezier(.2,.8,.2,1),visibility 0s}
        /* Full-screen background blur synchronized with the 220ms GUI pop. */
        #silly-backdrop{position:fixed;inset:0;z-index:0;pointer-events:none;opacity:0;visibility:hidden;background:rgba(7,12,22,0);-webkit-backdrop-filter:blur(0px);backdrop-filter:blur(0px);transition:opacity 220ms cubic-bezier(.2,.8,.2,1),background-color 220ms cubic-bezier(.2,.8,.2,1),-webkit-backdrop-filter 220ms cubic-bezier(.2,.8,.2,1),backdrop-filter 220ms cubic-bezier(.2,.8,.2,1),visibility 0s linear 220ms;will-change:opacity,backdrop-filter}
        #silly-backdrop.open{opacity:1;visibility:visible;background:rgba(7,12,22,.17);-webkit-backdrop-filter:blur(9px);backdrop-filter:blur(9px);transition:opacity 220ms cubic-bezier(.2,.8,.2,1),background-color 220ms cubic-bezier(.2,.8,.2,1),-webkit-backdrop-filter 220ms cubic-bezier(.2,.8,.2,1),backdrop-filter 220ms cubic-bezier(.2,.8,.2,1),visibility 0s}
        #window{z-index:1}
        @media(prefers-reduced-motion:reduce){#silly-backdrop,#silly-backdrop.open{transition:none!important}}

        #header{height:44px;flex:none;border-bottom:1px solid var(--line);background:rgba(255,255,255,.20);display:flex;align-items:center;justify-content:space-between;padding:0 18px;cursor:default;user-select:none}
        #header strong{display:flex;align-items:center;gap:9px;letter-spacing:-.35px;font-size:16px;font-weight:700;color:var(--ink)}
        #header strong i{width:11px;height:11px;border-radius:4px;background:var(--accent);display:block;box-shadow:inset 0 1px 1px #ffffff80,0 2px 5px #00000018}
        #header span{font:600 10px -apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif;letter-spacing:.6px;color:var(--muted)}
        #body{display:flex;flex:1;min-height:0}
        #sidebar{width:150px;flex:none;background:rgba(255,255,255,.19);border-right:1px solid var(--line);padding:12px 8px;overflow-y:auto}
        #content{flex:1;min-width:0;padding:20px 18px;overflow:auto}
        ::-webkit-scrollbar{width:7px;height:7px}
        ::-webkit-scrollbar-thumb{background:rgba(32,40,54,.22);border-radius:8px}
        ::-webkit-scrollbar-track{background:transparent}
        .nav{display:flex;align-items:center;gap:9px;width:100%;border:1px solid transparent;background:transparent;color:var(--muted);text-align:left;padding:9px 10px;margin-bottom:4px;border-radius:12px;font:500 13px -apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif;cursor:pointer;transition:background .16s,color .16s,box-shadow .16s}
        .nav svg{width:16px;height:16px;flex:none;fill:none;stroke:currentColor;stroke-width:1.8;stroke-linecap:round;stroke-linejoin:round}
        .nav:hover{color:var(--ink);background:rgba(255,255,255,.40)}
        .nav.active{background:rgba(255,255,255,.76);border-color:rgba(255,255,255,.8);color:var(--ink);box-shadow:0 2px 8px rgba(35,45,60,.09),inset 0 1px 0 #ffffffb0}
        .nav.active svg{color:var(--accent)}
        h2{font-size:23px;font-weight:700;letter-spacing:-.6px;color:var(--ink);margin:0 0 14px}
        .section{margin:0 0 12px;padding:14px;background:rgba(255,255,255,.48);border:1px solid rgba(255,255,255,.75);border-radius:16px;box-shadow:0 3px 12px rgba(35,45,60,.05),inset 0 1px 0 #ffffff70}
        .section strong{font-size:14px;font-weight:650;color:var(--ink)}
        .desc{color:var(--muted);font-size:12px;line-height:1.5;margin:3px 0 8px}
        .field{display:flex;align-items:center;justify-content:space-between;gap:12px;padding:10px 0;color:var(--ink);border-top:1px solid var(--line);font-size:13px}
        input[type=color]{width:24px;height:24px;padding:0;border:0;background:none;cursor:pointer;margin-left:4px}
        .dots{display:flex;gap:8px;align-items:center;flex-wrap:wrap;justify-content:flex-end}
        .dot{width:19px;height:19px;border-radius:50%;border:1px solid #00000012;padding:0;cursor:pointer;box-shadow:inset 0 1px 1px #ffffff70}
        .dot.on{outline:2px solid var(--accent);outline-offset:2px}
        .action{background:rgba(255,255,255,.70);color:var(--ink);border:1px solid rgba(255,255,255,.85);border-radius:10px;padding:9px 14px;margin-top:10px;cursor:pointer;font:600 12px -apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif;box-shadow:0 2px 5px #0000000c;transition:background .16s}
        .action:hover{background:rgba(255,255,255,.95)}
        .empty{display:flex;flex-direction:column;align-items:center;justify-content:center;gap:8px;padding:34px 10px;color:var(--muted);font-size:12px;text-align:center}
        .empty svg{width:32px;height:32px;fill:none;stroke:currentColor;stroke-width:1.5;stroke-linecap:round;stroke-linejoin:round;color:#626b79}
        .empty b{font-weight:600;color:var(--ink)}
        button:focus-visible,input:focus-visible{outline:2px solid var(--accent);outline-offset:3px}
        @supports not (backdrop-filter:blur(1px)){#window{background:rgba(245,247,251,.96)}}
        .theme-control{display:inline-flex;gap:3px;padding:3px;border:1px solid var(--line);border-radius:12px;background:rgba(75,85,105,.10)}
        .theme-option{min-width:64px;padding:7px 12px;border:1px solid transparent;border-radius:9px;background:transparent;color:var(--muted);font:600 12px -apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif;cursor:pointer;transition:background .16s,color .16s,box-shadow .16s}
        .theme-option:hover{color:var(--ink)}
        .theme-option[aria-pressed=true]{color:var(--ink);background:rgba(255,255,255,.82);border-color:rgba(255,255,255,.85);box-shadow:0 2px 5px #00000012}
        #window[data-theme=dark]{color-scheme:dark;--ink:#f5f5f7;--muted:#c3c7d0;--line:rgba(255,255,255,.13);background:linear-gradient(145deg,rgba(30,32,39,.80),rgba(15,17,23,.64));border-color:rgba(255,255,255,.22);box-shadow:0 24px 75px #0007,0 4px 18px #0004,inset 0 1px 1px #ffffff24}
        #window[data-theme=dark] #header{background:rgba(255,255,255,.055)}
        #window[data-theme=dark] #sidebar{background:rgba(255,255,255,.035)}
        #window[data-theme=dark] .nav:hover{background:rgba(255,255,255,.09)}
        #window[data-theme=dark] .nav.active{background:rgba(255,255,255,.15);border-color:rgba(255,255,255,.18);box-shadow:0 2px 8px #0002,inset 0 1px 0 #ffffff12}
        #window[data-theme=dark] .section{background:rgba(255,255,255,.075);border-color:rgba(255,255,255,.15);box-shadow:0 3px 12px #0002,inset 0 1px 0 #ffffff0e}
        #window[data-theme=dark] .dot{border-color:#ffffff28}
        #window[data-theme=dark] .action{background:rgba(255,255,255,.12);border-color:rgba(255,255,255,.18);box-shadow:0 2px 5px #0002}
        #window[data-theme=dark] .action:hover{background:rgba(255,255,255,.21)}
        #window[data-theme=dark] .empty svg{color:var(--muted)}
        #window[data-theme=dark] ::-webkit-scrollbar-thumb{background:rgba(255,255,255,.22)}
        #window[data-theme=dark] .theme-control{background:rgba(0,0,0,.19)}
        #window[data-theme=dark] .theme-option[aria-pressed=true]{background:rgba(255,255,255,.17);border-color:rgba(255,255,255,.16);box-shadow:0 2px 5px #0003}
        @supports not ((backdrop-filter:blur(1px)) or (-webkit-backdrop-filter:blur(1px))){#window[data-theme=dark]{background:rgba(25,27,34,.97)}}
        @media(max-width:520px){#sidebar{width:110px}#content{padding:10px}.nav{gap:5px;padding:8px 5px}.field{flex-wrap:wrap}}
        @media(prefers-reduced-motion:reduce){*,*::before,*::after{transition:none!important;animation:none!important}}

        /* Optional canvas contour overlay above the glass, below all controls. */
        #topography{position:absolute;inset:0;width:100%;height:100%;z-index:0;pointer-events:none;opacity:1;filter:blur(.12px)}
        #topography[hidden]{display:none!important}
        #header,#body{position:relative;z-index:1}
        #window .field>input[type=checkbox]{appearance:none;-webkit-appearance:none;width:35px;height:20px;border:1px solid var(--line);border-radius:999px;background:rgba(100,115,136,.28);position:relative;flex:none;cursor:pointer}
        #window .field>input[type=checkbox]:after{content:'';position:absolute;top:2px;left:2px;width:14px;height:14px;border-radius:50%;background:#fff;box-shadow:0 1px 3px #0002;transition:left .16s}
        #window .field>input[type=checkbox]:checked{background:var(--accent);border-color:var(--accent)}
        #window .field>input[type=checkbox]:checked:after{left:18px}
        /* SillyV3 3.1 — modern glass UI; style-only changes */
        #window{width:800px;height:610px;border-radius:20px;--ink:#1a2433;--muted:#667489;--line:rgba(49,69,100,.13);background:linear-gradient(136deg,rgba(255,255,255,.82),rgba(233,241,255,.54));box-shadow:0 32px 90px rgba(10,20,39,.27),0 8px 28px rgba(10,20,39,.13),inset 0 1px rgba(255,255,255,.8);transition:opacity 180ms ease,transform 220ms cubic-bezier(.2,.8,.2,1),visibility 0s linear 220ms,box-shadow .25s ease}
        #header{touch-action:none;height:66px;padding:0 22px;border-bottom:1px solid var(--line);background:rgba(255,255,255,.25)}
        #branding{display:flex;align-items:center;gap:12px;pointer-events:none}
        #brand-icon{width:38px;height:38px;display:grid;place-items:center;border-radius:12px;background:linear-gradient(140deg,var(--accent),#6585ff);color:white;box-shadow:0 5px 14px color-mix(in srgb,var(--accent) 30%,transparent),inset 0 1px 1px #ffffff77}
        #brand-icon svg{width:22px;height:22px}
        #brand-label{display:flex;flex-direction:column;gap:2px}
        #brand-label strong{font-size:17px;line-height:18px;font-weight:750;letter-spacing:-.6px;color:var(--ink)}
        #brand-label strong span{font-weight:500;color:var(--accent)}
        #brand-label small{font-size:9px;line-height:11px;letter-spacing:1.5px;color:var(--muted);font-weight:700}
        /* Embedded transparent Silly logo; scales with the ClickGUI header. */
        #branding{min-width:0}
        #brand-wordmark{display:block;width:128px;height:56px;object-fit:contain;object-position:left center;user-select:none;pointer-events:none}
        @media(max-width:520px){#brand-wordmark{width:112px;height:52px}}
        #header-actions{display:flex;align-items:center;gap:9px;padding:9px 12px;border:1px solid var(--line);border-radius:999px;background:rgba(255,255,255,.22);box-shadow:inset 0 1px #ffffff55}
        #header-actions .live-dot{height:6px;width:6px;border-radius:50%;background:#29bc80;box-shadow:0 0 0 3px #29bc801d}
        #header-actions .version-text{font-size:10px;letter-spacing:1px;font-weight:750;color:var(--muted);text-transform:uppercase}
        #sidebar{width:182px;padding:17px 11px;background:rgba(237,243,254,.30)}
        #sidebar:before{content:'WORKSPACE';display:block;padding:5px 13px 12px;color:var(--muted);font-size:9px;font-weight:750;letter-spacing:1.5px}
        .nav{padding:11px 13px;gap:12px;margin-bottom:5px;border-radius:11px;font-size:12.5px;font-weight:600;position:relative}
        .nav svg{width:18px;height:18px;stroke-width:1.65}
        .nav:hover{background:rgba(255,255,255,.37)}
        .nav.active{background:rgba(255,255,255,.72);border-color:rgba(255,255,255,.72);box-shadow:0 2px 12px rgba(34,63,109,.08),inset 0 1px #fff}
        .nav.active:before{content:'';position:absolute;left:0;top:25%;height:50%;width:3px;border-radius:3px;background:var(--accent)}
        #content{padding:28px 29px}
        .page-intro{display:flex;align-items:flex-start;justify-content:space-between;gap:15px;margin-bottom:25px}
        .eyebrow{display:block;font-size:10px;font-weight:750;letter-spacing:1.7px;color:var(--accent);margin-bottom:10px}
        h2{font-size:27px;letter-spacing:-1.05px;line-height:1.1;margin:0;color:var(--ink)}
        .page-subtitle{margin:9px 0 0;font-size:12px;color:var(--muted)}
        .section{border-radius:15px;padding:19px 20px;margin-bottom:14px;background:rgba(255,255,255,.48);box-shadow:0 8px 26px rgba(35,55,90,.045),inset 0 1px #ffffff90}
        .section strong{font-size:13px;font-weight:730;letter-spacing:-.1px}
        .desc{margin:6px 0 14px;color:var(--muted)}
        .field{padding:13px 0;font-weight:520}
        .theme-control{border-radius:11px;padding:4px}
        .theme-option{border-radius:8px;min-width:69px}
        .action{border-radius:11px;padding:10px 14px}
        .empty{min-height:254px;padding:39px 10px;gap:12px}
        .empty svg{width:40px;height:40px;color:var(--accent);padding:9px;border-radius:13px;background:color-mix(in srgb,var(--accent) 10%,transparent);stroke-width:1.7;box-sizing:content-box}
        .empty b{font-size:15px;letter-spacing:-.2px}
        .empty span{color:var(--muted);max-width:260px;line-height:1.6}
        #window[data-theme=dark]{--ink:#f4f6ff;--muted:#9ca8bd;--line:rgba(219,228,255,.12);background:linear-gradient(140deg,rgba(28,36,54,.88),rgba(13,19,34,.74));border-color:rgba(208,227,255,.18)}
        #window[data-theme=dark] #sidebar{background:rgba(3,9,22,.22)}
        #window[data-theme=dark] #header{background:rgba(255,255,255,.025)}
        #window[data-theme=dark] #header-actions{background:rgba(255,255,255,.04)}
        #window[data-theme=dark] .nav.active{background:rgba(255,255,255,.09);border-color:rgba(255,255,255,.13)}
        #window[data-theme=dark] .section{background:rgba(255,255,255,.055)}
        @media(max-width:600px){#window{width:calc(100vw - 20px);height:min(610px,calc(100vh - 20px))}#sidebar{width:128px;padding:13px 6px}.nav{gap:7px;padding:10px 7px;font-size:11px}#sidebar:before{padding-left:8px}#content{padding:18px 14px}#header{padding:0 13px}#header-actions{padding:8px 10px}}

        /* Native V2 module controls adapted to V3 glass. V2 owns all handlers. */
        .v2-module-area{display:block;min-width:0}
        .v2-module-area .section{margin-bottom:14px}
        .v2-module-area .section.collapsible{cursor:pointer;position:relative;touch-action:manipulation;user-select:none}
        .v2-module-area .section.collapsible.collapsed{cursor:pointer}
        .v2-module-area .section.collapsible .section-title{display:flex;align-items:center;justify-content:space-between;gap:12px;cursor:pointer;outline:0;min-height:22px}
        .v2-module-area .section.collapsible .section-title:after{content:'⌄';font-size:18px;color:var(--muted);margin-left:8px;transition:transform .17s}
        .v2-module-area .section.collapsible.collapsed .section-title:after{transform:rotate(-90deg)}
        .v2-module-area .section.collapsible.collapsed>:not(.section-title){display:none!important}
        .v2-module-area .section.collapsible .section-title:focus-visible{outline:2px solid var(--accent);outline-offset:4px;border-radius:4px}
        .v2-module-area .bind-title-actions{display:flex;align-items:center;margin-left:auto}
        .v2-module-area .silly-bind{font:650 10px -apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif;border:1px solid var(--line);padding:5px 9px;border-radius:8px;color:var(--muted);background:rgba(127,145,170,.12);min-width:45px;cursor:pointer}
        .v2-module-area .silly-bind.listening{outline:2px solid var(--accent)}
        .v2-module-area .field{min-height:42px}
        .v2-module-area .field>span:first-child{min-width:0;overflow-wrap:anywhere}
        .v2-module-area input[type=checkbox]{appearance:none;-webkit-appearance:none;width:35px;height:20px;border:1px solid var(--line);border-radius:999px;background:rgba(100,115,136,.28);position:relative;flex:none;cursor:pointer;margin:0;transition:background .16s}
        .v2-module-area input[type=checkbox]:after{content:'';position:absolute;top:2px;left:2px;width:14px;height:14px;border-radius:50%;background:white;box-shadow:0 1px 3px #0002;transition:left .16s}
        .v2-module-area input[type=checkbox]:checked{background:var(--accent);border-color:var(--accent)}
        .v2-module-area input[type=checkbox]:checked:after{left:18px}
        .v2-module-area input[type=range]{accent-color:var(--accent);width:min(170px,45%);cursor:pointer}
        .v2-module-area select,.v2-module-area input[type=number],.v2-module-area input[type=search]{font:12px -apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif;color:var(--ink);background:rgba(145,160,190,.13);border:1px solid var(--line);border-radius:9px;padding:8px 10px;min-width:0;max-width:55%;outline:none}
        .v2-module-area select{min-width:120px;cursor:pointer}
        .v2-module-area select option{background:#e8edf5;color:#172030}
        #window[data-theme=dark] .v2-module-area select option{background:#20283a;color:#eef1fb}
        .v2-module-area input[type=number]{width:95px}
        .v2-module-area .cols{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1fr);gap:0 16px}
        .v2-module-area .world-subheading{color:var(--ink);font-size:12px;font-weight:750;letter-spacing:.2px;border-top:1px solid var(--line);padding-top:12px;margin-top:12px}
        .v2-module-area .note{color:var(--muted);font-size:11px;line-height:1.5}
        .v2-module-area .rage-area-options[hidden]{display:none!important}
        .v2-module-area .rage-area-options{padding:6px 12px;border:1px solid var(--line);border-radius:11px;margin:9px 0}
        .v2-module-area .rage-area-picker{margin-top:9px}
        .v2-module-area .action{margin:8px 8px 8px 0}
        .v2-module-area input[type=file][hidden]{display:none}
        .v2-module-area .silly-native-audio-picker{font:12px -apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif;color:var(--ink);background:rgba(145,160,190,.13);border:1px solid var(--line);border-radius:10px;padding:4px;cursor:pointer;pointer-events:auto}
        .v2-module-area .silly-native-audio-picker::file-selector-button{border:1px solid var(--line);border-radius:8px;padding:8px 11px;margin-right:8px;background:var(--accent);color:#fff;font:600 12px -apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif;cursor:pointer}
        @media(max-width:600px){.v2-module-area .cols{grid-template-columns:1fr}.v2-module-area .field{flex-wrap:wrap}.v2-module-area select{max-width:100%}}

        /* SillyV3 v3.4.5 — four restrained motion/details upgrades. */
        #sidebar{position:relative;isolation:isolate}
        .silly-tab-glider{position:absolute;z-index:0;left:11px;right:11px;top:0;border-radius:11px;
          background:rgba(255,255,255,.72);border:1px solid rgba(255,255,255,.64);
          box-shadow:0 3px 13px rgba(36,62,99,.10),inset 0 1px 0 rgba(255,255,255,.6);
          transition:transform 330ms cubic-bezier(.22,1,.36,1),height 310ms cubic-bezier(.22,1,.36,1);
          pointer-events:none;will-change:transform}
        #window[data-theme=dark] .silly-tab-glider{background:rgba(255,255,255,.10);border-color:rgba(255,255,255,.14);box-shadow:0 3px 13px #0002}
        #sidebar .nav{z-index:1;position:relative}
        #sidebar .nav.active{background:transparent!important;border-color:transparent!important;box-shadow:none!important}
        #sidebar .nav.active:before{z-index:1}
        @media(max-width:600px){.silly-tab-glider{left:6px;right:6px}}

        /* Animated edge light is only on enabled/hovered cards; clipped to border. */
        .v2-module-area .section.collapsible{isolation:isolate}
        /* Rotate the GRADIENT inside a fixed, masked rounded border — never the element. */
        @property --silly-edge-angle{syntax:'<angle>';inherits:false;initial-value:0deg}
        .v2-module-area .section.collapsible::before{content:'';position:absolute;inset:-1px;border-radius:inherit;padding:1.5px;
          --silly-edge-angle:0deg;
          background:conic-gradient(from var(--silly-edge-angle),transparent 0deg,transparent 160deg,
            color-mix(in srgb,var(--accent) 50%,white) 215deg,transparent 270deg,transparent 360deg);
          -webkit-mask:linear-gradient(#fff 0 0) content-box,linear-gradient(#fff 0 0);
          -webkit-mask-composite:xor;mask-composite:exclude;
          opacity:0;pointer-events:none;transition:opacity .25s ease;
          transform:none!important;}
        .v2-module-area .section.collapsible:hover::before,
        .v2-module-area .section.collapsible.module-enabled::before{opacity:.68;
          animation:silly-edge-gradient 8s linear infinite}
        @keyframes silly-edge-gradient{to{--silly-edge-angle:360deg}}

        /* True height animation, no display:none jump during collapse. */
        .v2-module-area .section.collapsible > .silly-module-body{display:block!important;overflow:hidden;
          height:0;transition:height 290ms cubic-bezier(.22,1,.36,1);min-height:0}
        .v2-module-area .section.collapsible.collapsed > .silly-module-body{display:block!important}
        .v2-module-area .section.collapsible .section-title:after{transition:transform 290ms cubic-bezier(.22,1,.36,1)}

        /* Small, controlled spring on the checkbox knob and accent tint. */
        #window .v2-module-area input[type=checkbox]{transition:background-color 220ms ease,border-color 220ms ease,box-shadow 220ms ease}
        #window .v2-module-area input[type=checkbox]:checked{box-shadow:0 0 0 3px color-mix(in srgb,var(--accent) 13%,transparent)}
        #window .v2-module-area input[type=checkbox]::after{transition:left 330ms cubic-bezier(.2,1.5,.4,1),transform 290ms cubic-bezier(.2,1.5,.4,1)}
        #window .v2-module-area input[type=checkbox]:active::after{transform:scale(.87)}
        @media(prefers-reduced-motion:reduce){
          .silly-tab-glider,.v2-module-area .silly-module-body,#window .v2-module-area input[type=checkbox],
          #window .v2-module-area input[type=checkbox]::after{transition:none!important}
          .v2-module-area .section.collapsible::before{animation:none!important}
        }
      </style>
      <div id="silly-backdrop" aria-hidden="true"></div>
      <div id="window">
        <canvas id="topography" aria-hidden="true"></canvas>
        <div id="header">
          <div id="branding">
            <img id="brand-wordmark" src="data:image/png;base64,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" alt="Silly" draggable="false" />
          </div>
          <div id="header-actions"><span class="live-dot"></span><span class="version-text">v3.4.5</span></div>
        </div>
        <div id="body">
          <aside id="sidebar"></aside>
          <main id="content"></main>
        </div>
      </div>
    `;

    box = root.getElementById('window');
    backdrop = root.getElementById('silly-backdrop');
    topoCanvas = root.getElementById('topography');
    nav = root.getElementById('sidebar');
    page = root.getElementById('content');

    box.style.setProperty('--accent', cfg.accent);
    applyTheme();

    renderNav();
    renderPage();
    window.__sillyV3Rerender = () => { renderNav(); renderPage(); };
    position();
    syncTopo();
  }
  // Capture the menu hotkey before the game's document-level input listeners.
  // Suppress both keydown and keyup so Right Shift won't leak into game actions.
  let consumedShiftRight = false;
  window.addEventListener('keydown', e => {
    if (e.code !== 'ShiftRight' || !box) return;
    if (e.repeat) {
      if (consumedShiftRight) { e.preventDefault(); e.stopImmediatePropagation(); }
      return;
    }
    if (e.target?.matches?.('input,textarea,select,[contenteditable="true"]')) return;
    consumedShiftRight = true;
    e.preventDefault();
    e.stopImmediatePropagation();
    uiOpen = !uiOpen;
    window.__sillyV3MenuOpen = uiOpen;
    window.__sillyV3Modules?.setOpen(uiOpen);
    box.classList.toggle('open', uiOpen);
    backdrop?.classList.toggle('open', uiOpen);
    syncTopo();
    document.documentElement.classList.toggle('sillyv3-menu-visible', uiOpen);
    const g = engine();
    suppressPause();
    if (uiOpen) {
      // Deliberate unlock: game's onLockChange will not call showPause().
      if (g?.input) g.input.intentionalUnlockT = performance.now();
      if (document.pointerLockElement) document.exitPointerLock();
      // If the overlay was already open, close its internal state as well.
      if (g?.hud?.pauseOpen) g.hud.hidePause?.();
    } else {
      // Never restore the old pause overlay on close.
      if (g?.hud?.pauseOpen) g.hud.hidePause?.();
      // Re-capture the game mouse with the same user key gesture.
      if (g?.state === 'playing') {
        if (typeof g.input?.requestLock === 'function') g.input.requestLock();
        else g.input?.canvas?.requestPointerLock?.();
      }
      // No fallback lock in the main menu or other non-playing states.
      // The suppress class is cleared after pointer lock succeeds.
    }
  }, true);
  window.addEventListener('keyup', e => {
    if (e.code !== 'ShiftRight' || !consumedShiftRight) return;
    consumedShiftRight = false;
    e.preventDefault();
    e.stopImmediatePropagation();
  }, true);
  window.addEventListener('resize', () => { if (box) position(); });
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', initialize, {once:true});
  else initialize();
})();
