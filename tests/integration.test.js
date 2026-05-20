/**
 * Integration tests for godot-mcp new operations.
 * Runs Godot headless directly — no MCP client needed.
 *
 * Requirements: Godot 4.x must be installed.
 * Set GODOT_PATH env var or have 'godot' on PATH.
 *
 * Usage: npm test
 */

import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { execFile, execFileSync } from 'child_process';
import { mkdirSync, writeFileSync, readFileSync, rmSync, existsSync } from 'fs';
import { join, resolve, dirname } from 'path';
import { fileURLToPath } from 'url';
import { promisify } from 'util';

const execFileAsync = promisify(execFile);

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);
const ROOT = resolve(__dirname, '..');
const SCRIPT = join(ROOT, 'src', 'scripts', 'godot_operations.gd');
const TMP_DIR = join(ROOT, 'tmp');

// ---------------------------------------------------------------------------
// Godot detection
// ---------------------------------------------------------------------------

function findGodot() {
  if (process.env.GODOT_PATH) return process.env.GODOT_PATH;
  for (const p of ['godot', '/usr/bin/godot', '/usr/local/bin/godot', '/snap/bin/godot']) {
    try {
      execFileSync(p, ['--version'], { stdio: 'pipe' });
      return p;
    } catch {
      // not found at this path
    }
  }
  return null;
}

const GODOT = findGodot();

// ---------------------------------------------------------------------------
// Project helpers
// ---------------------------------------------------------------------------

const PROJECT_GODOT = `; Engine configuration file.

[application]

config/name="TestProject"
config/features=PackedStringArray("4.2")
`;

let projectCounter = 0;

function createProject(suffix = '') {
  const name = `test_${Date.now()}_${++projectCounter}${suffix}`;
  const dir = join(TMP_DIR, name);
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'project.godot'), PROJECT_GODOT);
  return dir;
}

function writeFile(projectDir, relPath, content) {
  const abs = join(projectDir, relPath);
  const dirPart = dirname(abs);
  mkdirSync(dirPart, { recursive: true });
  writeFileSync(abs, content);
}

async function runOp(projectPath, operation, params, timeoutMs = 30000) {
  const args = [
    '--headless',
    '--path', projectPath,
    '--script', SCRIPT,
    operation,
    JSON.stringify(params),
  ];
  return execFileAsync(GODOT, args, { timeout: timeoutMs });
}

// ---------------------------------------------------------------------------
// Cleanup
// ---------------------------------------------------------------------------

after(() => {
  if (existsSync(TMP_DIR)) {
    rmSync(TMP_DIR, { recursive: true, force: true });
  }
});

// ---------------------------------------------------------------------------
// Skip guard — all tests skip if Godot is not found
// ---------------------------------------------------------------------------

function skipIfNoGodot(t) {
  if (!GODOT) {
    t.skip('Godot not found. Set GODOT_PATH or install Godot 4.x.');
    return true;
  }
  return false;
}

// ---------------------------------------------------------------------------
// Test 1: attach_script
// ---------------------------------------------------------------------------

test('attach_script — adds script = ExtResource(...) to .tscn', async (t) => {
  if (skipIfNoGodot(t)) return;

  const proj = createProject('attach');

  // Create a minimal GDScript to attach
  writeFile(proj, 'hand.gd', 'extends Node3D\n');

  // Create a scene with a Node3D root
  await runOp(proj, 'create_scene', {
    scene_path: 'main.tscn',
    root_node_type: 'Node3D',
  });

  // Attach the script to root
  await runOp(proj, 'attach_script', {
    scene_path: 'main.tscn',
    node_path: 'root',
    script_path: 'hand.gd',
  });

  const content = readFileSync(join(proj, 'main.tscn'), 'utf8');
  assert.match(content, /script\s*=\s*ExtResource/, 'Script reference should appear in .tscn');
});

// ---------------------------------------------------------------------------
// Test 2: set_node_property
// ---------------------------------------------------------------------------

test('set_node_property — position is written into .tscn', async (t) => {
  if (skipIfNoGodot(t)) return;

  const proj = createProject('setprop');

  await runOp(proj, 'create_scene', {
    scene_path: 'main.tscn',
    root_node_type: 'Node3D',
  });

  await runOp(proj, 'set_node_property', {
    scene_path: 'main.tscn',
    node_path: 'root',
    properties: { position: { x: 0, y: 2, z: 0 } },
  });

  const content = readFileSync(join(proj, 'main.tscn'), 'utf8');
  // Godot writes Vector3 in the tscn as "Vector3(0, 2, 0)"
  assert.match(content, /Vector3\(0,\s*2,\s*0\)/, 'Position should be serialized in .tscn');
});

// ---------------------------------------------------------------------------
// Test 3: create_resource
// ---------------------------------------------------------------------------

test('create_resource — BoxMesh with size is written into .tscn', async (t) => {
  if (skipIfNoGodot(t)) return;

  const proj = createProject('resource');

  // Create scene with MeshInstance3D
  await runOp(proj, 'create_scene', {
    scene_path: 'main.tscn',
    root_node_type: 'MeshInstance3D',
  });

  // Assign a BoxMesh with a custom size
  await runOp(proj, 'create_resource', {
    scene_path: 'main.tscn',
    node_path: 'root',
    property_name: 'mesh',
    resource_type: 'BoxMesh',
    resource_properties: { size: { x: 2, y: 1, z: 3 } },
  });

  const content = readFileSync(join(proj, 'main.tscn'), 'utf8');
  assert.match(content, /BoxMesh/, 'BoxMesh type should appear in .tscn');
  // Godot writes Vector3(2, 1, 3) for the size
  assert.match(content, /Vector3\(2,\s*1,\s*3\)/, 'BoxMesh size should be serialized in .tscn');
});

