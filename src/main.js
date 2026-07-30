import * as THREE from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import { SparkRenderer, SplatMesh } from "@sparkjsdev/spark";
import { estimateC4DGSMemory, validateC4DGSManifest } from "./c4dgsAsset.js";
import actorWalkManifest from "../examples/actor_walk.c4dgs.json";

const DEFAULT_URL = "https://sparkjs.dev/assets/splats/butterfly.spz";
const WORKLOADS = {
  demo: { label: "demo", splats: 2400, frames: 32 },
  medium: { label: "medium", splats: 12000, frames: 24 },
  high: { label: "high", splats: 50000, frames: 16 },
  extreme: { label: "extreme", splats: 120000, frames: 8 },
};
const FOUR_D_NOTES = {
  c4dgs:
    "Loads the example C4DGS manifest, validates the asset shape, then animates one canonical splat set through cluster-palette bindings and clip curves.",
  deformation:
    "Canonical 3D Gaussians are kept in a rest pose, then a time-conditioned deformation field maps each splat into the current frame. This is the common practical 4DGS research pattern.",
  native4d:
    "Each primitive is treated as an XYZT Gaussian. Rendering a frame means slicing the 4D distribution at the current time, changing opacity and center position from the temporal covariance.",
  sequence:
    "A baked frame sequence stores separate splat sets per time sample. It is simple and engine-friendly, but memory and streaming costs scale with frame count.",
  static:
    "Loads a normal static splat asset. This is the baseline 3DGS renderer path, not a 4D representation.",
  transform:
    "Animates a static splat object with a rigid transform. Useful for engine integration, but it is not a dynamic-scene 4DGS model.",
};
const elements = {
  viewport: document.querySelector("#viewport"),
  statusBadge: document.querySelector("#statusBadge"),
  rendererSelect: document.querySelector("#rendererSelect"),
  assetUrl: document.querySelector("#assetUrl"),
  assetFile: document.querySelector("#assetFile"),
  loadUrlButton: document.querySelector("#loadUrlButton"),
  animationMode: document.querySelector("#animationMode"),
  methodNote: document.querySelector("#methodNote"),
  workloadScale: document.querySelector("#workloadScale"),
  sequenceUrls: document.querySelector("#sequenceUrls"),
  dprScale: document.querySelector("#dprScale"),
  dprValue: document.querySelector("#dprValue"),
  lodScale: document.querySelector("#lodScale"),
  lodValue: document.querySelector("#lodValue"),
  stdDev: document.querySelector("#stdDev"),
  stdDevValue: document.querySelector("#stdDevValue"),
  enableLod: document.querySelector("#enableLod"),
  sortRadial: document.querySelector("#sortRadial"),
  showGrid: document.querySelector("#showGrid"),
  adaptiveQuality: document.querySelector("#adaptiveQuality"),
  closeLod: document.querySelector("#closeLod"),
  applyButton: document.querySelector("#applyButton"),
  resetCameraButton: document.querySelector("#resetCameraButton"),
  runBenchmarkButton: document.querySelector("#runBenchmarkButton"),
  fpsChart: document.querySelector("#fpsChart"),
  fpsMetric: document.querySelector("#fpsMetric"),
  frameMetric: document.querySelector("#frameMetric"),
  p95Metric: document.querySelector("#p95Metric"),
  loadMetric: document.querySelector("#loadMetric"),
  resolutionMetric: document.querySelector("#resolutionMetric"),
  cameraMetric: document.querySelector("#cameraMetric"),
  overdrawMetric: document.querySelector("#overdrawMetric"),
  lodMetric: document.querySelector("#lodMetric"),
  gpuMetric: document.querySelector("#gpuMetric"),
  assetMetric: document.querySelector("#assetMetric"),
  modeMetric: document.querySelector("#modeMetric"),
  benchmarkLog: document.querySelector("#benchmarkLog"),
};

class FrameStats {
  constructor() {
    this.samples = [];
    this.windowSamples = [];
    this.lastTime = performance.now();
    this.lastUpdate = 0;
    this.benchmarkEnd = 0;
    this.benchmarkSamples = [];
    this.chart = elements.fpsChart.getContext("2d");
  }

  frame() {
    const now = performance.now();
    const dt = now - this.lastTime;
    this.lastTime = now;
    if (dt <= 0 || dt > 1000) return;

    this.samples.push(dt);
    this.windowSamples.push(dt);
    if (this.samples.length > 240) this.samples.shift();
    if (this.windowSamples.length > 90) this.windowSamples.shift();
    if (this.benchmarkEnd > now) this.benchmarkSamples.push(dt);
    if (now - this.lastUpdate > 250) {
      this.lastUpdate = now;
      this.renderMetrics();
      this.drawChart();
    }
    if (this.benchmarkEnd && now >= this.benchmarkEnd) this.finishBenchmark();
  }

  startBenchmark(durationMs) {
    if (this.benchmarkTimer) clearTimeout(this.benchmarkTimer);
    this.benchmarkEnd = performance.now() + durationMs;
    this.benchmarkSamples = [];
    logLine(`benchmark,start,${new Date().toISOString()},duration_ms=${durationMs}`);
    setStatus("Benchmarking", "warn");
    this.benchmarkTimer = setTimeout(() => this.finishBenchmark(), durationMs + 50);
  }

