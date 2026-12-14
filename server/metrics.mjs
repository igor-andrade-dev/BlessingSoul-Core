import { readFileSync, statfsSync } from 'node:fs';
import { totalmem } from 'node:os';

function read(path) {
  try { return readFileSync(path, 'utf8').trim(); } catch { return ''; }
}
const counter = (text, key) => Number(text.match(new RegExp(`^${key} (\\d+)$`, 'm'))?.[1] ?? NaN);
const finite = value => Number.isFinite(value) ? value : null;

export function monitoring(options, db) {
  let month = '';
  let total;
  let dirty = false;
  let last = { at: performance.now(), self: process.cpuUsage(), cgroup: counter(read('/sys/fs/cgroup/cpu.stat'), 'usage_usec') };

  function flush() {
    if (!dirty) return;
    db.query(`INSERT INTO traffic(month,audio,video,r2_class_a) VALUES (?,?,?,?)
      ON CONFLICT(month) DO UPDATE SET audio=excluded.audio,video=excluded.video,r2_class_a=excluded.r2_class_a`,
      [month, total.audio, total.video, total.r2]);
    dirty = false;
  }
  function period() {
    const current = new Date().toISOString().slice(0, 7);
    if (current !== month) {
      flush();
      const row = db.query('SELECT audio,video,r2_class_a FROM traffic WHERE month=?', [current]).rows[0];
      total = { audio: row?.audio ?? 0, video: row?.video ?? 0, r2: row?.r2_class_a ?? 0 };
      month = current;
    }
    return total;
  }
  const interval = setInterval(flush, 1000).unref();

  return {
    remaining() {
      const usage = period();
      return Math.max(0, options.egressBytes - usage.audio - usage.video);
    },
    use(kind, bytes) {
      const usage = period();
      if (kind === 'r2') {
        if (!options.r2 || usage.r2 + bytes > options.r2ClassA) return false;
        usage.r2 += bytes;
      } else {
        if (usage.audio + usage.video + bytes > options.egressBytes) return false;
        usage[kind] += bytes;
      }
      dirty = true;
      return true;
    },
    snapshot(activeFiles) {
      const usage = period();
      const self = process.cpuUsage();
      const at = performance.now();
      const cgroup = counter(read('/sys/fs/cgroup/cpu.stat'), 'usage_usec');
      const elapsed = Math.max(at - last.at, 1) * 1000;
      const [quota, window] = read('/sys/fs/cgroup/cpu.max').split(' ').map(Number);
      const stat = statfsSync(options.data);
      const interfaces = read('/proc/net/dev').split('\n').slice(2)
        .map(line => line.trim().split(/[:\s]+/)).filter(row => row.length >= 10 && row[0] !== 'lo');
      const memory = Number(read('/sys/fs/cgroup/memory.current')) || process.memoryUsage.rss();
      const memoryLimit = Number(read('/sys/fs/cgroup/memory.max')) || totalmem();
      const result = {
        cpuPercent: finite((cgroup - last.cgroup) / elapsed * 100),
        nodeCpuPercent: (self.user + self.system - last.self.user - last.self.system) / elapsed * 100,
        cpuLimit: finite(quota / window),
        memory, memoryLimit,
        storageBytes: stat.bsize * stat.blocks, storageFree: stat.bsize * stat.bavail,
        libraryBytes: db.query('SELECT coalesce(sum(bytes),0) AS bytes FROM tracks').rows[0].bytes,
        libraryLimit: options.libraryBytes,
        networkIn: interfaces.length ? interfaces.reduce((sum, row) => sum + Number(row[1]), 0) : null,
        networkOut: interfaces.length ? interfaces.reduce((sum, row) => sum + Number(row[9]), 0) : null,
        month, audioBytes: usage.audio, videoBytes: usage.video, egressLimit: options.egressBytes, activeFiles,
        r2: Boolean(options.r2), r2ClassA: usage.r2, r2ClassALimit: options.r2ClassA ?? 0,
      };
      last = { at, self, cgroup };
      return result;
    },
    close() { clearInterval(interval); flush(); },
  };
}
