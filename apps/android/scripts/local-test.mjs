import { spawn, spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import https from 'node:https';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

// This is a temporary, private-network test server, not a production deployment.
const androidDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const apiDir = path.resolve(androidDir, '../api');
const privateDir = path.join(os.homedir(), '.config', 'attendance-app', 'android-local-test');
const debugConfig = path.join(privateDir, 'android-debug-config');
const port = 14443;
const emulator = process.argv.slice(2).includes('--emulator');

if (process.argv.slice(2).some((arg) => arg !== '--emulator')) {
  throw new Error('Usage: node scripts/local-test.mjs [--emulator]');
}
const [nodeMajor, nodeMinor] = process.versions.node.split('.').map(Number);
if (nodeMajor < 24 || (nodeMajor === 24 && nodeMinor < 12)) {
  throw new Error('Use Node.js 24.12 or later for the API.');
}

function privateAddress() {
  const interfaces = os.networkInterfaces();
  const names = Object.keys(interfaces).sort((a, b) => Number(b === 'en0') - Number(a === 'en0'));
  for (const name of names) {
    for (const entry of interfaces[name] ?? []) {
      if (entry.family !== 'IPv4' || entry.internal) continue;
      if (/^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(entry.address)) return entry.address;
    }
  }
  throw new Error('No private network address found. Connect the Mac to the same Wi-Fi as the phone.');
}

const bindAddress = emulator ? '127.0.0.1' : privateAddress();
const appHost = emulator ? '10.0.2.2' : bindAddress;
const appUrl = `https://${appHost}:${port}`;
const caKey = path.join(privateDir, 'local-ca.key');
const caCert = path.join(privateDir, 'local-ca.crt');
const serverKey = path.join(privateDir, 'server.key');
const serverCert = path.join(privateDir, 'server.crt');

function openssl(args) {
  const result = spawnSync('openssl', args, { cwd: privateDir, stdio: 'ignore' });
  if (result.error || result.status !== 0) throw new Error('OpenSSL could not prepare the local HTTPS certificate.');
}

function prepareCertificates() {
  process.umask(0o077);
  fs.mkdirSync(privateDir, { recursive: true, mode: 0o700 });
  fs.chmodSync(privateDir, 0o700);
  if (fs.existsSync(caKey) !== fs.existsSync(caCert)) {
    throw new Error('The local test CA is incomplete; remove its private directory before preparing a new test build.');
  }
  if (!fs.existsSync(caKey)) {
    openssl(['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-sha256', '-days', '365',
      '-keyout', caKey, '-out', caCert, '-subj', '/CN=Attendance Local Test CA',
      '-addext', 'basicConstraints=critical,CA:TRUE', '-addext', 'keyUsage=critical,keyCertSign,cRLSign']);
  }
  openssl(['x509', '-checkend', '604800', '-noout', '-in', caCert]);
  const request = path.join(privateDir, 'server.csr');
  const extensions = path.join(privateDir, 'server.ext');
  fs.writeFileSync(extensions, [
    'basicConstraints=critical,CA:FALSE',
    'keyUsage=critical,digitalSignature,keyEncipherment',
    'extendedKeyUsage=serverAuth',
    `subjectAltName=IP:${appHost},IP:127.0.0.1,DNS:localhost`,
    '',
  ].join('\n'), { mode: 0o600 });
  openssl(['req', '-new', '-newkey', 'rsa:2048', '-nodes', '-sha256', '-keyout', serverKey,
    '-out', request, '-subj', '/CN=Attendance Local Test']);
  openssl(['x509', '-req', '-sha256', '-days', '30', '-in', request, '-CA', caCert, '-CAkey', caKey,
    '-set_serial', `0x${randomBytes(16).toString('hex')}`, '-extfile', extensions, '-out', serverCert]);
  fs.chmodSync(caKey, 0o600);
  fs.chmodSync(serverKey, 0o600);

  fs.mkdirSync(path.join(debugConfig, 'res', 'raw'), { recursive: true, mode: 0o700 });
  fs.mkdirSync(path.join(debugConfig, 'res', 'xml'), { recursive: true, mode: 0o700 });
  fs.copyFileSync(caCert, path.join(debugConfig, 'res', 'raw', 'attendance_local_ca.pem'));
  fs.writeFileSync(path.join(debugConfig, 'AndroidManifest.xml'), `<?xml version="1.0" encoding="utf-8"?>
<manifest xmlns:android="http://schemas.android.com/apk/res/android">
    <application android:networkSecurityConfig="@xml/attendance_local_network_security" />
</manifest>\n`);
  fs.writeFileSync(path.join(debugConfig, 'res', 'xml', 'attendance_local_network_security.xml'), `<?xml version="1.0" encoding="utf-8"?>
<network-security-config>
    <base-config cleartextTrafficPermitted="false">
        <trust-anchors>
            <certificates src="system" />
        </trust-anchors>
    </base-config>
    <debug-overrides>
        <trust-anchors>
            <certificates src="@raw/attendance_local_ca" />
        </trust-anchors>
    </debug-overrides>
</network-security-config>\n`);
}

function run(command, args, cwd) {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, { cwd, stdio: 'inherit' });
    child.once('error', reject);
    child.once('exit', (code) => code === 0 ? resolve() : reject(new Error(`${path.basename(command)} failed (exit ${code}).`)));
  });
}