  finishBenchmark() {
    if (!this.benchmarkEnd) return;
    if (this.benchmarkTimer) clearTimeout(this.benchmarkTimer);
    this.benchmarkTimer = null;
    const samples = this.benchmarkSamples.slice();
    this.benchmarkEnd = 0;
    const summary = summarize(samples);
    logLine(
      `benchmark,result,fps=${summary.fps.toFixed(1)},avg_ms=${summary.avg.toFixed(2)},p95_ms=${summary.p95.toFixed(2)},frames=${samples.length}`
    );
    setStatus("Ready", "good");
  }

  renderMetrics() {
    const summary = summarize(this.windowSamples);
    elements.fpsMetric.textContent = summary.fps.toFixed(1);
    elements.frameMetric.textContent = `${summary.avg.toFixed(2)} ms`;
    elements.p95Metric.textContent = `${summary.p95.toFixed(2)} ms`;
  }

  drawChart() {
    const ctx = this.chart;
    const width = ctx.canvas.width;
    const height = ctx.canvas.height;
    ctx.clearRect(0, 0, width, height);
    ctx.fillStyle = "#0e1114";
    ctx.fillRect(0, 0, width, height);
    ctx.strokeStyle = "#2f3941";
    ctx.lineWidth = 1;
    for (const ms of [16.67, 33.33]) {
      const y = height - Math.min(height, (ms / 50) * height);
      ctx.beginPath();
      ctx.moveTo(0, y);
      ctx.lineTo(width, y);
      ctx.stroke();
    }
    ctx.strokeStyle = "#8ed6ff";
    ctx.lineWidth = 2;
    ctx.beginPath();
    const samples = this.samples;
    samples.forEach((ms, index) => {
      const x = (index / Math.max(1, samples.length - 1)) * width;
      const y = height - Math.min(height, (ms / 50) * height);
      if (index === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    });
    ctx.stroke();
  }
}

function makeProceduralFrames(mode) {
  const workload = currentWorkload();
  if (mode === "deformation") return makeDeformationFrames(workload);
  if (mode === "native4d") return makeNative4DFrames(workload);
  return makeSequenceFrames(workload);
}

async function makeC4DGSAssetDemo() {
  const workload = currentWorkload();
  const manifest = actorWalkManifest;
  const validation = validateC4DGSManifest(manifest);
  if (!validation.ok) throw new Error(`Invalid C4DGS manifest: ${validation.errors.join(", ")}`);
  const estimate = estimateC4DGSMemory(manifest);
  const frames = makeC4DGSClusterFrames(workload);
  const summary = `${manifest.name}: ${frames.length} frames x ${formatCount(maxFrameSplats(frames))} visible, est ${formatMB(estimate.totalBytes)}`;
  return { frames, manifest, estimate, summary };
}

function makeC4DGSClusterFrames(workload) {
  const clusters = [
    { name: "torso", pivot: [0, 0.86, -1.55], offset: [0, 0, 0], radius: [0.32, 0.46, 0.16], weight: 0.26, hue: 0.56 },
    { name: "head", pivot: [0, 1.45, -1.55], offset: [0, 0, 0], radius: [0.18, 0.2, 0.16], weight: 0.08, hue: 0.11 },
    { name: "leftUpperArm", pivot: [-0.3, 1.18, -1.55], offset: [-0.23, -0.16, 0], radius: [0.09, 0.25, 0.08], weight: 0.08, hue: 0.64 },
    { name: "leftForearm", pivot: [-0.53, 1.0, -1.55], offset: [-0.18, -0.14, 0], radius: [0.08, 0.23, 0.07], weight: 0.07, hue: 0.67 },
    { name: "rightUpperArm", pivot: [0.3, 1.18, -1.55], offset: [0.23, -0.16, 0], radius: [0.09, 0.25, 0.08], weight: 0.08, hue: 0.64 },
    { name: "rightForearm", pivot: [0.53, 1.0, -1.55], offset: [0.18, -0.14, 0], radius: [0.08, 0.23, 0.07], weight: 0.07, hue: 0.67 },
    { name: "leftThigh", pivot: [-0.15, 0.48, -1.55], offset: [-0.04, -0.28, 0], radius: [0.11, 0.3, 0.09], weight: 0.1, hue: 0.38 },
    { name: "leftShin", pivot: [-0.18, 0.12, -1.55], offset: [-0.02, -0.28, 0], radius: [0.09, 0.28, 0.08], weight: 0.08, hue: 0.4 },
    { name: "rightThigh", pivot: [0.15, 0.48, -1.55], offset: [0.04, -0.28, 0], radius: [0.11, 0.3, 0.09], weight: 0.1, hue: 0.38 },
    { name: "rightShin", pivot: [0.18, 0.12, -1.55], offset: [0.02, -0.28, 0], radius: [0.09, 0.28, 0.08], weight: 0.08, hue: 0.4 },
  ];
  const canonical = makeCanonicalBoundSplats(workload.splats, clusters);
  const frames = [];
  for (let frame = 0; frame < workload.frames; frame++) {
    const phase = (frame / workload.frames) * Math.PI * 2;
    const pose = makeClusterPose(clusters, phase);
    const splats = [];
    for (const splat of canonical) {
      const cluster = clusters[splat.cluster];
      const transform = pose[splat.cluster];
      const rest = [
        cluster.offset[0] + splat.local[0],
        cluster.offset[1] + splat.local[1],
        cluster.offset[2] + splat.local[2],
      ];
      const rotated = rotateZ(rest, transform.angleZ);
      const twist = rotateY(rotated, transform.angleY);
      splats.push({
        center: [
          cluster.pivot[0] + twist[0] + transform.translation[0],
          cluster.pivot[1] + twist[1] + transform.translation[1],
          cluster.pivot[2] + twist[2] + transform.translation[2],
        ],
        scales: splat.scales,
        opacity: splat.opacity,
        color: splat.color,
      });
    }
    frames.push(splats);
  }
  return frames;
}

function makeCanonicalBoundSplats(splatCount, clusters) {
  const totalWeight = clusters.reduce((sum, cluster) => sum + cluster.weight, 0);
  const canonical = [];
  for (let i = 0; i < splatCount; i++) {
    const pick = seeded(i, 101) * totalWeight;
    let cursor = 0;
    let clusterIndex = clusters.length - 1;
    for (let c = 0; c < clusters.length; c++) {
      cursor += clusters[c].weight;
      if (pick <= cursor) {
        clusterIndex = c;
        break;
      }
    }
    const cluster = clusters[clusterIndex];
    const local = randomEllipsoidPoint(i, cluster.radius);
    const pulse = seeded(i, 205) * 0.03;
    canonical.push({
      cluster: clusterIndex,
      local,
      scales: [0.018 + pulse, 0.018 + pulse, 0.014 + pulse * 0.5],
      opacity: 0.78 + seeded(i, 307) * 0.2,
      color: hslToRgb(cluster.hue + seeded(i, 409) * 0.04, 0.72, 0.56),
    });
  }
  return canonical;
}

function makeClusterPose(clusters, phase) {
  return clusters.map((cluster) => {
    const walk = Math.sin(phase);
    const counter = Math.sin(phase + Math.PI);
    const bob = Math.abs(Math.sin(phase)) * 0.045;
    const pose = { angleZ: 0, angleY: 0, translation: [0, bob, 0] };
    if (cluster.name.includes("leftUpperArm")) pose.angleZ = -0.75 * counter;
    if (cluster.name.includes("rightUpperArm")) pose.angleZ = 0.75 * counter;
    if (cluster.name.includes("leftForearm")) pose.angleZ = -0.45 * counter - 0.25;
    if (cluster.name.includes("rightForearm")) pose.angleZ = 0.45 * counter + 0.25;
    if (cluster.name.includes("leftThigh")) pose.angleZ = 0.65 * walk;
    if (cluster.name.includes("rightThigh")) pose.angleZ = -0.65 * walk;
    if (cluster.name.includes("leftShin")) pose.angleZ = -0.45 * Math.max(0, walk);
    if (cluster.name.includes("rightShin")) pose.angleZ = 0.45 * Math.max(0, -walk);
    if (cluster.name === "torso") pose.angleY = Math.sin(phase) * 0.08;
    if (cluster.name === "head") pose.angleY = Math.sin(phase + 0.6) * 0.12;
    return pose;
  });
}

function randomEllipsoidPoint(index, radius) {
  const theta = seeded(index, 503) * Math.PI * 2;
  const phi = Math.acos(2 * seeded(index, 601) - 1);
  const r = Math.cbrt(seeded(index, 709));
  return [
    Math.sin(phi) * Math.cos(theta) * r * radius[0],
    Math.cos(phi) * r * radius[1],
    Math.sin(phi) * Math.sin(theta) * r * radius[2],
  ];
}

function rotateZ(point, angle) {
  const cos = Math.cos(angle);
  const sin = Math.sin(angle);
  return [point[0] * cos - point[1] * sin, point[0] * sin + point[1] * cos, point[2]];
}

function rotateY(point, angle) {
  const cos = Math.cos(angle);
  const sin = Math.sin(angle);
  return [point[0] * cos + point[2] * sin, point[1], -point[0] * sin + point[2] * cos];
}

function makeDeformationFrames(workload) {
  const frames = [];
  const columns = Math.ceil(Math.sqrt(workload.splats * 1.5));
  const rows = Math.ceil(workload.splats / columns);
  for (let frame = 0; frame < workload.frames; frame++) {
    const phase = (frame / workload.frames) * Math.PI * 2;
    const splats = [];
    for (let i = 0; i < workload.splats; i++) {
      const ix = i % columns;
      const iy = Math.floor(i / columns);
      const u = ix / (columns - 1) - 0.5;
      const v = iy / (rows - 1) - 0.5;
      const restX = u * 2.7;
      const restY = v * 1.55;
      const restZ = -1.65 + Math.sin(u * Math.PI * 4) * 0.03;
      const wave = Math.sin(u * 10 + v * 6 + phase);
      const twist = Math.sin(phase) * 0.75 * v;
      const cos = Math.cos(twist);
      const sin = Math.sin(twist);
      const x = restX * cos - restZ * sin + 0.12 * Math.sin(phase + v * 9);
      const z = restX * sin + restZ * cos + 0.28 * wave;
      const y = restY + 0.18 * Math.sin(phase * 1.7 + u * 7);
      splats.push({
        center: [x, y, z],
        scales: [0.028, 0.028, 0.012],
        opacity: 0.92,
        color: hslToRgb(0.56 + u * 0.22 + wave * 0.03, 0.78, 0.56),
      });
    }
    frames.push(splats);
  }
  return frames;
}

function makeNative4DFrames(workload) {
  const primitives = [];
  const primitiveCount = Math.round(workload.splats * 3.1);
  for (let i = 0; i < primitiveCount; i++) {
    const r1 = seeded(i, 1);
    const r2 = seeded(i, 2);
    const r3 = seeded(i, 3);
    const r4 = seeded(i, 4);
    const theta = r1 * Math.PI * 2;
    const radius = 0.72 + (r2 - 0.5) * 0.36;
    const tau = ((theta / (Math.PI * 2)) + (r3 - 0.5) * 0.12 + 1) % 1;
    const band = (r4 - 0.5) * 0.22;
    primitives.push({
      base: [
        Math.cos(theta) * radius,
        Math.sin(theta * 2.0) * 0.45 + band,
        -1.55 + Math.sin(theta) * radius,
      ],
      tau,
      sigmaT: 0.06 + seeded(i, 5) * 0.055,
      velocity: [
        -Math.sin(theta) * (0.5 + seeded(i, 6) * 0.25),
        Math.cos(theta * 2.0) * 0.22 + (seeded(i, 7) - 0.5) * 0.1,
        Math.cos(theta) * (0.5 + seeded(i, 8) * 0.25),
      ],
      hue: 0.08 + tau * 0.72,
    });
  }
  const frames = [];
  for (let frame = 0; frame < workload.frames; frame++) {
    const time = frame / workload.frames;
    const splats = [];
    for (const primitive of primitives) {
      const dt = wrappedDelta(time - primitive.tau);
      const weight = Math.exp(-(dt * dt) / (2 * primitive.sigmaT * primitive.sigmaT));
      if (weight < 0.16) continue;
      const drift = dt * 2.8;
      splats.push({
        center: [
          primitive.base[0] + primitive.velocity[0] * drift,
          primitive.base[1] + primitive.velocity[1] * drift + Math.sin(time * Math.PI * 2 + primitive.tau * 8) * 0.08,
          primitive.base[2] + primitive.velocity[2] * drift,
        ],
        scales: [0.035, 0.035, 0.035],
        opacity: Math.min(1, weight * 1.25),
        color: hslToRgb(primitive.hue, 0.82, 0.58),
      });
    }
    frames.push(splats);
  }
  return frames;
}

function makeSequenceFrames(workload) {
  const frames = [];
  const clusterCount = 4;
  for (let frame = 0; frame < workload.frames; frame++) {
    const phase = (frame / workload.frames) * Math.PI * 2;
    const centers = [];
    for (let c = 0; c < clusterCount; c++) {
      const offset = (c / clusterCount) * Math.PI * 2;
      centers.push([
        Math.cos(phase * 0.9 + offset) * 1.1,
        Math.sin(phase * 1.3 + offset * 0.7) * 0.55,
        -1.6 + Math.sin(phase + offset) * 0.45,
      ]);
    }
    const splats = [];
    for (let i = 0; i < workload.splats; i++) {
      const cluster = i % clusterCount;
      const angle = seeded(i, frame + 13) * Math.PI * 2;
      const rad = Math.sqrt(seeded(i, frame + 31)) * (0.14 + 0.12 * seeded(i, cluster + 61));
      const yJitter = (seeded(i, frame + 47) - 0.5) * 0.42;
      const center = centers[cluster];
      splats.push({
        center: [
          center[0] + Math.cos(angle) * rad,
          center[1] + yJitter,
          center[2] + Math.sin(angle) * rad,
        ],
        scales: [0.04, 0.04, 0.04],
        opacity: 0.82,
        color: hslToRgb(cluster / clusterCount + 0.03 * Math.sin(phase), 0.76, 0.57),
      });
    }
    frames.push(splats);
  }
  return frames;
}

function createProceduralSplat(frameSplats, hidden) {
  return new Promise((resolve) => {
    let loaded = false;
    const mesh = new SplatMesh({
      maxSplats: frameSplats.length,
      constructSplats: (splats) => {
        const center = new THREE.Vector3();
        const scales = new THREE.Vector3();
        const quaternion = new THREE.Quaternion();
        const color = new THREE.Color();
        for (const splat of frameSplats) {
          center.fromArray(splat.center);
          scales.fromArray(splat.scales);
          color.setRGB(splat.color[0], splat.color[1], splat.color[2]);
          splats.pushSplat(center, scales, quaternion, splat.opacity, color);
        }
      },
      onLoad: (mesh) => {
        loaded = true;
        resolve(mesh);
      },
      lod: false,
      enableLod: false,
    });
    mesh.visible = !hidden;
    window.setTimeout(() => {
      if (!loaded) resolve(mesh);
    }, 0);
  });
}

function makeFrameLod(frames, stride, scaleFactor) {
  return frames.map((frame) =>
    frame
      .filter((_, index) => index % stride === 0)
      .map((splat) => ({
        center: splat.center,
        scales: splat.scales.map((scale) => scale * scaleFactor),
        opacity: Math.min(1, splat.opacity * 1.08),
        color: splat.color,
      }))
  );
}

function wrappedDelta(value) {
  let delta = value;
  if (delta > 0.5) delta -= 1;
  if (delta < -0.5) delta += 1;
  return delta;
}

function seeded(index, salt) {
  const x = Math.sin(index * 127.1 + salt * 311.7) * 43758.5453123;
  return x - Math.floor(x);
}

function hslToRgb(h, s, l) {
  const hue = ((h % 1) + 1) % 1;
  const q = l < 0.5 ? l * (1 + s) : l + s - l * s;
  const p = 2 * l - q;
  return [hueToRgb(p, q, hue + 1 / 3), hueToRgb(p, q, hue), hueToRgb(p, q, hue - 1 / 3)];
}

function hueToRgb(p, q, t) {
  let value = t;
  if (value < 0) value += 1;
  if (value > 1) value -= 1;
  if (value < 1 / 6) return p + (q - p) * 6 * value;
  if (value < 1 / 2) return q;
  if (value < 2 / 3) return p + (q - p) * (2 / 3 - value) * 6;
  return p;
}

class SparkRunner {
  constructor(app) {
    this.app = app;
    this.kind = "Spark 2.1";
    this.frameIndex = 0;
    this.sequenceElapsed = 0;
  }

