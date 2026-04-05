import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';

const overlay = document.getElementById('overlay');
const info = document.getElementById('info');

let scene, camera, renderer, controls;
let pointCloud, pointGeometry, pointMaterial;
let audioContext, analyzers, audioBuffers, audioSources;
let startTime, totalDuration;
let plyPoints = [];
let plyColors = [];
let plyHasColor = false;
let spawnedCount = 0;
let spawnQueue = [];
let beatThreshold = 0.3;
let lastBeatTime = 0;
let beatCooldown = 0.15;

const config = {
  otherPath: './other.wav',
  drumsPath: './drums.wav',
  vocalsPath: './vocals.wav',
  bassPath: './bass.wav',
  plyPath: './999hua.ply',
};

function initThree() {
  scene = new THREE.Scene();
  scene.background = new THREE.Color(0x000000);

  camera = new THREE.PerspectiveCamera(60, window.innerWidth / window.innerHeight, 0.1, 1000);
  camera.position.set(0, 0, 10);

  renderer = new THREE.WebGLRenderer({ antialias: true });
  renderer.setSize(window.innerWidth, window.innerHeight);
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
  document.body.appendChild(renderer.domElement);

  controls = new OrbitControls(camera, renderer.domElement);
  controls.enableDamping = true;
  controls.dampingFactor = 0.05;
  controls.autoRotate = true;
  controls.autoRotateSpeed = 2.0;

  window.addEventListener('resize', onResize);
}

function onResize() {
  camera.aspect = window.innerWidth / window.innerHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(window.innerWidth, window.innerHeight);
}

function parseBinaryPLY(buffer) {
  const view = new DataView(buffer);
  let offset = 0;

  const readLine = () => {
    let str = '';
    while (offset < buffer.byteLength) {
      const b = view.getUint8(offset++);
      if (b === 10) break;
      str += String.fromCharCode(b);
    }
    return str.trim();
  };

  const header = readLine();
  if (header !== 'ply') throw new Error('Not a PLY file');

  let format = '';
  let vertexCount = 0;
  let properties = [];
  let currentElement = '';
  let inHeader = true;

  while (inHeader) {
    const line = readLine();
    if (line === 'end_header') {
      inHeader = false;
      break;
    }
    const parts = line.split(' ');
    if (parts[0] === 'format') {
      format = parts[1];
    } else if (parts[0] === 'element') {
      currentElement = parts[1];
      if (currentElement === 'vertex') {
        vertexCount = parseInt(parts[2]);
      }
    } else if (parts[0] === 'property' && currentElement === 'vertex') {
      properties.push({ type: parts[1], name: parts[2] });
    }
  }

  const points = [];
  const colors = [];

  const propSizeMap = {
    'float': 4, 'float32': 4, 'float64': 8, 'double': 8,
    'int': 4, 'int8': 1, 'int16': 2, 'int32': 4,
    'uint': 4, 'uint8': 1, 'uint16': 2, 'uint32': 4,
    'short': 2, 'ushort': 2, 'uchar': 1,
  };

  let currentOffset = 0;
  const propOffsets = {};
  properties.forEach(prop => {
    propOffsets[prop.name] = { offset: currentOffset, type: prop.type };
    currentOffset += propSizeMap[prop.type] || 4;
  });

  const stride = currentOffset;
  const hasColor = propOffsets['red'] && propOffsets['green'] && propOffsets['blue'];

  for (let i = 0; i < vertexCount; i++) {
    const x = view.getFloat32(offset + propOffsets['x'].offset, true);
    const y = view.getFloat32(offset + propOffsets['y'].offset, true);
    const z = view.getFloat32(offset + propOffsets['z'].offset, true);

    points.push(new THREE.Vector3(x, y, z));

    if (hasColor) {
      const r = view.getUint8(offset + propOffsets['red'].offset) / 255;
      const g = view.getUint8(offset + propOffsets['green'].offset) / 255;
      const b = view.getUint8(offset + propOffsets['blue'].offset) / 255;
      colors.push(new THREE.Color(r, g, b));
    }

    offset += stride;
  }

  return { points, colors, hasColor };
}

function samplePoints(points, colors, hasColor, targetCount) {
  if (points.length <= targetCount) return { points, colors, hasColor };

  const center = new THREE.Vector3();
  points.forEach(p => center.add(p));
  center.divideScalar(points.length);

  const indices = points.map((p, i) => ({
    index: i,
    dist: p.distanceToSquared(center)
  }));

  indices.sort((a, b) => a.dist - b.dist);

  const step = Math.floor(indices.length / targetCount);
  const sampledIndices = [];
  for (let i = 0; i < indices.length && sampledIndices.length < targetCount; i += step) {
    sampledIndices.push(indices[i].index);
  }

  while (sampledIndices.length < targetCount) {
    const idx = Math.floor(Math.random() * indices.length);
    sampledIndices.push(indices[idx].index);
  }

  const sampledPoints = sampledIndices.map(i => points[i].clone());
  const sampledColors = hasColor ? sampledIndices.map(i => colors[i].clone()) : [];

  return { points: sampledPoints, colors: sampledColors, hasColor };
}

