// Renders the film. Works on macOS (Apple silicon), Windows and Linux.
//   node tools/render.mjs --test       2-second 4K self-check (run this first on a new machine; --scene picks another scene)
//   node tools/render.mjs              full film: 3840x2160, 60 fps, 1:54
//   node tools/render.mjs --1080       full film at 1920x1080
// Options: --workers N   --crf N (default 12)   --hw (hardware video encoder)   --fast (experimental capture, macOS)
//          --supersample 1.5 (draws canvases larger than 4K, then shrinks; slow, needs a lot of memory)
import { spawnSync } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { cpus, totalmem, platform } from 'node:os';
import { fileURLToPath } from 'node:url';

process.chdir(fileURLToPath(new URL('..', import.meta.url)));
const VERSION = '0.8.157';
const args = process.argv.slice(2);
const has = (n) => args.includes(`--${n}`);
const opt = (n, d) => (has(n) ? args[args.indexOf(`--${n}`) + 1] : d);
const run = (cmd, a, env) => spawnSync(cmd, a, { stdio: 'inherit', env: { ...process.env, ...env }, shell: platform() === 'win32' });
const read = (cmd, a) => spawnSync(cmd, a, { encoding: 'utf8', shell: platform() === 'win32' });

if (Number(process.versions.node.split('.')[0]) < 22) throw new Error('Node 22 or newer is needed.');
for (const t of ['ffmpeg', 'ffprobe']) if (read(t, ['-version']).status !== 0) throw new Error(`${t} is missing (macOS: brew install ffmpeg).`);

const test = has('test'), hd = has('1080'), mac = platform() === 'darwin';
const gb = totalmem() / 2 ** 30, cores = cpus().length;
// A 4K worker holds every scene's canvases: plan on about 4 GB each and leave 6 GB for the system.
const auto = Math.max(1, Math.min(hd ? 8 : 5, Math.floor((gb - 6) / (hd ? 2 : 4)), Math.floor(cores / 2)));
const workers = test ? 1 : Number(opt('workers', auto));
const out = `renders/zenith-film-${test ? 'test' : hd ? '1080p60' : '4k60'}.mp4`;
mkdirSync('renders', { recursive: true });

const env = {
  SUPERSAMPLE: opt('supersample', '1'),
  ...(test ? { ONLY: opt('scene', 's05-plan') } : {}),
  PRODUCER_PLAYER_READY_TIMEOUT_MS: '180000',
  PRODUCER_PUPPETEER_PROTOCOL_TIMEOUT_MS: '900000',
  // Laptops with an NVIDIA card: draw on it rather than the integrated chip. Ignored elsewhere.
  ...(platform() === 'win32' ? { SHIM_MCCOMPAT: '0x800000001', HYPERFRAMES_CHROME_ENV_PASSTHROUGH: 'SHIM_MCCOMPAT' } : {}),
};
if (run('node', ['tools/assemble.mjs'], env).status !== 0) process.exit(1);
const a = ['--yes', `hyperframes@${VERSION}`, 'render', '.', '-o', out, '-f', '60', '-q', 'high', '-w', String(workers), '--browser-gpu', '--browser-timeout', '300', '--protocol-timeout', '900000'];
if (!hd) a.push('--resolution', '4k');
if (has('hw')) a.push('--gpu', ...(mac ? ['--video-bitrate', hd ? '40M' : '120M'] : ['--crf', opt('crf', '14')]));
else a.push('--crf', opt('crf', '12'));
if (mac && !has('fast')) a.push('--experimental-fast-capture=false');
console.log(`Rendering ${out} with ${workers} worker(s) on ${cores} cores, ${gb.toFixed(0)} GB`);
const t0 = Date.now();
const r = run('npx', a, env);
run('node', ['tools/assemble.mjs'], { ONLY: '', SUPERSAMPLE: '1' }); // put index.html back to the full film
if (r.status !== 0) process.exit(r.status ?? 1);
console.log(`Done in ${((Date.now() - t0) / 60000).toFixed(1)} min`);

const p = JSON.parse(read('ffprobe', ['-v', 'error', '-count_packets', '-show_entries', 'stream=codec_type,width,height,r_frame_rate,nb_read_packets:format=duration', '-of', 'json', out]).stdout);
const v = p.streams.find((s) => s.codec_type === 'video'), au = p.streams.find((s) => s.codec_type === 'audio');
const want = { width: hd ? 1920 : 3840, height: hd ? 1080 : 2160, frames: (test ? 2 : 114) * 60 };
const ok = v.width === want.width && v.height === want.height && Math.abs(Number(v.nb_read_packets) - want.frames) <= 1 && Boolean(au);
console.log(`${ok ? 'OK' : 'CHECK'}: ${v.width}x${v.height} ${v.r_frame_rate} fps, ${v.nb_read_packets} frames, ${Number(p.format.duration).toFixed(2)} s, audio ${au ? 'yes' : 'NO'}`);
process.exit(ok ? 0 : 1);