  async start(source) {
    this.dispose();
    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(0x0c0e10);
    this.camera = new THREE.PerspectiveCamera(60, 1, 0.01, 1000);
    this.camera.position.set(0, 0.65, 3.2);
    this.renderer = new THREE.WebGLRenderer({ antialias: false, powerPreference: "high-performance" });
    this.renderer.setClearColor(0x0c0e10, 1);
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    elements.viewport.appendChild(this.renderer.domElement);

    this.controls = new OrbitControls(this.camera, this.renderer.domElement);
    this.controls.enableDamping = true;
    this.controls.target.set(0, 0, 0);
    window.__setDemoCameraDistance = (distance) => {
      const direction = this.camera.position.clone().sub(this.controls.target).normalize();
      this.camera.position.copy(this.controls.target).addScaledVector(direction, distance);
      this.controls.update();
      this.applyAdaptiveQuality();
    };

    this.grid = new THREE.GridHelper(6, 12, 0x40505d, 0x202930);
    this.grid.position.y = -1.1;
    this.scene.add(this.grid);

    const settings = readSettings();
    this.baseDpr = Number(elements.dprScale.value);
    this.baseMaxStdDev = settings.maxStdDev;
    this.qualityFactor = 1;
    this.spark = new SparkRenderer({
      renderer: this.renderer,
      maxStdDev: settings.maxStdDev,
      sortRadial: settings.sortRadial,
      enableLod: settings.enableLod,
      lodSplatScale: settings.lodScale,
      focalAdjustment: 1.0,
    });
    this.scene.add(this.spark);
    this.resize();
    this.app.updateResolution(this.renderer);
    this.app.updateCameraLoad(this.camera, this.controls.target, this.qualityFactor, this.baseDpr, this.baseMaxStdDev, this.visibleLevel);
    this.installResizeObserver();
    this.updateGridVisibility();
    await this.loadSource(source);
    this.renderer.setAnimationLoop((time) => this.tick(time));
    this.app.reportRenderer(this.renderer, this.kind);
  }

