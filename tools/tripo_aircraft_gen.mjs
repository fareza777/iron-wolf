// Generates all 3 IRON WOLF aircraft GLBs from approved concept art via authenticated Tripo Studio MCP (HD v3.5).
// Paces sequentially (1 active task at a time), keeps signed URLs/headers out of logs, saves raw GLBs to tools/raw/.
import { spawn, execFileSync } from 'node:child_process';
import fs from 'node:fs';

const JOBS = [
  { name: 'gunship_vtol',       img: 'assets/concept/gunship_vtol_concept.jpg',       key: 'iw-tripo35-gunship-v1',  faces: 40000 },
  { name: 'sky_carrier',        img: 'assets/concept/sky_carrier_concept.jpg',        key: 'iw-tripo35-carrier-v1',  faces: 35000 },
  { name: 'dropship_longnight', img: 'assets/concept/dropship_longnight_concept.jpg', key: 'iw-tripo35-dropship-v1', faces: 40000 },
];

fs.mkdirSync('tools/raw', { recursive: true });
const metaPath = 'tools/tripo-tasks-aircraft.json';
const meta = fs.existsSync(metaPath) ? JSON.parse(fs.readFileSync(metaPath, 'utf8')) : {};
const saveMeta = () => fs.writeFileSync(metaPath, JSON.stringify(meta, null, 2));

class McpClient {
  constructor() {
    this.nextId = 1;
    this.pending = new Map();
    this.buf = '';
    this.proc = spawn('cmd.exe', ['/c', 'npx', '-y', 'mcp-remote', 'https://msapi.tripo3d.ai/mcp'], {
      stdio: ['pipe', 'pipe', 'pipe'],
    });
    this.proc.stdout.on('data', (d) => {
      this.buf += d.toString();
      for (let nl; (nl = this.buf.indexOf('\n')) >= 0;) {
        const line = this.buf.slice(0, nl).trim();
        this.buf = this.buf.slice(nl + 1);
        if (!line) continue;
        try {
          const msg = JSON.parse(line);
          if (msg.id && this.pending.has(msg.id)) {
            const { resolve, reject } = this.pending.get(msg.id);
            this.pending.delete(msg.id);
            if (msg.error) reject(new Error(msg.error.message || JSON.stringify(msg.error)));
            else resolve(msg.result);
          }
        } catch { /* ignore non-JSON */ }
      }
    });
    this.proc.stderr.on('data', () => { /* keep signed URLs/noise out of stdout */ });
  }
  rpc(method, params) {
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      this.proc.stdin.write(JSON.stringify({ jsonrpc: '2.0', id, method, params }) + '\n');
    });
  }
  notify(method, params = {}) {
    this.proc.stdin.write(JSON.stringify({ jsonrpc: '2.0', method, params }) + '\n');
  }
  async call(name, args) {
    const res = await this.rpc('tools/call', { name, arguments: args });
    if (res.isError) throw new Error(`${name} failed: ${res.content?.[0]?.text || JSON.stringify(res)}`);
    const txt = res.content?.find((c) => c.type === 'text')?.text ?? '';
    try { return JSON.parse(txt); } catch { return { raw: txt }; }
  }
  close() { this.proc.kill(); }
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const mcp = new McpClient();
await sleep(1500);
await mcp.rpc('initialize', { protocolVersion: '2024-11-05', capabilities: {}, clientInfo: { name: 'iron-wolf', version: '1.0' } });
mcp.notify('notifications/initialized');
console.log('Connected to Tripo Studio MCP.');

