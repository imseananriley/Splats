# 4DGS Engine Bench Viewer

Local browser benchmark harness for comparing practical Gaussian splat runtime options.

## Setup

Requires [pnpm](https://pnpm.io/installation).

```bash
pnpm install
```

## Dev

```bash
pnpm dev
```

Opens at `http://localhost:5173` with HMR. The port can be changed via `--port`.

Vite sets cross-origin isolation headers (COOP/COEP) required by splat renderers that use workers or shared memory.

## Build

```bash
pnpm build     # outputs to dist/
pnpm preview   # preview the production build
```

## Dependencies

All runtime deps are managed via pnpm — no CDN importmaps:

- `three` — 3D scene graph and WebGL rendering
- `@sparkjsdev/spark` — WebGL2 Gaussian splat renderer with LoD controls
- `@mkkellogg/gaussian-splats-3d` — Three.js-based splat viewer baseline

## Included Runtime Paths

- Spark 2.1 WebGL2 renderer. This is the recommended path for an engine prototype because it is actively maintained, supports common splat formats, integrates with Three.js, and exposes Level-of-Detail controls.
- GaussianSplats3D 0.4.7 baseline. This is useful for comparing the older Three.js viewer architecture and CPU/WASM sorting behavior.

## 4D Demonstrations

- `C4DGS asset runtime`: loads `examples/actor_walk.c4dgs.json`, validates the manifest, estimates runtime memory, generates canonical actor splats, assigns cluster-palette bindings, and plays a walk-style clip.
- `Canonical 3DGS + deformation field`: generates a rest-pose splat sheet and applies a time-conditioned deformation field to every frame.
- `Native XYZT Gaussian time slice`: generates 4D primitives with temporal covariance, then renders a moving time slice through that distribution.
- `Baked frame-sequence 4D playback`: generates separate per-frame splat sets to model the volumetric-video style path used by many practical 4D playback systems.
- External static and rigid-transform modes remain available as 3DGS baselines.

## Asset Type Exploration

See [docs/canonical-deformation-asset.md](docs/canonical-deformation-asset.md) for the proposed `C4DGS` asset type. The short version: keep canonical splats in an existing payload format such as SPZ, SOG, RAD, or glTF Gaussian splats, then add deformation bindings, clips, LOD remaps, collision proxies, semantic masks, and streaming policy as engine-level chunks.

An example manifest lives at [examples/actor_walk.c4dgs.json](examples/actor_walk.c4dgs.json).

## Benchmark Controls

- `DPR`: render resolution multiplier. This is usually the highest-impact knob on laptop GPUs.
- `Workload`: generated visible splats per frame. Use `High` or `Extreme` to make the methods meaningfully stress GPU fill, sorting, and upload paths.
- `LoD scale`: Spark detail target multiplier.
- `Max std dev`: Gaussian kernel extent. Lower values reduce overdraw and can improve FPS at some quality cost.
- `Radial sort`: compares stable radial sorting against depth sorting.
- `Adaptive quality`: reduces effective DPR and splat kernel extent as the camera gets very close to the asset. This targets the zoom-in slowdown caused by screen-space alpha overdraw.
- `Auto close LOD`: swaps generated procedural/C4DGS demos to lower-density, smaller-radius close-up LODs. This is the stronger mitigation for aggressive zoom-in stalls.
- `4D Method`: selects the current representation or baseline.

The benchmark panel includes `Camera`, `Overdraw`, and `LOD` metrics. `Overdraw` reports raw pressure first, then effective pressure after adaptive quality and close-up LOD.

Use `Run 10s` after each change. The log records FPS, average frame time, p95 frame time, and frame count.