  async loadSource(source) {
    const started = performance.now();
    setStatus("Loading", "warn");
    this.clearSplats();
    this.frameIndex = 0;
    this.sequenceElapsed = 0;
    this.splatLevels = null;
    this.visibleLevel = "full";
    const mode = elements.animationMode.value;
    this.syntheticMode = ["c4dgs", "deformation", "native4d"].includes(mode);
    if (this.syntheticMode || (mode === "sequence" && !getTypedSequenceUrls().length)) {
      const assetDemo = mode === "c4dgs" ? await makeC4DGSAssetDemo() : null;
      const frames = assetDemo?.frames || makeProceduralFrames(mode);
      this.splatLevels = {};
      const levels = [
        ["full", frames],
        ["close", makeFrameLod(frames, 3, 0.58)],
        ["macro", makeFrameLod(frames, 8, 0.42)],
      ];
      let maxVisibleSplats = maxFrameSplats(frames);
      for (const [levelName, levelFrames] of levels) {
        this.splatLevels[levelName] = [];
        for (let i = 0; i < levelFrames.length; i++) {
          const splat = await createProceduralSplat(levelFrames[i], true);
          splat.position.set(0, 0, 0);
          this.scene.add(splat);
          this.splatLevels[levelName].push(splat);
          if (levelName === "full" && i % 8 === 7) setStatus(`Generated ${i + 1}/${levelFrames.length}`, "warn");
        }
      }
      this.splats = this.splatLevels.full;
      this.splats[0].visible = true;
      this.syntheticMode = true;
      this.syntheticSummary = assetDemo?.summary || `${this.splats.length} frames x ${formatCount(maxVisibleSplats)} visible`;
      if (assetDemo) {
        logLine(
          `c4dgs,manifest=${assetDemo.manifest.name},clusters=${assetDemo.manifest.deformation.clusterCount},max_influences=${assetDemo.manifest.deformation.maxInfluences},est_mb=${formatMB(assetDemo.estimate.totalBytes)}`
        );
      }
    } else if (mode === "sequence") {
      const urls = getSequenceUrls(source);
      this.splats = [];
      for (const url of urls.slice(0, 8)) {
        const splat = await this.createSplat({ type: "url", url }, this.splats.length !== 0);
        this.splats.push(splat);
      }
      if (!this.splats.length) this.splats.push(await this.createSplat(source, false));
    } else {
      this.splats = [await this.createSplat(source, false)];
    }
    this.activeSplat = this.splats[0];
    this.app.loadMs = performance.now() - started;
    elements.loadMetric.textContent = `${this.app.loadMs.toFixed(0)} ms`;
    elements.assetMetric.textContent = this.syntheticMode ? this.syntheticSummary : sourceLabel(source);
    elements.modeMetric.textContent = `${this.kind} / ${modeLabel(mode)}`;
    setStatus("Ready", "good");
  }

