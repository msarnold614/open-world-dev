# Dustline — Off-road simulator

An offline-ready, browser-based 3D off-road driving simulator built with Three.js and Rapier. It generates a rolling desert trail, physics colliders, rocks, trees, and checkpoints locally; the animated truck model and its attribution are bundled in `public/assets`.

## Run locally

```sh
npm install
npm run dev
```

Open the local URL printed by Vite. After dependencies are installed, the app does not request models, textures, fonts, or other assets from the network.

## Controls

- **W / A / S / D** or **arrow keys** — accelerate, steer, and reverse
- **Space** — brake
- **Shift** — boost
- **C** — switch chase / hood camera
- **R** — reset the vehicle
- Touch controls are available on small screens.

## Vehicle asset

`public/assets/offroad-truck.glb` is the animated **Cesium Milk Truck** from the Khronos Group's [glTF Sample Assets](https://github.com/KhronosGroup/glTF-Sample-Assets/tree/main/Models/CesiumMilkTruck). It is distributed under **Creative Commons Attribution 4.0 International**; the accompanying attribution and license files are in `public/assets`.
