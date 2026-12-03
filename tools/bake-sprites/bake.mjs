#!/usr/bin/env node

/**
 * Sprite baking tool for Poltergeist isometric view
 * Renders Kenney graveyard GLB models to 256x256 PNG sprites with consistent lighting
 */

import { chromium } from 'playwright';
import { writeFileSync, mkdirSync, readFileSync, existsSync } from 'fs';
import { join, dirname } from 'path';
import { fileURLToPath } from 'url';
import { createServer } from 'http';
import { parse as parseUrl } from 'url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = join(__dirname, '../..');
const VIEWER_ROOT = join(REPO_ROOT, 'apps/viewer');
const ASSETS_DIR = join(VIEWER_ROOT, 'public/assets');
const KENNEY_DIR = join(ASSETS_DIR, 'kenney/graveyard');
const OUTPUT_DIR = join(ASSETS_DIR, 'sprites');

// Models to bake
const MODELS = [
  'character-ghost',
  'stone-wall',
  'stone-wall-column',
  'brick-wall',
  'pillar-small',
  'column-large',
  'candle',
  'candle-multiple',
  'lantern-candle',
  'fire-basket',
  'altar-stone',
  'coffin',
  'coffin-old',
  'urn-round',
  'urn-square',
  'bench',
  'gravestone-round',
  'gravestone-cross',
  'gravestone-decorative',
  'grave',
  'pine-crooked',
  'pumpkin-carved',
  'lightpost-single',
  'iron-fence',
  'iron-fence-border-gate',
  'rocks',
  'crypt-small',
  'crypt-large',
];

// Map missing models
const MODEL_MAP = {
  'crypt-small': 'crypt-a',
  'crypt-large': 'crypt-door',
  'gravestone-round': 'cross',
  'gravestone-cross': 'cross-column',
  'gravestone-decorative': 'cross-wood',
};

const HTML_TEMPLATE = `<!DOCTYPE html>
<html>
<head>
  <meta charset="utf-8">
  <style>
    body { margin: 0; overflow: hidden; background: transparent; }
    canvas { display: block; }
  </style>
</head>
<body>
  <script type="importmap">
  {
    "imports": {
      "three": "/node_modules/three/build/three.module.js",
      "three/": "/node_modules/three/"
    }
  }
  </script>
  <script type="module">
    import * as THREE from 'three';
    import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';

    window.renderSprite = async function(modelName) {
      const scene = new THREE.Scene();
      
      // Isometric orthographic camera: 45° Y rotation, ~35.26° elevation
      const size = 3;
      const camera = new THREE.OrthographicCamera(-size, size, size, -size, 0.1, 100);
      
      // Position for isometric view
      const isoAngle = Math.atan(1 / Math.sqrt(2)); // ~35.26 degrees
      const distance = 10;
      camera.position.set(
        Math.cos(Math.PI / 4) * Math.cos(isoAngle) * distance,
        Math.sin(isoAngle) * distance,
        Math.sin(Math.PI / 4) * Math.cos(isoAngle) * distance
      );
      camera.lookAt(0, 0, 0);

      const renderer = new THREE.WebGLRenderer({ 
        alpha: true, 
        antialias: true,
        preserveDrawingBuffer: true
      });
      renderer.setSize(256, 256);
      renderer.setClearColor(0x000000, 0);
      renderer.outputColorSpace = THREE.SRGBColorSpace;
      document.body.appendChild(renderer.domElement);

      // Lighting: bright key + fill + rim
      const keyLight = new THREE.DirectionalLight(0xffffff, 1.8);
      keyLight.position.set(5, 8, 5);
      scene.add(keyLight);

      const fillLight = new THREE.DirectionalLight(0xccddff, 0.6);
      fillLight.position.set(-3, 2, 3);
      scene.add(fillLight);

      const rimLight = new THREE.DirectionalLight(0x8899ff, 0.5);
      rimLight.position.set(-5, 3, -5);
      scene.add(rimLight);

      const ambient = new THREE.AmbientLight(0x889aaa, 0.4);
      scene.add(ambient);

      // Load model
      const loader = new GLTFLoader();
      const modelPath = '/assets/kenney/graveyard/' + modelName + '.glb';
      
      return new Promise((resolve, reject) => {
        loader.load(
          modelPath,
          (gltf) => {
            const model = gltf.scene;
            
            // Center model
            const box = new THREE.Box3().setFromObject(model);
            const center = box.getCenter(new THREE.Vector3());
            const size = box.getSize(new THREE.Vector3());
            
            model.position.sub(center);
            
            // Scale to fit in view (leave some margin)
            const maxDim = Math.max(size.x, size.y, size.z);
            const scale = 2.5 / maxDim;
            model.scale.multiplyScalar(scale);
            
            scene.add(model);

            // Render
            renderer.render(scene, camera);

            // Extract image data
            const canvas = renderer.domElement;
            const dataUrl = canvas.toDataURL('image/png');
            
            // Calculate anchor point (bottom-center in pixel coords)
            const screenBox = new THREE.Box3().setFromObject(model);
            screenBox.min.project(camera);
            screenBox.max.project(camera);
            
            // Convert from NDC (-1 to 1) to pixel coords (0 to 256)
            const anchorX = 128; // Always center horizontally
            const anchorY = Math.round((1 - screenBox.min.y) / 2 * 256);
            
            resolve({
              dataUrl,
              anchor: { x: anchorX, y: anchorY }
            });
          },
          undefined,
          (error) => reject(error)
        );
      });
    };
  </script>
</body>
</html>`;