  createSplat(source, hidden) {
    return new Promise((resolve, reject) => {
      const options = {
        onLoad: (mesh) => resolve(mesh),
        onProgress: (event) => this.app.reportProgress(event),
        lod: elements.enableLod.checked,
        enableLod: elements.enableLod.checked,
      };
      if (source.type === "file") {
        options.fileBytes = source.bytes;
        options.fileName = source.name;
      } else {
        options.url = source.url;
      }
      const splat = new SplatMesh(options);
      splat.quaternion.set(1, 0, 0, 0);
      splat.position.set(0, -0.15, -1.6);
      splat.visible = !hidden;
      this.scene.add(splat);
    });
  }

  tick(time) {
    const seconds = time * 0.001;
    const dt = Math.min(0.05, this.app.clock.getDelta());
    this.controls.update();
    if (this.activeSplat && elements.animationMode.value === "transform") {
      this.activeSplat.rotation.y += dt * 0.55;
      this.activeSplat.position.y = -0.15 + Math.sin(seconds * 1.7) * 0.08;
    }
    if (this.splats?.length > 1 && ["c4dgs", "sequence", "deformation", "native4d"].includes(elements.animationMode.value)) {
      this.sequenceElapsed += dt;
      if (this.sequenceElapsed > 1 / 24) {
        this.sequenceElapsed = 0;
        this.frameIndex = (this.frameIndex + 1) % this.splats.length;
        this.splats.forEach((splat, index) => {
          splat.visible = index === this.frameIndex;
        });
        this.activeSplat = this.splats[this.frameIndex];
      }
    }
    this.applyAdaptiveQuality();
    this.renderer.render(this.scene, this.camera);
    this.app.stats.frame();
    this.app.updateResolution(this.renderer);
    this.app.updateCameraLoad(this.camera, this.controls.target, this.qualityFactor, this.baseDpr, this.baseMaxStdDev, this.visibleLevel);
  }