try {
  for (const job of JOBS) {
    const outPath = `tools/raw/${job.name}.glb`;
    if (fs.existsSync(outPath) && fs.statSync(outPath).size > 50000) {
      console.log(`Skip ${job.name} (already downloaded: ${(fs.statSync(outPath).size / 1024).toFixed(0)} KB)`);
      continue;
    }

    let taskId = meta[job.name]?.task_id;
    let modelId = meta[job.name]?.model_id;

    if (!taskId) {
      const bytes = fs.readFileSync(job.img);
      console.log(`[${job.name}] Requesting image upload grant (${bytes.length} bytes)...`);
      const grantRes = await mcp.call('tripo_create_image_upload_grant', { content_type: 'image/jpeg', size_bytes: bytes.length });
      const grant = grantRes.upload_grant ?? grantRes;
      const uploadUrl = grant.upload_url;
      const headers = { ...(grant.required_headers || {}) };
      if (!Object.keys(headers).some((k) => k.toLowerCase() === 'content-type')) headers['Content-Type'] = 'image/jpeg';

      const putRes = await fetch(uploadUrl, { method: 'PUT', headers, body: bytes, redirect: 'manual' });
      if (!putRes.ok) throw new Error(`Upload PUT failed for ${job.name}: HTTP ${putRes.status}`);
      const objectKey = grant.object_key ?? grantRes.object_key;
      console.log(`[${job.name}] Uploaded concept art cleanly. Submitting Tripo HD v3.5 Image-to-3D...`);

      const sub = await mcp.call('tripo_image_to_model', {
        image_key: objectKey,
        family: 'hd',
        model_version: 'v3.5-20261108',
        texture: true,
        pbr: true,
        texture_quality: 'standard',
        delight: true,
        geometry_quality: 'standard',
        face_limit: job.faces,
        idempotency_key: job.key,
      });
      taskId = sub.task_id ?? sub.task?.task_id;
      if (!taskId) throw new Error(`No task_id returned for ${job.name}: ${JSON.stringify(sub)}`);
      meta[job.name] = { task_id: taskId, idempotency_key: job.key, status: sub.status || 'submitted' };
      saveMeta();
      console.log(`[${job.name}] Submitted task_id=${taskId}`);
    }

    // Poll until terminal state (bounded wait)
    if (!modelId) {
      for (let attempt = 0; attempt < 90; attempt++) {
        await sleep(6000);
        const st = await mcp.call('tripo_get_model_task', { task_id: taskId });
        const task = st.task ?? st;
        const status = (task.status || st.status || '').toLowerCase();
        const prog = task.progress ?? st.progress ?? '';
        console.log(`[${job.name}] status=${status} ${prog !== '' ? prog + '%' : ''}`);
        if (['success', 'succeeded', 'completed'].includes(status)) {
          const ids = task.model_ids ?? st.model_ids ?? [];
          modelId = ids[0] ?? task.model_id ?? st.model_id;
          meta[job.name] = { ...meta[job.name], model_id: modelId, status };
          saveMeta();
          break;
        }
        if (['failed', 'cancelled', 'canceled', 'expired', 'error'].includes(status)) {
          throw new Error(`Task failed for ${job.name}: ${JSON.stringify(task.error || status)}`);
        }
      }
      if (!modelId) throw new Error(`Timed out waiting for ${job.name}`);
    }

    // Helper to recursively find any download/model URL without logging signed URLs
    const findUrl = (obj, keys) => {
      if (!obj || typeof obj !== 'object') return null;
      for (const k of keys) {
        if (typeof obj[k] === 'string' && obj[k].startsWith('http')) return obj[k];
      }
      for (const v of Object.values(obj)) {
        if (v && typeof v === 'object') {
          const found = findUrl(v, keys);
          if (found) return found;
        }
      }
      return null;
    };
    const redactShape = (obj) => {
      if (!obj || typeof obj !== 'object') return typeof obj;
      if (Array.isArray(obj)) return `[len=${obj.length}]`;
      const out = {};
      for (const [k, v] of Object.entries(obj)) {
        if (typeof v === 'string' && v.startsWith('http')) out[k] = '<URL>';
        else if (v && typeof v === 'object') out[k] = redactShape(v);
        else out[k] = v;
      }
      return out;
    };

    // First inspect model asset for direct model_url
    const assetRes = await mcp.call('tripo_get_model_asset', { model_id: modelId });
    console.log(`[${job.name}] asset shape:`, JSON.stringify(redactShape(assetRes)));
    let dlUrl = findUrl(assetRes, ['model_url', 'pbr_model_url', 'glb_url', 'download_url']);

    // If HD v3.5 asset needs explicit GLB export, call tripo_export_model -> poll -> tripo_get_model_export
    if (!dlUrl) {
      let exportTaskId = meta[job.name]?.export_task_id;
      let exportId = meta[job.name]?.export_id;
      if (!exportTaskId && !exportId) {
        console.log(`[${job.name}] Submitting tripo_export_model (format=glb) for model_id=${modelId}...`);
        const expSub = await mcp.call('tripo_export_model', {
          source_model_id: modelId,
          format: 'glb',
          texture_size: 2048,
          idempotency_key: `iw-exp-${job.name}-v1`,
        });
        console.log(`[${job.name}] export submit shape:`, JSON.stringify(redactShape(expSub)));
        exportTaskId = expSub.task_id ?? expSub.task?.task_id;
        exportId = expSub.export_id ?? expSub.export?.export_id;
        meta[job.name] = { ...meta[job.name], export_task_id: exportTaskId, export_id: exportId };
        saveMeta();
      }
      if (!exportId && exportTaskId) {
        for (let attempt = 0; attempt < 60; attempt++) {
          await sleep(4000);
          const est = await mcp.call('tripo_get_model_task', { task_id: exportTaskId });
          const etask = est.task ?? est;
          const estatus = (etask.status || est.status || '').toLowerCase();
          console.log(`[${job.name}] export status=${estatus} ${etask.progress ?? ''}`);
          if (['success', 'succeeded', 'completed'].includes(estatus)) {
            console.log(`[${job.name}] export task shape:`, JSON.stringify(redactShape(est)));
            exportId = etask.export_id ?? est.export_id ?? etask.export_ids?.[0] ?? est.export_ids?.[0] ?? etask.result?.export_id ?? etask.output?.export_id;
            dlUrl = findUrl(est, ['download_url', 'model_url', 'glb_url']);
            meta[job.name] = { ...meta[job.name], export_id: exportId };
            saveMeta();
            break;
          }
          if (['failed', 'cancelled', 'canceled', 'expired', 'error'].includes(estatus)) {
            throw new Error(`Export failed for ${job.name}: ${JSON.stringify(etask.error || estatus)}`);
          }
        }
      }
      if (!dlUrl && exportId) {
        const expRes = await mcp.call('tripo_get_model_export', { export_id: exportId });
        console.log(`[${job.name}] export asset shape:`, JSON.stringify(redactShape(expRes)));
        dlUrl = findUrl(expRes, ['download_url', 'model_url', 'glb_url']);
      }
    }

    if (!dlUrl) throw new Error(`No download URL obtained for ${job.name} (model_id=${modelId})`);

    console.log(`[${job.name}] Downloading GLB for model_id=${modelId}...`);
    const dlRes = await fetch(dlUrl);
    if (dlRes.ok) {
      fs.writeFileSync(outPath, Buffer.from(await dlRes.arrayBuffer()));
    } else {
      execFileSync('curl.exe', ['--disable', '--fail', '--silent', '--show-error', '--output', outPath, '--config', '-'], {
        input: `url = "${dlUrl}"\n`,
      });
    }
    const kb = Math.round(fs.statSync(outPath).size / 1024);
    meta[job.name] = { ...meta[job.name], downloaded_kb: kb, file: outPath };
    saveMeta();
    console.log(`[${job.name}] Saved ${outPath} (${kb} KB)`);
  }
  console.log('ALL 3 TRIPO AIRCRAFT GLBS COMPLETE!');
} finally {
  mcp.close();
}