function startServer() {
  const server = createServer((req, res) => {
    const url = parseUrl(req.url);
    
    if (url.pathname === '/') {
      res.writeHead(200, { 'Content-Type': 'text/html' });
      res.end(HTML_TEMPLATE);
    } else if (url.pathname.startsWith('/node_modules/')) {
      // Try root node_modules (where three is)
      let filePath = join(REPO_ROOT, url.pathname);
      try {
        const content = readFileSync(filePath);
        const ext = filePath.split('.').pop();
        const contentType = ext === 'js' ? 'application/javascript' : 'text/plain';
        res.writeHead(200, { 'Content-Type': contentType });
        res.end(content);
      } catch (err) {
        console.error('404:', url.pathname);
        res.writeHead(404);
        res.end('Not found');
      }
    } else if (url.pathname.startsWith('/assets/')) {
      const filePath = join(VIEWER_ROOT, 'public', url.pathname);
      try {
        const content = readFileSync(filePath);
        res.writeHead(200, { 'Content-Type': 'application/octet-stream' });
        res.end(content);
      } catch (err) {
        console.error('404:', url.pathname);
        res.writeHead(404);
        res.end('Not found');
      }
    } else {
      res.writeHead(404);
      res.end('Not found');
    }
  });
  
  return new Promise((resolve) => {
    server.listen(0, () => {
      const port = server.address().port;
      resolve({ server, port });
    });
  });
}

async function bakeSprites() {
  console.log('Starting sprite baking...');
  
  // Create output directory
  mkdirSync(OUTPUT_DIR, { recursive: true });

  // Start local server
  const { server, port } = await startServer();
  console.log(`Server running on port ${port}`);

  const browser = await chromium.launch({ headless: true });
  const context = await browser.newContext({
    viewport: { width: 256, height: 256 },
  });
  const page = await context.newPage();
  
  // Log console messages for debugging
  page.on('console', msg => console.log('BROWSER:', msg.text()));
  page.on('pageerror', err => console.error('PAGE ERROR:', err));

  await page.goto(`http://localhost:${port}/`);
  
  // Wait for renderSprite to be available
  await page.waitForFunction(() => typeof window.renderSprite === 'function', { timeout: 60000 });

  const spriteData = {};
  let baked = 0;

  for (const modelName of MODELS) {
    const actualModel = MODEL_MAP[modelName] || modelName;
    
    try {
      console.log(`Baking ${modelName}...`);
      
      const result = await page.evaluate(async (name) => {
        return await window.renderSprite(name);
      }, actualModel);

      // Extract base64 and write PNG
      const base64Data = result.dataUrl.replace(/^data:image\/png;base64,/, '');
      const buffer = Buffer.from(base64Data, 'base64');
      const pngPath = join(OUTPUT_DIR, `${modelName}.png`);
      writeFileSync(pngPath, buffer);

      spriteData[modelName] = {
        file: `${modelName}.png`,
        anchor: result.anchor
      };

      baked++;
      console.log(`  ✓ ${modelName}.png (anchor: ${result.anchor.x}, ${result.anchor.y})`);
    } catch (err) {
      console.error(`  ✗ Failed to bake ${modelName}:`, err.message);
    }
  }

  // Write sprites.json
  const manifestPath = join(OUTPUT_DIR, 'sprites.json');
  writeFileSync(manifestPath, JSON.stringify(spriteData, null, 2));
  console.log(`\nBaked ${baked}/${MODELS.length} sprites`);
  console.log(`Manifest: ${manifestPath}`);

  await browser.close();
  server.close();
}

bakeSprites().catch(err => {
  console.error('Fatal error:', err);
  process.exit(1);
});