// ---------------------------------------------------------------------------
// Test 4: instantiate_scene
// ---------------------------------------------------------------------------

test('instantiate_scene — sub-scene instance appears in .tscn', async (t) => {
  if (skipIfNoGodot(t)) return;

  const proj = createProject('instantiate');

  // Create the sub-scene
  await runOp(proj, 'create_scene', {
    scene_path: 'cube.tscn',
    root_node_type: 'MeshInstance3D',
  });

  // Create the main scene
  await runOp(proj, 'create_scene', {
    scene_path: 'main.tscn',
    root_node_type: 'Node3D',
  });

  // Instantiate cube inside main
  await runOp(proj, 'instantiate_scene', {
    scene_path: 'main.tscn',
    sub_scene_path: 'cube.tscn',
    parent_node_path: 'root',
    node_name: 'GrabbableCube',
  });

  const content = readFileSync(join(proj, 'main.tscn'), 'utf8');
  // Godot writes sub-scene instances with ExtResource + instance= references
  assert.match(content, /instance\s*=\s*ExtResource/, 'Sub-scene instance ref should appear in .tscn');
  assert.match(content, /GrabbableCube/, 'Instance node name should appear in .tscn');
});

// ---------------------------------------------------------------------------
// Test 5: End-to-end smoke test
// ---------------------------------------------------------------------------

test('smoke — assemble XR scene with controllers, scripts, mesh, and sub-scene', async (t) => {
  if (skipIfNoGodot(t)) return;

  const proj = createProject('smoke');

  // Minimal hand script
  writeFile(proj, 'scripts/hand.gd', 'extends XRController3D\n');
  // Minimal grabbable cube script
  writeFile(proj, 'scripts/grabbable.gd', 'extends MeshInstance3D\n');

  // 1. Create the grabbable cube sub-scene
  await runOp(proj, 'create_scene', {
    scene_path: 'scenes/grabbable_cube.tscn',
    root_node_type: 'MeshInstance3D',
  });

  // 2. Give the cube a BoxMesh
  await runOp(proj, 'create_resource', {
    scene_path: 'scenes/grabbable_cube.tscn',
    node_path: 'root',
    property_name: 'mesh',
    resource_type: 'BoxMesh',
    resource_properties: { size: { x: 0.3, y: 0.3, z: 0.3 } },
  });

  // 3. Create the main XR scene
  await runOp(proj, 'create_scene', {
    scene_path: 'scenes/xr_main.tscn',
    root_node_type: 'Node3D',
  });

  // 4. Add XROrigin3D
  await runOp(proj, 'add_node', {
    scene_path: 'scenes/xr_main.tscn',
    parent_node_path: 'root',
    node_type: 'XROrigin3D',
    node_name: 'XROrigin3D',
  });

  // 5. Add left hand controller
  await runOp(proj, 'add_node', {
    scene_path: 'scenes/xr_main.tscn',
    parent_node_path: 'root/XROrigin3D',
    node_type: 'XRController3D',
    node_name: 'LeftHand',
  });

  // 6. Add right hand controller
  await runOp(proj, 'add_node', {
    scene_path: 'scenes/xr_main.tscn',
    parent_node_path: 'root/XROrigin3D',
    node_type: 'XRController3D',
    node_name: 'RightHand',
  });

  // 7. Attach scripts to hands
  await runOp(proj, 'attach_script', {
    scene_path: 'scenes/xr_main.tscn',
    node_path: 'root/XROrigin3D/LeftHand',
    script_path: 'scripts/hand.gd',
  });

  await runOp(proj, 'attach_script', {
    scene_path: 'scenes/xr_main.tscn',
    node_path: 'root/XROrigin3D/RightHand',
    script_path: 'scripts/hand.gd',
  });

  // 8. Add floor (StaticBody3D → MeshInstance3D child)
  await runOp(proj, 'add_node', {
    scene_path: 'scenes/xr_main.tscn',
    parent_node_path: 'root',
    node_type: 'StaticBody3D',
    node_name: 'Floor',
  });

  await runOp(proj, 'add_node', {
    scene_path: 'scenes/xr_main.tscn',
    parent_node_path: 'root/Floor',
    node_type: 'MeshInstance3D',
    node_name: 'FloorMesh',
  });

  // 9. Give the floor a PlaneMesh
  await runOp(proj, 'create_resource', {
    scene_path: 'scenes/xr_main.tscn',
    node_path: 'root/Floor/FloorMesh',
    property_name: 'mesh',
    resource_type: 'PlaneMesh',
    resource_properties: { size: { x: 10, y: 10 } },
  });

  // 10. Instantiate the grabbable cube into the main scene
  await runOp(proj, 'instantiate_scene', {
    scene_path: 'scenes/xr_main.tscn',
    sub_scene_path: 'scenes/grabbable_cube.tscn',
    parent_node_path: 'root',
    node_name: 'GrabbableCube',
    properties: { position: { x: 0, y: 1, z: -1 } },
  });

  // Verify the final scene file looks correct
  const content = readFileSync(join(proj, 'scenes/xr_main.tscn'), 'utf8');
  assert.match(content, /XROrigin3D/, 'XROrigin3D should be in .tscn');
  assert.match(content, /LeftHand/, 'LeftHand should be in .tscn');
  assert.match(content, /RightHand/, 'RightHand should be in .tscn');
  assert.match(content, /Floor/, 'Floor should be in .tscn');
  assert.match(content, /GrabbableCube/, 'GrabbableCube instance should be in .tscn');
  assert.match(content, /script\s*=\s*ExtResource/, 'Hand scripts should be referenced');
  assert.match(content, /instance\s*=\s*ExtResource/, 'Sub-scene instance should be referenced');
});
