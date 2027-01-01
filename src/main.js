import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import RAPIER from '@dimforge/rapier3d-compat';
import './style.css';

const canvas = document.querySelector('#scene');
const loading = document.querySelector('#loading-screen');
const loadingProgress = document.querySelector('#loading-progress');
const loadingStatus = document.querySelector('#loading-status');
const speedLabel = document.querySelector('#speed');
const speedBar = document.querySelector('#speed-bar');
const gearLabel = document.querySelector('#gear');
const toast = document.querySelector('#toast');
const minimap = document.querySelector('#minimap');
const mapContext = minimap.getContext('2d');
const keys = new Set();
const touch = new Set();
let lastFrameTime = performance.now();
const scratch = {
  forward: new THREE.Vector3(),
  right: new THREE.Vector3(),
  up: new THREE.Vector3(),
  cameraOffset: new THREE.Vector3(),
};

let renderer;
let scene;
let camera;
let world;
let vehicle;
let vehicleVisual;
let wheelAction;
let checkpoints = [];
let nextCheckpoint = 0;
let cameraMode = 0;
let previousSpeed = 0;
let animationFrame;

const MAP_SIZE = 260;
const MAP_SEGMENTS = 96;
const ROAD_START = 31;
const ROAD_END = -190;
const terrainMaterialColors = [
  new THREE.Color('#514431'),
  new THREE.Color('#776147'),
  new THREE.Color('#a08458'),
];

function setLoading(percent, status) {
  loadingProgress.style.width = `${percent}%`;
  loadingStatus.textContent = status;
}

function showError(error) {
  console.error(error);
  loading.classList.remove('is-hidden');
  loading.querySelector('.loading-logo').textContent = 'DUSTLINE COULD NOT START';
  loadingStatus.textContent = 'CHECK THE BROWSER CONSOLE FOR DETAILS';
  loadingProgress.style.background = '#ef7245';
  loadingProgress.style.width = '100%';
}

function terrainHeight(x, z) {
  const rolling =
    Math.sin(x * 0.043 + z * 0.018) * 1.5 +
    Math.cos(z * 0.052 - x * 0.024) * 1.15 +
    Math.sin((x + z) * 0.105) * 0.42;
  const ridge = Math.max(0, Math.sin(z * 0.018 + x * 0.027)) * 2.1;
  const distanceFromStart = Math.hypot(x, z - 20);
  const flatten = THREE.MathUtils.smoothstep(distanceFromStart, 9, 28);
  return (rolling + ridge) * flatten;
}

function roadCenter(z) {
  const progress = (ROAD_START - z) / (ROAD_START - ROAD_END);
  return Math.sin(progress * Math.PI * 3.1) * 17 + Math.sin(progress * Math.PI * 6.3) * 4;
}