async function loadPLY() {
  const response = await fetch(config.plyPath);
  const buffer = await response.arrayBuffer();
  const raw = parseBinaryPLY(buffer);

  const sampled = samplePoints(raw.points, raw.colors, raw.hasColor, 5000);

  const center = new THREE.Vector3();
  sampled.points.forEach(p => center.add(p));
  center.divideScalar(sampled.points.length);

  let maxDist = 0;
  sampled.points.forEach(p => {
    const d = p.distanceTo(center);
    if (d > maxDist) maxDist = d;
  });

  const scale = 3 / maxDist;
  plyPoints = sampled.points.map(p => {
    return new THREE.Vector3(
      (p.x - center.x) * scale,
      (p.y - center.y) * scale,
      (p.z - center.z) * scale
    );
  });

  plyColors = sampled.colors.map(c => c.clone());
  plyHasColor = sampled.hasColor;

  console.log(`Loaded ${raw.points.length} points, sampled to ${plyPoints.length}, hasColor=${plyHasColor}`);
}

async function loadAudio(url) {
  const response = await fetch(url);
  const arrayBuffer = await response.arrayBuffer();
  return await audioContext.decodeAudioData(arrayBuffer);
}

async function initAudio() {
  audioContext = new (window.AudioContext || window.webkitAudioContext)();

  if (audioContext.state === 'suspended') {
    await audioContext.resume();
  }

  const [otherBuffer, drumsBuffer, vocalsBuffer, bassBuffer] = await Promise.all([
    loadAudio(config.otherPath),
    loadAudio(config.drumsPath),
    loadAudio(config.vocalsPath),
    loadAudio(config.bassPath),
  ]);

  audioBuffers = {
    other: otherBuffer,
    drums: drumsBuffer,
    vocals: vocalsBuffer,
    bass: bassBuffer,
  };

  totalDuration = otherBuffer.duration;
  console.log(`Audio duration: ${totalDuration}s`);
}

function createPointCloud() {
  const maxPoints = plyPoints.length;

  pointGeometry = new THREE.BufferGeometry();
  const positions = new Float32Array(maxPoints * 3);
  const colors = new Float32Array(maxPoints * 3);
  const sizes = new Float32Array(maxPoints);
  const alphas = new Float32Array(maxPoints);

  for (let i = 0; i < maxPoints; i++) {
    positions[i * 3] = 0;
    positions[i * 3 + 1] = 0;
    positions[i * 3 + 2] = 0;
    colors[i * 3] = 1;
    colors[i * 3 + 1] = 1;
    colors[i * 3 + 2] = 1;
    sizes[i] = 3.0;
    alphas[i] = 0;
  }

  pointGeometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  pointGeometry.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  pointGeometry.setAttribute('size', new THREE.BufferAttribute(sizes, 1));
  pointGeometry.setAttribute('alpha', new THREE.BufferAttribute(alphas, 1));

  const vertexShader = `
    attribute float size;
    attribute float alpha;
    attribute vec3 color;
    varying vec3 vColor;
    varying float vAlpha;
    void main() {
      vColor = color;
      vAlpha = alpha;
      vec4 mvPosition = modelViewMatrix * vec4(position, 1.0);
      gl_PointSize = size * (200.0 / -mvPosition.z);
      gl_Position = projectionMatrix * mvPosition;
    }
  `;

  const fragmentShader = `
    varying vec3 vColor;
    varying float vAlpha;
    void main() {
      float dist = length(gl_PointCoord - vec2(0.5));
      if (dist > 0.5) discard;
      float alpha = smoothstep(0.5, 0.2, dist) * vAlpha;
      gl_FragColor = vec4(vColor, alpha);
    }
  `;

  pointMaterial = new THREE.ShaderMaterial({
    vertexShader,
    fragmentShader,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
  });

  pointCloud = new THREE.Points(pointGeometry, pointMaterial);
  scene.add(pointCloud);

  spawnQueue = plyPoints.map((p, i) => ({
    index: i,
    target: p.clone(),
    spawnTime: null,
    spawned: false,
  }));
}

function getRMS(analyser) {
  const data = new Float32Array(analyser.fftSize);
  analyser.getFloatTimeDomainData(data);
  let sum = 0;
  for (let i = 0; i < data.length; i++) {
    sum += data[i] * data[i];
  }
  return Math.sqrt(sum / data.length);
}

function detectBeat(analyser) {
  const rms = getRMS(analyser);
  return rms > beatThreshold;
}

function playAllAudio() {
  analyzers = {};
  audioSources = {};

  const tracks = ['other', 'drums', 'vocals', 'bass'];
  tracks.forEach(track => {
    const source = audioContext.createBufferSource();
    source.buffer = audioBuffers[track];

    const analyser = audioContext.createAnalyser();
    analyser.fftSize = 2048;
    analyser.smoothingTimeConstant = 0.8;

    source.connect(analyser);
    analyser.connect(audioContext.destination);

    source.start(0);
    analyzers[track] = analyser;
    audioSources[track] = source;
  });

  startTime = audioContext.currentTime;
}