function availablePort() {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const selected = server.address().port;
      server.close((error) => error ? reject(error) : resolve(selected));
    });
  });
}

function startApi(apiPort) {
  return new Promise((resolve, reject) => {
    const log = fs.createWriteStream(path.join(privateDir, 'api.log'), { flags: 'a', mode: 0o600 });
    const child = spawn(process.execPath, ['--env-file-if-exists=.env', 'dist/server.js'], {
      cwd: apiDir,
      env: { ...process.env, API_HOST: '127.0.0.1', API_PORT: String(apiPort), NODE_ENV: 'development' },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let output = '';
    const timeout = setTimeout(() => fail(new Error('The API did not start; check the private local test log.')), 30000);
    function fail(error) { clearTimeout(timeout); child.kill(); reject(error); }
    child.once('error', fail);
    child.stdout.on('data', (chunk) => {
      log.write(chunk);
      output += chunk.toString();
      if (output.includes(`Attendance API listening on 127.0.0.1:${apiPort}`)) {
        clearTimeout(timeout);
        resolve(child);
      }
      output = output.slice(-4096);
    });
    child.stderr.on('data', (chunk) => log.write(chunk));
    child.once('exit', (code) => { log.end(); fail(new Error(`The API stopped (exit ${code}); check the private local test log.`)); });
  });
}

function startProxy(apiPort) {
  const server = https.createServer({ key: fs.readFileSync(serverKey), cert: fs.readFileSync(serverCert) }, (req, res) => {
    if (!req.url?.startsWith('/v1/')) { res.writeHead(404).end(); return; }
    const headers = { ...req.headers, host: `127.0.0.1:${apiPort}` };
    delete headers.forwarded;
    delete headers['x-forwarded-for'];
    const upstream = http.request({ hostname: '127.0.0.1', port: apiPort, method: req.method, path: req.url, headers }, (response) => {
      res.writeHead(response.statusCode ?? 502, response.headers);
      response.pipe(res);
    });
    upstream.on('error', () => { if (!res.headersSent) res.writeHead(502); res.end(); });
    req.on('error', () => upstream.destroy());
    req.pipe(upstream);
  });
  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, bindAddress, () => resolve(server));
  });
}

let api;
let proxy;
function stop() {
  proxy?.close();
  api?.kill();
}
process.once('SIGINT', () => { stop(); process.exit(0); });
process.once('SIGTERM', () => { stop(); process.exit(0); });

try {
  prepareCertificates();
  console.log('Starting the local API and HTTPS test server...');
  const apiPort = await availablePort();
  api = await startApi(apiPort);
  api.once('exit', () => { proxy?.close(); process.exitCode = 1; });
  proxy = await startProxy(apiPort);
  console.log('Building the Android debug APK...');
  const gradle = process.env.ATTENDANCE_GRADLE_EXECUTABLE || path.join(androidDir, 'gradlew');
  await run(gradle, [
    '--no-daemon',
    `-PATTENDANCE_API_BASE_URL=${appUrl}`,
    `-PATTENDANCE_ANDROID_DEBUG_CONFIG=${debugConfig}`,
    'assembleDebug',
  ], androidDir);
  console.log(`\nTest API: ${appUrl}`);
  console.log('APK: app/build/outputs/apk/debug/app-debug.apk');
  console.log('Keep this process running while testing. Press Ctrl+C to stop the test servers.');
} catch (error) {
  stop();
  console.error(error.message);
  process.exitCode = 1;
}
