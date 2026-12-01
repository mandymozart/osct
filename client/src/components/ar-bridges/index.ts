// <ar-bridge>: the one bridge between the game state and the AR scene (./ar)
export * from "./ar-bridge";
// The scene runtime's variables once the AR chunk is loaded – read by the entry view's texts
export { sceneVariables } from "./lazy-ar-scene";
// Scenes kept loaded around the current one – read by the scene, changed in the debug overlay
export { cyclePreparedSceneRange, getPreparedSceneRange, getPreparedWindowSetting, getStoredWindowSetting, getWindowOverride, setWindowOverride } from "./utils";
// What the tracker holds in the engine, and the engine load test – read by the debug overlay and panels
export * from "@engine/utils/tracker-debug";
export * from "@engine/utils/camera-debug";
export * from "@engine/utils/camera-request";
// The recognition path on this device (#306) – the preloader, the debug overlay and the load test report
export * from "@engine/utils/recognition-setting";
// KTX2 for WebGL textures on this device (#302): the debug overlay's switch, the preloader's choice (three-free)
export { getKtx2Mode, ktx2Enabled, setKtx2Mode, type Ktx2Mode } from "@engine/scene/ktx2-switch";