  resize() {
    const rect = elements.viewport.getBoundingClientRect();
    const dpr = Math.min(window.devicePixelRatio || 1, 2) * this.baseDpr * this.qualityFactor;
    this.camera.aspect = Math.max(1, rect.width) / Math.max(1, rect.height);
    this.camera.updateProjectionMatrix();
    this.renderer.setPixelRatio(dpr);
    this.renderer.setSize(rect.width, rect.height, false);
  }

  applyAdaptiveQuality() {
    const distance = this.camera.position.distanceTo(this.controls.target);
    this.setSplatLevel(this.chooseSplatLevel(distance));
    const nextFactor = elements.adaptiveQuality.checked ? THREE.MathUtils.clamp((distance - 0.55) / 1.8, 0.32, 1) : 1;
    if (Math.abs(nextFactor - this.qualityFactor) < 0.03) return;
    this.qualityFactor = nextFactor;
    if (this.spark) this.spark.maxStdDev = Math.max(0.95, this.baseMaxStdDev * (0.58 + nextFactor * 0.42));
    this.resize();
  }

  chooseSplatLevel(distance) {
    if (!this.splatLevels || !elements.closeLod.checked || !elements.adaptiveQuality.checked) return "full";
    if (distance < 0.72) return "macro";
    if (distance < 1.35) return "close";
    return "full";
  }

  setSplatLevel(levelName) {
    if (!this.splatLevels || this.visibleLevel === levelName || !this.splatLevels[levelName]) return;
    const oldLevel = this.splatLevels[this.visibleLevel] || [];
    for (const splat of oldLevel) splat.visible = false;
    this.visibleLevel = levelName;
    this.splats = this.splatLevels[levelName];
    this.frameIndex = this.frameIndex % this.splats.length;
    this.activeSplat = this.splats[this.frameIndex];
    this.activeSplat.visible = true;
  }

  resetCamera() {
    this.camera.position.set(0, 0.65, 3.2);
    this.controls.target.set(0, 0, 0);
    this.controls.update();
  }

  updateGridVisibility() {
    if (this.grid) this.grid.visible = elements.showGrid.checked;
  }

  clearSplats() {
    if (this.splatLevels) {
      for (const level of Object.values(this.splatLevels)) {
        for (const splat of level) {
          this.scene.remove(splat);
          splat.dispose?.();
        }
      }
      this.splatLevels = null;
    } else if (this.splats) {
      for (const splat of this.splats) {
        this.scene.remove(splat);
        splat.dispose?.();
      }
    }
    this.splats = [];
  }

  installResizeObserver() {
    this.resizeObserver = new ResizeObserver(() => this.resize());
    this.resizeObserver.observe(elements.viewport);
  }

  dispose() {
    this.resizeObserver?.disconnect();
    if (window.__setDemoCameraDistance) delete window.__setDemoCameraDistance;
    this.renderer?.setAnimationLoop(null);
    this.controls?.dispose();
    this.clearSplats();
    this.spark?.dispose?.();
    this.renderer?.dispose();
    if (this.renderer?.domElement?.parentElement) this.renderer.domElement.remove();
    this.scene = null;
  }
}

class GaussianSplats3DRunner {
  constructor(app) {
    this.app = app;
    this.kind = "GaussianSplats3D 0.4.7";
  }

  async start(source) {
    this.dispose();
    const GaussianSplats3D = await import("@mkkellogg/gaussian-splats-3d");
    this.GaussianSplats3D = GaussianSplats3D;
    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(65, 1, 0.1, 500);
    this.camera.position.set(-1, -3.2, 4.8);
    this.camera.up.set(0, -1, -0.6).normalize();
    this.camera.lookAt(0, 0, 0);
    this.renderer = new THREE.WebGLRenderer({ antialias: false, powerPreference: "high-performance" });
    elements.viewport.appendChild(this.renderer.domElement);
    this.controls = new OrbitControls(this.camera, this.renderer.domElement);
    this.controls.enableDamping = true;
    this.viewer = new GaussianSplats3D.Viewer({
      selfDrivenMode: false,
      renderer: this.renderer,
      camera: this.camera,
      threeScene: this.scene,
      useBuiltInControls: false,
      ignoreDevicePixelRatio: false,
      gpuAcceleratedSort: false,
      sharedMemoryForWorkers: false,
      integerBasedSort: true,
      halfPrecisionCovariancesOnGPU: true,
      dynamicScene: elements.animationMode.value !== "static",
      renderMode: GaussianSplats3D.RenderMode.Always,
      sceneRevealMode: GaussianSplats3D.SceneRevealMode.Instant,
      logLevel: GaussianSplats3D.LogLevel.None,
      sphericalHarmonicsDegree: 0,
      enableOptionalEffects: false,
    });
    this.resize();
    this.installResizeObserver();
    await this.loadSource(source);
    this.animate();
    this.app.reportRenderer(this.renderer, this.kind);
  }

