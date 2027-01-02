import * as THREE from 'three';
import RAPIER from '@dimforge/rapier3d-compat';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { ShaderPass } from 'three/addons/postprocessing/ShaderPass.js';
import { FXAAShader } from 'three/addons/shaders/FXAAShader.js';
import { RGBELoader } from 'three/addons/loaders/RGBELoader.js';

async function init() {
  await RAPIER.init();

  // --- Scene & Renderer ---
  const canvas = document.getElementById('game');
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: false });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
  renderer.setSize(window.innerWidth, window.innerHeight);
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  const composer = new EffectComposer(renderer);
  composer.addPass(new RenderPass(new THREE.Scene(), new THREE.PerspectiveCamera()));
  const fxaaPass = new ShaderPass(FXAAShader);
  composer.addPass(fxaaPass);

  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0x87ceeb);
  scene.fog = new THREE.Fog(0x87ceeb, 45, 110);
  // Replace the temporary composer pass scene/camera with the live game scene below.

  const camera = new THREE.PerspectiveCamera(
    65,
    window.innerWidth / window.innerHeight,
    0.1,
    200
  );
  composer.passes[0].scene = scene;
  composer.passes[0].camera = camera;

  // Procedural sky dome: layered cloud-volume integration and animated star field.
  scene.background = new THREE.Color(0x02040d);
  scene.fog = new THREE.Fog(0x667b91,45,110);
  const skyUniforms = { uTime:{value:0}, uDay:{value:0.58} };
  const skyMaterial = new THREE.ShaderMaterial({
    uniforms:skyUniforms, side:THREE.BackSide, depthWrite:false, depthTest:false,
    vertexShader:`varying vec2 vUv; void main(){vUv=uv;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.0);}`,
    fragmentShader:`
      precision highp float; varying vec2 vUv; uniform float uTime; uniform float uDay;
      float hash(vec2 p){return fract(sin(dot(p,vec2(127.1,311.7)))*43758.5453);}
      float noise(vec2 p){vec2 i=floor(p),f=fract(p);f=f*f*(3.0-2.0*f);return mix(mix(hash(i),hash(i+vec2(1.,0.)),f.x),mix(hash(i+vec2(0.,1.)),hash(i+vec2(1.)),f.x),f.y);}
      float fbm(vec2 p){float v=0.,a=.5;for(int i=0;i<5;i++){v+=a*noise(p);p=p*2.03+17.1;a*=.5;}return v;}
      void main(){
        float horizon=pow(1.0-abs(vUv.y-.5)*2.0,1.6);
        vec3 night=mix(vec3(.003,.006,.025),vec3(.015,.04,.09),horizon*.65);
        vec3 day=mix(vec3(.12,.39,.73),vec3(.75,.84,.92),horizon);
        vec3 col=mix(night,day,uDay);
        // Approximate volumetric cloud scattering by integrating 14 noisy depth slices.
        float opacity=0.,light=0.;float mask=smoothstep(.15,.7,horizon)*smoothstep(.06,.28,vUv.y);
        for(int i=0;i<14;i++){float z=float(i)/14.;vec2 p=vUv*vec2(5.,2.8)+vec2(uTime*.008+z*.13,z*.31);float n=fbm(p+vec2(fbm(p*1.8),0.));float d=smoothstep(.48+z*.035,.78,n)*mask;float tr=1.-opacity;opacity+=d*tr*.105;light+=d*tr*(.55+.45*z);}
        vec3 cloud=mix(vec3(.12,.17,.28),vec3(1.,.96,.88),uDay);
        col=mix(col,cloud,clamp(opacity*(.35+.8*uDay),0.,.82));
        col+=light*mix(vec3(.015,.025,.07),vec3(.18,.19,.20),uDay)*.22;
        vec2 grid=vUv*vec2(900.,450.),cell=floor(grid),local=fract(grid)-.5;float r=hash(cell);
        float star=1.-smoothstep(.012,.045,length(local-(vec2(hash(cell+vec2(4.1)),hash(cell+vec2(8.7)))-.5)*.72));
        float twinkle=.45+.55*sin(uTime*(1.4+r*4.)+r*40.);
        col+=mix(vec3(.55,.7,1.),vec3(1.,.91,.75),r)*star*twinkle*(1.-smoothstep(.12,.52,uDay))*(.35+r*1.8);
        gl_FragColor=vec4(col,1.);\n        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`
  });
  const skyDome=new THREE.Mesh(new THREE.SphereGeometry(180,48,32),skyMaterial);
  skyDome.frustumCulled=false;skyDome.renderOrder=-1000;scene.add(skyDome);
  // ESA/Hubble high-definition Andromeda panorama; visible after dusk.
  const andromedaTexture=new THREE.TextureLoader().load('https://cdn.esahubble.org/archives/images/publicationjpg/heic2501a.jpg',
    t=>{t.colorSpace=THREE.SRGBColorSpace;t.anisotropy=renderer.capabilities.getMaxAnisotropy();},
    undefined,e=>console.warn('Andromeda image failed to load',e));
  const galaxyMaterial=new THREE.ShaderMaterial({
    uniforms:{uMap:{value:andromedaTexture},uNight:{value:0}},
    transparent:true,depthWrite:false,side:THREE.DoubleSide,
    vertexShader:`varying vec2 vUv;void main(){vUv=uv;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}`,
    fragmentShader:`uniform sampler2D uMap;uniform float uNight;varying vec2 vUv;void main(){vec4 t=texture2D(uMap,vUv);float l=max(max(t.r,t.g),t.b);float a=smoothstep(.008,.075,l)*uNight*.92;gl_FragColor=vec4(t.rgb*1.18,a);\n      #include <tonemapping_fragment>
      #include <colorspace_fragment>}`
  });
  const galaxy=new THREE.Mesh(new THREE.PlaneGeometry(42,10),galaxyMaterial);galaxy.frustumCulled=false;scene.add(galaxy);
  let dayTime=14;
  function applyDayNight(hour){
    dayTime=THREE.MathUtils.clamp(Number(hour),0,24);
    const daylight=THREE.MathUtils.smoothstep(Math.cos((dayTime-12)/12*Math.PI),-.22,.32);
    skyUniforms.uDay.value=daylight;galaxyMaterial.uniforms.uNight.value=1-daylight;
    hemiLight.intensity=THREE.MathUtils.lerp(.12,.82,daylight);
    hemiLight.color.setRGB(THREE.MathUtils.lerp(.12,.78,daylight),THREE.MathUtils.lerp(.18,.86,daylight),THREE.MathUtils.lerp(.34,1,daylight));
    hemiLight.groundColor.set(daylight>.5?0x53634b:0x080d1b);
    sunLight.intensity=THREE.MathUtils.lerp(.08,2.25,daylight);
    sunLight.color.set(daylight>.5?0xfff3d6:0x9dbbff);
    scene.fog.color.set(daylight>.5?0x9bbbd0:0x10182a);
    scene.background.set(daylight>.5?0x87aeca:0x030611);
    sunLight.shadow.needsUpdate=true;
  }

  // --- Lighting (Sunlight + Soft Shadows) ---
  const hemiLight = new THREE.HemisphereLight(0xdbeafe, 0x4b5563, 0.7);
  scene.add(hemiLight);

  const sunLight = new THREE.DirectionalLight(0xfff7e6, 2.2);
  sunLight.position.set(16, 24, 14);
  sunLight.castShadow = true;
  // A tighter, player-following shadow frustum gives more useful texel density
  // and avoids spending most of the shadow map on distant empty space.
  sunLight.shadow.mapSize.set(1536, 1536);
  sunLight.shadow.camera.near = 0.5;
  sunLight.shadow.camera.far = 48;
  sunLight.shadow.camera.left = -15;
  sunLight.shadow.camera.right = 15;
  sunLight.shadow.camera.top = 15;
  sunLight.shadow.camera.bottom = -15;
  sunLight.shadow.camera.updateProjectionMatrix();
  // Keep the shadow attached to the capsule's contact point; excessive
  // normalBias makes small objects appear to float above their shadows.
  sunLight.shadow.normalBias = 0.02;
  sunLight.shadow.bias = -0.0001;
  sunLight.shadow.radius = 4;
  scene.add(sunLight);

  applyDayNight(dayTime);

  // --- Physics World ---
  const world = new RAPIER.World({ x: 0, y: -20, z: 0 });

  // --- Flat Plane ---
  const PLANE_SIZE = 40;
  const PLANE_THICKNESS = 0.5;

  const planeMesh = new THREE.Mesh(
    new THREE.BoxGeometry(PLANE_SIZE, PLANE_THICKNESS, PLANE_SIZE),
    new THREE.MeshStandardMaterial({ color: 0x6b8e6b, roughness: 0.9, metalness: 0.0 })
  );
  planeMesh.position.set(0, -PLANE_THICKNESS / 2, 0);
  planeMesh.receiveShadow = true;
  scene.add(planeMesh);

  const groundBody = world.createRigidBody(
    RAPIER.RigidBodyDesc.fixed().setTranslation(0, -PLANE_THICKNESS / 2, 0)
  );
  world.createCollider(
    RAPIER.ColliderDesc.cuboid(PLANE_SIZE / 2, PLANE_THICKNESS / 2, PLANE_SIZE / 2).setFriction(0.8),
    groundBody
  );

  // --- Placeholder Capsule ---
  const CAP_RADIUS = 0.4;
  const CAP_HALF_HEIGHT = 0.5; // Total height = 2*0.5 + 2*0.4 = 1.8
  const SPAWN = { x: 0, y: 3, z: 0 };

  const playerGroup = new THREE.Group();
  const capsuleMesh = new THREE.Mesh(
    new THREE.CapsuleGeometry(CAP_RADIUS, CAP_HALF_HEIGHT * 2, 8, 16),
    new THREE.MeshStandardMaterial({ color: 0x3b82f6, roughness: 0.45, metalness: 0.1 })
  );
  capsuleMesh.castShadow = true;
  capsuleMesh.receiveShadow = true;
  playerGroup.add(capsuleMesh);

  scene.add(playerGroup);

  // Keep camera reference attached conceptually via transform sync / modes
  const playerBody = world.createRigidBody(
    RAPIER.RigidBodyDesc.dynamic()
      .setTranslation(SPAWN.x, SPAWN.y, SPAWN.z)
      .lockRotations()
      .setLinearDamping(0.5)
  );
  const playerCollider = world.createCollider(
    RAPIER.ColliderDesc.capsule(CAP_HALF_HEIGHT, CAP_RADIUS).setFriction(0.0).setRestitution(0.0),
    playerBody
  );

  // --- Rapier Debug Wireframe ---
  const debugLines = new THREE.LineSegments(
    new THREE.BufferGeometry(),
    new THREE.LineBasicMaterial({ color: 0xffffff, vertexColors: true })
  );
  debugLines.frustumCulled = false;
  debugLines.visible = false;
  scene.add(debugLines);

  // --- UI References ---
  const fpsEl = document.getElementById('fps');
  const camSelect = document.getElementById('camera-mode');
  const debugToggle = document.getElementById('debug-toggle');
  const graphicsToggle = document.getElementById('graphics-toggle');
  const graphicsPanel = document.getElementById('graphics-panel');
  const qualitySelect = document.getElementById('graphics-quality');
  const shadowsToggle = document.getElementById('graphics-shadows');
  const antialiasToggle = document.getElementById('graphics-antialias');
  const dayNightSlider = document.getElementById('day-night-slider');
  const dayNightValue = document.getElementById('day-night-value');
  const debugPanel = document.getElementById('debug-panel');
  const dbgCam = document.getElementById('dbg-cam');
  const dbgPos = document.getElementById('dbg-pos');
  const dbgVel = document.getElementById('dbg-vel');
  const dbgSpd = document.getElementById('dbg-spd');
  const dbgGnd = document.getElementById('dbg-gnd');
  const dbgRsp = document.getElementById('dbg-rsp');
  const dbgWire = document.getElementById('dbg-wire');
  const dbgReset = document.getElementById('dbg-reset');

  // --- State ---
  let cameraMode = camSelect.value;
  let debugOpen = false;
  let graphicsOpen = false;
  let graphicsQuality = qualitySelect.value;
  let shadowsEnabled = shadowsToggle.checked;
  let antialiasEnabled = antialiasToggle.checked;
  dayNightSlider.value = String(dayTime);
  dayNightValue.textContent = '14:00';
  let respawnCount = 0;
  let playerYaw = 0;
  let orbitYaw = 0;
  let orbitPitch = 0.35;
  let chasePitch = 0.28;
  let fpPitch = 0;
  let isGrounded = false;
  let jumpQueued = false;

  const MAX_SPEED = 9;
  const JUMP_SPEED = 8.5;
  const RESPAWN_Y = -10;

  camSelect.addEventListener('change', () => {
    cameraMode = camSelect.value;
    if (cameraMode === 'third-person-orbit') {
      orbitYaw = playerYaw;
    }
  });

  function applyGraphicsSettings() {
    const presets = {
      low: { pixelRatio: 0.85, shadowSize: 768, shadowRadius: 2 },
      medium: { pixelRatio: 1.25, shadowSize: 1536, shadowRadius: 3 },
      high: { pixelRatio: 2, shadowSize: 2048, shadowRadius: 4 }
    };
    const preset = presets[graphicsQuality] || presets.medium;
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, preset.pixelRatio));
    renderer.setSize(window.innerWidth, window.innerHeight);
    renderer.shadowMap.enabled = shadowsEnabled;
    fxaaPass.enabled = antialiasEnabled;
    composer.setPixelRatio(Math.min(window.devicePixelRatio || 1, preset.pixelRatio));
    composer.setSize(window.innerWidth, window.innerHeight);
    fxaaPass.material.uniforms.resolution.value.set(1 / (window.innerWidth * renderer.getPixelRatio()), 1 / (window.innerHeight * renderer.getPixelRatio()));
    sunLight.castShadow = shadowsEnabled;
    sunLight.shadow.radius = preset.shadowRadius;
    if (sunLight.shadow.mapSize.x !== preset.shadowSize) {
      sunLight.shadow.map?.dispose();
      sunLight.shadow.map = null;
      sunLight.shadow.mapSize.set(preset.shadowSize, preset.shadowSize);
      sunLight.shadow.needsUpdate = true;
    }
  }

  graphicsToggle.addEventListener('click', () => {
    graphicsOpen = !graphicsOpen;
    graphicsPanel.hidden = !graphicsOpen;
  });
  qualitySelect.addEventListener('change', () => {
    graphicsQuality = qualitySelect.value;
    applyGraphicsSettings();
  });
  shadowsToggle.addEventListener('change', () => {
    shadowsEnabled = shadowsToggle.checked;
    applyGraphicsSettings();
  });
  antialiasToggle.addEventListener('change', () => {
    antialiasEnabled = antialiasToggle.checked;
    applyGraphicsSettings();
  });
  dayNightSlider.addEventListener('input',()=>{const hour=Number(dayNightSlider.value);dayNightValue.textContent=`${String(Math.floor(hour)%24).padStart(2,'0')}:${String(Math.round(hour%1*60)).padStart(2,'0')}`;applyDayNight(hour);});
  applyGraphicsSettings();

  debugToggle.addEventListener('click', () => {
    debugOpen = !debugOpen;
    debugPanel.hidden = !debugOpen;
    debugLines.visible = debugOpen && dbgWire.checked;
  });

  dbgWire.addEventListener('change', () => {
    debugLines.visible = debugOpen && dbgWire.checked;
  });

  function respawn() {
    playerBody.setTranslation(SPAWN, true);
    playerBody.setLinvel({ x: 0, y: 0, z: 0 }, true);
    respawnCount += 1;
    dbgRsp.textContent = String(respawnCount);
  }

  dbgReset.addEventListener('click', respawn);

  // --- Mobile Analog Joystick ---
  const joystickZone = document.getElementById('joystick-zone');
  const joystickKnob = document.getElementById('joystick-knob');
  const joyInput = { x: 0, y: 0, active: false, pointerId: null };
  const JOY_MAX_RADIUS = 46;

  function updateJoystick(clientX, clientY) {
    const rect = joystickZone.getBoundingClientRect();
    const cx = rect.left + rect.width / 2;
    const cy = rect.top + rect.height / 2;
    let dx = clientX - cx;
    let dy = clientY - cy;
    const dist = Math.hypot(dx, dy);
    if (dist > JOY_MAX_RADIUS) {
      dx = (dx / dist) * JOY_MAX_RADIUS;
      dy = (dy / dist) * JOY_MAX_RADIUS;
    }
    joystickKnob.style.transform = `translate(calc(-50% + ${dx}px), calc(-50% + ${dy}px))`;
    joyInput.x = dx / JOY_MAX_RADIUS;
    joyInput.y = dy / JOY_MAX_RADIUS;
  }

  function resetJoystick() {
    joyInput.active = false;
    joyInput.pointerId = null;
    joyInput.x = 0;
    joyInput.y = 0;
    joystickKnob.style.transform = 'translate(-50%, -50%)';
  }

  joystickZone.addEventListener('pointerdown', (e) => {
    e.preventDefault();
    joyInput.active = true;
    joyInput.pointerId = e.pointerId;
    joystickZone.setPointerCapture(e.pointerId);
    updateJoystick(e.clientX, e.clientY);
  });

  joystickZone.addEventListener('pointermove', (e) => {
    if (!joyInput.active || e.pointerId !== joyInput.pointerId) return;
    updateJoystick(e.clientX, e.clientY);
  });

  joystickZone.addEventListener('pointerup', (e) => {
    if (e.pointerId === joyInput.pointerId) resetJoystick();
  });
  joystickZone.addEventListener('pointercancel', (e) => {
    if (e.pointerId === joyInput.pointerId) resetJoystick();
  });

  // --- Jump Button ---
  const jumpBtn = document.getElementById('jump-btn');
  jumpBtn.addEventListener('pointerdown', (e) => {
    e.preventDefault();
    jumpBtn.classList.add('active');
    jumpQueued = true;
  });
  const releaseJump = () => jumpBtn.classList.remove('active');
  jumpBtn.addEventListener('pointerup', releaseJump);
  jumpBtn.addEventListener('pointercancel', releaseJump);
  jumpBtn.addEventListener('pointerleave', releaseJump);

  // --- Keyboard & Pointer Look Controls ---
  const keys = new Set();
  window.addEventListener('keydown', (e) => {
    keys.add(e.code);
    if (e.code === 'Space') jumpQueued = true;
  });
  window.addEventListener('keyup', (e) => keys.delete(e.code));

  let lookPointerId = null;
  let lastLookX = 0;
  let lastLookY = 0;

  canvas.addEventListener('pointerdown', (e) => {
    if (lookPointerId !== null) return;
    lookPointerId = e.pointerId;
    lastLookX = e.clientX;
    lastLookY = e.clientY;
  });

  canvas.addEventListener('pointermove', (e) => {
    if (e.pointerId !== lookPointerId) return;
    const dx = e.clientX - lastLookX;
    const dy = e.clientY - lastLookY;
    lastLookX = e.clientX;
    lastLookY = e.clientY;

    const sensitivity = 0.006;
    if (cameraMode === 'third-person-orbit') {
      orbitYaw -= dx * sensitivity;
      orbitPitch = THREE.MathUtils.clamp(orbitPitch + dy * sensitivity, 0.08, 1.35);
    } else if (cameraMode === 'first-person') {
      playerYaw -= dx * sensitivity;
      fpPitch = THREE.MathUtils.clamp(fpPitch - dy * sensitivity, -1.2, 1.2);
    } else {
      playerYaw -= dx * sensitivity;
      chasePitch = THREE.MathUtils.clamp(chasePitch + dy * sensitivity, 0.08, 1.25);
    }
  });

  const endLook = (e) => {
    if (e.pointerId === lookPointerId) lookPointerId = null;
  };
  canvas.addEventListener('pointerup', endLook);
  canvas.addEventListener('pointercancel', endLook);

  // --- Resize ---
  window.addEventListener('resize', () => {
    camera.aspect = window.innerWidth / window.innerHeight;
    camera.updateProjectionMatrix();
    renderer.setSize(window.innerWidth, window.innerHeight);
    composer.setSize(window.innerWidth, window.innerHeight);
    fxaaPass.material.uniforms.resolution.value.set(1 / (window.innerWidth * renderer.getPixelRatio()), 1 / (window.innerHeight * renderer.getPixelRatio()));
  });

  // --- Helpers ---
  const camTargetPos = new THREE.Vector3();
  const camLookAt = new THREE.Vector3();
  const chaseCamPos = new THREE.Vector3(0, 5, 10);
  const clock = new THREE.Clock();
  let frameCount = 0;
  let fpsTimer = 0;

  function checkGrounded(pos) {
    const rayOrigin = { x: pos.x, y: pos.y, z: pos.z };
    const rayDir = { x: 0, y: -1, z: 0 };
    const ray = new RAPIER.Ray(rayOrigin, rayDir);
    const maxToi = CAP_HALF_HEIGHT + CAP_RADIUS + 0.12;
    const hit = world.castRay(ray, maxToi, true, undefined, undefined, playerCollider);
    return hit !== null;
  }

  function updateCamera(pos, dt) {
    const headPos = camLookAt.set(pos.x, pos.y + 0.5, pos.z);

    if (cameraMode === 'first-person') {
      capsuleMesh.visible = false;
      const forwardX = -Math.sin(playerYaw) * Math.cos(fpPitch);
      const forwardY = Math.sin(fpPitch);
      const forwardZ = -Math.cos(playerYaw) * Math.cos(fpPitch);
      camera.position.set(pos.x, pos.y + 0.55, pos.z);
      camera.lookAt(
        camera.position.x + forwardX,
        camera.position.y + forwardY,
        camera.position.z + forwardZ
      );
      return;
    }

    capsuleMesh.visible = true;

    if (cameraMode === 'third-person-orbit') {
      const dist = 7.5;
      const hDist = Math.cos(orbitPitch) * dist;
      const vDist = Math.sin(orbitPitch) * dist;
      camTargetPos.set(
        pos.x + Math.sin(orbitYaw) * hDist,
        pos.y + 1.0 + vDist,
        pos.z + Math.cos(orbitYaw) * hDist
      );
      camera.position.lerp(camTargetPos, Math.min(1, dt * 12));
      camera.lookAt(headPos);
    } else if (cameraMode === 'third-person-chase') {
      const dist = 5.5;
      const horizontal = Math.cos(chasePitch) * dist;
      camTargetPos.set(
        pos.x + Math.sin(playerYaw) * horizontal,
        pos.y + 0.6 + Math.sin(chasePitch) * dist,
        pos.z + Math.cos(playerYaw) * horizontal
      );
      camera.position.lerp(camTargetPos, Math.min(1, dt * 10));
      camera.lookAt(pos.x, pos.y + 0.6, pos.z);
    } else {
      // 'chase': wider, smoother spring-lag trailing camera, with vertical look.
      const dist = 9.0;
      const horizontal = Math.cos(chasePitch) * dist;
      camTargetPos.set(
        pos.x + Math.sin(playerYaw) * horizontal,
        pos.y + 0.4 + Math.sin(chasePitch) * dist,
        pos.z + Math.cos(playerYaw) * horizontal
      );
      chaseCamPos.lerp(camTargetPos, Math.min(1, dt * 4.5));
      camera.position.copy(chaseCamPos);
      camera.lookAt(pos.x, pos.y + 0.4, pos.z);
    }
  }

  // --- Main Loop ---
  function animate() {
    requestAnimationFrame(animate);
    const dt = Math.min(clock.getDelta(), 0.05);

    // Collect movement input (analog joystick + keyboard)
    let inputX = joyInput.x;
    let inputY = joyInput.y;
    if (keys.has('KeyA') || keys.has('ArrowLeft')) inputX -= 1;
    if (keys.has('KeyD') || keys.has('ArrowRight')) inputX += 1;
    if (keys.has('KeyW') || keys.has('ArrowUp')) inputY -= 1;
    if (keys.has('KeyS') || keys.has('ArrowDown')) inputY += 1;

    const mag = Math.hypot(inputX, inputY);
    if (mag > 1) {
      inputX /= mag;
      inputY /= mag;
    }
    const analogScale = Math.min(mag, 1);

    // Movement relative to active camera yaw
    const refYaw = cameraMode === 'third-person-orbit' ? orbitYaw : playerYaw;
    const sinY = Math.sin(refYaw);
    const cosY = Math.cos(refYaw);
    const moveX = (inputX * cosY + inputY * sinY) * MAX_SPEED;
    const moveZ = (-inputX * sinY + inputY * cosY) * MAX_SPEED;

    const currentPos = playerBody.translation();
    const currentVel = playerBody.linvel();
    isGrounded = checkGrounded(currentPos);

    // Stop gravity from accumulating downward velocity while standing on the ground.
    // Keep positive Y velocity so jumps and upward motion remain unaffected.
    let velY = isGrounded ? Math.max(0, currentVel.y) : currentVel.y;
    if (jumpQueued) {
      if (isGrounded) {
        velY = JUMP_SPEED;
      }
      jumpQueued = false;
    }

    playerBody.setLinvel({ x: moveX, y: velY, z: moveZ }, true);

    // Turn capsule to face travel direction when moving in orbit mode
    if (analogScale > 0.08 && cameraMode === 'third-person-orbit') {
      playerYaw = Math.atan2(-moveX, -moveZ);
    }

    // Step physics
    world.timestep = dt;
    world.step();

    // Sync visuals
    const pos = playerBody.translation();
    const vel = playerBody.linvel();

    if (pos.y < RESPAWN_Y) {
      respawn();
    }

    const syncedPos = playerBody.translation();
    playerGroup.position.set(syncedPos.x, syncedPos.y, syncedPos.z);
    playerGroup.rotation.y = playerYaw;
    // Keep the directional-light shadow camera centred on the player. The
    // fixed-size orthographic volume reduces shimmering and preserves detail
    // around the playable area instead of covering the entire world.
    const shadowCam = sunLight.shadow.camera;
    shadowCam.position.set(syncedPos.x, 0, syncedPos.z);
    shadowCam.updateMatrixWorld();
    const sunAngle=dayTime/24*Math.PI*2;
    const sunHeight=Math.max(.12,Math.sin((dayTime-6)/12*Math.PI));
    sunLight.position.set(syncedPos.x+Math.cos(sunAngle)*24,5+sunHeight*28,syncedPos.z+Math.sin(sunAngle)*24);
    sunLight.target.position.set(syncedPos.x, 0, syncedPos.z);
    sunLight.target.updateMatrixWorld();

    updateCamera(syncedPos, dt);
    skyDome.position.copy(camera.position);
    galaxy.position.copy(camera.position).add(new THREE.Vector3(-.55,.22,-.80).normalize().multiplyScalar(125));
    galaxy.quaternion.copy(camera.quaternion);
    skyUniforms.uTime.value+=dt;

    // Update Rapier debug wireframe when enabled
    if (debugOpen && dbgWire.checked) {
      const { vertices, colors } = world.debugRender();
      debugLines.geometry.setAttribute('position', new THREE.BufferAttribute(vertices, 3));
      debugLines.geometry.setAttribute('color', new THREE.BufferAttribute(colors, 4));
    }

    // Update FPS & debug readout
    frameCount += 1;
    fpsTimer += dt;
    if (fpsTimer >= 0.4) {
      const fps = Math.round(frameCount / fpsTimer);
      fpsEl.textContent = `FPS: ${fps}`;
      frameCount = 0;
      fpsTimer = 0;
    }

    if (debugOpen) {
      const fmt = (n) => (Math.abs(n) < 0.005 ? 0 : n).toFixed(2);
      dbgCam.textContent = cameraMode;
      dbgPos.textContent = `${fmt(syncedPos.x)}, ${fmt(syncedPos.y)}, ${fmt(syncedPos.z)}`;
      dbgVel.textContent = `${fmt(vel.x)}, ${fmt(vel.y)}, ${fmt(vel.z)}`;
      dbgSpd.textContent = `${fmt(Math.hypot(vel.x, vel.z))} m/s`;
      dbgGnd.textContent = isGrounded ? 'true' : 'false';
    }

    composer.render();
  }

  animate();
}

init().catch((err) => {
  console.error('Failed to initialize game:', err);
  const panel = document.getElementById('startup-error');
  if (panel) {
    panel.hidden = false;
    panel.textContent = 'Game failed to start: ' + (err?.stack || err?.message || String(err));
  }
});
