// Run against a packaged Windows build. No installer is launched.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const [studio, kit] = process.argv.slice(2).map((s) => path.resolve(s));
assert.ok(
  studio && kit,
  "Usage: node scripts/check-kit.mjs <studio.exe> <kit directory>",
);
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "veenara-kit-"));
const cache = path.join(tmp, "OpenSchooler", "Veenara", "installers");
const source = path.join(tmp, "source");
const digest = (file) =>
  createHash("sha256").update(fs.readFileSync(file)).digest("hex");
const run = (expected) => {
  const child = spawnSync(studio, ["--import-kit", source], {
    env: { ...process.env, LOCALAPPDATA: tmp, APPDATA: tmp },
    timeout: 60000,
    encoding: "utf8",
  });
  if (child.error) throw child.error;
  assert.equal(child.status, expected, child.stderr);
};
try {
  fs.mkdirSync(source);
  const files = fs.readdirSync(kit);
  const optional = ["Worlds", "Forge", "Canvas", "Motion"].filter((app) =>
    files.some((f) => f.startsWith(`Veenara-${app}-`)),
  );
  const packages = ["Film", "Sound", ...optional].map((app) => {
    const manifests = fs
      .readdirSync(kit)
      .filter(
        (f) => f.startsWith(`Veenara-${app}-`) && f.endsWith(".exe.json"),
      );
    assert.equal(manifests.length, 1);
    const file = manifests[0].slice(0, -5);
    const manifest = JSON.parse(
      fs.readFileSync(path.join(kit, manifests[0]), "utf8"),
    );
    assert.equal(manifest.file, file);
    for (const f of [file, manifests[0]])
      fs.copyFileSync(path.join(kit, f), path.join(source, f));
    return manifest;
  });
  for (const pkg of packages.filter((p) => /^Veenara-(Canvas|Motion)-/.test(p.file))) {
    const file = path.join(source, pkg.file);
    fs.unlinkSync(file);
    run(1);
    fs.copyFileSync(path.join(kit, pkg.file), file);
    fs.unlinkSync(`${file}.json`);
    run(1);
    fs.copyFileSync(path.join(kit, `${pkg.file}.json`), `${file}.json`);
  }
  const sound = packages[1].file;
  const binary = path.join(source, sound);
  const sidecar = `${binary}.json`;
  const metadata = fs.readFileSync(sidecar);
  const altered = JSON.parse(metadata);
  altered.signature[0] ^= 1;
  fs.writeFileSync(sidecar, JSON.stringify(altered));
  run(1);
  fs.writeFileSync(sidecar, metadata);
  const bytes = fs.readFileSync(binary);
  bytes[0] ^= 1;
  fs.writeFileSync(binary, bytes);
  run(1);
  assert.deepEqual(
    fs.readdirSync(cache).filter((f) => f.startsWith("Veenara-")),
    [],
  );
  fs.copyFileSync(path.join(kit, sound), binary);
  const motion = packages.find((p) => p.file.startsWith("Veenara-Motion-"));
  if (motion) {
    const pair = [motion.file, `${motion.file}.json`];
    for (const f of pair) fs.renameSync(path.join(source, f), path.join(tmp, f));
    run(0);
    for (const f of pair) {
      assert.ok(!fs.existsSync(path.join(cache, f)));
      fs.renameSync(path.join(tmp, f), path.join(source, f));
    }
  }
  run(0);
  const film = path.join(cache, packages[0].file);
  const before = fs.statSync(film).ino;
  fs.writeFileSync(path.join(cache, sound), bytes);
  run(0);
  assert.equal(fs.statSync(film).ino, before);
  for (const pkg of packages) {
    assert.equal(digest(path.join(cache, pkg.file)), pkg.sha256);
    assert.deepEqual(
      JSON.parse(fs.readFileSync(path.join(cache, `${pkg.file}.json`))),
      pkg,
    );
  }
  console.log(
    "Kit passed: invalid signature, corrupt binary, pair staging, reuse and repair.",
  );
} finally {
  fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 4 });
}