  async loadSource(source) {
    if (source.type === "file") {
      throw new Error("GaussianSplats3D baseline path currently loads URLs. Use Spark for local files.");
    }
    const started = performance.now();
    setStatus("Loading", "warn");
    await this.viewer.addSplatScene(source.url, {
      showLoadingUI: false,
      progressiveLoad: true,
      splatAlphaRemovalThreshold: 5,
      rotation: [0, 0, 0, 1],
      scale: [1, 1, 1],
      position: [0, 0, 0],
    });
    this.app.loadMs = performance.now() - started;
    elements.loadMetric.textContent = `${this.app.loadMs.toFixed(0)} ms`;
    elements.assetMetric.textContent = sourceLabel(source);
    elements.modeMetric.textContent = `${this.kind} / ${modeLabel(elements.animationMode.value)}`;
    setStatus("Ready", "good");
  }

  animate() {
    const update = () => {
      this.raf = requestAnimationFrame(update);
      this.controls.update();
      this.viewer.update();
      this.viewer.render();
      this.app.stats.frame();
      this.app.updateResolution(this.renderer);
      this.app.updateCameraLoad(this.camera, this.controls.target, 1, Number(elements.dprScale.value), Number(elements.stdDev.value), "external");
    };
    update();
  }

  resize() {
    const rect = elements.viewport.getBoundingClientRect();
    const dpr = Math.min(window.devicePixelRatio || 1, 2) * Number(elements.dprScale.value);
    this.camera.aspect = Math.max(1, rect.width) / Math.max(1, rect.height);
    this.camera.updateProjectionMatrix();
    this.renderer.setPixelRatio(dpr);
    this.renderer.setSize(rect.width, rect.height, false);
  }

  resetCamera() {
    this.camera.position.set(-1, -3.2, 4.8);
    this.controls.target.set(0, 0, 0);
    this.controls.update();
  }

  installResizeObserver() {
    this.resizeObserver = new ResizeObserver(() => this.resize());
    this.resizeObserver.observe(elements.viewport);
  }

  dispose() {
    if (this.raf) cancelAnimationFrame(this.raf);
    this.resizeObserver?.disconnect();
    this.controls?.dispose();
    this.viewer?.dispose?.();
    this.renderer?.dispose();
    if (this.renderer?.domElement?.parentElement) this.renderer.domElement.remove();
  }
}

class App {
  constructor() {
    this.stats = new FrameStats();
    this.clock = new THREE.Clock();
    this.currentSource = { type: "url", url: DEFAULT_URL };
    this.runner = null;
    this.loadMs = 0;
  }

  async boot() {
    bindUi(this);
    reflectSliderValues();
    reflectMethodNote();
    await this.switchRenderer();
  }

  async switchRenderer(source = this.currentSource) {
    setStatus("Switching", "warn");
    if (isProceduralMode(elements.animationMode.value) && elements.rendererSelect.value !== "spark") {
      elements.rendererSelect.value = "spark";
      logLine("info,procedural_4d_demos_use_spark_renderer");
    }
    this.runner?.dispose();
    elements.viewport.replaceChildren();
    this.clock = new THREE.Clock();
    this.runner = elements.rendererSelect.value === "spark" ? new SparkRunner(this) : new GaussianSplats3DRunner(this);
    try {
      await this.runner.start(source);
    } catch (error) {
      console.error(error);
      setStatus("Error", "bad");
      logLine(`error,${error.message}`);
    }
  }

  async loadUrl() {
    elements.animationMode.value = "static";
    reflectMethodNote();
    this.currentSource = { type: "url", url: elements.assetUrl.value.trim() || DEFAULT_URL };
    await this.switchRenderer(this.currentSource);
  }

  async loadFile(file) {
    const bytes = await file.arrayBuffer();
    this.currentSource = { type: "file", name: file.name, bytes };
    elements.rendererSelect.value = "spark";
    elements.animationMode.value = "static";
    reflectMethodNote();
    await this.switchRenderer(this.currentSource);
  }

  async applySettings() {
    reflectSliderValues();
    await this.switchRenderer(this.currentSource);
  }

  reportRenderer(renderer, kind) {
    const gl = renderer.getContext();
    const debug = gl.getExtension("WEBGL_debug_renderer_info");
    const gpu = debug ? gl.getParameter(debug.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER);
    elements.gpuMetric.textContent = gpu || "Unknown";
    elements.modeMetric.textContent = `${kind} / ${modeLabel(elements.animationMode.value)}`;
  }

  reportProgress(event) {
    if (!event?.lengthComputable) return;
    const pct = Math.round((event.loaded / event.total) * 100);
    setStatus(`Loading ${pct}%`, "warn");
  }

