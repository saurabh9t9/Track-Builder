import React, {
  forwardRef,
  useCallback,
  useEffect,
  useImperativeHandle,
  useRef,
  useState,
} from 'react';
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { TransformControls } from 'three/addons/controls/TransformControls.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { RectAreaLightUniformsLib } from 'three/addons/lights/RectAreaLightUniformsLib.js';
import type {
  AppStage,
  CameraPreset,
  DriveTelemetry,
  EnvironmentConfig,
  PlacedProp,
  TrackConfig,
  TransformMode,
  TransformSpace,
} from '../types/track';
import { buildTrackSceneObjects, type BuiltTrackResult } from '../engine/trackBuilder';
import { glbFactory } from '../engine/glbFactory';
import {
  buildWorldOBBs,
  extractLocalColliders,
  getCachedLocalColliders,
  resolveCarPhysicsCollisions,
  resolvePropPlacementAndBounds,
  sampleTrackSurfaceAt,
  WORLD_BOUNDARY_RADIUS,
  type WorldOBB,
} from '../engine/physicsColliders';
import { findClosestTrackSample } from '../utils/spline';
import { Camera, ChevronLeft, ChevronRight, RotateCcw, Square } from 'lucide-react';

export interface Viewport3DHandle {
  triggerCameraPreset: (preset: CameraPreset) => void;
  resetCarToStart: () => void;
}

interface Viewport3DProps {
  stage: AppStage;
  track: TrackConfig;
  environment: EnvironmentConfig;
  propsList: PlacedProp[];
  selectedPropId: string | null;
  placementAssetId: string | null;
  transformMode: TransformMode;
  transformSpace: TransformSpace;
  freeBlendMode: boolean;
  onSelectProp: (id: string | null) => void;
  onPlaceAssetAt: (
    assetId: string,
    position: [number, number, number],
    rotationY: number,
  ) => void;
  onExitDrive?: () => void;
  onCommitPropTransform: (
    instanceId: string,
    position: [number, number, number],
    rotation: [number, number, number],
    scale: [number, number, number],
  ) => void;
  onLiveTransformChange?: (
    position: [number, number, number],
    rotation: [number, number, number],
    scale: [number, number, number],
  ) => void;
  onTelemetryUpdate?: (telemetry: DriveTelemetry) => void;
}

// Module-level reusable math helpers to prevent GC allocations in the render loop
const _vec3A = new THREE.Vector3();
const _vec3B = new THREE.Vector3();
const _vec3C = new THREE.Vector3();
const _pointer = new THREE.Vector2();

function detectSoftwareGl(): boolean {
  try {
    const gl = document.createElement('canvas').getContext('webgl2');
    if (!gl) return true;
    const ext = gl.getExtension('WEBGL_debug_renderer_info');
    const param = ext ? ext.UNMASKED_RENDERER_WEBGL : gl.RENDERER;
    const gpu = String(gl.getParameter(param));
    gl.getExtension('WEBGL_lose_context')?.loseContext();
    return /SwiftShader|llvmpipe|softpipe|Software|Basic Render/i.test(gpu);
  } catch {
    return false;
  }
}

function getLightingPalette(env: EnvironmentConfig) {
  switch (env.lightingPreset) {
    case 'sunset':
      return {
        sky: 0x3b263c,
        fog: 0x4b2f42,
        sunColor: 0xffa65c,
        sunIntensity: 2.2,
        hemiSky: 0xffb38a,
        hemiGround: 0x261d2e,
        hemiIntensity: 0.75,
        envIntensity: 0.7,
      };
    case 'night':
      return {
        sky: 0x070b14,
        fog: 0x080d18,
        sunColor: 0x80a8ff,
        sunIntensity: 0.72,
        hemiSky: 0x2c4270,
        hemiGround: 0x0b0f17,
        hemiIntensity: 0.52,
        envIntensity: 0.42,
      };
    case 'overcast':
      return {
        sky: 0x8896a8,
        fog: 0x8d9bad,
        sunColor: 0xe2e8f0,
        sunIntensity: 1.05,
        hemiSky: 0xcbd5e1,
        hemiGround: 0x334155,
        hemiIntensity: 1.05,
        envIntensity: 0.85,
      };
    case 'studio':
      return {
        sky: 0x1a1f29,
        fog: 0x1a1f29,
        sunColor: 0xfff8ed,
        sunIntensity: 1.85,
        hemiSky: 0xdbeafe,
        hemiGround: 0x1e293b,
        hemiIntensity: 0.9,
        envIntensity: 1.1,
      };
    case 'day':
    default:
      return {
        sky: 0x7db2e8,
        fog: 0x89bae8,
        sunColor: 0xfff3db,
        sunIntensity: 2.35,
        hemiSky: 0xa5d8ff,
        hemiGround: 0x3b4d2b,
        hemiIntensity: 0.88,
        envIntensity: 0.95,
      };
  }
}