function updateVisualization() {
  const elapsed = audioContext.currentTime - startTime;
  const progress = Math.min(elapsed / totalDuration, 1.0);

  if (progress >= 1.0) {
    info.textContent = 'Visualization complete';
    return false;
  }

  const drumsRMS = getRMS(analyzers.drums);
  const vocalsRMS = getRMS(analyzers.vocals);
  const bassRMS = getRMS(analyzers.bass);

  const drumsNorm = Math.min(drumsRMS * 3, 1.0);
  const vocalsNorm = Math.min(vocalsRMS * 4, 1.0);
  const bassNorm = Math.min(bassRMS * 3, 1.0);

  const scale = 1.0 + drumsNorm * 1.5;
  const perturbationStrength = vocalsNorm * 0.5;
  const blackWhiteFactor = bassNorm;

  const positions = pointGeometry.attributes.position.array;
  const colors = pointGeometry.attributes.color.array;
  const alphas = pointGeometry.attributes.alpha.array;
  const sizes = pointGeometry.attributes.size.array;

  const currentTime = audioContext.currentTime;
  if (currentTime - lastBeatTime > beatCooldown && detectBeat(analyzers.other)) {
    lastBeatTime = currentTime;
    const numSpawn = Math.floor(20 + Math.random() * 80);
    let spawned = 0;

    for (let i = 0; i < spawnQueue.length && spawned < numSpawn; i++) {
      const item = spawnQueue[i];
      if (!item.spawned) {
        item.spawned = true;
        item.spawnTime = currentTime;
        spawnedCount++;
        spawned++;
      }
    }
  }

  const timeBasedSpawnCount = Math.floor(progress * plyPoints.length);
  while (spawnedCount < timeBasedSpawnCount) {
    for (let i = 0; i < spawnQueue.length; i++) {
      if (!spawnQueue[i].spawned) {
        spawnQueue[i].spawned = true;
        spawnQueue[i].spawnTime = currentTime;
        spawnedCount++;
        break;
      }
    }
  }

  for (let i = 0; i < plyPoints.length; i++) {
    const item = spawnQueue[i];
    const idx = i * 3;

    if (!item.spawned) {
      alphas[i] = 0;
      continue;
    }

    const age = currentTime - item.spawnTime;
    const fadeIn = Math.min(age * 3, 1.0);

    const target = item.target;
    const px = target.x * scale + (Math.random() - 0.5) * perturbationStrength;
    const py = target.y * scale + (Math.random() - 0.5) * perturbationStrength;
    const pz = target.z * scale + (Math.random() - 0.5) * perturbationStrength;

    positions[idx] = px;
    positions[idx + 1] = py;
    positions[idx + 2] = pz;

    alphas[i] = fadeIn;

    if (plyHasColor && plyColors.length > i) {
      const origColor = plyColors[i];
      const gray = 0.299 * origColor.r + 0.587 * origColor.g + 0.114 * origColor.b;
      const mixFactor = blackWhiteFactor;
      colors[idx] = origColor.r * (1 - mixFactor) + gray * mixFactor;
      colors[idx + 1] = origColor.g * (1 - mixFactor) + gray * mixFactor;
      colors[idx + 2] = origColor.b * (1 - mixFactor) + gray * mixFactor;
    } else {
      const gray = 1.0 - blackWhiteFactor * (0.5 + 0.5 * Math.sin(i * 0.1 + currentTime * 2));
      const hue = (i / plyPoints.length + currentTime * 0.05) % 1.0;
      const color = new THREE.Color().setHSL(hue, 1.0 - blackWhiteFactor * 0.8, 0.5 + gray * 0.3);
      colors[idx] = color.r;
      colors[idx + 1] = color.g;
      colors[idx + 2] = color.b;
    }

    sizes[i] = 3.0 + drumsNorm * 3.0;
  }

  pointGeometry.attributes.position.needsUpdate = true;
  pointGeometry.attributes.color.needsUpdate = true;
  pointGeometry.attributes.alpha.needsUpdate = true;
  pointGeometry.attributes.size.needsUpdate = true;

  pointCloud.rotation.y += 0.002;

  info.textContent = `Points: ${spawnedCount}/${plyPoints.length} | Drums: ${drumsNorm.toFixed(2)} | Vocals: ${vocalsNorm.toFixed(2)} | Bass: ${bassNorm.toFixed(2)}`;

  return true;
}

function animate() {
  requestAnimationFrame(animate);
  if (startTime) {
    updateVisualization();
  }
  controls.update();
  renderer.render(scene, camera);
}

async function start() {
  overlay.style.display = 'none';

  try {
    initThree();
    await loadPLY();
    await initAudio();
    createPointCloud();
    playAllAudio();
    animate();
  } catch (err) {
    console.error('Error:', err);
    info.textContent = `Error: ${err.message}`;
  }
}

overlay.addEventListener('click', start);