  updateResolution(renderer) {
    const size = renderer.getSize(new THREE.Vector2());
    elements.resolutionMetric.textContent = `${Math.round(size.x)} x ${Math.round(size.y)} @ ${renderer.getPixelRatio().toFixed(2)} DPR`;
  }

  updateCameraLoad(camera, target, qualityFactor, baseDpr, baseStdDev, lodName) {
    const distance = camera.position.distanceTo(target);
    const overdraw = estimateOverdrawPressure(distance, qualityFactor, baseDpr, baseStdDev, lodName);
    elements.cameraMetric.textContent = `${distance.toFixed(2)} m`;
    elements.overdrawMetric.textContent = `${overdraw.label} ${overdraw.value.toFixed(1)}x raw / ${overdraw.adapted.toFixed(1)}x`;
    elements.lodMetric.textContent = lodName || "-";
  }
}

function bindUi(app) {
  elements.loadUrlButton.addEventListener("click", () => app.loadUrl());
  elements.assetFile.addEventListener("change", (event) => {
    const file = event.target.files?.[0];
    if (file) app.loadFile(file);
  });
  elements.rendererSelect.addEventListener("change", () => app.switchRenderer());
  elements.animationMode.addEventListener("change", () => {
    reflectMethodNote();
    app.switchRenderer();
  });
  elements.workloadScale.addEventListener("change", () => {
    if (isProceduralMode(elements.animationMode.value)) app.switchRenderer();
  });
  elements.applyButton.addEventListener("click", () => app.applySettings());
  elements.resetCameraButton.addEventListener("click", () => app.runner?.resetCamera());
  elements.runBenchmarkButton.addEventListener("click", () => app.stats.startBenchmark(10000));
  elements.showGrid.addEventListener("change", () => app.runner?.updateGridVisibility?.());
  for (const element of [elements.dprScale, elements.lodScale, elements.stdDev]) {
    element.addEventListener("input", reflectSliderValues);
  }
}

function readSettings() {
  return {
    lodScale: Number(elements.lodScale.value),
    maxStdDev: Number(elements.stdDev.value),
    sortRadial: elements.sortRadial.checked,
    enableLod: elements.enableLod.checked,
  };
}

function reflectSliderValues() {
  elements.dprValue.textContent = `${Number(elements.dprScale.value).toFixed(2)}x`;
  elements.lodValue.textContent = `${Number(elements.lodScale.value).toFixed(2)}x`;
  elements.stdDevValue.textContent = Number(elements.stdDev.value).toFixed(2);
}

function reflectMethodNote() {
  elements.methodNote.textContent = FOUR_D_NOTES[elements.animationMode.value] || "";
}

function currentWorkload() {
  return WORKLOADS[elements.workloadScale.value] || WORKLOADS.medium;
}

function formatCount(value) {
  if (value >= 1000000) return `${(value / 1000000).toFixed(1)}M`;
  if (value >= 1000) return `${(value / 1000).toFixed(value >= 10000 ? 0 : 1)}k`;
  return String(value);
}

function formatMB(bytes) {
  return `${(bytes / 1048576).toFixed(bytes >= 10485760 ? 1 : 2)} MB`;
}

function estimateOverdrawPressure(distance, qualityFactor, baseDpr, baseStdDev, lodName) {
  const normalizedDistance = Math.max(0.25, distance);
  const pressure = (baseDpr * baseStdDev) ** 2 / (normalizedDistance * normalizedDistance);
  const lodFactor = lodName === "macro" ? 0.022 : lodName === "close" ? 0.112 : 1;
  const adapted = ((baseDpr * qualityFactor * baseStdDev) ** 2 / (normalizedDistance * normalizedDistance)) * lodFactor;
  let label = "low";
  if (pressure > 4) label = "high";
  else if (pressure > 1.8) label = "med";
  return { value: pressure, adapted, label };
}

function maxFrameSplats(frames) {
  return frames.reduce((max, frame) => Math.max(max, frame.length), 0);
}

function isProceduralMode(mode) {
  return ["c4dgs", "deformation", "native4d"].includes(mode) || (mode === "sequence" && !getTypedSequenceUrls().length);
}

function modeLabel(mode) {
  const labels = {
    c4dgs: "C4DGS cluster-palette asset",
    deformation: "canonical deformation 4DGS",
    native4d: "native XYZT slice",
    sequence: "frame sequence 4D",
    static: "static 3DGS",
    transform: "rigid transform",
  };
  return labels[mode] || mode;
}

function getSequenceUrls(source) {
  const urls = getTypedSequenceUrls();
  if (urls.length) return urls;
  return source.type === "url" ? [source.url] : [];
}

function getTypedSequenceUrls() {
  return elements.sequenceUrls.value
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);
}

function sourceLabel(source) {
  if (source.type === "file") return source.name;
  try {
    return new URL(source.url).pathname.split("/").pop() || source.url;
  } catch {
    return source.url;
  }
}

function summarize(samples) {
  if (!samples.length) return { avg: 0, p95: 0, fps: 0 };
  const avg = samples.reduce((sum, value) => sum + value, 0) / samples.length;
  const sorted = samples.slice().sort((a, b) => a - b);
  const p95 = sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * 0.95))];
  return { avg, p95, fps: 1000 / avg };
}

function setStatus(text, tone = "") {
  elements.statusBadge.textContent = text;
  elements.statusBadge.className = `status ${tone}`.trim();
}

function logLine(line) {
  elements.benchmarkLog.value += `${line}\n`;
  elements.benchmarkLog.scrollTop = elements.benchmarkLog.scrollHeight;
}

new App().boot();