export const Viewport3D = forwardRef<Viewport3DHandle, Viewport3DProps>(
  (
    {
      stage,
      track,
      environment,
      propsList,
      selectedPropId,
      placementAssetId,
      transformMode,
      transformSpace,
      freeBlendMode,
      onSelectProp,
      onPlaceAssetAt,
      onCommitPropTransform,
      onLiveTransformChange,
      onTelemetryUpdate,
      onExitDrive,
    },
    ref,
  ) => {
    const mountRef = useRef<HTMLDivElement>(null);
    const [webglLost, setWebglLost] = useState(false);
    const [driveCamMode, setDriveCamMode] = useState<'chase' | 'hood'>('chase');

    // Mutable refs so callbacks & WebGL loop never tear down the renderer
    const stageRef = useRef(stage);
    stageRef.current = stage;
    const selectedPropIdRef = useRef(selectedPropId);
    selectedPropIdRef.current = selectedPropId;
    const placementAssetIdRef = useRef(placementAssetId);
    placementAssetIdRef.current = placementAssetId;
    const trackRef = useRef(track);
    trackRef.current = track;
    const envRef = useRef(environment);
    envRef.current = environment;
    const driveCamModeRef = useRef(driveCamMode);
    driveCamModeRef.current = driveCamMode;
    const freeBlendRef = useRef(freeBlendMode);
    freeBlendRef.current = freeBlendMode;
    const worldBoxesRef = useRef<WorldOBB[]>([]);

    const callbacksRef = useRef({
      onSelectProp,
      onPlaceAssetAt,
      onCommitPropTransform,
      onLiveTransformChange,
      onTelemetryUpdate,
    });
    callbacksRef.current = {
      onSelectProp,
      onPlaceAssetAt,
      onCommitPropTransform,
      onLiveTransformChange,
      onTelemetryUpdate,
    };

    // Scene engine refs
    const engineRef = useRef<{
      isSoftwareGl: boolean;
      scene: THREE.Scene;
      camera: THREE.PerspectiveCamera;
      renderer: THREE.WebGLRenderer;
      orbit: OrbitControls;
      transform: TransformControls;
      keyLight: THREE.DirectionalLight;
      hemiLight: THREE.HemisphereLight;
      rimLight: THREE.DirectionalLight;
      softboxes: THREE.RectAreaLight[];
      propsGroup: THREE.Group;
      propNodes: Map<string, THREE.Group>;
      selectionRing: THREE.Mesh;
      boundaryLoop: THREE.LineLoop;
      trackBuilt: BuiltTrackResult | null;
      requestRender: () => void;
      camTransition: {
        active: boolean;
        pos: THREE.Vector3;
        target: THREE.Vector3;
      };
      // Drive mode state
      carGroup: THREE.Group | null;
      carHeadlight: THREE.SpotLight | null;
      carState: {
        pos: THREE.Vector3;
        velY: number;
        yaw: number;
        pitch: number;
        roll: number;
        grounded: boolean;
        speed: number;
        steerAngle: number;
        lap: number;
        lapStartTime: number;
        bestLapMs: number | null;
        checkpointMask: number; // bits 1,2,4 for 25%,50%,75%
        lastIndex: number;
      };
      keys: Record<string, boolean>;
      touchInput: {
        throttle: boolean;
        brake: boolean;
        left: boolean;
        right: boolean;
      };
    } | null>(null);

    const setTouchFlag = useCallback(
      (key: 'throttle' | 'brake' | 'left' | 'right', val: boolean) => {
        if (engineRef.current) {
          engineRef.current.touchInput[key] = val;
        }
      },
      [],
    );

    const resetCarToStart = useCallback(() => {
      const eng = engineRef.current;
      if (!eng || !eng.trackBuilt || eng.trackBuilt.lut.length === 0) return;
      const start = eng.trackBuilt.lut[0];
      const surf = sampleTrackSurfaceAt(
        start.position.x,
        start.position.z,
        eng.trackBuilt.lut,
        trackRef.current.width,
        trackRef.current.curbStyle !== 'none',
        start.position.y,
      );
      eng.carState.pos.set(start.position.x, surf.height, start.position.z);
      eng.carState.velY = 0;
      eng.carState.yaw = Math.atan2(start.tangent.x, start.tangent.z);
      eng.carState.pitch = -Math.asin(THREE.MathUtils.clamp(start.tangent.y, -0.5, 0.5));
      eng.carState.roll = 0;
      eng.carState.grounded = true;
      eng.carState.speed = 0;
      eng.carState.steerAngle = 0;
      eng.carState.checkpointMask = 0;
      eng.carState.lapStartTime = performance.now();
      eng.carState.lastIndex = 0;

      if (eng.carGroup) {
        eng.carGroup.position.copy(eng.carState.pos);
        eng.carGroup.rotation.order = 'YXZ';
        eng.carGroup.rotation.set(eng.carState.pitch, eng.carState.yaw, 0);
      }
      eng.requestRender();
    }, []);

    const triggerCameraPreset = useCallback((preset: CameraPreset) => {
      const eng = engineRef.current;
      if (!eng) return;

      // Measure actual track bounding box for exact framing
      let cx = 0;
      let cy = 0;
      let cz = 0;
      let radius = trackRef.current.worldScale || 110;
      if (eng.trackBuilt) {
        const box = new THREE.Box3().setFromObject(eng.trackBuilt.roadMesh);
        if (!box.isEmpty()) {
          const center = new THREE.Vector3();
          const size = new THREE.Vector3();
          box.getCenter(center);
          box.getSize(size);
          cx = center.x;
          cy = center.y;
          cz = center.z;
          radius = Math.max(35, Math.max(size.x, size.z) * 0.55);
        }
      }

      if (preset === 'top') {
        eng.camTransition.pos.set(cx, cy + radius * 2.25, cz + 0.01);
        eng.camTransition.target.set(cx, cy, cz);
        eng.camTransition.active = true;
      } else if (preset === 'side') {
        eng.camTransition.pos.set(cx + radius * 1.55, cy + radius * 0.28, cz);
        eng.camTransition.target.set(cx, cy, cz);
        eng.camTransition.active = true;
      } else if (preset === 'front') {
        eng.camTransition.pos.set(cx, cy + radius * 0.34, cz + radius * 1.55);
        eng.camTransition.target.set(cx, cy, cz);
        eng.camTransition.active = true;
      } else if (preset === 'trackside') {
        const lut = eng.trackBuilt?.lut;
        if (lut && lut.length > 10) {
          const s0 = lut[0];
          const sAhead = lut[Math.min(lut.length - 1, 14)];
          eng.camTransition.pos
            .copy(s0.position)
            .addScaledVector(s0.right, trackRef.current.width * 0.95)
            .add(new THREE.Vector3(0, 6.5, 0));
          eng.camTransition.target.copy(sAhead.position).add(new THREE.Vector3(0, 1.5, 0));
          eng.camTransition.active = true;
        }
      } else if (preset === 'focus' && selectedPropIdRef.current) {
        const node = eng.propNodes.get(selectedPropIdRef.current);
        if (node) {
          const box = new THREE.Box3().setFromObject(node);
          const center = new THREE.Vector3();
          const size = new THREE.Vector3();
          box.getCenter(center);
          box.getSize(size);
          const dist = Math.max(8, Math.max(size.x, size.y, size.z) * 2.2);
          eng.camTransition.pos.set(center.x + dist * 0.7, center.y + dist * 0.55, center.z + dist * 0.7);
          eng.camTransition.target.copy(center);
          eng.camTransition.active = true;
        }
      } else {
        // Default orbit overview framed tightly around the track
        eng.camTransition.pos.set(cx + radius * 0.95, cy + radius * 0.9, cz + radius * 1.15);
        eng.camTransition.target.set(cx, cy, cz);
        eng.camTransition.active = true;
      }
      eng.requestRender();
    }, []);

    useImperativeHandle(
      ref,
      () => ({
        triggerCameraPreset,
        resetCarToStart,
      }),
      [triggerCameraPreset, resetCarToStart],
    );

    // 1. Initialize Three.js WebGL Engine ONCE
    useEffect(() => {
      const container = mountRef.current;
      if (!container) return;

      const isSoftwareGl = detectSoftwareGl();
      const renderer = new THREE.WebGLRenderer({
        antialias: !isSoftwareGl,
        powerPreference: 'high-performance',
      });
      renderer.outputColorSpace = THREE.SRGBColorSpace;
      renderer.toneMapping = THREE.ACESFilmicToneMapping;
      renderer.toneMappingExposure = envRef.current.exposure;
      renderer.setPixelRatio(isSoftwareGl ? 1 : Math.min(window.devicePixelRatio || 1, 2));
      renderer.shadowMap.enabled = !isSoftwareGl;
      renderer.shadowMap.type = THREE.PCFSoftShadowMap;
      renderer.setSize(container.clientWidth || 1, container.clientHeight || 1);
      renderer.domElement.style.display = 'block';
      renderer.domElement.style.width = '100%';
      renderer.domElement.style.height = '100%';
      container.innerHTML = '';
      container.appendChild(renderer.domElement);

      const handleContextLost = (e: Event) => {
        e.preventDefault();
        setWebglLost(true);
      };
      const handleContextRestored = () => {
        setWebglLost(false);
      };
      renderer.domElement.addEventListener('webglcontextlost', handleContextLost);
      renderer.domElement.addEventListener('webglcontextrestored', handleContextRestored);

      const scene = new THREE.Scene();
      scene.background = new THREE.Color(0x7db2e8);
      scene.fog = new THREE.FogExp2(0x89bae8, envRef.current.fogDensity);

      // Studio PBR reflections via RoomEnvironment
      const pmremGenerator = new THREE.PMREMGenerator(renderer);
      const envTexture = pmremGenerator.fromScene(new RoomEnvironment(), 0.04).texture;
      scene.environment = envTexture;
      pmremGenerator.dispose();

      const camera = new THREE.PerspectiveCamera(
        50,
        (container.clientWidth || 1) / (container.clientHeight || 1),
        0.5,
        1800,
      );
      const initScale = trackRef.current.worldScale || 110;
      camera.position.set(initScale * 0.95, initScale * 0.85, initScale * 1.15);

      const orbit = new OrbitControls(camera, renderer.domElement);
      orbit.enableDamping = !isSoftwareGl;
      orbit.dampingFactor = 0.07;
      orbit.maxPolarAngle = Math.PI * 0.485;
      orbit.minDistance = 8;
      orbit.maxDistance = 680;
      orbit.target.set(0, 0, 0);

      // 3-Point Warm/Cool Lighting Rig
      const hemiLight = new THREE.HemisphereLight(0xa5d8ff, 0x3b4d2b, 0.88);
      hemiLight.position.set(0, 120, 0);
      scene.add(hemiLight);

      const keyLight = new THREE.DirectionalLight(0xfff3db, 2.35);
      keyLight.position.set(120, 140, 80);
      keyLight.castShadow = !isSoftwareGl;
      keyLight.shadow.mapSize.width = 2048;
      keyLight.shadow.mapSize.height = 2048;
      keyLight.shadow.camera.near = 10;
      keyLight.shadow.camera.far = 450;
      const d = 165;
      keyLight.shadow.camera.left = -d;
      keyLight.shadow.camera.right = d;
      keyLight.shadow.camera.top = d;
      keyLight.shadow.camera.bottom = -d;
      keyLight.shadow.bias = -0.0005;
      keyLight.shadow.normalBias = 0.02;
      scene.add(keyLight);

      const rimLight = new THREE.DirectionalLight(0x93c5fd, 0.65);
      rimLight.position.set(-100, 60, -110);
      scene.add(rimLight);

      // Optional Studio Softboxes (skipped on software WebGL)
      const softboxes: THREE.RectAreaLight[] = [];
      if (!isSoftwareGl) {
        RectAreaLightUniformsLib.init();
        const sb1 = new THREE.RectAreaLight(0xffffff, 2.5, 40, 20);
        sb1.position.set(0, 65, 90);
        sb1.lookAt(0, 0, 0);
        sb1.visible = envRef.current.lightingPreset === 'studio';
        scene.add(sb1);
        softboxes.push(sb1);
      }

      // TransformControls gizmo
      const transform = new TransformControls(camera, renderer.domElement);
      transform.setSize(0.85);
      const gizmoHelper = transform.getHelper();
      scene.add(gizmoHelper);

      const propsGroup = new THREE.Group();
      propsGroup.name = 'PlacedGLBProps';
      scene.add(propsGroup);

      // Subtle selection ring on ground under selected prop
      const ringGeo = new THREE.RingGeometry(1.4, 1.75, 40);
      ringGeo.rotateX(-Math.PI / 2);
      const ringMat = new THREE.MeshBasicMaterial({
        color: 0xf59e0b,
        side: THREE.DoubleSide,
        transparent: true,
        opacity: 0.9,
        depthWrite: false,
      });
      const selectionRing = new THREE.Mesh(ringGeo, ringMat);
      selectionRing.visible = false;
      selectionRing.renderOrder = 2;
      scene.add(selectionRing);

      // Render scheduling (on-demand for Edit mode, continuous loop for Drive mode)
      let frameId = 0;
      let renderBusy = false;
      let renderDirty = false;
      let disposed = false;
      const clock = new THREE.Clock();

      function afterDraw(cb: () => void) {
        const gl = renderer.getContext() as WebGL2RenderingContext;
        const sync = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
        gl.flush();
        const poll = () => {
          if (disposed) return;
          const state = sync && gl.getSyncParameter(sync, gl.SYNC_STATUS);
          if (state === gl.UNSIGNALED) {
            frameId = window.setTimeout(poll, 5);
          } else {
            if (sync) gl.deleteSync(sync);
            frameId = window.setTimeout(cb, 80);
          }
        };
        frameId = window.setTimeout(poll, 5);
      }

      const camTransition = {
        active: false,
        pos: new THREE.Vector3(),
        target: new THREE.Vector3(),
      };

      const requestRender = () => {
        if (disposed || stageRef.current === 'drive') return;
        if (renderBusy) {
          renderDirty = true;
          return;
        }
        renderBusy = true;
        frameId = requestAnimationFrame(() => {
          if (disposed) return;
          renderDirty = false;
          const dt = Math.min(0.1, clock.getDelta());

          // Smooth damped camera preset transitions
          if (camTransition.active) {
            const lambda = 7.5;
            camera.position.x = THREE.MathUtils.damp(camera.position.x, camTransition.pos.x, lambda, dt);
            camera.position.y = THREE.MathUtils.damp(camera.position.y, camTransition.pos.y, lambda, dt);
            camera.position.z = THREE.MathUtils.damp(camera.position.z, camTransition.pos.z, lambda, dt);
            orbit.target.x = THREE.MathUtils.damp(orbit.target.x, camTransition.target.x, lambda, dt);
            orbit.target.y = THREE.MathUtils.damp(orbit.target.y, camTransition.target.y, lambda, dt);
            orbit.target.z = THREE.MathUtils.damp(orbit.target.z, camTransition.target.z, lambda, dt);

            if (
              camera.position.distanceTo(camTransition.pos) < 0.25 &&
              orbit.target.distanceTo(camTransition.target) < 0.15
            ) {
              camTransition.active = false;
            } else {
              renderDirty = true;
            }
          }

          orbit.update();
          renderer.render(scene, camera);

          const done = () => {
            renderBusy = false;
            if (renderDirty) requestRender();
          };
          if (isSoftwareGl) afterDraw(done);
          else done();
        });
      };

      orbit.addEventListener('start', () => {
        camTransition.active = false;
      });
      orbit.addEventListener('change', requestRender);

      // Visible subtle playable arena boundary perimeter at ±WORLD_BOUNDARY_RADIUS
      const b = WORLD_BOUNDARY_RADIUS;
      const boundaryGeo = new THREE.BufferGeometry().setFromPoints([
        new THREE.Vector3(-b, 0.14, -b),
        new THREE.Vector3(b, 0.14, -b),
        new THREE.Vector3(b, 0.14, b),
        new THREE.Vector3(-b, 0.14, b),
      ]);
      const boundaryMat = new THREE.LineBasicMaterial({
        color: 0xf59e0b,
        transparent: true,
        opacity: 0.35,
      });
      const boundaryLoop = new THREE.LineLoop(boundaryGeo, boundaryMat);
      scene.add(boundaryLoop);

      const enforceSolidObjectBounds = (obj: THREE.Object3D, followSurfaceOnXZ = false) => {
        const id = obj.userData.instanceId as string | undefined;
        const assetId = obj.userData.assetId as string | undefined;
        if (!id || !assetId) return;

        // Clamp scale up to 30x so custom GLBs can scale from tiny details to huge mountains
        obj.scale.x = THREE.MathUtils.clamp(obj.scale.x, 0.1, 30.0);
        obj.scale.y = THREE.MathUtils.clamp(obj.scale.y, 0.1, 30.0);
        obj.scale.z = THREE.MathUtils.clamp(obj.scale.z, 0.1, 30.0);

        const allowOverlap = Boolean(obj.userData.allowOverlap) || freeBlendRef.current;
        const allowSink = Boolean(obj.userData.allowSink) || freeBlendRef.current;

        const lut = engine.trackBuilt?.lut ?? [];
        const surf = sampleTrackSurfaceAt(
          obj.position.x,
          obj.position.z,
          lut,
          trackRef.current.width,
          trackRef.current.curbStyle !== 'none',
          obj.position.y,
        );

        const minY = allowSink ? -40 : surf.height;
        let targetY = obj.position.y;
        // When moving horizontally in solid mode, keep grounded props glued to road/ground height
        if (!allowSink && followSurfaceOnXZ && transform.axis !== 'Y' && targetY < surf.height + 3.2) {
          targetY = surf.height;
        }

        const localBoxes = getCachedLocalColliders(assetId);
        const others = allowOverlap
          ? []
          : worldBoxesRef.current.filter((wb) => wb.instanceId !== id);
        const resolved = resolvePropPlacementAndBounds(
          [obj.position.x, targetY, obj.position.z],
          obj.rotation.y,
          [obj.scale.x, obj.scale.y, obj.scale.z],
          localBoxes,
          others,
          minY,
          allowOverlap,
          engine.trackBuilt?.worldBoundaryRadius ?? WORLD_BOUNDARY_RADIUS,
        );
        const finalSurf = sampleTrackSurfaceAt(
          resolved[0],
          resolved[2],
          lut,
          trackRef.current.width,
          trackRef.current.curbStyle !== 'none',
          resolved[1],
        );
        const finalMinY = allowSink ? -40 : finalSurf.height;
        const finalY =
          !allowSink &&
          followSurfaceOnXZ &&
          transform.axis !== 'Y' &&
          resolved[1] < finalSurf.height + 3.2
            ? finalSurf.height
            : Math.max(finalMinY, resolved[1]);
        obj.position.set(resolved[0], finalY, resolved[2]);
      };

      transform.addEventListener('dragging-changed', (event) => {
        orbit.enabled = !event.value;
        if (!event.value && transform.object) {
          const obj = transform.object;
          enforceSolidObjectBounds(obj, transform.mode === 'translate');
          const id = obj.userData.instanceId as string | undefined;
          if (id) {
            callbacksRef.current.onCommitPropTransform(
              id,
              [obj.position.x, obj.position.y, obj.position.z],
              [obj.rotation.x, obj.rotation.y, obj.rotation.z],
              [obj.scale.x, obj.scale.y, obj.scale.z],
            );
          }
        }
        requestRender();
      });

      transform.addEventListener('objectChange', () => {
        const obj = transform.object;
        if (obj) {
          enforceSolidObjectBounds(obj, transform.mode === 'translate');
          selectionRing.position.set(obj.position.x, obj.position.y + 0.08, obj.position.z);
          callbacksRef.current.onLiveTransformChange?.(
            [obj.position.x, obj.position.y, obj.position.z],
            [obj.rotation.x, obj.rotation.y, obj.rotation.z],
            [obj.scale.x, obj.scale.y, obj.scale.z],
          );
        }
        requestRender();
      });

      const engine = {
        isSoftwareGl,
        scene,
        camera,
        renderer,
        orbit,
        transform,
        keyLight,
        hemiLight,
        rimLight,
        softboxes,
        propsGroup,
        propNodes: new Map<string, THREE.Group>(),
        selectionRing,
        boundaryLoop,
        trackBuilt: null as BuiltTrackResult | null,
        requestRender,
        camTransition,
        carGroup: null as THREE.Group | null,
        carHeadlight: null as THREE.SpotLight | null,
        carState: {
          pos: new THREE.Vector3(),
          velY: 0,
          yaw: 0,
          pitch: 0,
          roll: 0,
          grounded: true,
          speed: 0,
          steerAngle: 0,
          lap: 1,
          lapStartTime: performance.now(),
          bestLapMs: null as number | null,
          checkpointMask: 0,
          lastIndex: 0,
        },
        keys: {} as Record<string, boolean>,
        touchInput: {
          throttle: false,
          brake: false,
          left: false,
          right: false,
        },
      };
      engineRef.current = engine;

      // Resize observer for responsive mobile portrait / landscape / desktop resizing
      const resizeObserver = new ResizeObserver(() => {
        if (disposed || !container) return;
        const w = container.clientWidth;
        const h = container.clientHeight;
        if (w <= 0 || h <= 0) return;
        camera.aspect = w / h;
        camera.updateProjectionMatrix();
        renderer.setSize(w, h);
        requestRender();
      });
      resizeObserver.observe(container);

      // Raycasting for Click/Tap Selection and Asset Placement
      const raycaster = new THREE.Raycaster();
      let downX = 0;
      let downY = 0;

      const onPointerDown = (e: PointerEvent) => {
        downX = e.clientX;
        downY = e.clientY;
      };

      const onPointerUp = (e: PointerEvent) => {
        if (stageRef.current !== 'edit') return;
        // Ignore drags (orbit/gizmo drags)
        if (Math.hypot(e.clientX - downX, e.clientY - downY) > 6) return;
        if (transform.dragging) return;

        const rect = renderer.domElement.getBoundingClientRect();
        _pointer.x = ((e.clientX - rect.left) / rect.width) * 2 - 1;
        _pointer.y = -((e.clientY - rect.top) / rect.height) * 2 + 1;
        raycaster.setFromCamera(_pointer, camera);

        // If user has an asset selected in bottom dock for placement, drop it at hit point!
        if (placementAssetIdRef.current && engine.trackBuilt) {
          const hits = raycaster.intersectObjects(engine.trackBuilt.surfaceMeshes, false);
          if (hits.length > 0) {
            const p = hits[0].point;
            const surf = sampleTrackSurfaceAt(
              p.x,
              p.z,
              engine.trackBuilt.lut,
              trackRef.current.width,
              trackRef.current.curbStyle !== 'none',
              p.y,
            );
            let yaw = 0;
            const closest = findClosestTrackSample(p, engine.trackBuilt.lut);
            if (closest.distSq < Math.pow(trackRef.current.width + 20, 2)) {
              yaw = Math.atan2(closest.sample.tangent.x, closest.sample.tangent.z);
            }
            callbacksRef.current.onPlaceAssetAt(
              placementAssetIdRef.current,
              [p.x, Math.max(surf.height, p.y), p.z],
              yaw,
            );
            return;
          }
        }

        // Otherwise check if user clicked a placed GLB prop
        const propHits = raycaster.intersectObjects(propsGroup.children, true);
        if (propHits.length > 0) {
          let curr: THREE.Object3D | null = propHits[0].object;
          while (curr && !curr.userData.instanceId && curr !== propsGroup) {
            curr = curr.parent;
          }
          if (curr?.userData.instanceId) {
            callbacksRef.current.onSelectProp(curr.userData.instanceId as string);
            return;
          }
        }

        // Clicked empty ground/sky -> deselect
        callbacksRef.current.onSelectProp(null);
      };

      renderer.domElement.addEventListener('pointerdown', onPointerDown);
      renderer.domElement.addEventListener('pointerup', onPointerUp);

      // Keyboard events for Drive mode & Editor shortcuts
      const onKeyDown = (e: KeyboardEvent) => {
        engine.keys[e.code] = true;
        if (stageRef.current === 'drive' && e.code === 'KeyC') {
          setDriveCamMode((prev) => (prev === 'chase' ? 'hood' : 'chase'));
        }
        if (stageRef.current === 'drive' && e.code === 'KeyR') {
          resetCarToStart();
        }
      };
      const onKeyUp = (e: KeyboardEvent) => {
        engine.keys[e.code] = false;
      };
      window.addEventListener('keydown', onKeyDown);
      window.addEventListener('keyup', onKeyUp);

      if (!isSoftwareGl) {
        renderer.compile(scene, camera);
      }
      requestRender();

      return () => {
        disposed = true;
        cancelAnimationFrame(frameId);
        clearTimeout(frameId);
        resizeObserver.disconnect();
        renderer.domElement.removeEventListener('pointerdown', onPointerDown);
        renderer.domElement.removeEventListener('pointerup', onPointerUp);
        renderer.domElement.removeEventListener('webglcontextlost', handleContextLost);
        renderer.domElement.removeEventListener('webglcontextrestored', handleContextRestored);
        window.removeEventListener('keydown', onKeyDown);
        window.removeEventListener('keyup', onKeyUp);
        transform.dispose();
        orbit.dispose();
        boundaryLoop.geometry.dispose();
        boundaryMat.dispose();
        ringGeo.dispose();
        ringMat.dispose();
        envTexture.dispose();
        if (engine.trackBuilt) {
          engine.trackBuilt.dispose();
        }
        renderer.dispose();
        engineRef.current = null;
      };
    }, [resetCarToStart]);

    // 2. Rebuild Track Geometry when TrackConfig, Biome, or Horizon Mountains change
    const hasInitialFramedRef = useRef(false);
    useEffect(() => {
      const eng = engineRef.current;
      if (!eng) return;

      let cancelled = false;

      const rebuild = async () => {
        let customMountainTemplate: THREE.Group | null = null;
        if (environment.showMountains !== false && environment.mountainAssetId) {
          customMountainTemplate = await glbFactory.instantiateAsset(environment.mountainAssetId);
        }
        if (cancelled) return;

        if (eng.trackBuilt) {
          eng.scene.remove(eng.trackBuilt.group);
          eng.trackBuilt.dispose();
          eng.trackBuilt = null;
        }

        const built = buildTrackSceneObjects(
          track,
          environment.biome,
          eng.renderer.capabilities.getMaxAnisotropy(),
          {
            showMountains: environment.showMountains ?? true,
            mountainScale: environment.mountainScale ?? 1.0,
            mountainDistance: environment.mountainDistance ?? 385,
            customMountainTemplate,
          },
        );
        eng.scene.add(built.group);
        eng.trackBuilt = built;

        // Resize visible playable perimeter loop, camera bounds, orbit range & shadow frustum to match track length
        const b = built.worldBoundaryRadius;
        const nextBoundaryGeo = new THREE.BufferGeometry().setFromPoints([
          new THREE.Vector3(-b, 0.14, -b),
          new THREE.Vector3(b, 0.14, -b),
          new THREE.Vector3(b, 0.14, b),
          new THREE.Vector3(-b, 0.14, b),
        ]);
        eng.boundaryLoop.geometry.dispose();
        eng.boundaryLoop.geometry = nextBoundaryGeo;

        eng.orbit.maxDistance = Math.max(420, b * 1.65);
        eng.camera.far = Math.max(1800, built.surfaceSize * 1.6);
        eng.camera.updateProjectionMatrix();

        const shadowHalf = THREE.MathUtils.clamp(built.trackExtent * 1.2, 85, 520);
        eng.keyLight.shadow.camera.left = -shadowHalf;
        eng.keyLight.shadow.camera.right = shadowHalf;
        eng.keyLight.shadow.camera.top = shadowHalf;
        eng.keyLight.shadow.camera.bottom = -shadowHalf;
        eng.keyLight.shadow.camera.far = Math.max(450, shadowHalf * 3.5);
        eng.keyLight.shadow.camera.updateProjectionMatrix();

        const az = THREE.MathUtils.degToRad(envRef.current.sunAzimuth);
        const el = THREE.MathUtils.degToRad(envRef.current.sunElevation);
        const sunDist = Math.max(160, shadowHalf * 1.15);
        eng.keyLight.position.set(
          Math.cos(el) * Math.sin(az) * sunDist,
          Math.sin(el) * sunDist,
          Math.cos(el) * Math.cos(az) * sunDist,
        );

        // Auto-frame the camera on initial 3D entry so the track is immediately centered & visible
        if (!hasInitialFramedRef.current) {
          hasInitialFramedRef.current = true;
          const box = new THREE.Box3().setFromObject(built.roadMesh);
          if (!box.isEmpty()) {
            const center = new THREE.Vector3();
            const size = new THREE.Vector3();
            box.getCenter(center);
            box.getSize(size);
            const radius = Math.max(35, Math.max(size.x, size.z) * 0.55);
            eng.camera.position.set(
              center.x + radius * 0.95,
              center.y + radius * 0.9,
              center.z + radius * 1.15,
            );
            eng.orbit.target.copy(center);
            eng.orbit.update();
          }
        }

        eng.requestRender();
      };

      rebuild();
      return () => {
        cancelled = true;
      };
    }, [
      track,
      environment.biome,
      environment.showMountains,
      environment.mountainAssetId,
      environment.mountainScale,
      environment.mountainDistance,
    ]);

    // 3. Apply Flexible Lighting & Environment Changes dynamically
    useEffect(() => {
      const eng = engineRef.current;
      if (!eng) return;

      const pal = getLightingPalette(environment);
      eng.scene.background = new THREE.Color(pal.sky);
      eng.scene.fog = new THREE.FogExp2(pal.fog, environment.fogDensity);
      eng.scene.environmentIntensity = pal.envIntensity;
      eng.renderer.toneMappingExposure = environment.exposure;

      // Sun angle from azimuth & elevation (scaled to clear shadow frustum on long tracks)
      const az = THREE.MathUtils.degToRad(environment.sunAzimuth);
      const el = THREE.MathUtils.degToRad(environment.sunElevation);
      const shadowHalf = eng.trackBuilt
        ? THREE.MathUtils.clamp(eng.trackBuilt.trackExtent * 1.2, 85, 520)
        : 165;
      const dist = Math.max(160, shadowHalf * 1.15);
      eng.keyLight.position.set(
        Math.cos(el) * Math.sin(az) * dist,
        Math.sin(el) * dist,
        Math.cos(el) * Math.cos(az) * dist,
      );
      eng.keyLight.color.setHex(pal.sunColor);
      eng.keyLight.intensity = pal.sunIntensity;

      eng.hemiLight.color.setHex(pal.hemiSky);
      eng.hemiLight.groundColor.setHex(pal.hemiGround);
      eng.hemiLight.intensity = pal.hemiIntensity * environment.ambientBoost;

      eng.softboxes.forEach((sb) => {
        sb.visible = environment.lightingPreset === 'studio';
      });

      // Toggle emissive glow intensity on night/floodlit props
      const nightGlow = environment.lightingPreset === 'night' || environment.floodlightsOn;
      eng.propsGroup.traverse((obj) => {
        if ((obj as THREE.Mesh).isMesh) {
          const mesh = obj as THREE.Mesh;
          if (mesh.name === 'EmissiveNight' && mesh.material instanceof THREE.MeshStandardMaterial) {
            mesh.material.emissiveIntensity = nightGlow ? 2.4 : 0.7;
          }
        }
      });

      eng.requestRender();
    }, [environment]);

    // 4. Sync PlacedProp[] with Three.js GLB nodes
    useEffect(() => {
      const eng = engineRef.current;
      if (!eng) return;

      let cancelled = false;
      const incomingIds = new Set(propsList.map((p) => p.instanceId));

      // Remove deleted props
      for (const [id, node] of eng.propNodes.entries()) {
        if (!incomingIds.has(id)) {
          if (eng.transform.object === node) {
            eng.transform.detach();
          }
          eng.propsGroup.remove(node);
          eng.propNodes.delete(id);
        }
      }

      // Add new props or update existing transforms
      const syncAll = async () => {
        for (const prop of propsList) {
          if (cancelled) return;
          let node = eng.propNodes.get(prop.instanceId);
          if (!node) {
            const instantiated = await glbFactory.instantiateAsset(prop.assetId);
            if (!instantiated || cancelled) continue;
            node = instantiated;
            node.userData.instanceId = prop.instanceId;
            node.userData.assetId = prop.assetId;
            eng.propsGroup.add(node);
            eng.propNodes.set(prop.instanceId, node);

            // Apply night emissive boost if currently dark
            const nightGlow = envRef.current.lightingPreset === 'night' || envRef.current.floodlightsOn;
            node.traverse((obj) => {
              if ((obj as THREE.Mesh).isMesh && obj.name === 'EmissiveNight') {
                const mat = (obj as THREE.Mesh).material;
                if (mat instanceof THREE.MeshStandardMaterial) {
                  mat.emissiveIntensity = nightGlow ? 2.4 : 0.7;
                }
              }
            });
          }

          node.userData.allowOverlap = Boolean(prop.allowOverlap);
          node.userData.allowSink = Boolean(prop.allowSink);
          node.userData.solidPhysics = prop.solidPhysics !== false;
          node.position.set(prop.position[0], prop.position[1], prop.position[2]);
          node.rotation.set(prop.rotation[0], prop.rotation[1], prop.rotation[2]);
          node.scale.set(prop.scale[0], prop.scale[1], prop.scale[2]);
          extractLocalColliders(prop.assetId, node);
        }

        // Rebuild authoritative world-space solid OBB list for editor & drive collisions
        // (includes overlapped and partially sunk mountains/scenery unless solidPhysics === false!)
        const nextWorldBoxes: WorldOBB[] = [];
        for (const prop of propsList) {
          if (prop.solidPhysics === false) continue;
          const localBoxes = getCachedLocalColliders(prop.assetId);
          nextWorldBoxes.push(
            ...buildWorldOBBs(
              prop.instanceId,
              localBoxes,
              prop.position,
              prop.rotation[1],
              prop.scale,
            ),
          );
        }
        worldBoxesRef.current = nextWorldBoxes;

        // Re-sync gizmo attachment
        const selId = selectedPropIdRef.current;
        if (selId && stageRef.current === 'edit') {
          const target = eng.propNodes.get(selId);
          if (target) {
            eng.transform.attach(target);
            const meta = glbFactory.getAssetMeta(target.userData.assetId as string);
            const r = (meta?.footprintRadius ?? 2) * Math.max(target.scale.x, target.scale.z);
            eng.selectionRing.scale.setScalar(Math.max(0.7, r * 0.55));
            eng.selectionRing.position.set(target.position.x, target.position.y + 0.08, target.position.z);
            eng.selectionRing.visible = true;
          }
        } else {
          eng.transform.detach();
          eng.selectionRing.visible = false;
        }
        eng.requestRender();
      };

      syncAll();
      return () => {
        cancelled = true;
      };
    }, [propsList]);

    // 5. Sync TransformControls selection, mode, space & stage visibility
    useEffect(() => {
      const eng = engineRef.current;
      if (!eng) return;

      eng.transform.setMode(transformMode);
      eng.transform.setSpace(transformSpace);

      if (stage === 'edit' && selectedPropId) {
        const node = eng.propNodes.get(selectedPropId);
        if (node) {
          eng.transform.attach(node);
          const meta = glbFactory.getAssetMeta(node.userData.assetId as string);
          const r = (meta?.footprintRadius ?? 2) * Math.max(node.scale.x, node.scale.z);
          eng.selectionRing.scale.setScalar(Math.max(0.7, r * 0.55));
          eng.selectionRing.position.set(node.position.x, node.position.y + 0.08, node.position.z);
          eng.selectionRing.visible = true;
        }
      } else {
        eng.transform.detach();
        eng.selectionRing.visible = false;
      }

      eng.transform.getHelper().visible = stage === 'edit' && Boolean(selectedPropId);
      eng.orbit.enabled = stage === 'edit';
      eng.requestRender();
    }, [selectedPropId, transformMode, transformSpace, stage]);

    // 6. Test-Drive Mode Loop & Car Spawner
    useEffect(() => {
      const eng = engineRef.current;
      if (!eng) return;

      if (stage !== 'drive') {
        if (eng.carGroup) {
          eng.scene.remove(eng.carGroup);
          eng.carGroup = null;
          eng.carHeadlight = null;
        }
        eng.camera.fov = 50;
        eng.camera.updateProjectionMatrix();
        eng.requestRender();
        return;
      }

      let stopped = false;
      let driveFrameId = 0;
      const driveClock = new THREE.Clock();
      let lastTelemetryPush = 0;

      const afterDriveDraw = (cb: () => void) => {
        const gl = eng.renderer.getContext() as WebGL2RenderingContext;
        const sync = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
        gl.flush();
        const poll = () => {
          if (stopped) return;
          const state = sync && gl.getSyncParameter(sync, gl.SYNC_STATUS);
          if (state === gl.UNSIGNALED) {
            driveFrameId = window.setTimeout(poll, 5);
          } else {
            if (sync) gl.deleteSync(sync);
            driveFrameId = window.setTimeout(cb, 80);
          }
        };
        driveFrameId = window.setTimeout(poll, 5);
      };

      const startDrive = async () => {
        const car = await glbFactory.instantiateAsset('gt_race_car');
        if (!car || stopped) return;

        // Add car headlight SpotLight for night driving
        const headlight = new THREE.SpotLight(0xfffbeb, 55, 75, Math.PI / 5, 0.45, 1.5);
        headlight.position.set(0, 0.9, 2.1);
        const targetObj = new THREE.Object3D();
        targetObj.position.set(0, 0.3, 24);
        car.add(targetObj);
        headlight.target = targetObj;
        car.add(headlight);

        car.rotation.order = 'YXZ';
        eng.carGroup = car;
        eng.carHeadlight = headlight;
        eng.scene.add(car);

        // Place car at start/finish tangent
        eng.carState.lap = 1;
        eng.carState.bestLapMs = null;
        resetCarToStart();

        // Snap camera behind car immediately
        const lut = eng.trackBuilt?.lut;
        if (lut && lut.length > 0) {
          const s = lut[0];
          eng.camera.position
            .copy(s.position)
            .addScaledVector(s.tangent, -11)
            .add(new THREE.Vector3(0, 4.4, 0));
          eng.camera.lookAt(s.position.clone().addScaledVector(s.tangent, 12));
        }

        const tick = () => {
          if (stopped || stageRef.current !== 'drive') return;
          const dt = Math.min(0.05, Math.max(0.001, driveClock.getDelta()));
          const cs = eng.carState;

          // Inputs (keyboard + mobile touch)
          const gas =
            eng.keys['KeyW'] || eng.keys['ArrowUp'] || eng.touchInput.throttle;
          const brake =
            eng.keys['KeyS'] || eng.keys['ArrowDown'] || eng.touchInput.brake;
          const steerL =
            eng.keys['KeyA'] || eng.keys['ArrowLeft'] || eng.touchInput.left;
          const steerR =
            eng.keys['KeyD'] || eng.keys['ArrowRight'] || eng.touchInput.right;

          const lutPts = eng.trackBuilt?.lut ?? [];
          const trackW = trackRef.current.width;
          const hasCurbs = trackRef.current.curbStyle !== 'none';
          const steerInput = (steerL ? 1 : 0) - (steerR ? 1 : 0);

          let onTrack = true;
          let surfaceType: 'road' | 'curb' | 'shoulder' | 'terrain' = 'road';
          let targetPitch = 0;
          let targetRoll = 0;

          // 2x physics substeps for rock-solid hill/slope/curb & wall collision accuracy
          const substeps = 2;
          const subDt = dt / substeps;

          for (let step = 0; step < substeps; step++) {
            const fwdX = Math.sin(cs.yaw);
            const fwdZ = Math.cos(cs.yaw);
            // Right-handed: fwd x up = (-cos(yaw), 0, sin(yaw)) = (-fwdZ, 0, fwdX); Left = (+fwdZ, 0, -fwdX)
            const leftX = fwdZ;
            const leftZ = -fwdX;

            const preSurf = sampleTrackSurfaceAt(
              cs.pos.x,
              cs.pos.z,
              lutPts,
              trackW,
              hasCurbs,
              cs.pos.y,
            );
            surfaceType = preSurf.surfaceType;
            onTrack = surfaceType === 'road' || surfaceType === 'curb';

            // Sample 4 axle contact points to determine true surface pitch & cross-slope bank
            const frontSurf = sampleTrackSurfaceAt(
              cs.pos.x + fwdX * 1.35,
              cs.pos.z + fwdZ * 1.35,
              lutPts,
              trackW,
              hasCurbs,
              cs.pos.y,
            );
            const rearSurf = sampleTrackSurfaceAt(
              cs.pos.x - fwdX * 1.35,
              cs.pos.z - fwdZ * 1.35,
              lutPts,
              trackW,
              hasCurbs,
              cs.pos.y,
            );
            const leftSurf = sampleTrackSurfaceAt(
              cs.pos.x + leftX * 0.9,
              cs.pos.z + leftZ * 0.9,
              lutPts,
              trackW,
              hasCurbs,
              cs.pos.y,
            );
            const rightSurf = sampleTrackSurfaceAt(
              cs.pos.x - leftX * 0.9,
              cs.pos.z - leftZ * 0.9,
              lutPts,
              trackW,
              hasCurbs,
              cs.pos.y,
            );

            const slopeRatio = THREE.MathUtils.clamp((frontSurf.height - rearSurf.height) / 2.7, -0.55, 0.55);

            // Surface-dependent vehicle grip & dynamics
            const maxSpeed =
              surfaceType === 'road'
                ? 60
                : surfaceType === 'curb'
                  ? 57
                  : surfaceType === 'shoulder'
                    ? 40
                    : 28;
            const accel =
              surfaceType === 'road'
                ? 34
                : surfaceType === 'curb'
                  ? 31
                  : surfaceType === 'shoulder'
                    ? 22
                    : 17;

            if (cs.grounded) {
              // Gravity slows uphill climbs and boosts downhill descents naturally
              cs.speed -= slopeRatio * 14 * subDt;

              if (gas) {
                cs.speed += accel * subDt;
              } else if (brake) {
                cs.speed -= (cs.speed > 0 ? 46 : 19) * subDt;
              } else {
                const drag = onTrack ? 0.5 : 0.28;
                cs.speed *= Math.pow(drag, subDt);
              }

              if (!onTrack && Math.abs(cs.speed) > maxSpeed) {
                cs.speed = THREE.MathUtils.damp(cs.speed, Math.sign(cs.speed) * maxSpeed, 5.0, subDt);
              }
            } else {
              // Minimal aerodynamic drag while airborne
              cs.speed *= Math.pow(0.92, subDt);
            }
            cs.speed = THREE.MathUtils.clamp(cs.speed, -16, 66);

            const speedFactor = THREE.MathUtils.clamp(Math.abs(cs.speed) / 14, 0.2, 1.1);
            const turnSign = cs.speed >= -0.2 ? 1 : -1;
            const airTurnScale = cs.grounded ? 1 : 0.15;
            cs.steerAngle = THREE.MathUtils.damp(cs.steerAngle, steerInput * 2.15, 10, subDt);
            cs.yaw += cs.steerAngle * speedFactor * turnSign * airTurnScale * subDt;

            // Advance horizontal position along updated heading
            const nextFwdX = Math.sin(cs.yaw);
            const nextFwdZ = Math.cos(cs.yaw);
            cs.pos.x += nextFwdX * cs.speed * subDt;
            cs.pos.z += nextFwdZ * cs.speed * subDt;

            // Continuous post-move surface height & real vertical gravity physics
            const postSurf = sampleTrackSurfaceAt(
              cs.pos.x,
              cs.pos.z,
              lutPts,
              trackW,
              hasCurbs,
              cs.pos.y,
            );
            const prevY = cs.pos.y;
            const wasGrounded = cs.grounded;

            cs.velY -= 26 * subDt;
            cs.pos.y += cs.velY * subDt;

            if (cs.pos.y <= postSurf.height + 0.04) {
              if (wasGrounded && cs.velY <= 0 && prevY >= postSurf.height - 0.45) {
                // Transfer upward ramp velocity smoothly so fast crests feel physical
                const rampVelY = THREE.MathUtils.clamp((postSurf.height - prevY) / subDt, -10, 10);
                cs.pos.y = postSurf.height;
                cs.velY = Math.max(0, rampVelY * 0.42);
              } else {
                cs.pos.y = postSurf.height;
                cs.velY = 0;
              }
              cs.grounded = true;
            } else if (
              wasGrounded &&
              cs.pos.y - postSurf.height < 0.2 &&
              cs.velY <= 0 &&
              Math.abs(cs.speed) < 34
            ) {
              // Hug gentle downhill road crests at moderate speeds
              cs.pos.y = postSurf.height;
              cs.velY = 0;
              cs.grounded = true;
            } else {
              cs.grounded = false;
            }

            // Hard collisions against all placed GLB objects & arena perimeter
            const hit = resolveCarPhysicsCollisions(
              cs.pos,
              cs.yaw,
              cs.speed,
              worldBoxesRef.current,
              eng.trackBuilt?.worldBoundaryRadius ?? WORLD_BOUNDARY_RADIUS,
            );
            cs.speed = hit.speed;
            cs.yaw = hit.yaw;

            // Re-clamp Y after collision push-out in case car slid onto higher embankment/curb
            const safeSurf = sampleTrackSurfaceAt(
              cs.pos.x,
              cs.pos.z,
              lutPts,
              trackW,
              hasCurbs,
              cs.pos.y,
            );
            if (cs.pos.y < safeSurf.height) {
              cs.pos.y = safeSurf.height;
              if (cs.velY < 0) cs.velY = 0;
              cs.grounded = true;
            }
            surfaceType = safeSurf.surfaceType;
            onTrack = surfaceType === 'road' || surfaceType === 'curb';

            // Checkpoint & lap detection using continuous closestIndex
            if (lutPts.length > 0) {
              const n = lutPts.length;
              const normIdx = safeSurf.closestIndex / n;
              if (normIdx > 0.2 && normIdx < 0.38) cs.checkpointMask |= 1;
              if (normIdx > 0.45 && normIdx < 0.65) cs.checkpointMask |= 2;
              if (normIdx > 0.72 && normIdx < 0.9) cs.checkpointMask |= 4;

              if (cs.lastIndex > n * 0.85 && safeSurf.closestIndex < n * 0.15 && cs.checkpointMask === 7) {
                const now = performance.now();
                const lapTime = now - cs.lapStartTime;
                if (lapTime > 2500) {
                  cs.bestLapMs = cs.bestLapMs === null ? lapTime : Math.min(cs.bestLapMs, lapTime);
                  cs.lap += 1;
                  cs.lapStartTime = now;
                }
                cs.checkpointMask = 0;
              }
              cs.lastIndex = safeSurf.closestIndex;
            }

            // Compute target chassis pitch & bank roll from 4-wheel surface contact
            targetPitch = cs.grounded
              ? -Math.atan2(frontSurf.height - rearSurf.height, 2.7)
              : THREE.MathUtils.clamp(-cs.velY * 0.015, -0.35, 0.35);
            const bankRoll = cs.grounded ? Math.atan2(leftSurf.height - rightSurf.height, 1.8) : 0;
            const steerRoll = cs.grounded
              ? cs.steerAngle * 0.04 * Math.min(1, Math.abs(cs.speed) / 25)
              : 0;
            targetRoll = bankRoll + steerRoll;
          }

          cs.pitch = THREE.MathUtils.damp(cs.pitch, targetPitch, 14, dt);
          cs.roll = THREE.MathUtils.damp(cs.roll, targetRoll, 14, dt);

          // Subtle physical rumble on apex kerbs
          const kerbRumbleY =
            cs.grounded && surfaceType === 'curb' && Math.abs(cs.speed) > 4
              ? Math.sin(performance.now() * 0.09) * 0.025
              : 0;

          _vec3A.set(Math.sin(cs.yaw), 0, Math.cos(cs.yaw));
          if (eng.carGroup) {
            eng.carGroup.position.set(cs.pos.x, cs.pos.y + kerbRumbleY, cs.pos.z);
            eng.carGroup.rotation.set(cs.pitch, cs.yaw, cs.roll);
          }

          if (eng.carHeadlight) {
            const isDark = envRef.current.lightingPreset === 'night' || envRef.current.floodlightsOn;
            eng.carHeadlight.intensity = isDark ? 85 : 0;
          }

          // Camera Choreography (Chase or Hood) with terrain/road height clearance
          if (driveCamModeRef.current === 'hood') {
            _vec3B.copy(cs.pos).addScaledVector(_vec3A, 1.35).add(_vec3C.set(0, 1.38, 0));
            eng.camera.position.copy(_vec3B);
            _vec3C
              .copy(cs.pos)
              .addScaledVector(_vec3A, 28)
              .add(new THREE.Vector3(0, 0.9 - Math.sin(cs.pitch) * 14, 0));
            eng.camera.lookAt(_vec3C);
          } else {
            const chaseDist = 9.5 + Math.abs(cs.speed) * 0.06;
            const chaseHeight = 3.8 + Math.abs(cs.speed) * 0.015;
            _vec3B
              .copy(cs.pos)
              .addScaledVector(_vec3A, -chaseDist)
              .add(_vec3C.set(0, chaseHeight, 0));
            const camFloor = sampleTrackSurfaceAt(
              _vec3B.x,
              _vec3B.z,
              lutPts,
              trackW,
              hasCurbs,
              cs.pos.y,
            ).height;
            _vec3B.y = Math.max(_vec3B.y, camFloor + 1.5);

            eng.camera.position.x = THREE.MathUtils.damp(eng.camera.position.x, _vec3B.x, 8.5, dt);
            eng.camera.position.y = THREE.MathUtils.damp(eng.camera.position.y, _vec3B.y, 7.5, dt);
            eng.camera.position.z = THREE.MathUtils.damp(eng.camera.position.z, _vec3B.z, 8.5, dt);

            _vec3C.copy(cs.pos).addScaledVector(_vec3A, 10).add(new THREE.Vector3(0, 1.2, 0));
            eng.camera.lookAt(_vec3C);
          }

          // Subtle speed FOV widening
          const targetFov = 50 + (Math.abs(cs.speed) / 60) * 14;
          if (Math.abs(eng.camera.fov - targetFov) > 0.1) {
            eng.camera.fov = THREE.MathUtils.damp(eng.camera.fov, targetFov, 6, dt);
            eng.camera.updateProjectionMatrix();
          }

          eng.renderer.render(eng.scene, eng.camera);

          // Push HUD & minimap telemetry at ~20Hz to keep React overhead minimal
          const now = performance.now();
          if (now - lastTelemetryPush > 50) {
            lastTelemetryPush = now;
            callbacksRef.current.onTelemetryUpdate?.({
              speedKmh: Math.round(Math.abs(cs.speed) * 3.6),
              lap: cs.lap,
              currentLapMs: now - cs.lapStartTime,
              bestLapMs: cs.bestLapMs,
              onTrack,
              cameraMode: driveCamModeRef.current,
              playerX: cs.pos.x,
              playerZ: cs.pos.z,
              playerYaw: cs.yaw,
            });
          }

          if (eng.isSoftwareGl) afterDriveDraw(tick);
          else driveFrameId = requestAnimationFrame(tick);
        };

        driveFrameId = requestAnimationFrame(tick);
      };

      startDrive();

      return () => {
        stopped = true;
        cancelAnimationFrame(driveFrameId);
        clearTimeout(driveFrameId);
        if (eng.carGroup) {
          eng.scene.remove(eng.carGroup);
          eng.carGroup = null;
          eng.carHeadlight = null;
        }
      };
    }, [stage, resetCarToStart]);

    // Handle drag-and-drop from the bottom GLB dock onto the 3D viewport
    const handleDragOver = (e: React.DragEvent<HTMLDivElement>) => {
      if (e.dataTransfer.types.includes('application/x-apexforge-asset')) {
        e.preventDefault();
        e.dataTransfer.dropEffect = 'copy';
      }
    };

    const handleDrop = (e: React.DragEvent<HTMLDivElement>) => {
      const assetId = e.dataTransfer.getData('application/x-apexforge-asset');
      if (!assetId) return;
      e.preventDefault();
      const eng = engineRef.current;
      if (!eng || !eng.trackBuilt) return;

      const rect = eng.renderer.domElement.getBoundingClientRect();
      _pointer.x = ((e.clientX - rect.left) / rect.width) * 2 - 1;
      _pointer.y = -((e.clientY - rect.top) / rect.height) * 2 + 1;
      const ray = new THREE.Raycaster();
      ray.setFromCamera(_pointer, eng.camera);

      const hits = ray.intersectObjects(eng.trackBuilt.surfaceMeshes, false);
      if (hits.length > 0) {
        const p = hits[0].point;
        const surf = sampleTrackSurfaceAt(
          p.x,
          p.z,
          eng.trackBuilt.lut,
          trackRef.current.width,
          trackRef.current.curbStyle !== 'none',
          p.y,
        );
        let yaw = 0;
        const closest = findClosestTrackSample(p, eng.trackBuilt.lut);
        if (closest.distSq < Math.pow(trackRef.current.width + 20, 2)) {
          yaw = Math.atan2(closest.sample.tangent.x, closest.sample.tangent.z);
        }
        onPlaceAssetAt(assetId, [p.x, Math.max(surf.height, p.y), p.z], yaw);
      }
    };

    return (
      <div
        className="relative w-full h-full overflow-hidden bg-[#0B0E14]"
        onDragOver={handleDragOver}
        onDrop={handleDrop}
      >
        {/* Dedicated isolated WebGL mount container */}
        <div
          ref={mountRef}
          className={`w-full h-full touch-none ${
            stage === 'edit' && placementAssetId ? 'cursor-copy' : 'cursor-grab active:cursor-grabbing'
          }`}
        />

        {/* WebGL Fallback Card */}
        {webglLost && (
          <div className="absolute inset-0 z-40 flex items-center justify-center bg-[#090A0E]/95 p-6 text-center">
            <div className="max-w-sm rounded-2xl glass-panel p-6">
              <p className="font-display text-base font-semibold text-white">
                3D Graphics Context Suspended
              </p>
              <p className="mt-1.5 text-xs text-slate-300">
                Your device temporarily paused WebGL rendering. Reload the page if the scene does not recover automatically.
              </p>
            </div>
          </div>
        )}

        {/* Placement Mode Helper Hint */}
        {stage === 'edit' && placementAssetId && (
          <div className="pointer-events-none absolute top-11 left-1/2 -translate-x-1/2 z-20 max-w-[calc(100vw-24px)] truncate rounded-xl glass-panel px-3 py-1.5 text-[11px] sm:text-xs font-medium text-orange-300">
            Tap terrain or track to place model
          </div>
        )}

        {/* Test-Drive Controls Overlay (Mobile Portrait + Landscape + Desktop Hint) */}
        {stage === 'drive' && (
          <>
            {/* Top-Right Quick Drive Actions (Cam, Reset, Exit) */}
            <div className="absolute top-2 right-2 sm:top-3 sm:right-3 z-20 flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => setDriveCamMode((m) => (m === 'chase' ? 'hood' : 'chase'))}
                className="inline-flex items-center gap-1 rounded-xl glass-btn px-2.5 py-1.5 text-[11px] sm:text-xs font-medium text-slate-100 min-h-[36px] whitespace-nowrap"
              >
                <Camera className="w-3.5 h-3.5 text-[#38BDF8]" />
                <span className="hidden sm:inline">{driveCamMode === 'chase' ? 'Chase Cam' : 'Hood Cam'}</span>
                <span className="sm:hidden">{driveCamMode === 'chase' ? 'Chase' : 'Hood'}</span>
              </button>
              <button
                type="button"
                onClick={resetCarToStart}
                className="inline-flex items-center gap-1 rounded-xl glass-btn px-2.5 py-1.5 text-[11px] sm:text-xs font-medium text-slate-100 min-h-[36px] min-w-[36px] justify-center whitespace-nowrap"
                aria-label="Reset Car"
                title="Reset Car (R)"
              >
                <RotateCcw className="w-3.5 h-3.5 text-orange-400" />
                <span className="hidden sm:inline">Reset</span>
              </button>
              {onExitDrive && (
                <button
                  type="button"
                  onClick={onExitDrive}
                  className="inline-flex items-center gap-1 rounded-xl border border-[#FF3B2F]/55 bg-[#FF3B2F]/20 px-2.5 sm:px-3 py-1.5 text-[11px] sm:text-xs font-semibold text-red-100 hover:bg-[#FF3B2F] hover:text-white transition-colors min-h-[36px] whitespace-nowrap"
                >
                  <Square className="w-3 h-3 fill-current" />
                  <span>Exit</span>
                </button>
              )}
            </div>

            {/* Desktop Keyboard Hint */}
            <div className="hidden md:flex pointer-events-none absolute bottom-4 left-1/2 -translate-x-1/2 z-20 items-center gap-3 rounded-xl glass-panel px-4 py-2 text-xs text-slate-200">
              <span>WASD / Arrows: Drive</span>
              <span className="text-orange-500/40" aria-hidden="true">·</span>
              <span>C: Camera</span>
              <span className="text-orange-500/40" aria-hidden="true">·</span>
              <span>R: Reset Car</span>
            </div>

            {/* Mobile Touch Driving Controls (Optimized for both Portrait & Landscape) */}
            <div className="md:hidden absolute inset-x-0 bottom-3 px-3 sm:px-4 z-20 flex items-end justify-between pointer-events-none">
              {/* Left Steering Pads */}
              <div className="flex items-center gap-2 sm:gap-2.5 pointer-events-auto">
                <button
                  type="button"
                  onContextMenu={(e) => e.preventDefault()}
                  onPointerDown={() => setTouchFlag('left', true)}
                  onPointerUp={() => setTouchFlag('left', false)}
                  onPointerLeave={() => setTouchFlag('left', false)}
                  onPointerCancel={() => setTouchFlag('left', false)}
                  className="flex items-center justify-center w-14 h-14 sm:w-16 sm:h-16 rounded-2xl glass-btn text-white active:bg-orange-500 active:text-slate-950 touch-none select-none shadow-lg landscape-drive-steer"
                  aria-label="Steer Left"
                >
                  <ChevronLeft className="w-7 h-7" />
                </button>
                <button
                  type="button"
                  onContextMenu={(e) => e.preventDefault()}
                  onPointerDown={() => setTouchFlag('right', true)}
                  onPointerUp={() => setTouchFlag('right', false)}
                  onPointerLeave={() => setTouchFlag('right', false)}
                  onPointerCancel={() => setTouchFlag('right', false)}
                  className="flex items-center justify-center w-14 h-14 sm:w-16 sm:h-16 rounded-2xl glass-btn text-white active:bg-orange-500 active:text-slate-950 touch-none select-none shadow-lg landscape-drive-steer"
                  aria-label="Steer Right"
                >
                  <ChevronRight className="w-7 h-7" />
                </button>
              </div>

              {/* Right Brake & Gas Pedals */}
              <div className="flex items-center gap-2 sm:gap-2.5 pointer-events-auto">
                <button
                  type="button"
                  onContextMenu={(e) => e.preventDefault()}
                  onPointerDown={() => setTouchFlag('brake', true)}
                  onPointerUp={() => setTouchFlag('brake', false)}
                  onPointerLeave={() => setTouchFlag('brake', false)}
                  onPointerCancel={() => setTouchFlag('brake', false)}
                  className="flex items-center justify-center px-3.5 sm:px-4 h-14 sm:h-16 rounded-2xl border border-[#FF3B2F]/50 bg-[#2A0E12]/80 text-xs font-bold text-red-100 active:bg-[#FF3B2F] active:text-white touch-none select-none shadow-lg landscape-drive-pedal"
                >
                  BRAKE
                </button>
                <button
                  type="button"
                  onContextMenu={(e) => e.preventDefault()}
                  onPointerDown={() => setTouchFlag('throttle', true)}
                  onPointerUp={() => setTouchFlag('throttle', false)}
                  onPointerLeave={() => setTouchFlag('throttle', false)}
                  onPointerCancel={() => setTouchFlag('throttle', false)}
                  className="flex items-center justify-center px-5 h-16 sm:h-20 rounded-2xl cta-motorsport text-xs font-bold active:brightness-110 touch-none select-none shadow-lg landscape-drive-gas"
                >
                  GAS
                </button>
              </div>
            </div>
          </>
        )}
      </div>
    );
  },
);

Viewport3D.displayName = 'Viewport3D';
