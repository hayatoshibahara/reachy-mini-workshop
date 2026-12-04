// Reachy Mini のシミュレーションの描画（three.js）と、頭のカメラの映像。main.js（1 台）と duel.js（2 台）が使う。
//
// 描画は MuJoCo の公式のデモ（wasm/demo_app/app.ts、4.0.1）に倣って three.js で行う。
// ただし公式のデモは球や箱などの基本の形しか描かないので、メッシュの geom はモデルの頂点（mesh_vert）から作る。
import * as THREE from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";

const DEG = Math.PI / 180;

// MuJoCo の既定の表示は geom の group 0〜2。Reachy Mini の見た目のメッシュは group 2、衝突用は group 3
const MAX_VISIBLE_GROUP = 2;
const MESH_GEOM = 7; // mjtGeom.mjGEOM_MESH
const PLANE_GEOM = 0; // mjtGeom.mjGEOM_PLANE
const TEXROLE_RGB = 1; // mjtTextureRole.mjTEXROLE_RGB。mat_texid は材質ごとに役割 10 個ぶん並ぶ
const NTEXROLE = 10;

/** 床の市松模様。scene.xml の groundplane（rgb1 0.2 0.3 0.4、rgb2 0.1 0.2 0.3）に色を合わせる */
function checkerTexture() {
  const size = 64;
  const canvas = Object.assign(document.createElement("canvas"), { width: size * 2, height: size * 2 });
  const ctx = canvas.getContext("2d");
  ctx.fillStyle = "rgb(51, 77, 102)";
  ctx.fillRect(0, 0, size * 2, size * 2);
  ctx.fillStyle = "rgb(26, 51, 77)";
  ctx.fillRect(0, 0, size, size);
  ctx.fillRect(size, size, size, size);
  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

export class Renderer {
  /**
   * @param viewpoint 初めの視点（距離 m、方位と仰角は度、注視点 [x, y, z] m）。MuJoCo の <global azimuth elevation> と同じ向き。
   *   既定は daemon の viewer と同じ（距離 0.8、方位 160°、仰角 -20°、注視点 z=0.15）
   */
  constructor(sim, container, { distance = 0.8, azimuth = 160, elevation = -20, lookat = [0, 0, 0.15] } = {}) {
    this.sim = sim;
    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(0x4d7fb3);
    this.scene.fog = new THREE.Fog(0x4d7fb3, 3, 8);

    this.renderer = new THREE.WebGLRenderer({ antialias: true });
    this.renderer.setPixelRatio(window.devicePixelRatio);
    this.renderer.shadowMap.enabled = true;
    container.appendChild(this.renderer.domElement);

    this.camera = new THREE.PerspectiveCamera(45, 1, 0.01, 50);
    this.camera.up.set(0, 0, 1); // MuJoCo は z が上
    const [dist, az, el] = [distance, azimuth * DEG, elevation * DEG];
    const target = new THREE.Vector3(...lookat);
    this.camera.position.set(
      target.x - dist * Math.cos(el) * Math.cos(az),
      target.y - dist * Math.cos(el) * Math.sin(az),
      target.z - dist * Math.sin(el),
    );
    this.controls = new OrbitControls(this.camera, this.renderer.domElement);
    this.controls.target.copy(target);
    this.controls.update();

    this.scene.add(new THREE.HemisphereLight(0xffffff, 0x445566, 1.2));
    const sun = new THREE.DirectionalLight(0xffffff, 2.0);
    sun.position.set(0.5, -0.5, 2);
    sun.castShadow = true;
    sun.shadow.mapSize.set(2048, 2048);
    // メッシュが自分の影を細かく拾って縞になる（shadow acne）のを抑える
    sun.shadow.normalBias = 0.002;
    // 影を落とす範囲。minimal の机（中心 x=0.35、天板は ±0.56 × ±0.35 m）と、その上の物体が入るように
    Object.assign(sun.shadow.camera, { left: -1, right: 1, top: 1, bottom: -1, near: 0.1, far: 5 });
    sun.target.position.set(0.3, 0, 0);
    this.scene.add(sun, sun.target);

    this.textures = new Map(); // MuJoCo のテクスチャの番号 → three.js のテクスチャ（材質どうしで使い回す）

    this.meshes = this.buildMeshes();
    window.addEventListener("resize", () => this.resize());
    this.resize();
  }

  /** モデルの geom ごとに three.js のメッシュを作る。位置と向きは毎フレーム geom_xpos / geom_xmat から入れる */
  buildMeshes() {
    const m = this.sim.model;
    const meshes = [];
    for (let g = 0; g < m.ngeom; g++) {
      if (m.geom_group[g] > MAX_VISIBLE_GROUP) continue;
      const type = m.geom_type[g];
      let geometry;
      let material;
      if (type === MESH_GEOM) {
        // テクスチャつきの材質（minimal の机や物体）なら、UV つきのメッシュと画像を使う
        const matid = m.geom_matid[g];
        const texid = matid >= 0 ? m.mat_texid[matid * NTEXROLE + TEXROLE_RGB] : -1;
        const meshId = m.geom_dataid[g];
        if (texid >= 0 && m.mesh_texcoordnum[meshId] > 0) {
          geometry = this.texturedMeshGeometry(meshId);
          material = new THREE.MeshStandardMaterial({ map: this.texture(texid), roughness: 0.7 });
        } else {
          geometry = this.meshGeometry(meshId);
        }
      } else if (type === PLANE_GEOM) {
        geometry = new THREE.PlaneGeometry(10, 10);
        const tex = checkerTexture();
        tex.repeat.set(50, 50);
        material = new THREE.MeshStandardMaterial({ map: tex, roughness: 0.8 });
      } else {
        continue; // Reachy Mini の見た目はメッシュと床だけ
      }
      if (!material) {
        // 材質の色があればそれを、なければ geom の色を使う（MuJoCo の描画と同じ優先順）
        const matid = m.geom_matid[g];
        const rgba = matid >= 0 ? m.mat_rgba.slice(4 * matid, 4 * matid + 4) : m.geom_rgba.slice(4 * g, 4 * g + 4);
        material = new THREE.MeshStandardMaterial({
          color: new THREE.Color(rgba[0], rgba[1], rgba[2]), roughness: 0.5, metalness: 0.0,
          transparent: rgba[3] < 1, opacity: rgba[3],
        });
      }
      const mesh = new THREE.Mesh(geometry, material);
      mesh.matrixAutoUpdate = false;
      mesh.castShadow = type === MESH_GEOM;
      mesh.receiveShadow = true;
      this.scene.add(mesh);
      meshes.push({ g, mesh });
    }
    return meshes;
  }

  /** MuJoCo がコンパイル時に geom の座標系へ置き直した頂点と面から、BufferGeometry を作る */
  meshGeometry(meshId) {
    const m = this.sim.model;
    const vAdr = m.mesh_vertadr[meshId], vNum = m.mesh_vertnum[meshId];
    const fAdr = m.mesh_faceadr[meshId], fNum = m.mesh_facenum[meshId];
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute("position", new THREE.BufferAttribute(
      new Float32Array(m.mesh_vert.slice(3 * vAdr, 3 * (vAdr + vNum))), 3));
    geometry.setIndex(new THREE.BufferAttribute(new Uint32Array(m.mesh_face.slice(3 * fAdr, 3 * (fAdr + fNum))), 1));
    geometry.computeVertexNormals();
    return geometry;
  }

  /**
   * UV つきのメッシュ。MuJoCo は面ごとに頂点の番号（mesh_face）と UV の番号（mesh_facetexcoord）を別に持つので、
   * 面の角ごとに頂点を並べ直す（インデックスなしの BufferGeometry）
   */
  texturedMeshGeometry(meshId) {
    const m = this.sim.model;
    const vAdr = m.mesh_vertadr[meshId], tAdr = m.mesh_texcoordadr[meshId];
    const fAdr = m.mesh_faceadr[meshId], fNum = m.mesh_facenum[meshId];
    const vert = m.mesh_vert, uvs = m.mesh_texcoord, face = m.mesh_face, faceTex = m.mesh_facetexcoord;
    const position = new Float32Array(fNum * 9), uv = new Float32Array(fNum * 6);
    for (let f = 0; f < fNum; f++) {
      for (let k = 0; k < 3; k++) {
        const v = vAdr + face[3 * (fAdr + f) + k];
        const t = tAdr + faceTex[3 * (fAdr + f) + k];
        position.set([vert[3 * v], vert[3 * v + 1], vert[3 * v + 2]], 9 * f + 3 * k);
        uv.set([uvs[2 * t], uvs[2 * t + 1]], 6 * f + 2 * k);
      }
    }
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute("position", new THREE.BufferAttribute(position, 3));
    geometry.setAttribute("uv", new THREE.BufferAttribute(uv, 2));
    geometry.computeVertexNormals();
    return geometry;
  }

  /** MuJoCo がデコード済みのテクスチャ（tex_data、RGB）から three.js のテクスチャを作る。PNG を読み直さない */
  texture(texid) {
    if (this.textures.has(texid)) return this.textures.get(texid);
    const m = this.sim.model;
    const w = m.tex_width[texid], h = m.tex_height[texid], nc = m.tex_nchannel[texid], adr = m.tex_adr[texid];
    const src = m.tex_data.slice(adr, adr + w * h * nc);
    // three.js（r152 以降）は RGB の形式を持たないので RGBA に詰め直す
    const rgba = new Uint8Array(w * h * 4);
    for (let i = 0; i < w * h; i++) {
      rgba[4 * i] = src[nc * i];
      rgba[4 * i + 1] = src[nc * i + (nc > 1 ? 1 : 0)];
      rgba[4 * i + 2] = src[nc * i + (nc > 2 ? 2 : 0)];
      rgba[4 * i + 3] = 255;
    }
    const tex = new THREE.DataTexture(rgba, w, h, THREE.RGBAFormat);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
    tex.magFilter = THREE.LinearFilter;
    tex.minFilter = THREE.LinearMipmapLinearFilter;
    tex.generateMipmaps = true;
    tex.needsUpdate = true;
    this.textures.set(texid, tex);
    return tex;
  }

  /** geom の位置と向きを、MuJoCo の今の状態（geom_xpos / geom_xmat）に合わせる */
  syncPoses() {
    const d = this.sim.data;
    for (const { g, mesh } of this.meshes) {
      const p = d.geom_xpos, r = d.geom_xmat;
      const [i, j] = [3 * g, 9 * g];
      mesh.matrix.set(
        r[j], r[j + 1], r[j + 2], p[i],
        r[j + 3], r[j + 4], r[j + 5], p[i + 1],
        r[j + 6], r[j + 7], r[j + 8], p[i + 2],
        0, 0, 0, 1,
      );
      mesh.matrixWorldNeedsUpdate = true;
    }
  }

  update() {
    this.syncPoses();
    this.controls.update();
    this.renderer.render(this.scene, this.camera);
  }

  resize() {
    const { innerWidth: w, innerHeight: h } = window;
    this.renderer.setSize(w, h);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
  }
}

/**
 * Reachy Mini の頭のカメラ（MJCF の eye_camera、縦の画角 80°、1280x720）から見た映像を、別の canvas に描く。
 * daemon の --sim は 25 Hz（rendering_timestep 0.04 秒）でこのカメラを描いてアプリに渡すので、ここも 25 Hz にする。
 * MuJoCo のカメラは -z を向き y が上で、three.js のカメラと同じ向きなので、cam_xpos / cam_xmat をそのまま使える
 */
export class RobotCamera {
  constructor(view, { width = 640, height = 360 } = {}) {
    this.view = view;
    const m = view.sim.model;
    const cam = m.cam("eye_camera");
    this.camId = cam.id;
    cam.delete();
    this.canvas = Object.assign(document.createElement("canvas"), { width, height });
    // preserveDrawingBuffer: captureFrame（media.js）で drawImage したときに、描いた絵が残っているように
    this.renderer = new THREE.WebGLRenderer({ canvas: this.canvas, antialias: true, preserveDrawingBuffer: true });
    this.renderer.setSize(width, height, false);
    this.renderer.shadowMap.enabled = true;
    this.camera = new THREE.PerspectiveCamera(m.cam_fovy[this.camId], width / height, 0.005, 50);
    this.camera.matrixAutoUpdate = false;
    this.enabled = false;
    this.last = -Infinity;
  }

  /** 画面のフレームごとに呼ぶ（view.update の後）。有効なときだけ、40 ms ごとに描く */
  update(now) {
    if (!this.enabled || now - this.last < 40) return;
    this.last = now;
    this.render();
  }

  /** 今の状態を 1 枚描く。画像を取る直前にも呼ぶ（描く間隔を待たずに、今の姿勢の絵にするため） */
  render() {
    const d = this.view.sim.data, id = this.camId;
    const p = d.cam_xpos, r = d.cam_xmat, [i, j] = [3 * id, 9 * id];
    this.camera.matrix.set(
      r[j], r[j + 1], r[j + 2], p[i],
      r[j + 3], r[j + 4], r[j + 5], p[i + 1],
      r[j + 6], r[j + 7], r[j + 8], p[i + 2],
      0, 0, 0, 1,
    );
    this.camera.matrixWorldNeedsUpdate = true;
    this.renderer.render(this.view.scene, this.camera);
  }
}