function makeGroundTexture() {
  const size = 512;
  const textureCanvas = document.createElement('canvas');
  textureCanvas.width = size;
  textureCanvas.height = size;
  const context = textureCanvas.getContext('2d');
  context.fillStyle = '#907956';
  context.fillRect(0, 0, size, size);
  let seed = 731;
  const random = () => {
    seed = (seed * 16807) % 2147483647;
    return (seed - 1) / 2147483646;
  };
  for (let index = 0; index < 18000; index += 1) {
    const shade = random() > 0.54 ? 'rgba(42,34,23,.15)' : 'rgba(226,197,143,.15)';
    const radius = 0.35 + random() * 1.7;
    context.fillStyle = shade;
    context.beginPath();
    context.ellipse(random() * size, random() * size, radius * 2, radius, random() * Math.PI, 0, Math.PI * 2);
    context.fill();
  }
  const texture = new THREE.CanvasTexture(textureCanvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.wrapS = texture.wrapT = THREE.RepeatWrapping;
  texture.repeat.set(24, 24);
  return texture;
}

function makeTerrain() {
  const geometry = new THREE.PlaneGeometry(MAP_SIZE, MAP_SIZE, MAP_SEGMENTS, MAP_SEGMENTS);
  geometry.rotateX(-Math.PI / 2);
  const positions = geometry.attributes.position;
  const colors = [];
  const vertices = [];
  const indices = [];
  for (let index = 0; index < positions.count; index += 1) {
    const x = positions.getX(index);
    const z = positions.getZ(index);
    const y = terrainHeight(x, z);
    positions.setY(index, y);
    vertices.push(x, y, z);
    const variation = (Math.sin(x * 0.12) + Math.cos(z * 0.09) + Math.sin((x - z) * 0.07)) * 0.12;
    const heightColor = THREE.MathUtils.clamp((y + 2.5) / 7, 0, 1);
    const color = terrainMaterialColors[0].clone().lerp(terrainMaterialColors[1], heightColor);
    color.lerp(terrainMaterialColors[2], Math.max(0, variation));
    colors.push(color.r, color.g, color.b);
  }
  for (let row = 0; row < MAP_SEGMENTS; row += 1) {
    for (let column = 0; column < MAP_SEGMENTS; column += 1) {
      const a = row * (MAP_SEGMENTS + 1) + column;
      const b = a + 1;
      const c = a + MAP_SEGMENTS + 1;
      const d = c + 1;
      indices.push(a, c, b, b, c, d);
    }
  }
  geometry.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  geometry.computeVertexNormals();
  const terrain = new THREE.Mesh(
    geometry,
    new THREE.MeshStandardMaterial({
      map: makeGroundTexture(),
      vertexColors: true,
      roughness: 1,
    }),
  );
  terrain.receiveShadow = true;
  scene.add(terrain);
  const collider = RAPIER.ColliderDesc.trimesh(new Float32Array(vertices), new Uint32Array(indices));
  world.createCollider(collider);
}

function makeRoad() {
  const rows = 180;
  const positions = [];
  const uvs = [];
  const indices = [];
  for (let row = 0; row <= rows; row += 1) {
    const t = row / rows;
    const z = ROAD_START + (ROAD_END - ROAD_START) * t;
    const center = roadCenter(z);
    for (const side of [-1, 1]) {
      const x = center + side * (5.8 + Math.sin(t * 88) * 0.22);
      positions.push(x, terrainHeight(x, z) + 0.035, z);
      uvs.push(side * 0.5 + 0.5, t * 28);
    }
    if (row < rows) {
      const index = row * 2;
      indices.push(index, index + 1, index + 2, index + 1, index + 3, index + 2);
    }
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geometry.setIndex(indices);
  geometry.computeVertexNormals();
  const road = new THREE.Mesh(
    geometry,
    new THREE.MeshStandardMaterial({ color: '#9c7950', roughness: 1, side: THREE.DoubleSide }),
  );
  road.receiveShadow = true;
  scene.add(road);
}

function addRock(x, z, radius, seed) {
  const rockMaterial = new THREE.MeshStandardMaterial({ color: seed % 2 ? '#786b55' : '#89765c', roughness: 1 });
  const mesh = new THREE.Mesh(new THREE.DodecahedronGeometry(radius, 1), rockMaterial);
  mesh.position.set(x, terrainHeight(x, z) + radius * 0.67, z);
  mesh.scale.set(0.9 + (seed % 4) * 0.07, 0.72 + (seed % 3) * 0.11, 0.95 + (seed % 5) * 0.06);
  mesh.rotation.set(seed * 0.13, seed * 0.6, seed * 0.2);
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  scene.add(mesh);
  const collider = RAPIER.ColliderDesc.ball(radius * 0.84).setTranslation(
    mesh.position.x,
    mesh.position.y,
    mesh.position.z,
  );
  world.createCollider(collider);
}

function addTree(x, z, scale, seed) {
  const ground = terrainHeight(x, z);
  const trunkHeight = 2.2 * scale;
  const trunk = new THREE.Mesh(
    new THREE.CylinderGeometry(0.16 * scale, 0.25 * scale, trunkHeight, 6),
    new THREE.MeshStandardMaterial({ color: '#51402d', roughness: 1 }),
  );
  trunk.position.set(x, ground + trunkHeight / 2, z);
  trunk.castShadow = true;
  scene.add(trunk);
  const canopy = new THREE.Group();
  const material = new THREE.MeshStandardMaterial({ color: seed % 2 ? '#536041' : '#697049', roughness: 1 });
  for (let layer = 0; layer < 3; layer += 1) {
    const cone = new THREE.Mesh(new THREE.ConeGeometry((1.1 - layer * 0.22) * scale, 1.7 * scale, 7), material);
    cone.position.set(0, trunkHeight * 0.7 + layer * 0.72 * scale, 0);
    cone.rotation.y = seed * 0.6 + layer;
    cone.castShadow = true;
    canopy.add(cone);
  }
  canopy.position.set(x, ground, z);
  scene.add(canopy);
  world.createCollider(
    RAPIER.ColliderDesc.cuboid(0.2 * scale, trunkHeight / 2, 0.2 * scale).setTranslation(
      x,
      ground + trunkHeight / 2,
      z,
    ),
  );
}

function makeTerrainDetails() {
  const rockPositions = [
    [-24, -18, 2.2], [28, -33, 2.8], [-37, -47, 3.5], [36, -70, 2.5],
    [-30, -82, 3.1], [27, -105, 2.2], [43, -121, 3.6], [-41, -133, 2.6],
    [-23, -151, 3.2], [34, -163, 2.8], [-47, -178, 2.2], [13, -188, 1.9],
    [-51, -62, 1.7], [53, -96, 1.6], [-55, -108, 1.8], [52, -146, 2.2],
  ];
  rockPositions.forEach(([x, z, radius], index) => addRock(x, z, radius, index + 3));
  for (let index = 0; index < 49; index += 1) {
    const z = 10 - index * 4.15;
    const side = index % 2 ? 1 : -1;
    const offset = 16 + ((index * 17) % 20);
    addTree(roadCenter(z) + side * offset, z, 0.75 + (index % 4) * 0.18, index);
  }
}

function makeCheckpoints() {
  const checkpointZ = [-22, -62, -105, -148, -183];
  checkpoints = checkpointZ.map((z, index) => {
    const x = roadCenter(z);
    const ring = new THREE.Mesh(
      new THREE.TorusGeometry(3.05, 0.11, 10, 56),
      new THREE.MeshStandardMaterial({
        color: index === 0 ? '#ff9a5b' : '#d9d6c8',
        emissive: index === 0 ? '#a43c0c' : '#262720',
        emissiveIntensity: index === 0 ? 1.4 : 0.18,
        roughness: 0.5,
      }),
    );
    ring.position.set(x, terrainHeight(x, z) + 3.05, z);
    scene.add(ring);
    const beacon = new THREE.PointLight(index === 0 ? '#f27b42' : '#9ba68a', index === 0 ? 2 : 0.4, 10);
    beacon.position.set(x, terrainHeight(x, z) + 2.7, z);
    scene.add(beacon);
    return { x, z, ring, beacon };
  });
}

function setupScene() {
  scene = new THREE.Scene();
  scene.background = new THREE.Color('#c7b998');
  scene.fog = new THREE.FogExp2('#c5b697', 0.0027);
  camera = new THREE.PerspectiveCamera(56, innerWidth / innerHeight, 0.1, 500);
  camera.position.set(0, 6, 34);

  renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
  renderer.setPixelRatio(Math.min(devicePixelRatio, 1.8));
  renderer.setSize(innerWidth, innerHeight);
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.05;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFShadowMap;

  const hemisphere = new THREE.HemisphereLight('#dbe2d4', '#69513a', 2.1);
  scene.add(hemisphere);
  const sun = new THREE.DirectionalLight('#fff1d0', 3.2);
  sun.position.set(-38, 62, 30);
  sun.castShadow = true;
  sun.shadow.mapSize.set(2048, 2048);
  sun.shadow.camera.left = -48;
  sun.shadow.camera.right = 48;
  sun.shadow.camera.top = 52;
  sun.shadow.camera.bottom = -48;
  sun.shadow.camera.near = 1;
  sun.shadow.camera.far = 150;
  sun.shadow.bias = -0.0002;
  scene.add(sun);
  scene.add(sun.target);

  world = new RAPIER.World({ x: 0, y: -9.81, z: 0 });
  world.timestep = 1 / 60;
  world.integrationParameters.numSolverIterations = 8;
  makeTerrain();
  makeRoad();
  makeTerrainDetails();
  makeCheckpoints();
}

function setupVehicle(gltf) {
  const body = world.createRigidBody(
    RAPIER.RigidBodyDesc.dynamic()
      .setTranslation(roadCenter(ROAD_START) || 0, 1.35, ROAD_START)
      .setLinearDamping(0.3)
      .setAngularDamping(2.6)
      .setCcdEnabled(true),
  );
  const collider = RAPIER.ColliderDesc.cuboid(1.03, 0.48, 1.85)
    .setDensity(145)
    .setFriction(1.2)
    .setRestitution(0.02);
  world.createCollider(collider, body);
  vehicle = body;

  vehicleVisual = new THREE.Group();
  scene.add(vehicleVisual);

  const modelRoot = gltf.scene;
  modelRoot.updateMatrixWorld(true);
  const bounds = new THREE.Box3().setFromObject(modelRoot);
  const size = bounds.getSize(new THREE.Vector3());
  const center = bounds.getCenter(new THREE.Vector3());
  const longestAxis = Math.max(size.x, size.z);
  const scale = 3.8 / longestAxis;
  modelRoot.scale.setScalar(scale);
  modelRoot.position.set(-center.x * scale, -0.42 - bounds.min.y * scale, -center.z * scale);
  modelRoot.rotation.y = Math.PI;
  modelRoot.traverse((object) => {
    if (object.isMesh) {
      object.castShadow = true;
      object.receiveShadow = true;
      if (object.material) {
        object.material.envMapIntensity = 0.72;
      }
    }
  });
  vehicleVisual.add(modelRoot);

  if (gltf.animations.length) {
    const mixer = new THREE.AnimationMixer(modelRoot);
    wheelAction = mixer.clipAction(gltf.animations[0]);
    wheelAction.setLoop(THREE.LoopRepeat, Infinity);
    wheelAction.play();
    vehicleVisual.userData.mixer = mixer;
  }
}

function inputState() {
  const isDown = (key) => keys.has(key);
  const left = isDown('a') || isDown('arrowleft') || touch.has('left');
  const right = isDown('d') || isDown('arrowright') || touch.has('right');
  const forward = isDown('w') || isDown('arrowup') || touch.has('accelerate');
  const reverse = isDown('s') || isDown('arrowdown');
  return {
    steering: (right ? 1 : 0) - (left ? 1 : 0),
    throttle: (forward ? 1 : 0) - (reverse ? 1 : 0),
    braking: isDown(' ') || touch.has('brake'),
    boost: isDown('shift'),
  };
}

function stepVehicle(delta) {
  const input = inputState();
  const rotation = vehicle.rotation();
  const orientation = new THREE.Quaternion(rotation.x, rotation.y, rotation.z, rotation.w);
  scratch.forward.set(0, 0, -1).applyQuaternion(orientation);
  scratch.right.set(1, 0, 0).applyQuaternion(orientation);
  scratch.up.set(0, 1, 0).applyQuaternion(orientation);

  const velocity = vehicle.linvel();
  const velocityVector = new THREE.Vector3(velocity.x, velocity.y, velocity.z);
  const speed = velocityVector.dot(scratch.forward);
  const speedAbs = Math.abs(speed);
  const mass = vehicle.mass();
  const maxSpeed = input.boost ? 36 : 26;
  let engineForce = 0;
  if (input.throttle !== 0 && !input.braking) {
    const movingAgainstThrottle = speedAbs > 1 && Math.sign(speed) !== input.throttle;
    if (movingAgainstThrottle) {
      engineForce = -Math.sign(speed) * 9200;
    } else if (speedAbs < (input.throttle < 0 ? 8 : maxSpeed)) {
      engineForce = input.throttle * (input.boost ? 11200 : 7900) * (1 - speedAbs / maxSpeed * 0.46);
    }
  }
  const drag = speedAbs > 0.15 ? -Math.sign(speed) * (220 + speedAbs * 55) : 0;
  const longitudinalForce = engineForce + drag;
  vehicle.addForce(
    {
      x: scratch.forward.x * longitudinalForce,
      y: scratch.forward.y * longitudinalForce,
      z: scratch.forward.z * longitudinalForce,
    },
    true,
  );
  if (input.braking && speedAbs > 0.05) {
    const brakeForce = Math.min(19000, speedAbs * mass * 3.8);
    vehicle.addForce(
      {
        x: -scratch.forward.x * Math.sign(speed) * brakeForce,
        y: -scratch.forward.y * Math.sign(speed) * brakeForce,
        z: -scratch.forward.z * Math.sign(speed) * brakeForce,
      },
      true,
    );
  }
  const lateralSpeed = velocityVector.dot(scratch.right);
  const lateralCorrection = Math.max(-14000, Math.min(14000, -lateralSpeed * mass * 1.8));
  vehicle.addForce(
    {
      x: scratch.right.x * lateralCorrection,
      y: scratch.right.y * lateralCorrection,
      z: scratch.right.z * lateralCorrection,
    },
    true,
  );
  const steeringGrip = THREE.MathUtils.clamp(speedAbs / 3.5, 0, 1);
  const reverseDirection = speed < -0.8 ? -1 : 1;
  vehicle.addTorque(
    { x: 0, y: input.steering * steeringGrip * reverseDirection * (1700 + speedAbs * 90), z: 0 },
    true,
  );

  world.step();
  const position = vehicle.translation();
  const bodyRotation = vehicle.rotation();
  vehicleVisual.position.set(position.x, position.y, position.z);
  vehicleVisual.quaternion.set(bodyRotation.x, bodyRotation.y, bodyRotation.z, bodyRotation.w);
  const speedKmh = Math.round(speedAbs * 3.6);
  speedLabel.textContent = String(speedKmh).padStart(3, '0');
  speedBar.style.width = `${Math.min(100, speedKmh / 1.5)}%`;
  gearLabel.textContent = speedAbs < 0.4 ? 'N' : speed < 0 ? 'R' : String(speedKmh < 18 ? 1 : speedKmh < 43 ? 2 : speedKmh < 76 ? 3 : 4);
  if (wheelAction) {
    wheelAction.timeScale = THREE.MathUtils.clamp(speed / 3.8, -5, 5);
    vehicleVisual.userData.mixer.update(delta);
  }
  if (speedAbs - previousSpeed > 5 && speedKmh > 12) {
    toast.textContent = 'TERRAIN CHANGING AHEAD — KEEP YOUR LINE';
    toast.classList.remove('is-visible');
    void toast.offsetWidth;
    toast.classList.add('is-visible');
  }
  previousSpeed = speedAbs;
  updateCheckpoints(position);
  updateCamera(position, orientation, delta);
}

function updateCheckpoints(position) {
  const checkpoint = checkpoints[nextCheckpoint];
  if (!checkpoint) return;
  if (Math.hypot(position.x - checkpoint.x, position.z - checkpoint.z) < 7) {
    checkpoint.ring.material.color.set('#d9d6c8');
    checkpoint.ring.material.emissive.set('#262720');
    checkpoint.beacon.color.set('#9ba68a');
    nextCheckpoint = (nextCheckpoint + 1) % checkpoints.length;
    if (nextCheckpoint === 0) {
      checkpoints.forEach((gate) => {
        gate.ring.material.color.set('#d9d6c8');
        gate.ring.material.emissive.set('#262720');
      });
    }
    const next = checkpoints[nextCheckpoint];
    next.ring.material.color.set('#ff9a5b');
    next.ring.material.emissive.set('#a43c0c');
    next.beacon.color.set('#f27b42');
    showToast(nextCheckpoint === 0 ? 'LOOP COMPLETE — KEEP EXPLORING' : 'CHECKPOINT CLEARED — NEXT GATE AHEAD');
  }
}

function updateCamera(position, orientation, delta) {
  const forward = scratch.cameraOffset.set(0, 0, cameraMode === 1 ? -0.3 : 1).applyQuaternion(orientation);
  const offset = cameraMode === 1 ? new THREE.Vector3(0, 2.4, 0).applyQuaternion(orientation) : forward.multiplyScalar(9.2).add(new THREE.Vector3(0, 4.7, 0));
  const target = new THREE.Vector3(position.x, position.y, position.z).add(offset);
  camera.position.lerp(target, 1 - Math.exp(-delta * (cameraMode === 1 ? 8 : 3.2)));
  const look = cameraMode === 1
    ? new THREE.Vector3(position.x, position.y + 1.6, position.z).add(scratch.forward.set(0, 0, -1).applyQuaternion(orientation).multiplyScalar(32))
    : new THREE.Vector3(position.x, position.y + 1.1, position.z).add(scratch.forward.set(0, 0, -1).applyQuaternion(orientation).multiplyScalar(2.4));
  camera.lookAt(look);
}

function drawMinimap(position) {
  const width = minimap.width;
  const height = minimap.height;
  mapContext.clearRect(0, 0, width, height);
  mapContext.fillStyle = 'rgba(18, 21, 17, .74)';
  mapContext.fillRect(0, 0, width, height);
  mapContext.save();
  mapContext.beginPath();
  mapContext.rect(0, 0, width, height);
  mapContext.clip();
  const mapX = (x) => width / 2 + x * 1.35;
  const mapY = (z) => 22 + (ROAD_START - z) * 0.49;
  mapContext.strokeStyle = 'rgba(222, 199, 154, .15)';
  mapContext.lineWidth = 1;
  for (let index = 1; index < 5; index += 1) {
    mapContext.beginPath();
    mapContext.moveTo(index * width / 5, 0);
    mapContext.lineTo(index * width / 5, height);
    mapContext.stroke();
  }
  mapContext.beginPath();
  mapContext.strokeStyle = '#b99b72';
  mapContext.lineWidth = 4;
  mapContext.lineCap = 'round';
  for (let index = 0; index <= 140; index += 1) {
    const z = ROAD_START + (ROAD_END - ROAD_START) * (index / 140);
    const x = roadCenter(z);
    if (index === 0) mapContext.moveTo(mapX(x), mapY(z));
    else mapContext.lineTo(mapX(x), mapY(z));
  }
  mapContext.stroke();
  mapContext.fillStyle = '#ee7840';
  for (const checkpoint of checkpoints) {
    mapContext.beginPath();
    mapContext.arc(mapX(checkpoint.x), mapY(checkpoint.z), 2.2, 0, Math.PI * 2);
    mapContext.fill();
  }
  mapContext.save();
  mapContext.translate(mapX(position.x), mapY(position.z));
  const rotation = vehicle.rotation();
  const angle = new THREE.Euler().setFromQuaternion(new THREE.Quaternion(rotation.x, rotation.y, rotation.z, rotation.w)).y;
  mapContext.rotate(-angle);
  mapContext.fillStyle = '#f3f0df';
  mapContext.beginPath();
  mapContext.moveTo(0, -6);
  mapContext.lineTo(4, 4);
  mapContext.lineTo(0, 2);
  mapContext.lineTo(-4, 4);
  mapContext.closePath();
  mapContext.fill();
  mapContext.restore();
  mapContext.restore();
  const latitude = (34 + Math.abs(position.z) * 0.0008).toFixed(2);
  const longitude = (116 + Math.abs(position.x) * 0.001).toFixed(2);
  document.querySelector('#coordinates').textContent = `${latitude}° N   ${longitude}° W`;
}

function showToast(message) {
  toast.textContent = message;
  toast.classList.remove('is-visible');
  void toast.offsetWidth;
  toast.classList.add('is-visible');
}

function resetVehicle() {
  vehicle.setTranslation({ x: roadCenter(ROAD_START), y: 1.35, z: ROAD_START }, true);
  vehicle.setRotation({ x: 0, y: 0, z: 0, w: 1 }, true);
  vehicle.setLinvel({ x: 0, y: 0, z: 0 }, true);
  vehicle.setAngvel({ x: 0, y: 0, z: 0 }, true);
  showToast('VEHICLE RESET — TRAIL READY');
}

function render() {
  animationFrame = requestAnimationFrame(render);
  const now = performance.now();
  const delta = Math.min((now - lastFrameTime) / 1000, 1 / 30);
  lastFrameTime = now;
  stepVehicle(delta);
  const position = vehicle.translation();
  drawMinimap(position);
  renderer.render(scene, camera);
}

function onResize() {
  if (!renderer || !camera) return;
  camera.aspect = innerWidth / innerHeight;
  camera.updateProjectionMatrix();
  renderer.setPixelRatio(Math.min(devicePixelRatio, 1.8));
  renderer.setSize(innerWidth, innerHeight);
}

function onKeyDown(event) {
  const key = event.key.toLowerCase();
  if ([' ', 'arrowup', 'arrowdown', 'arrowleft', 'arrowright'].includes(key)) event.preventDefault();
  keys.add(key);
  if (key === 'r' && !event.repeat && vehicle) resetVehicle();
  if (key === 'c' && !event.repeat) cameraMode = (cameraMode + 1) % 2;
}

function setupControls() {
  addEventListener('keydown', onKeyDown);
  addEventListener('keyup', (event) => keys.delete(event.key.toLowerCase()));
  addEventListener('blur', () => {
    keys.clear();
    touch.clear();
  });
  addEventListener('resize', onResize);
  document.querySelector('#camera-button').addEventListener('click', () => {
    cameraMode = (cameraMode + 1) % 2;
  });
  for (const button of document.querySelectorAll('[data-control]')) {
    const control = button.dataset.control;
    const release = (event) => {
      event.preventDefault();
      touch.delete(control);
      button.classList.remove('pressed');
    };
    button.addEventListener('pointerdown', (event) => {
      event.preventDefault();
      touch.add(control);
      button.classList.add('pressed');
      button.setPointerCapture(event.pointerId);
    });
    button.addEventListener('pointerup', release);
    button.addEventListener('pointercancel', release);
    button.addEventListener('lostpointercapture', release);
  }
}

async function start() {
  setLoading(12, 'INITIALIZING PHYSICS');
  await RAPIER.init();
  setLoading(34, 'BUILDING THE TRAIL');
  setupScene();
  const loader = new GLTFLoader();
  loader.load(
    '/assets/offroad-truck.glb',
    (gltf) => {
      setupVehicle(gltf);
      setLoading(100, 'TRAIL READY');
      requestAnimationFrame(() => loading.classList.add('is-hidden'));
      render();
    },
    (event) => {
      if (event.total) setLoading(40 + Math.round((event.loaded / event.total) * 55), 'LOADING VEHICLE');
    },
    (error) => showError(error),
  );
}

setupControls();
start().catch(showError);

window.addEventListener('beforeunload', () => {
  cancelAnimationFrame(animationFrame);
  if (renderer) renderer.dispose();
  if (world) world.free();
});
